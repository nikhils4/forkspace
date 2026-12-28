package com.nikhils4.forkspace.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.Agent
import com.nikhils4.forkspace.AutoStep
import com.nikhils4.forkspace.PrLine

/** A pull request line's colour. */
val PrLine.color: Color
    @Composable @ReadOnlyComposable get() = when (kind) {
        "done" -> C.merged
        "ok" -> C.add
        "bad" -> C.del
        "warn" -> C.amber
        "fix", "run" -> C.accent
        else -> C.dim
    }

/** A pull request under its agent in the list. Tap: its own chat. It glows softly while the agent works on it. */
@Composable
fun PrRow(agent: String, pr: PrLine) {
    val link = LocalLink.current
    val router = LocalRouter.current
    val color = pr.color
    val glow = if (pr.working == true) {
        val t = rememberInfiniteTransition(label = "glow")
        // Read while drawing only, so nothing is laid out again for it.
        val a = t.animateFloat(0.04f, 0.14f, infiniteRepeatable(tween(1600, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "a")
        Modifier.drawBehind { drawRect(color.copy(alpha = a.value)) }
    } else Modifier
    Box(Modifier.fillMaxWidth().padding(start = 30.dp, end = 4.dp)) {
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(9.dp)).then(glow)
                .clickable { link.openLine(agent, pr.branch); router.open(Route.Agent(agent)) }
                .semantics(mergeDescendants = true) { contentDescription = "Pull request ${pr.number}, ${pr.title ?: ""}, ${pr.label}" }
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(sym("arrow.triangle.pull"), null, Modifier.size(12.dp), tint = color)
            Text("#${pr.number}", style = fs(Fs.caption).copy(fontWeight = FontWeight.Medium, fontFeatureSettings = "tnum"), color = C.text, maxLines = 1, softWrap = false)
            Text(pr.title ?: "Pull request", style = fs(Fs.caption), color = C.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text(pr.label, style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold), color = color, maxLines = 1, softWrap = false)
        }
    }
}

/** Every pull request of an agent, as lines under it. */
@Composable
fun PrRows(agent: Agent) {
    val prs = agent.prs
    if (prs.isNullOrEmpty()) return
    Column(Modifier.fillMaxWidth().padding(bottom = 6.dp)) {
        for (p in prs) PrRow(agent.id, p)
        val n = agent.morePrs ?: 0
        if (n > 0) Text("$n older", style = fs(Fs.caption2), color = C.tertiary, modifier = Modifier.padding(start = 58.dp, top = 4.dp, bottom = 4.dp))
    }
}

/**
 * Above the reply box, only while a pull request needs you: the question, what the agent would do, and the
 * way on. It folds to one line. It goes as soon as you answer, and the × puts it away without answering.
 * `here`: shown in its own chat. Anywhere else it's one line, and the way on is its chat.
 */
@Composable
fun PrNeed(agent: String, pr: PrLine, here: Boolean) {
    val link = LocalLink.current
    var folded by remember(pr.url, here, pr.need) { mutableStateOf(!here) }
    var sent by remember(pr.url, here, pr.need) { mutableStateOf(false) }
    val fold = { folded = !folded }
    val act = { action: String, text: String? ->
        sent = true
        link.prDo(agent, pr, action, text) { sent = false }
    }
    val small = fs(Fs.footnote)
    // Commands for you to run: a to-do in its own colour, never a question.
    val runs = pr.push == true && pr.waits != true
    val tint = if (runs) C.accent else C.amber
    val clip = LocalClipboardManager.current

    @Composable
    fun yes(label: String, run: () -> Unit) {
        Text(
            label, style = small.copy(fontWeight = FontWeight.SemiBold), color = C.text, maxLines = 1, softWrap = false,
            modifier = Modifier.alpha(if (sent) 0.5f else 1f).clip(CircleShape).background(tint.copy(alpha = 0.2f), CircleShape)
                .clickable(enabled = !sent, onClick = run).padding(horizontal = 14.dp, vertical = 8.dp),
        )
    }

    @Composable
    fun icon(name: String, label: String, run: () -> Unit) {
        Box(Modifier.size(36.dp).clip(CircleShape).clickable(onClick = run), contentAlignment = Alignment.Center) {
            Icon(sym(name), label, Modifier.size(16.dp), tint = C.dim)
        }
    }

    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().background(C.panel, shape).border(1.dp, tint.copy(alpha = 0.45f), shape).animateContentSize(tween(180))
            .padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = if (folded) 6.dp else 14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(if (runs) "For you to run" else "Needs you", style = small.copy(fontWeight = FontWeight.SemiBold), color = tint, maxLines = 1, softWrap = false)
            if (!here) Text("#${pr.number}", style = small.copy(fontFeatureSettings = "tnum"), color = C.dim, maxLines = 1, softWrap = false)
            if (folded) {
                Text(pr.need ?: "", style = small, color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).clickable(remember { MutableInteractionSource() }, null, onClick = fold))
            } else Spacer(Modifier.weight(1f))
            if (folded && !here) { if (runs) yes("I ran them") { act("refresh", null) } else yes("Answer") { link.openLine(agent, pr.branch) } }
            Row {
                icon(if (folded) "chevron.up" else "chevron.down", if (folded) "Show it" else "Fold to one line", fold)
                if (pr.waits != true) icon("xmark", "Put this away") { link.prDo(agent, pr, "hide") }
            }
        }
        if (!folded) {
            SelectionContainer {
                Column(Modifier.fillMaxWidth().heightIn(max = 420.dp).verticalScroll(rememberScrollState()).padding(end = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(pr.need ?: "", style = fs(Fs.callout), color = C.text)
                    val dim = C.dim
                    pr.local?.takeIf { it.ahead > 0 || it.dirty > 0 }?.let { l ->
                        val parts = listOfNotNull(
                            if (l.ahead > 0) "${l.ahead} commit${if (l.ahead == 1) "" else "s"} not pushed" else null,
                            if (l.dirty > 0) "${l.dirty} changed file${if (l.dirty == 1) "" else "s"} not committed" else null,
                        )
                        Text("Git on your Mac: ${parts.joinToString(", ")}.", style = small, color = dim)
                    }
                    val cmds = pr.commands.orEmpty()
                    if (runs && cmds.isNotEmpty()) {
                        Column(Modifier.fillMaxWidth().background(C.text.copy(alpha = 0.05f), RoundedCornerShape(10.dp)).padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(cmds.joinToString("\n"), style = small.copy(fontFamily = FontFamily.Monospace), color = C.text)
                            Text("Copy", style = small, color = C.accent, modifier = Modifier.clickable { clip.setText(AnnotatedString(cmds.joinToString("\n"))) }.padding(vertical = 2.dp))
                        }
                    }
                    val points = pr.points.orEmpty()
                    if (points.isNotEmpty()) points.forEachIndexed { i, p ->
                        Row(Modifier.fillMaxWidth().background(C.text.copy(alpha = 0.05f), RoundedCornerShape(10.dp)).padding(10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("${i + 1}", Modifier.width(14.dp), style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = dim)
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                for ((label, text) in listOf("Comment" to p.said, "Fix" to p.fix, "Plan" to p.plan)) if (text != null)
                                    Text(buildAnnotatedString { withStyle(SpanStyle(color = dim)) { append("$label  ") }; append(text) }, style = fs(Fs.subheadline), color = C.text)
                            }
                        }
                    }
                    else pr.suggest?.let {
                        Text(buildAnnotatedString { withStyle(SpanStyle(color = dim)) { append("It suggests: ") }; append(it) }, style = fs(Fs.subheadline), color = C.text)
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                when {
                    runs -> yes("I ran them") { act("refresh", null) }
                    !here -> yes("Answer") { link.openLine(agent, pr.branch) }
                    pr.how == "answer" && pr.suggest != null -> yes("Yes, do that") { act("say", "Go with what you suggested for pull request #${pr.number}.") }
                    pr.how == "fix" -> yes("Try again") { act("fix", null) }
                }
                if (here && pr.push != true && pr.branch != null) {
                    Text(if (pr.how == null || (pr.how == "answer" && pr.suggest == null)) "Write your answer below" else "or write your answer below", style = small, color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

/** What came in from GitHub, where your message would be. The full instructions are one tap away. */
@Composable
fun AutoBubble(auto: AutoStep, prompt: String) {
    var open by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().background(C.panel, shape).border(1.dp, C.line, shape).animateContentSize(tween(180)).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(sym("arrow.triangle.pull"), null, Modifier.size(13.dp), tint = C.dim)
            Text(auto.title, style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.dim)
        }
        SelectionContainer {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { for (l in auto.lines) Text(l, style = fs(Fs.callout), color = C.text) }
        }
        Row(
            Modifier.clickable(remember { MutableInteractionSource() }, null) { open = !open }.padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(if (open) "Hide the full message" else "Full message", style = fs(Fs.caption), color = C.dim)
            Icon(sym(if (open) "chevron.down" else "chevron.right"), null, Modifier.size(12.dp), tint = C.dim)
        }
        if (open) SelectionContainer { Text(prompt, style = fs(Fs.footnote), color = C.dim) }
    }
}
