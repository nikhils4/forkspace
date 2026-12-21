package com.nikhils4.forkspace.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.nikhils4.forkspace.*
import kotlinx.coroutines.launch
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// What an agent changed: a list of files you can read at a glance, then one file at a time with
// line numbers, wrapped to the screen. Code comes from the Mac only when you open this.

data class DiffLine(
    /** ' ' context, '+' added, '-' removed, '@' a hunk header. */
    val kind: Char,
    val text: String,
    val old: Int? = null,
    val new: Int? = null,
)

data class DiffFile(
    val path: String,
    val oldPath: String? = null,
    /** added, deleted, renamed or modified */
    val status: String = "modified",
    val binary: Boolean = false,
    val lines: List<DiffLine> = emptyList(),
    val add: Int = 0,
    val del: Int = 0,
    /** Only its start came to the phone; the counts are the whole file's. */
    val cut: Boolean = false,
) {
    val id: String get() = path
    val name: String get() = path.substringAfterLast('/')
    val folder: String get() { val i = path.lastIndexOf('/'); return if (i <= 0) "" else path.substring(0, i) + "/" }
}

/** One load of a diff: every file in it, so a file page can step to the next one. */
data class DiffSet(
    val files: List<DiffFile>,
    /** Whose change this is, and which step (none: everything it changed). */
    val agent: String = "",
    val step: String? = null,
) {
    companion object {
        /** A DiffFile while it's being read. */
        private class F(val path: String, val oldPath: String?, var status: String) {
            var binary = false
            val lines = mutableListOf<DiffLine>()
            var add = 0
            var del = 0
        }

        fun parse(text: String): List<DiffFile> {
            val out = mutableListOf<F>()
            var old = 0
            var new = 0
            for (raw in text.split("\n")) {
                if (raw.startsWith("diff --git ")) {
                    val rest = raw.substring(11)
                    val parts = rest.split(" b/")
                    val b = if (parts.size > 1) parts.drop(1).joinToString(" b/") else rest
                    val a = parts.first().let { if (it.startsWith("a/")) it.substring(2) else it }
                    out.add(F(b, if (a != b) a else null, if (a != b) "renamed" else "modified"))
                    continue
                }
                if (out.isEmpty()) continue
                val f = out.last()
                if (raw.startsWith("new file mode")) { f.status = "added"; continue }
                if (raw.startsWith("deleted file mode")) { f.status = "deleted"; continue }
                if (raw.startsWith("Binary files")) { f.binary = true; continue }
                if (raw.startsWith("index ") || raw.startsWith("--- ") || raw.startsWith("+++ ") || raw.startsWith("similarity") || raw.startsWith("rename ") || raw.startsWith("old mode") || raw.startsWith("new mode")) continue
                if (raw.startsWith("@@")) {
                    // @@ -12,7 +12,9 @@ func name
                    val nums = raw.split(" ").filter { it.isNotEmpty() }
                    if (nums.size >= 3) {
                        old = nums[1].drop(1).split(",").first().toIntOrNull() ?: 0
                        new = nums[2].drop(1).split(",").first().toIntOrNull() ?: 0
                    }
                    val ctx = raw.split("@@").drop(2).joinToString("@@").trim { it == ' ' || it == '\t' }
                    f.lines.add(DiffLine('@', ctx, old, new))
                    continue
                }
                if (raw.startsWith("\\")) continue
                if (raw.startsWith("+")) {
                    f.lines.add(DiffLine('+', raw.substring(1), new = new)); new += 1; f.add += 1
                } else if (raw.startsWith("-")) {
                    f.lines.add(DiffLine('-', raw.substring(1), old = old)); old += 1; f.del += 1
                } else if (!(raw.isEmpty() && f.lines.isEmpty())) {
                    f.lines.add(DiffLine(' ', if (raw.isEmpty()) "" else raw.substring(1), old, new)); old += 1; new += 1
                }
            }
            // A trailing empty context line is only the end of the text.
            for (f in out) { val l = f.lines.lastOrNull(); if (l != null && l.kind == ' ' && l.text == "") f.lines.removeAt(f.lines.size - 1) }
            return out.map { DiffFile(it.path, it.oldPath, it.status, it.binary, it.lines.toList(), it.add, it.del) }
        }
    }
}

/** Digits that line up, like the iPhone's .monospacedDigit(). */
private val tnum = "tnum"

@Composable
fun ChangesPage(agent: String, step: String?) {
    val link = LocalLink.current
    val router = LocalRouter.current
    var step by remember { mutableStateOf(step) }
    var files by remember { mutableStateOf<List<DiffFile>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    /** Files the Mac left off the list (only with thousands of them). */
    var unlisted by remember { mutableIntStateOf(0) }
    var explaining by remember { mutableStateOf<ExplainTarget?>(null) }
    var touring by remember { mutableStateOf<TourTarget?>(null) }
    var loads by remember { mutableIntStateOf(0) }

    val detail = link.detail?.takeIf { it.agent.id == agent }
    val steps = (detail?.steps ?: emptyList()).filter { it.diff != null }

    fun load() {
        if (!link.showCode) { files = null; return }
        files = null
        error = null
        val s = step
        link.changes(agent, s) { r ->
            r.onSuccess { d ->
                val cut = d.cutFiles.orEmpty().associateBy { it.path }
                unlisted = d.moreFiles ?: 0
                val f = DiffSet.parse(d.diff).map { f -> cut[f.path]?.let { c -> f.copy(add = c.add, del = c.del, cut = true) } ?: f }
                files = f
                if (BuildConfig.DEBUG) {
                    val n = DebugArgs.arg("-openfile")?.toIntOrNull()
                    if (n != null && n < f.size) router.open(Route.File(DiffSet(f, agent, s), n))
                }
            }.onFailure { error = it.message ?: "Couldn't load the changes." }
        }
    }
    LaunchedEffect(step, loads) { load() }

    Column(Modifier.fillMaxSize().background(C.page)) {
        PageBar(if (step == null) "Changes" else "This step", actions = {
            if (steps.size > 1) {
                // The scope: everything it changed, or one step.
                val items = listOf(MenuItem("Everything it changed", if (step == null) "checkmark" else null) { step = null }) +
                    steps.mapIndexed { i, s ->
                        MenuItem("${i + 1}. ${s.prompt.ifEmpty { if (s.role == "fix") "Team fix" else "Team build" }}", if (step == s.id) "checkmark" else null) { step = s.id }
                    }
                Menu(items) { open -> RoundIcon("line.3.horizontal.decrease.circle", if (step == null) "All" else "Step", open) }
            }
        })
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            if (!link.showCode) {
                Row(Modifier.card(14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Icon(sym("lock.fill"), null, Modifier.size(15.dp).padding(top = 1.dp), tint = C.dim)
                    Text("Code stays on ${Machine.your}. Turn on Show code on your phone in Forkspace on the ${Machine.noun}, under Settings, Phone.", style = fs(Fs.footnote), color = C.dim)
                }
            }
            Summary(files, unlisted, step, steps)
            val f = files
            if (f != null && f.isNotEmpty() && link.canTour) {
                PageButton(
                    "Walk me through it", { touring = TourTarget(agent, step) }, Modifier.fillMaxWidth(), prominent = true, capsule = true, icon = "graduationcap",
                    style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold),
                )
            }
            if (f != null && f.isNotEmpty()) {
                Bordered(Modifier.fillMaxWidth(), onClick = { explaining = ExplainTarget("changes", step = step) }) {
                    Icon(sym("text.bubble"), null, Modifier.size(16.dp), tint = C.accent)
                    Text("Explain this change", style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.accent)
                }
            }
            val err = error
            if (err != null) {
                EmptyNote("exclamationmark.triangle", "Couldn't load", err)
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    Bordered(onClick = { loads++ }) {
                        Icon(sym("arrow.clockwise"), null, Modifier.size(16.dp), tint = C.accent)
                        Text("Try again", style = fs(Fs.body), color = C.accent)
                    }
                }
            } else if (f != null) {
                if (f.isEmpty()) EmptyNote("doc", "No changes", if (step == null) "Nothing changed yet." else "This step changed nothing.")
                else {
                    FileList(f) { i -> router.open(Route.File(DiffSet(f, agent, step), i)) }
                    val cut = f.count { it.cut }
                    if (cut > 0 || unlisted > 0) Text(
                        listOfNotNull(
                            if (cut > 0) "$cut big file${if (cut == 1) " shows" else "s show"} only the start here." else null,
                            if (unlisted > 0) "$unlisted more files aren't listed." else null,
                        ).joinToString(" ") + " See the rest on ${Machine.your}.",
                        style = fs(Fs.footnote), color = C.dim,
                    )
                }
            } else if (link.showCode) {
                Box(Modifier.fillMaxWidth().padding(top = 40.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(22.dp), color = C.dim, strokeWidth = 2.dp) }
            }
        }
        RemarksBar(agent)
    }
    explaining?.let { ExplainSheet(agent, it) { explaining = null } }
    touring?.let { TourSheet(it) { touring = null } }
}

/** The totals and a bar of added against removed. */
@Composable
private fun Summary(files: List<DiffFile>?, unlisted: Int, step: String?, steps: List<Step>) {
    val add = files?.sumOf { it.add } ?: 0
    val del = files?.sumOf { it.del } ?: 0
    val n = (files?.size ?: 0) + unlisted
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        val st = step?.let { s -> steps.firstOrNull { it.id == s } }
        if (st != null) Text(st.prompt.ifEmpty { "Team step" }, style = fs(Fs.footnote), color = C.dim, maxLines = 2, overflow = TextOverflow.Ellipsis)
        val num = fs(Fs.callout).copy(fontWeight = FontWeight.SemiBold, fontFeatureSettings = tnum)
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(if (files == null) " " else "$n file${if (n == 1) "" else "s"}", style = fs(Fs.title2).copy(fontWeight = FontWeight.SemiBold), color = C.text, modifier = Modifier.alignByBaseline())
            Spacer(Modifier.weight(1f))
            if (files != null) {
                Text("+${add.grouped()}", style = num, color = C.add, modifier = Modifier.alignByBaseline())
                Text("−${del.grouped()}", style = num, color = C.del, modifier = Modifier.alignByBaseline())
            }
        }
        if (add + del > 0) {
            BoxWithConstraints(Modifier.fillMaxWidth().height(5.dp)) {
                val w = max(4f, (maxWidth.value * add / (add + del)))
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    Box(Modifier.width(w.dp).fillMaxHeight().background(C.add, CircleShape))
                    Box(Modifier.weight(1f).fillMaxHeight().background(C.del, CircleShape))
                }
            }
        }
    }
}

@Composable
private fun FileList(files: List<DiffFile>, open: (Int) -> Unit) {
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.panel).border(1.dp, C.line, RoundedCornerShape(14.dp))) {
        files.forEachIndexed { i, f ->
            if (i > 0) Box(Modifier.padding(start = 46.dp).fillMaxWidth().height(1.dp).background(C.line))
            Box(Modifier.clickable { open(i) }) { FileRow(f) }
        }
    }
}

/** The iPhone's .bordered capsule button: the accent, softly filled. */
@Composable
private fun Bordered(modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit, content: @Composable RowScope.() -> Unit) {
    Row(
        modifier.clip(CircleShape).background(C.accent.copy(alpha = 0.14f)).clickable(enabled = enabled, onClick = onClick).padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), content = content,
    )
}

@Composable
fun FileRow(file: DiffFile) {
    val icon = when (file.status) {
        "added" -> "plus.square.fill"
        "deleted" -> "minus.square.fill"
        "renamed" -> "arrow.right.square.fill"
        else -> "doc.text"
    }
    val color = when (file.status) {
        "added" -> C.add
        "deleted" -> C.del
        "renamed" -> C.accent
        else -> C.dim
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.width(22.dp), contentAlignment = Alignment.Center) { Icon(sym(icon), null, Modifier.size(17.dp), tint = color) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(file.name, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (file.folder.isNotEmpty() || file.status != "modified") {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (file.status != "modified") Text(file.status.replaceFirstChar { it.uppercase() }, style = fs(Fs.caption), color = color, maxLines = 1)
                    Text(file.folder, style = fs(Fs.caption), color = C.dim, maxLines = 1, overflow = TextOverflow.StartEllipsis)
                }
            }
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            val st = fs(Fs.caption).copy(fontWeight = FontWeight.Medium, fontFeatureSettings = tnum)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (file.add > 0) Text("+${file.add}", style = st, color = C.add)
                if (file.del > 0) Text("−${file.del}", style = st, color = C.del)
                if (file.binary) Text("binary", style = st, color = C.dim)
            }
            Blocks(file.add, file.del)
        }
        Icon(sym("chevron.right"), null, Modifier.size(14.dp), tint = C.dim.copy(alpha = 0.6f))
    }
}

/** Five little blocks, like GitHub's: how much of the change was added and how much removed. */
@Composable
fun Blocks(add: Int, del: Int) {
    val total = max(1, add + del)
    val g = if (add + del == 0) 0 else max(if (add > 0) 1 else 0, (add.toDouble() / total * 5).roundToInt())
    val r = if (add + del == 0) 0 else min(5 - g, max(if (del > 0) 1 else 0, (del.toDouble() / total * 5).roundToInt()))
    Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        for (i in 0 until 5) {
            Box(Modifier.size(7.dp).background(if (i < g) C.add else if (i < g + r) C.del else C.raised, RoundedCornerShape(1.5.dp)))
        }
    }
}

/** The comments under one diff line (Remarks.swift's `on`; the shared Remarks object doesn't have it). */
private fun remarksOn(agent: String, file: String, line: Int?, removed: Boolean, kind: Char): List<Remark> {
    if (kind == '@' || line == null) return emptyList()
    return Remarks.list(agent).filter { it.file == file && it.line == line && it.removed == removed }
}

/** One file's changes, line by line, with old and new line numbers. */
@Composable
fun FileDiffPage(diff: DiffSet, index: Int) {
    var index by remember { mutableIntStateOf(index) }
    var wrap by remember { mutableStateOf(Prefs.bool("diff.wrap", true)) }
    var explaining by remember { mutableStateOf<ExplainTarget?>(null) }
    /** The line you're writing a comment on, or the whole file (line null). */
    var commenting by remember { mutableStateOf<Remark?>(null) }
    var remark by remember { mutableStateOf("") }
    val list = rememberLazyListState()
    val across = rememberScrollState()
    val scope = rememberCoroutineScope()

    val file = diff.files[index]
    fun setWrap(v: Boolean) { wrap = v; Prefs.setBool("diff.wrap", v) }
    fun go(d: Int) {
        index += d
        scope.launch { list.scrollToItem(0); across.scrollTo(0) }
    }

    Column(Modifier.fillMaxSize().background(C.page)) {
        PageBar(file.name, titleContent = {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(file.name, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val st = fs(Fs.caption2).copy(fontFeatureSettings = tnum)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("+${file.add}", style = st, color = C.add)
                    Text("−${file.del}", style = st, color = C.del)
                    if (diff.files.size > 1) Text("· ${index + 1} of ${diff.files.size}", style = st, color = C.dim)
                }
            }
        }, actions = {
            val items = buildList {
                if (diff.agent.isNotEmpty()) {
                    add(MenuItem("Explain this file", "text.bubble") { explaining = ExplainTarget("file", file = file.path, step = diff.step) })
                    add(MenuItem("Comment on the file", "text.bubble.fill") { remark = ""; commenting = Remark(file = file.path, line = null, code = null, text = "") })
                }
                add(MenuItem(if (wrap) "Don't wrap lines" else "Wrap lines", if (wrap) "arrow.left.and.right.text.vertical" else "text.alignleft") { setWrap(!wrap) })
            }
            Menu(items) { open -> RoundIcon("ellipsis", "File actions", open) }
        })

        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val view = maxWidth
            val measurer = rememberTextMeasurer()
            val density = LocalDensity.current
            val code = fsMono(Fs.caption)
            val small = fsMono(Fs.caption2)
            val width = max(2, (file.lines.maxOfOrNull { max(it.old ?: 0, it.new ?: 0) } ?: 0).toString().length)
            fun num(n: Int?): String { val s = n?.toString() ?: ""; return " ".repeat(max(0, width - s.length)) + s }
            // Unwrapped, every row is as wide as the longest line, and the page scrolls sideways as one.
            val wide = remember(file, wrap, code, small, view) {
                if (wrap) view else {
                    val longest = file.lines.filter { it.kind != '@' }.maxByOrNull { it.text.length }?.text ?: ""
                    val px = measurer.measure(longest, code, softWrap = false).size.width + measurer.measure(num(0) + " " + num(0), small, softWrap = false).size.width
                    max(view.value, with(density) { px.toDp().value } + 8 + 18 + 12 + 4).dp
                }
            }
            /** Keeps a piece at the screen's width and still when the lines scroll sideways. */
            val pinned = if (wrap) Modifier.fillMaxWidth() else Modifier.width(view).offset { IntOffset(across.value, 0) }

            val body: LazyListScope.() -> Unit = {
                if (file.binary) item { Box(pinned) { EmptyNote("doc.zipper", "Binary file", "It can't be shown as text.") } }
                else if (file.lines.isEmpty()) item { Box(pinned) { EmptyNote("doc", if (file.cut) "Too big for the phone" else if (file.status == "renamed") "Only renamed" else "No line changes", if (file.cut) "See it on ${Machine.your}." else null) } }
                else {
                    item { Spacer(Modifier.height(8.dp)) }
                    if (file.folder.isNotEmpty() || file.oldPath != null) item {
                        Text(file.oldPath?.let { "$it → ${file.path}" } ?: file.path, style = fsMono(Fs.caption2), color = C.dim, modifier = Modifier.padding(start = 14.dp, end = 14.dp, bottom = 8.dp))
                    }
                    if (diff.agent.isNotEmpty()) item {
                        Text("Tap a line to comment on it.", style = fs(Fs.caption2), color = C.dim, modifier = Modifier.padding(start = 14.dp, end = 14.dp, bottom = 6.dp))
                    }
                    itemsIndexed(file.lines, key = { i, _ -> "$index:$i" }) { _, l ->
                        Column {
                            Box(Modifier.clickable(enabled = diff.agent.isNotEmpty() && l.kind != '@') {
                                remark = ""
                                commenting = Remark(file = file.path, line = if (l.kind == '-') l.old else l.new, removed = l.kind == '-', code = l.text, text = "")
                            }) { DiffRow(l, wrap, num(if (l.kind == '+') null else l.old) + " " + num(if (l.kind == '-') null else l.new)) }
                            for (r in remarksOn(diff.agent, file.path, if (l.kind == '-') l.old else l.new, l.kind == '-', l.kind)) {
                                Box(pinned.padding(horizontal = 12.dp, vertical = 4.dp)) { RemarkCard(r) { Remarks.remove(diff.agent, r.id) } }
                            }
                        }
                    }
                    item {
                        Column {
                            for (r in Remarks.list(diff.agent).filter { it.file == file.path && it.line == null }) {
                                Box(pinned.padding(horizontal = 12.dp, vertical = 4.dp)) { RemarkCard(r) { Remarks.remove(diff.agent, r.id) } }
                            }
                        }
                    }
                    item { Spacer(Modifier.height(8.dp)) }
                    if (file.cut) item { Box(pinned.padding(vertical = 8.dp)) { QuietLine("Only the start of this file. See the rest on ${Machine.your}.") } }
                }
                if (diff.files.size > 1) item { Box(pinned) { Pager(diff, index, ::go) } }
            }

            if (wrap) LazyColumn(Modifier.fillMaxSize(), state = list, content = body)
            else Box(Modifier.fillMaxSize().horizontalScroll(across)) {
                LazyColumn(Modifier.width(wide).fillMaxHeight(), state = list, content = body)
            }
        }
        if (diff.agent.isNotEmpty()) RemarksBar(diff.agent)
    }

    explaining?.let { ExplainSheet(diff.agent, it) { explaining = null } }
    val c = commenting
    val typed = remark
    Confirm(
        show = c != null,
        title = c?.line?.let { "Line $it" } ?: "This file",
        message = "Comments wait here. Send them to the agent together when you're done.",
        buttons = listOf(DialogButton("Add") {
            if (c != null && typed.isNotBlank()) Remarks.add(diff.agent, c.copy(text = typed.trim()))
        }),
        onDismiss = { commenting = null },
        extra = {
            OutlinedTextField(
                value = remark, onValueChange = { remark = it },
                placeholder = { Text("What should change?", style = fs(Fs.body), color = C.dim) },
                textStyle = fs(Fs.body).copy(color = C.text), maxLines = 6, modifier = Modifier.fillMaxWidth(),
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = C.accent, unfocusedBorderColor = C.line, cursorColor = C.accent),
            )
        },
    )
}

@Composable
private fun DiffRow(l: DiffLine, wrap: Boolean, nums: String) {
    if (l.kind == '@') {
        Row(
            Modifier.padding(vertical = 4.dp).fillMaxWidth().background(C.raised.copy(alpha = 0.7f)).padding(horizontal = 14.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(sym("ellipsis"), null, Modifier.size(12.dp), tint = C.dim)
            Text(l.text.ifEmpty { "Line ${l.new ?: 0}" }, style = fsMono(Fs.caption2), color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    } else {
        val tint: Color? = if (l.kind == '+') C.add else if (l.kind == '-') C.del else null
        val code = fsMono(Fs.caption)
        Row(
            Modifier.fillMaxWidth()
                .background(tint?.copy(alpha = 0.13f) ?: Color.Transparent)
                .drawBehind { if (tint != null) drawRect(tint, size = Size(3.dp.toPx(), size.height)) }
                .padding(vertical = 1.5.dp),
        ) {
            Text(nums, style = fsMono(Fs.caption2), color = C.dim.copy(alpha = 0.7f), softWrap = false, modifier = Modifier.padding(start = 8.dp).alignByBaseline())
            Text(
                if (l.kind == ' ') " " else l.kind.toString(), style = fsMono(Fs.caption).copy(fontWeight = FontWeight.Bold), color = tint ?: C.dim,
                modifier = Modifier.width(18.dp).alignByBaseline(), textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
            Text(
                l.text.ifEmpty { " " }, style = code.copy(lineHeight = (code.fontSize.value * 1.25f + 2).sp), color = C.text, softWrap = wrap,
                modifier = (if (wrap) Modifier.weight(1f) else Modifier).padding(end = 12.dp).alignByBaseline(),
            )
        }
    }
}

@Composable
private fun Pager(diff: DiffSet, index: Int, go: (Int) -> Unit) {
    val st = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold)
    Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (index > 0) {
            Bordered(Modifier.weight(1f).heightIn(min = 40.dp), onClick = { go(-1) }) {
                Icon(sym("chevron.left"), null, Modifier.size(18.dp), tint = C.accent)
                Text(diff.files[index - 1].name, style = st, color = C.accent, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            }
        }
        if (index < diff.files.size - 1) {
            Bordered(Modifier.weight(1f).heightIn(min = 40.dp), onClick = { go(1) }) {
                Text(diff.files[index + 1].name, style = st, color = C.accent, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f), textAlign = androidx.compose.ui.text.style.TextAlign.End)
                Icon(sym("chevron.right"), null, Modifier.size(18.dp), tint = C.accent)
            }
        }
    }
}
