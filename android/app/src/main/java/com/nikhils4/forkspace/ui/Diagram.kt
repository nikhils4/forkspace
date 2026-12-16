package com.nikhils4.forkspace.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.nikhils4.forkspace.DgField
import com.nikhils4.forkspace.Diagram
import com.nikhils4.forkspace.Item

// A live diagram the agent drew while working, so you can follow how the code fits together:
// a call flow, a data model, the files by layer, a request on the wire, or a sequence.
// Same layout as the iPhone's DiagramView.swift.

private val KIND_LABEL = mapOf("flow" to "CALL FLOW", "model" to "DATA MODEL", "files" to "FILES", "request" to "REQUEST", "sequence" to "SEQUENCE", "states" to "STATES")
private val LAYERS = listOf("screen", "api", "logic", "data", "shared", "config", "test")
private val LAYER_LABEL = mapOf("screen" to "Screens", "api" to "API", "logic" to "Logic", "data" to "Data", "shared" to "Shared", "config" to "Config", "test" to "Tests")
private val LAYER_HUE = mapOf("screen" to "#f472b6", "api" to "#3ecf8e", "logic" to "#8b9cff", "data" to "#f5a524", "shared" to "#c084fc", "config" to "#94a3b8", "test" to "#5ec8e5")
private val ACTOR_HUES = listOf("#8b9cff", "#3ecf8e", "#f5a524", "#f472b6", "#5ec8e5", "#c084fc")

/** The colour for what this work did to a part, or null if untouched. */
@Composable
private fun markHue(mark: String?): Color? = when (mark) {
    "new" -> C.add
    "changed" -> C.amber
    "removed" -> C.del
    else -> null
}

/** A layer's or actor's colour, deeper on light themes so its name stays readable. */
@Composable
private fun tone(hex: String): Color = css(hex).let { if (LocalPal.current.dark) it else lerp(it, Color.Black, 0.3f) }

private fun short(path: String) = path.substringAfterLast('/')
private fun place(file: String?, symbol: String?) = listOfNotNull(file?.takeIf { it.isNotBlank() }, symbol?.takeIf { it.isNotBlank() }).joinToString(" · ")

@Composable
fun DiagramCard(d: Diagram, item: Item? = null) {
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier.fillMaxWidth().background(C.panel, shape).border(1.dp, C.line, shape).padding(horizontal = 12.dp, vertical = 11.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(KIND_LABEL[d.kind] ?: "DIAGRAM", style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold, letterSpacing = 0.5.sp), color = C.accent)
            Text(d.title, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = C.text)
        }
        d.remember?.takeIf { it.isNotBlank() }?.let { Markdown(it, Fs.body) }
        when (d.kind) {
            "flow" -> Flow(d)
            "model" -> Model(d)
            "files" -> Files(d)
            "request" -> Request(d)
            "sequence" -> Sequence(d)
            "states" -> States(d)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(C.line))
        if (d.how.isEmpty()) {
            Labelled("Why", d.why)
            d.instead?.takeIf { it.isNotBlank() }?.let { Labelled("Instead", it) }
        } else Deeper(d, item)
    }
}

/** How it works, what breaks it, a question to check yourself, and whether you got it. */
@Composable
private fun Deeper(d: Diagram, item: Item?) {
    val link = LocalLink.current
    val agent = LocalAgentId.current
    var how by remember { mutableStateOf(false) }
    var quiz by remember { mutableStateOf(false) }
    var answer by remember { mutableStateOf(false) }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Pill("Under the hood", how) { how = !how }
        if (d.check != null) Pill("Quick check", quiz) { quiz = !quiz }
    }
    if (how) {
        d.how.forEachIndexed { i, h ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                Text("${i + 1}", style = fsMono(Fs.caption), color = C.accent, modifier = Modifier.width(14.dp).padding(top = 2.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Markdown(h.text, Fs.footnote)
                    Where(h.file?.let(::short), h.symbol)
                }
            }
        }
        Labelled("Why this way", d.why)
        d.instead?.takeIf { it.isNotBlank() }?.let { Labelled("Instead of", it) }
        d.breaks?.takeIf { it.isNotBlank() }?.let { Labelled("What breaks it", it) }
    }
    val check = d.check
    if (quiz && check != null) {
        Text(check.q, style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.text)
        if (answer) Markdown(check.a, Fs.footnote) else Pill("Show the answer", false) { answer = true }
    }
    item?.learn?.again?.takeIf { it.isNotBlank() }?.let {
        Text("ANOTHER WAY", style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold, letterSpacing = 0.5.sp), color = C.dim)
        Markdown(it, Fs.footnote)
    }
    val id = item?.id
    if (id != null && agent != null) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val got = item.learn?.mark == "got"
        if (item.learn?.again.isNullOrBlank()) Pill("Explain another way", false) { link.act(mapOf("op" to "card", "agent" to agent, "item" to id, "what" to "again")) }
        Pill(if (got) "✓ Got it" else "Got it", got) { link.act(mapOf("op" to "card", "agent" to agent, "item" to id, "what" to if (got) "clear" else "got"), quiet = true) }
    }
}

@Composable
private fun Pill(text: String, on: Boolean, go: () -> Unit) {
    Text(
        text,
        style = fs(Fs.caption).copy(fontWeight = FontWeight.Medium),
        color = if (on) C.accent else C.text,
        modifier = Modifier.clip(CircleShape).background(if (on) C.accent.copy(alpha = 0.12f) else C.page).border(1.dp, if (on) C.accent.copy(alpha = 0.35f) else C.line, CircleShape).clickable(onClick = go).padding(horizontal = 12.dp, vertical = 8.dp),
    )
}

/** Each state as a box, with every way out of it under its name. */
@Composable
private fun States(d: Diagram) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (s in d.states) Boxed(s.mark) {
            val out = d.moves.filter { it.from.equals(s.name, ignoreCase = true) }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.weight(1f, fill = false)) { Name(s.name, s.mark) }
                MarkChip(s.mark)
            }
            s.note?.takeIf { it.isNotBlank() }?.let { Text(it, style = fs(Fs.caption), color = C.secondary) }
            for (m in out) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(m.`when`, style = fs(Fs.caption), color = C.text, modifier = Modifier.weight(1f, fill = false))
                Icon(sym("arrow.right"), null, Modifier.size(11.dp), tint = C.dim)
                Text(m.to, style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.accent)
            }
            if (out.isEmpty()) Text("Ends here", style = fs(Fs.caption), color = C.dim)
        }
    }
}

@Composable
private fun Labelled(label: String, text: String) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label.uppercase(), style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold, letterSpacing = 0.5.sp), color = C.dim)
        SelectionContainer { Text(text, style = fs(Fs.footnote).let { it.copy(lineHeight = (it.fontSize.value * 1.2f + 2).sp) }, color = C.text) }
    }
}

/** NEW, CHANGED or REMOVED, in its colour. */
@Composable
private fun MarkChip(mark: String?) {
    val hue = markHue(mark) ?: return
    Text(
        mark!!.uppercase(),
        style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold, fontSize = 9.sp, letterSpacing = 0.4.sp),
        color = hue,
        modifier = Modifier.background(hue.copy(alpha = 0.12f), RoundedCornerShape(4.dp)).padding(horizontal = 4.dp, vertical = 1.dp),
    )
}

/** A box in a diagram: tinted by its mark, plain otherwise. */
@Composable
private fun Boxed(mark: String?, content: @Composable ColumnScope.() -> Unit) {
    val hue = markHue(mark)
    val shape = RoundedCornerShape(8.dp)
    Column(
        Modifier.fillMaxWidth().background(hue?.copy(alpha = 0.07f) ?: C.page, shape).border(1.dp, hue?.copy(alpha = 0.45f) ?: C.line, shape).padding(horizontal = 10.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
        content = content,
    )
}

@Composable
private fun Name(text: String, mark: String?, mono: Boolean = false, bold: Boolean = true) {
    val base = if (mono) fsMono(Fs.footnote) else fs(Fs.footnote)
    Text(
        text,
        style = base.copy(fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal, textDecoration = if (mark == "removed") TextDecoration.LineThrough else null),
        color = if (mark == "removed") C.dim else C.text,
    )
}

@Composable
private fun Where(file: String?, symbol: String?) {
    val p = place(file, symbol)
    if (p.isNotEmpty()) Text(p, style = fsMono(Fs.caption2), color = C.dim)
}

@Composable
private fun Flow(d: Diagram) {
    Column {
        d.steps.forEachIndexed { i, s ->
            Boxed(s.mark) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.weight(1f, fill = false)) { Name(s.label, s.mark) }
                    MarkChip(s.mark)
                }
                Where(s.file, s.symbol)
                s.note?.takeIf { it.isNotBlank() }?.let { Text(it, style = fs(Fs.caption), color = C.secondary) }
            }
            s.`else`?.takeIf { it.`when`.isNotBlank() }?.let { e ->
                Column(Modifier.padding(start = 22.dp, top = 4.dp)) {
                    Text(e.`when`, style = fs(Fs.caption).copy(fontWeight = FontWeight.Medium), color = C.del)
                    if (e.then.isNotBlank()) Text(e.then, style = fs(Fs.caption), color = C.dim)
                }
            }
            if (i < d.steps.lastIndex) {
                Row(Modifier.padding(start = 14.dp, top = 2.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(sym("arrow.down"), null, Modifier.size(13.dp), tint = C.dim)
                    s.via?.takeIf { it.isNotBlank() }?.let { Text(it, style = fsMono(Fs.caption2), color = C.dim) }
                }
            }
        }
    }
}

@Composable
private fun FieldRow(f: DgField) {
    val hue = markHue(f.mark)
    Column {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.size(5.dp).background(hue ?: Color.Transparent, CircleShape))
            Box(Modifier.weight(1f)) { Name(f.name, f.mark, mono = true, bold = false) }
            f.type?.takeIf { it.isNotBlank() }?.let { Text(it, style = fsMono(Fs.caption2), color = hue ?: C.dim) }
        }
        f.note?.takeIf { it.isNotBlank() }?.let { Text(it, style = fs(Fs.caption), color = C.secondary, modifier = Modifier.padding(start = 13.dp)) }
    }
}

@Composable
private fun Model(d: Diagram) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (e in d.entities) Boxed(e.mark) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.weight(1f, fill = false)) { Name(e.name, e.mark) }
                MarkChip(e.mark)
            }
            Where(e.file, e.symbol)
            e.note?.takeIf { it.isNotBlank() }?.let { Text(it, style = fs(Fs.caption), color = C.secondary) }
            if (e.fields.isNotEmpty()) {
                Box(Modifier.fillMaxWidth().padding(vertical = 2.dp).height(1.dp).background(C.line))
                for (f in e.fields) FieldRow(f)
            }
            for (l in e.links) Text("→ ${l.to}${l.label?.takeIf { it.isNotBlank() }?.let { "  ($it)" } ?: ""}", style = fs(Fs.caption), color = C.dim)
        }
    }
}

@Composable
private fun Files(d: Diagram) {
    val groups = remember(d) { LAYERS.mapNotNull { l -> d.files.filter { (if (it.layer in LAYERS) it.layer else "logic") == l }.takeIf { it.isNotEmpty() }?.let { l to it } } }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for ((layer, files) in groups) {
            val hue = tone(LAYER_HUE[layer] ?: "#94a3b8")
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.size(7.dp).background(hue, CircleShape))
                    Text(LAYER_LABEL[layer] ?: layer, style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = hue)
                }
                for (f in files) Boxed(f.mark) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Box(Modifier.weight(1f, fill = false)) { Name(short(f.path), f.mark, mono = true) }
                        MarkChip(f.mark)
                    }
                    if (f.path.contains('/')) Text(f.path.substringBeforeLast('/') + "/", style = fsMono(Fs.caption2), color = C.dim)
                    f.role?.takeIf { it.isNotBlank() }?.let { Text(it, style = fs(Fs.caption), color = C.secondary) }
                }
            }
        }
        if (d.links.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text("WHAT USES WHAT", style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold, letterSpacing = 0.5.sp), color = C.dim)
            for (l in d.links) Column {
                Text("${short(l.from)} → ${short(l.to)}", style = fsMono(Fs.caption2), color = C.text)
                l.label?.takeIf { it.isNotBlank() }?.let { Text(it, style = fs(Fs.caption), color = C.dim, modifier = Modifier.padding(start = 12.dp)) }
            }
        }
    }
}

@Composable
private fun methodHue(m: String): Color = when (m.uppercase()) {
    "GET", "HEAD", "OPTIONS" -> C.accent
    "POST" -> C.add
    "PUT", "PATCH" -> C.amber
    "DELETE" -> C.del
    else -> C.dim
}

@Composable
private fun statusHue(s: Int): Color = when (s) {
    in 200..399 -> C.add
    in 400..499 -> C.amber
    else -> C.del
}

@Composable
private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(title.uppercase(), style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold, letterSpacing = 0.5.sp), color = C.dim)
        content()
    }
}

@Composable
private fun Request(d: Diagram) {
    val r = d.request ?: return
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val hue = methodHue(r.method)
                Text(r.method.uppercase(), style = fsMono(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = hue, modifier = Modifier.background(hue.copy(alpha = 0.13f), RoundedCornerShape(5.dp)).padding(horizontal = 6.dp, vertical = 2.dp))
                SelectionContainer { Text(r.path, style = fsMono(Fs.footnote), color = C.text) }
            }
            Where(r.file, r.symbol)
        }
        r.auth?.takeIf { it.isNotBlank() }?.let { a ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.Top) {
                Icon(sym("lock.fill"), null, Modifier.size(12.dp).padding(top = 2.dp), tint = C.dim)
                Text(a, style = fs(Fs.caption), color = C.secondary)
            }
        }
        for ((side, title) in listOf("request" to "Request headers", "response" to "Response headers")) {
            val hs = r.headers.filter { it.side == side }
            if (hs.isNotEmpty()) Section(title) {
                for (h in hs) Column {
                    Text(h.name + (h.value?.takeIf { it.isNotBlank() }?.let { ": $it" } ?: ""), style = fsMono(Fs.caption2), color = C.text)
                    h.why?.takeIf { it.isNotBlank() }?.let { Text(it, style = fs(Fs.caption), color = C.secondary) }
                }
            }
        }
        if (r.body.isNotEmpty()) Section("Body") { for (f in r.body) FieldRow(f) }
        if (r.responses.isNotEmpty()) Section("Responses") {
            for (x in r.responses) Column {
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(x.status.toString(), style = fsMono(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = statusHue(x.status), modifier = Modifier.width(30.dp))
                    Text(x.`when`, style = fs(Fs.caption), color = C.text, modifier = Modifier.weight(1f))
                }
                x.shape?.takeIf { it.isNotBlank() }?.let { Text(it, style = fsMono(Fs.caption2), color = C.dim, modifier = Modifier.padding(start = 38.dp)) }
            }
        }
    }
}

@Composable
private fun Sequence(d: Diagram) {
    val hue = remember(d.actors) { d.actors.withIndex().associate { (i, a) -> a to ACTOR_HUES[i % ACTOR_HUES.size] } }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for (a in d.actors) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Box(Modifier.size(7.dp).background(tone(hue[a] ?: "#94a3b8"), CircleShape))
                Text(a, style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.text)
            }
        }
        d.messages.forEachIndexed { i, m ->
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("${i + 1}", style = fsMono(Fs.caption2), color = C.tertiary, modifier = Modifier.width(16.dp).padding(top = 1.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(m.from, style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = tone(hue[m.from] ?: "#94a3b8"))
                        Icon(sym("arrow.right"), null, Modifier.size(11.dp), tint = C.dim)
                        Text(m.to, style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = tone(hue[m.to] ?: "#94a3b8"))
                    }
                    Text(m.label, style = fs(Fs.footnote), color = C.text)
                    m.note?.takeIf { it.isNotBlank() }?.let { Text(it, style = fs(Fs.caption), color = C.secondary) }
                }
            }
        }
    }
}
