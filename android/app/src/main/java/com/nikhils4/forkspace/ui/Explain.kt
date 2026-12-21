package com.nikhils4.forkspace.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.nikhils4.forkspace.*

/** What to explain: where the agent stands, everything it changed, or one file's change. */
data class ExplainTarget(val scope: String, val file: String? = null, val step: String? = null) { val id: String get() = "$scope|${file ?: ""}|${step ?: ""}" }

/** Plain words from the Mac, the same as the desktop's Explain buttons. Kept until the work changes. */
@Composable
fun ExplainSheet(agent: String, target: ExplainTarget, onDismiss: () -> Unit) {
    val link = LocalLink.current
    var got by remember { mutableStateOf<Explained?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    val title = when (target.scope) {
        "thread" -> "Where it stands"
        "file" -> target.file?.substringAfterLast('/') ?: "This file"
        else -> "What changed"
    }

    fun load(fresh: Boolean) {
        busy = true
        error = null
        if (fresh) got = null
        link.explain(agent, target.scope, target.file, target.step, fresh) { e, err ->
            busy = false
            if (e != null) got = e else error = err ?: "Couldn't explain it."
        }
    }

    LaunchedEffect(Unit) { load(fresh = false) }

    Sheet(
        onDismiss = onDismiss,
        title = title,
        half = true,
        leading = {
            if (got != null) TextButton(onClick = { load(fresh = true) }, enabled = !busy) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(sym("arrow.clockwise"), null, Modifier.size(16.dp), tint = if (busy) C.dim else C.accent)
                    Text("Again", style = fs(Fs.body), color = if (busy) C.dim else C.accent)
                }
            }
        },
        trailing = { BarButton("Done", onDismiss, strong = true) },
    ) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            val g = got
            val err = error
            if (g != null) Content(g)
            else if (err != null) {
                Column(Modifier.fillMaxWidth().padding(top = 40.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(err, style = fs(Fs.subheadline), color = C.dim, textAlign = TextAlign.Center)
                    OutlinedButton(onClick = { load(fresh = false) }) { Text("Try again", style = fs(Fs.body), color = C.accent) }
                }
            } else {
                Column(Modifier.fillMaxWidth().padding(top = 60.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    CircularProgressIndicator(Modifier.size(22.dp), color = C.dim, strokeWidth = 2.dp)
                    Text(if (link.status == Link.Status.online || link.demo) "Reading the work. This takes a few seconds." else "Waits for ${Machine.your}. It starts when it's back.", style = fs(Fs.footnote), color = C.dim, textAlign = TextAlign.Center)
                }
            }
        }
    }
}

@Composable
private fun Content(e: Explained) {
    if (e.scope == "thread") {
        Block("You asked") { Text(e.asked ?: "", style = fs(Fs.body), color = C.text) }
        val done = e.done
        if (!done.isNullOrEmpty()) Block("Done so far") { Bullets(done) }
        val now = e.now
        if (!now.isNullOrEmpty()) Block("Now") { Text(now, style = fs(Fs.body), color = C.text) }
        val needs = e.needs
        if (!needs.isNullOrEmpty()) Block("Needs from you") { Text(needs, style = fs(Fs.body), color = C.text) }
    } else {
        e.summary?.let { Text(inline(it, Fs.body), style = fs(Fs.body).let { it.copy(lineHeight = (it.fontSize.value * 1.25f + 3).sp) }, color = C.text) }
        val parts = e.parts
        if (!parts.isNullOrEmpty()) {
            for (p in parts) {
                Column(
                    Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(14.dp)).border(1.dp, C.line, RoundedCornerShape(14.dp)).padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(p.title, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = C.text)
                    Text(inline(p.what, Fs.subheadline), style = fs(Fs.subheadline), color = C.text.copy(alpha = 0.9f))
                    val f = p.files
                    if (!f.isNullOrEmpty()) Text(f.joinToString("  "), style = fsMono(Fs.caption), color = C.dim, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        val pts = e.points
        if (!pts.isNullOrEmpty()) Block("What it does") { Bullets(pts) }
        val look = e.look
        if (!look.isNullOrEmpty()) {
            Block("Worth a look") {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (l in look) {
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            l.file?.let { Text(it, style = fsMono(Fs.caption), color = C.accent) }
                            Text(inline(l.note, Fs.subheadline), style = fs(Fs.subheadline), color = C.text)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Block(title: String, body: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(title.uppercase(), style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold, letterSpacing = if (Look.text == TextFont.mono) 0.sp else 0.5.sp), color = C.dim)
        body()
    }
}

@Composable
private fun Bullets(list: List<String>) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (t in list) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                // The dot sits on the first line's middle, as the iPhone's first-baseline guide does.
                Box(Modifier.offset(y = (Fs.body.pt * Look.scale.toFloat() * 0.6f).dp).size(4.dp).background(C.dim, CircleShape))
                Text(inline(t, Fs.body), style = fs(Fs.body), color = C.text)
            }
        }
    }
}

/**
 * The iPhone's Markdown.inline: **bold**, *italic*, `code` (a step smaller, mono, on the raised colour)
 * and [links](url) in the accent. Here for Explain and the tour: Markdown.kt (owner: chat) has no inline helper yet.
 */
@Composable
internal fun inline(s: String, size: Fs): AnnotatedString {
    val mono = fsMono(size.smaller)
    val raised = C.raised
    val accent = C.accent
    return buildAnnotatedString {
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c == '`') {
                val end = s.indexOf('`', i + 1)
                if (end > i) {
                    withStyle(SpanStyle(fontFamily = mono.fontFamily, fontSize = mono.fontSize, background = raised)) { append(s.substring(i + 1, end)) }
                    i = end + 1; continue
                }
            }
            if (s.startsWith("**", i)) {
                val end = s.indexOf("**", i + 2)
                if (end > i + 2) {
                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(s.substring(i + 2, end)) }
                    i = end + 2; continue
                }
            }
            if ((c == '*' || c == '_') && i + 1 < s.length && !s[i + 1].isWhitespace()) {
                val end = s.indexOf(c, i + 1)
                if (end > i + 1 && (c == '*' || end + 1 >= s.length || !s[end + 1].isLetterOrDigit())) {
                    withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(s.substring(i + 1, end)) }
                    i = end + 1; continue
                }
            }
            if (c == '[') {
                val close = s.indexOf("](", i + 1)
                val end = if (close > i) s.indexOf(')', close + 2) else -1
                if (close > i && end > close) {
                    withStyle(SpanStyle(color = accent)) { append(s.substring(i + 1, close)) }
                    i = end + 1; continue
                }
            }
            append(c)
            i++
        }
    }
}
