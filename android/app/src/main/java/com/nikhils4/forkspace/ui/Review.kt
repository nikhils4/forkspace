package com.nikhils4.forkspace.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.Item
import com.nikhils4.forkspace.ReviewTrail
import com.nikhils4.forkspace.StepReview
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow

// Port of Review.swift. Commands in the open, the review in the open, and a plan to approve
// (Forkspace 0.209), the desktop's way: each command says what it's for, then the command, then its
// output as it runs with a clock. Under a step, what Forkspace's review made of the change, live while it reads.

/** The step these rows sit in is still at work. */
val LocalStepRunning = compositionLocalOf { false }

/** A running command's newest output, from the Mac. Kept apart from the page: it changes every second. */
object LiveOut {
    data class Out(val tail: String, val since: Long)
    val outs = mutableStateMapOf<String, Out>()

    fun set(tool: String, tail: String?) {
        if (tail == null) { outs.remove(tool); return }
        outs[tool] = Out(tail, outs[tool]?.since ?: System.currentTimeMillis())
    }
}

object OutText {
    private val ansi = Regex("\u001b\\[[0-9;?]*[ -/]*[@-~]")
    /** Colour codes out, carriage returns as new lines. */
    fun plain(s: String): String = s.replace(ansi, "").replace("\r\n", "\n").replace("\r", "\n")
    fun lines(s: String): List<String> = s.split("\n").filter { it.isNotBlank() }
}

/** A clock that ticks every second while it's on screen. */
@Composable
private fun nowMs(): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    return now
}

/**
 * A shell command, in the open: what it's for in plain words, the command, and its output. While it
 * runs, its newest lines stream in with a clock; once it ends, its last 3 lines stay and a tap shows
 * it all. A command that failed opens by itself.
 */
@Composable
fun CmdRow(item: Item, live: Boolean = true) {
    val link = LocalLink.current
    val stepAt = LocalRunSince.current
    var open by remember { mutableStateOf<Boolean?>(null) }

    val state = if (item.open == true) (if (live) "run" else "stop") else if (item.err == true) "err" else "ok"
    val review = (item.name ?: "").endsWith("review_changes")
    val out = LiveOut.outs[item.id ?: ""]
    val result = (item.out ?: "").trim()
    val all = OutText.lines(OutText.plain(result))
    val last = all.takeLast(3)
    val opened = open ?: (item.err == true)
    val title = if (review) {
        val w = item.where?.let { " in $it" } ?: ""
        (if (state == "run") "Reviewing the branch" else "Reviewed the branch") + w
    } else item.desc?.takeIf { it.isNotEmpty() } ?: "Ran a command"
    val outBox = Modifier.fillMaxWidth().background(C.raised.copy(alpha = 0.6f), RoundedCornerShape(8.dp))

    Column(
        Modifier.fillMaxWidth().animateContentSize()
            .background(C.panel, RoundedCornerShape(12.dp)).border(1.dp, C.line, RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.width(18.dp), contentAlignment = Alignment.Center) {
                if (state == "run") Spinner(12.dp)
                else Icon(sym(if (review) "shield.lefthalf.filled" else "terminal"), null, Modifier.size(13.dp), tint = if (state == "err") C.del else C.dim)
            }
            Text(title, style = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (state == "run") {
                val now = nowMs()
                val from = out?.since?.toDouble() ?: stepAt
                Text(Fmt.dur(maxOf(0.0, now - from)) ?: "0s", style = fs(Fs.caption).copy(fontFeatureSettings = "tnum"), color = C.dim)
            } else if (state == "stop") {
                Text("stopped", style = fs(Fs.caption), color = C.dim)
            }
            val c = item.cmd ?: item.what
            if (!review && state != "run" && !c.isNullOrEmpty() && !c.endsWith("\n…")) RunButton(Shell.clean(c))
        }
        if (review) {
            item.focus?.let { f -> Text("Looking hardest at: $f", style = fs(Fs.caption), color = C.dim, modifier = Modifier.padding(start = 26.dp)) }
        } else item.what?.takeIf { it.isNotEmpty() }?.let { c ->
            SelectionContainer(Modifier.padding(start = 26.dp)) {
                Text(c, style = fsMono(Fs.caption), color = C.dim, maxLines = if (opened) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis)
            }
        }
        val tail = out?.tail
        if (state == "run" && !tail.isNullOrEmpty()) LiveTail(tail, Modifier.padding(start = 26.dp))
        if (item.open != true && (link.showCode || review)) {
            if (opened && result.isNotEmpty()) {
                Text(
                    OutText.plain(result), style = fsMono(Fs.caption2), color = if (item.err == true) C.del else C.text,
                    modifier = Modifier.padding(start = 26.dp).then(outBox).clickable { open = false }.padding(8.dp),
                )
            } else if (last.isNotEmpty()) {
                Column(
                    Modifier.padding(start = 26.dp).then(outBox).clickable { open = true }.padding(8.dp)
                        .semantics { contentDescription = "Shows all the output" },
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    if (all.size > last.size || result.startsWith("…")) {
                        val n = all.size - last.size
                        Text(if (result.startsWith("…")) "More lines above" else "$n more line${if (n == 1) "" else "s"} above", style = fs(Fs.caption2), color = C.dim)
                    }
                    Text(last.joinToString("\n"), style = fsMono(Fs.caption2), color = if (item.err == true) C.del else C.text, maxLines = 6, overflow = TextOverflow.Ellipsis)
                }
            } else if (!review && item.out != null) {
                Text("No output", style = fs(Fs.caption), color = C.dim, modifier = Modifier.padding(start = 26.dp))
            }
        }
    }
}

/** The newest lines of a running command, following the end. */
@Composable
fun LiveTail(text: String, modifier: Modifier = Modifier) {
    val shown = OutText.plain(text).split("\n").takeLast(12).joinToString("\n")
    Text(
        shown, style = fsMono(Fs.caption2), color = C.text,
        modifier = modifier.fillMaxWidth().background(C.raised.copy(alpha = 0.6f), RoundedCornerShape(8.dp)).padding(8.dp)
            .semantics { contentDescription = "Output so far: $shown" },
    )
}

/** Under a finished plan: build it now, or say what to change (the next step plans again). */
@Composable
fun PlanActs(agent: String) {
    val link = LocalLink.current
    var busy by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().background(C.accent.copy(alpha = 0.08f), RoundedCornerShape(12.dp))
            .border(1.dp, C.accent.copy(alpha = 0.25f), RoundedCornerShape(12.dp)).padding(10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(sym("list.bullet.clipboard"), null, Modifier.size(14.dp), tint = C.dim)
        Text("Plan ready", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.dim)
        Spacer(Modifier.weight(1f))
        Text(
            "Change plan", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.text,
            modifier = Modifier.background(C.raised, CircleShape).clickable { PlanChange.flow.tryEmit(agent) }
                .semantics { contentDescription = "Change plan. Say what to change. It plans again and changes nothing" }
                .padding(horizontal = 12.dp, vertical = 7.dp),
        )
        Text(
            "Build it", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.page,
            modifier = Modifier.background(if (busy) C.accent.copy(alpha = 0.5f) else C.accent, CircleShape)
                .clickable(enabled = !busy) { busy = true; link.build(agent) }
                .semantics { contentDescription = "Build it. Builds this plan now, in this chat. It can change files" }
                .padding(horizontal = 14.dp, vertical = 7.dp),
        )
    }
}

/** Change plan: the reply box turns Plan on and takes the keyboard. */
object PlanChange {
    val flow = MutableSharedFlow<String>(extraBufferCapacity = 1)
}

/**
 * Under a step: what Forkspace's adversarial review made of the change. It runs by itself after a step
 * that changes code; what it must fix goes back to the agent. Same words as the desktop's review line.
 */
@Composable
fun ReviewLine(agent: String, rv: StepReview) {
    val link = LocalLink.current
    var open by remember { mutableStateOf(false) }
    var how by remember { mutableStateOf(false) }

    val found = rv.found ?: emptyList()
    val minor = rv.minor ?: emptyList()
    // Newer steps came after this one: what it asked for is history now, not a to-do.
    val stage = if (rv.later == true && (rv.stage == "found" || rv.stage == "failed")) "past" else rv.stage
    val things = if (found.size == 1) "one thing" else "${found.size} things"
    val tint = when (stage) { "found" -> C.amber; "failed" -> C.del; "clean", "settled" -> C.add; else -> C.dim }

    Column(
        Modifier.fillMaxWidth().animateContentSize().background(tint.copy(alpha = 0.07f), RoundedCornerShape(12.dp))
            .border(1.dp, tint.copy(alpha = 0.22f), RoundedCornerShape(12.dp)).padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(
                sym(if (stage == "clean" || stage == "settled") "checkmark" else if (stage == "checking") "magnifyingglass" else "shield.lefthalf.filled"),
                null, Modifier.padding(top = 2.dp).size(12.dp), tint = tint,
            )
            val words = when (stage) {
                "past" -> if (found.isEmpty()) "Reviewed. Later steps came after it." else "The review found $things here. Later steps came after it."
                "settled" -> "The agent checked what the review found and changed nothing. Its reply says why."
                "checking" -> {
                    val now = nowMs()
                    "Reviewing the change for what it missed… (${Fmt.dur(maxOf(0.0, now - (rv.at ?: now.toDouble()))) ?: "0s"})"
                }
                "clean" -> "Reviewed: nothing to fix${if (minor.isEmpty()) "" else ", ${minor.size} minor"}"
                "fixing" -> "The review found $things. Sent back to fix${if ((rv.rounds ?: 0) > 0) " (round ${(rv.rounds ?: 0) + 1} of 3)" else ""}"
                "found" -> null
                "skipped" -> rv.note ?: "Review skipped"
                else -> rv.note ?: "The review couldn’t finish."
            }
            if (words != null) Text(words, style = fs(Fs.footnote), color = C.text, modifier = Modifier.weight(1f))
            else Text(
                androidx.compose.ui.text.buildAnnotatedString {
                    pushStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.Bold)); append("The review found $things to fix."); pop()
                    rv.note?.let { append(" $it") }
                },
                style = fs(Fs.footnote), color = C.text, modifier = Modifier.weight(1f),
            )
        }
        // What you can do here.
        val list = (stage == "clean" || stage == "fixing" || stage == "settled" || stage == "past") && (found.isNotEmpty() || minor.isNotEmpty())
        val hasHow = stage != "checking" && (rv.trail?.lookCount ?: 0) > 0
        val live = link.detail?.agent?.live != false
        if (stage == "checking" || list || hasHow || (live && (stage == "found" || stage == "failed" || stage == "skipped"))) {
            Row(Modifier.padding(start = 19.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                if (stage == "checking" && live) LinkButton("Skip", "Stops this review. The agent's work stays as it is") { link.review(agent, "skip") }
                if (list) LinkButton(if (open) "Hide" else "What it found") { open = !open }
                if (hasHow) LinkButton(if (how) "Hide" else "How it reviewed") { how = !how }
                if (live && stage == "found" && found.isNotEmpty()) {
                    Text(
                        "Fix these", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.page,
                        modifier = Modifier.background(C.accent, CircleShape).clickable { link.review(agent, "fix") }.padding(horizontal = 12.dp, vertical = 5.dp),
                    )
                }
                if (live && (stage == "failed" || stage == "skipped" || stage == "found")) LinkButton("Review again") { link.review(agent, "again") }
            }
        }
        val t = rv.trail
        if (stage == "checking" && t != null) TrailView(t, live = true)
        if (stage != "checking" && how && t != null) TrailView(t, live = false)
        if ((stage == "found" || open) && (found.isNotEmpty() || minor.isNotEmpty())) {
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                for (f in found) Bullet(f, C.text)
                for (f in minor) Bullet("Minor: $f", C.dim)
            }
        }
    }
}

@Composable
private fun LinkButton(t: String, hint: String? = null, run: () -> Unit) {
    Text(
        t, style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.accent,
        modifier = Modifier.clickable(onClick = run).then(if (hint != null) Modifier.semantics { contentDescription = "$t. $hint" } else Modifier).padding(vertical = 4.dp),
    )
}

@Composable
private fun Bullet(t: String, c: Color) {
    Row(Modifier.padding(start = 19.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("•", style = fs(Fs.footnote), color = C.dim)
        Text(Markdown.inline(t, size = Fs.footnote), style = fs(Fs.footnote), color = c)
    }
}

private val TOOL = mapOf("Read" to "Read", "Grep" to "Searched", "Glob" to "Listed", "Bash" to "Ran")

/** The review in the open: the files, where it is, what it just opened or ran, and what it raised. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TrailView(t: ReviewTrail, live: Boolean) {
    var all by remember { mutableStateOf(false) }
    val raised = t.raised ?: emptyList()
    val files = if (all) t.files else t.files.take(6)
    val looks = if (live) t.looks.takeLast(5) else t.looks
    Column(Modifier.padding(start = 19.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val s = t.stage
        if (live && !s.isNullOrEmpty() && s != "Done") Text(s, style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.dim)
        if (!live) {
            val n = t.files.size
            val k = t.lookCount ?: 0
            val kept = t.kept ?: 0
            Text(
                "Read $n ${if (n == 1) "file" else "files"} with $k ${if (k == 1) "lookup" else "lookups"}." +
                    if (raised.isEmpty()) " The reviewers raised nothing." else " The reviewers raised ${raised.size}; the checker kept $kept and dropped ${maxOf(0, raised.size - kept)}.",
                style = fs(Fs.caption), color = C.dim,
            )
        }
        if (t.files.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                for (f in files) {
                    Text(
                        f.substringAfterLast("/"), style = fsMono(Fs.caption2), color = C.text,
                        modifier = Modifier.background(C.raised, RoundedCornerShape(5.dp)).padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
                if (t.files.size > 6) {
                    Text(
                        if (all) "fewer" else "+${t.files.size - 6} more", style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold), color = C.accent,
                        modifier = Modifier.clickable { all = !all }.padding(vertical = 2.dp),
                    )
                }
            }
        }
        val th = t.thought
        if (live && !th.isNullOrEmpty()) Text("“$th”", style = fs(Fs.caption).copy(fontStyle = FontStyle.Italic), color = C.dim)
        if (looks.isNotEmpty()) {
            val now = if (live) nowMs() else 0L
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                looks.forEachIndexed { i, l ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            TOOL[l.tool] ?: l.tool, style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold),
                            color = if (live && i == looks.lastIndex) C.accent else C.dim, modifier = Modifier.width(62.dp),
                        )
                        Text(l.what, style = fsMono(Fs.caption2), color = C.text, maxLines = 1, overflow = TextOverflow.MiddleEllipsis, modifier = Modifier.weight(1f))
                        val at = l.at
                        if (live && at != null) {
                            val sec = maxOf(0L, (now - at.toLong()) / 1000)
                            Text(if (sec < 60) "${sec}s" else "${sec / 60}m", style = fs(Fs.caption2).copy(fontFeatureSettings = "tnum"), color = C.dim)
                        }
                    }
                }
            }
        }
        if (raised.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    if (live) "Raised ${raised.size}. The checker is trying each one before anything goes back." else "What the reviewers raised",
                    style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.dim,
                )
                for (f in raised) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(f.severity ?: "", style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold), color = if (f.severity == "high") C.del else if (f.severity == "medium") C.amber else C.dim)
                        Text(f.what, style = fs(Fs.caption), color = C.text)
                    }
                }
            }
        }
    }
}
