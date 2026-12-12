package com.nikhils4.forkspace.ui

import com.nikhils4.forkspace.confirmOwner
import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.contextmenu.builder.item
import androidx.compose.foundation.text.contextmenu.data.TextContextMenuKeys
import androidx.compose.foundation.text.contextmenu.data.TextContextMenuItem
import androidx.compose.foundation.text.contextmenu.data.TextContextMenuSession
import androidx.compose.foundation.text.contextmenu.modifier.appendTextContextMenuComponents
import androidx.compose.foundation.text.contextmenu.modifier.filterTextContextMenuComponents
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// Select text in an answer, then Ask: a side question answered beside the step, never added to
// the thread (the desktop's ask mode). Or Reply with quote: the selection goes into your reply.

data class SelectionActions(
    val ask: (String) -> Unit,
    val quote: (String) -> Unit,
    val save: ((String) -> Unit)? = null,
)

val LocalSelectionActions = compositionLocalOf<SelectionActions?> { null }

/**
 * Text you can select, with Ask and Reply with quote in the selection menu. Put it on a box around a
 * SelectionContainer. The iPhone builds its own text view for this; here the selection's menu (on
 * by default since Compose 1.8) takes extra items. The menu doesn't say what's picked, so each item
 * runs the menu's own Copy, reads the words back, and puts back what was on the clipboard before.
 */
@Composable
fun Modifier.selectionActions(actions: SelectionActions?): Modifier {
    if (actions == null) return this
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    // The menu's own Copy, caught each time the menu is built.
    val copy = remember { arrayOfNulls<(TextContextMenuSession) -> Unit>(1) }
    fun picked(session: TextContextMenuSession, then: (String) -> Unit) {
        val clip = ctx.getSystemService(ClipboardManager::class.java)
        val doCopy = copy[0]
        if (clip == null || doCopy == null) { session.close(); return }
        val before: ClipData? = clip.primaryClip
        val was = before?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(ctx)?.toString()
        doCopy(session)
        scope.launch {
            // Copy lands on the clipboard on the next frame or so.
            var text: String? = null
            for (k in 0 until 20) {
                val now = clip.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(ctx)?.toString()
                if (now != null && now != was) { text = now; break }
                delay(25)
            }
            val t = (text ?: was ?: "").trim()
            if (before != null) clip.setPrimaryClip(before) else clip.clearPrimaryClip()
            if (t.isNotEmpty()) then(t)
        }
    }
    return this
        .filterTextContextMenuComponents { c ->
            if (c.key == TextContextMenuKeys.CopyKey && c is TextContextMenuItem) copy[0] = c.onClick
            true
        }
        .appendTextContextMenuComponents {
            separator()
            item(AskKey, "Ask") { picked(this) { actions.ask(it) } }
            item(QuoteKey, "Reply with quote") { picked(this) { actions.quote(it) } }
            actions.save?.let { save -> item(SaveKey, "Save for my Mac") { picked(this) { save(it) } } }
        }
}

private object AskKey
private object QuoteKey
private object SaveKey

/** What the ask sheet is about: a step, the text you picked, and (for a follow-up) its conversation. */
data class AskTarget(val step: String, val quote: String, val root: String? = null, val id: String = java.util.UUID.randomUUID().toString())

/** A side conversation: the text you asked about, each question and answer, room for follow-ups. */
@Composable
fun AskSheet(target: AskTarget, onDismiss: () -> Unit) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var root by remember { mutableStateOf(target.root) }
    var question by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var confirmDrop by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val scroll = rememberScrollState()

    val thread: List<SideQ> = root?.let { r ->
        val all = link.detail?.steps?.firstOrNull { it.id == target.step }?.asides ?: emptyList()
        all.filter { it.id == r || it.root == r }.sortedBy { it.at ?: 0.0 }
    } ?: emptyList()

    fun send() {
        val q = question.trim()
        if (q.isEmpty() || sending) return
        question = ""
        sending = true
        link.askAside(target.step, target.quote, q, root, failed = { if (question.isEmpty()) question = q }) { id ->
            sending = false
            if (root == null) root = id
        }
    }

    LaunchedEffect(Unit) {
        if (root == null) { delay(350); runCatching { focus.requestFocus() } }
        if (BuildConfig.DEBUG) DebugArgs.arg("-askq")?.let { question = it; send() }
    }
    LaunchedEffect(thread.lastOrNull()?.answer) { scroll.animateScrollTo(scroll.maxValue) }

    CompositionLocalProvider(LocalSelectionActions provides null) {
        Sheet(
            onDismiss = onDismiss,
            title = if (root == null) "Ask" else "Side question",
            half = true,
            leading = root?.let { r ->
                {
                    RoundIcon("trash", "Delete this side question", { confirmDrop = true }, tint = C.del)
                    Confirm(
                        show = confirmDrop, title = "Delete this side question?",
                        buttons = listOf(DialogButton("Delete", destructive = true) {
                            link.dropAside(target.step, r)
                            onDismiss()
                        }),
                        onDismiss = { confirmDrop = false },
                    )
                }
            },
            trailing = { BarButton("Done", onDismiss, strong = true) },
        ) {
            Column(Modifier.fillMaxWidth().weight(1f, fill = false).verticalScroll(scroll).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Row(Modifier.height(IntrinsicSize.Min)) {
                    Box(Modifier.width(3.dp).fillMaxHeight().background(C.accent.copy(alpha = 0.6f), CircleShape))
                    Spacer(Modifier.width(9.dp))
                    Text(target.quote, style = fs(Fs.subheadline), color = C.secondary, maxLines = 8, overflow = TextOverflow.Ellipsis)
                }
                if (thread.isEmpty() && !sending) {
                    Text("Ask anything about this. The answer stays here, beside the step, and isn't added to the thread.", style = fs(Fs.footnote), color = C.tertiary)
                }
                for (a in thread) Turn(a, target, scope)
                if (sending && thread.isEmpty()) Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { Spinner(20.dp) }
            }
            // The composer.
            val empty = question.trim().isEmpty()
            Row(
                Modifier.fillMaxWidth().background(C.panel.copy(alpha = 0.9f)).padding(horizontal = 12.dp, vertical = 8.dp).navigationBarsPadding().imePadding(),
                verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                BasicTextField(
                    question, { question = it },
                    modifier = Modifier.weight(1f).focusRequester(focus),
                    textStyle = fs(Fs.body).copy(color = C.text),
                    cursorBrush = SolidColor(C.accent),
                    maxLines = 5,
                    decorationBox = { inner ->
                        Box(Modifier.background(C.panel, RoundedCornerShape(20.dp)).padding(horizontal = 14.dp, vertical = 9.dp)) {
                            if (question.isEmpty()) Text(if (root == null) "What do you want to know?" else "Follow up…", style = fs(Fs.body), color = C.tertiary)
                            inner()
                        }
                    },
                )
                Box(
                    Modifier.size(36.dp).background(if (empty) Color.Gray.copy(alpha = 0.4f) else C.accent, CircleShape)
                        .clickable(enabled = !empty) { send() }.semantics { contentDescription = "Send" },
                    contentAlignment = Alignment.Center,
                ) { Icon(sym("arrow.up"), null, Modifier.size(18.dp), tint = Color.White) }
            }
        }
    }
}

@Composable
private fun Turn(a: SideQ, target: AskTarget, scope: kotlinx.coroutines.CoroutineScope) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.fillMaxWidth().padding(start = 40.dp), contentAlignment = Alignment.CenterEnd) {
            Text(
                a.question, style = fs(Fs.subheadline), color = C.text,
                modifier = Modifier.background(C.accent.copy(alpha = 0.14f), RoundedCornerShape(16.dp)).padding(horizontal = 14.dp, vertical = 9.dp),
            )
        }
        if (a.answer.isNotEmpty()) Markdown(a.answer, Fs.subheadline)
        if (a.busy == true) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Spinner(16.dp)
                Text(a.doing ?: "Thinking…", style = fs(Fs.caption), color = C.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        a.error?.let { e ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(sym("exclamationmark.triangle"), null, Modifier.size(14.dp).padding(top = 1.dp), tint = C.del)
                Text(e, style = fs(Fs.footnote), color = C.del)
            }
        }
        a.pending?.let { p ->
            Column(
                Modifier.fillMaxWidth().background(C.amber.copy(alpha = 0.08f), RoundedCornerShape(10.dp)).padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(sym("hand.raised.fill"), null, Modifier.size(14.dp), tint = C.amber)
                    Text("Wants to use ${p.tool}", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.amber)
                }
                if (!p.what.isNullOrEmpty()) Text(p.what, style = fsMono(Fs.caption), color = C.text, maxLines = 4, overflow = TextOverflow.Ellipsis)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = { link.answerAside(target.step, a.id, p.requestId, "deny") },
                        modifier = Modifier.heightIn(min = 32.dp),
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = C.del),
                    ) { Text("Deny", style = fs(Fs.subheadline)) }
                    Button(
                        onClick = {
                            scope.launch {
                                if (!confirmOwner(ctx, "Allow ${p.tool} on your Mac")) return@launch
                                link.answerAside(target.step, a.id, p.requestId, "allow")
                            }
                        },
                        modifier = Modifier.heightIn(min = 32.dp),
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = C.add, contentColor = Color.White),
                    ) { Text("Allow", style = fs(Fs.subheadline)) }
                }
            }
        }
    }
}

/** The side questions on a step, shown under it; tap one to open its conversation. */
@Composable
fun AsideMarks(step: Step, open: (AskTarget) -> Unit) {
    val firsts = step.asides.filter { it.root == null }
    if (firsts.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (a in firsts) {
            val replies = step.asides.count { it.root == a.id }
            Row(
                Modifier.fillMaxWidth()
                    .background(C.accent.copy(alpha = 0.07f), RoundedCornerShape(10.dp))
                    .clickable { open(AskTarget(step.id, a.quote, root = a.id)) }
                    .padding(10.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(sym(if (a.busy == true) "ellipsis.bubble" else "questionmark.bubble"), null, Modifier.size(18.dp), tint = C.accent)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(a.question, style = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        if (a.answer.isEmpty()) androidx.compose.ui.text.AnnotatedString("“${a.quote}”") else Markdown.inline(a.answer),
                        style = fs(Fs.caption), color = C.secondary, maxLines = 2, overflow = TextOverflow.Ellipsis,
                    )
                }
                if (replies > 0) Text("+$replies", style = fs(Fs.caption2).copy(fontFeatureSettings = "tnum"), color = C.secondary)
                if (a.pending != null) Icon(sym("hand.raised.fill"), null, Modifier.size(14.dp), tint = C.amber)
            }
        }
    }
}
