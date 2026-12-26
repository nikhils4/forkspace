package com.nikhils4.forkspace.ui

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.nikhils4.forkspace.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The conversation: each step is what you asked, then what it said and did.
 * The iPhone draws a plain stack because its lazy stack could blank out; a LazyColumn is fine here.
 */
@Composable
fun ChatList(id: String, detail: Detail?, onAsk: ((AskTarget) -> Unit)?, onQuote: ((String) -> Unit)?, onEdit: (Unsent) -> Unit, modifier: Modifier = Modifier) {
    val link = LocalLink.current
    val state = rememberLazyListState()
    // What's on its way to it, and what didn't go.
    val out by remember(id, detail, link) { derivedStateOf { chatTail(id, detail, link) } }
    val scope = rememberCoroutineScope()
    val keyboard = LocalSoftwareKeyboardController.current
    val near = with(LocalDensity.current) { 120.dp.roundToPx() }
    val pad = with(LocalDensity.current) { 14.dp.roundToPx() }
    /** Whether the end of the chat is on screen. New lines only pull you down when it is. */
    var atEnd by remember { mutableStateOf(true) }

    /** A drag (and the fling after it) is you scrolling; anything else is the list following along. */
    var byHand by remember { mutableStateOf(false) }
    LaunchedEffect(state) {
        snapshotFlow { Triple(nearEnd(state, near), state.isScrollInProgress, byHand) }.collect { (close, scrolling, hand) ->
            if (!scrolling && hand) byHand = false
            if (close) atEnd = true else if (scrolling && hand) atEnd = false
        }
    }
    // Scrolling the chat by hand puts the keyboard away.
    LaunchedEffect(state) {
        state.interactionSource.interactions.collect { if (it is DragInteraction.Start) { byHand = true; keyboard?.hide() } }
    }
    val grew = (detail?.steps?.size ?: 0) * 10_000 + (detail?.steps?.lastOrNull()?.items?.size ?: 0)
    LaunchedEffect(grew) {
        if (!atEnd) return@LaunchedEffect
        val n = state.layoutInfo.totalItemsCount
        if (n > 0) state.animateScrollToItem(n - 1)
    }
    // The iPhone's list keeps its bottom anchored while the last reply streams in; follow it here too.
    val streamed = detail?.steps?.lastOrNull()?.items?.lastOrNull()?.let { (it.text?.length ?: 0) + (it.out?.length ?: 0) } ?: 0
    LaunchedEffect(streamed) {
        if (!atEnd || state.isScrollInProgress) return@LaunchedEffect
        val n = state.layoutInfo.totalItemsCount
        if (n > 0) state.scrollToItem(n - 1)
    }
    LaunchedEffect(detail == null) {
        // A fresh page (reconnect, branch switch): start at the end again.
        if (detail != null) {
            val n = state.layoutInfo.totalItemsCount
            if (n > 0) state.scrollToItem(n - 1)
            atEnd = true
        }
    }

    // Your own message always comes into view, wherever you were reading.
    val shown = remember { mutableIntStateOf(out.size) }
    LaunchedEffect(out.size) {
        val more = out.size > shown.intValue
        shown.intValue = out.size
        if (!more) return@LaunchedEffect
        atEnd = true
        withFrameNanos {}
        state.layoutInfo.totalItemsCount.let { if (it > 0) state.animateScrollToItem(it - 1) }
    }

    /** How tall each question is, to know when it has scrolled past. */
    val askHeights = remember { mutableStateMapOf<String, Int>() }

    Box(modifier.fillMaxSize()) {
        LazyColumn(
            Modifier.fillMaxSize(),
            state = state,
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            if (detail != null) {
                val n = detail.earlier
                if (n != null && n > 0) item(key = "earlier") {
                    val k = minOf(n, 10)
                    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                        Row(
                            Modifier.clip(CircleShape).background(C.panel).border(1.dp, C.line, CircleShape)
                                .clickable { link.showEarlier() }.padding(horizontal = 12.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            val st = fs(Fs.caption).copy(fontWeight = FontWeight.Medium)
                            Icon(sym("arrow.up"), null, Modifier.size(13.dp), tint = C.dim)
                            Text("Show $k earlier step${if (k == 1) "" else "s"} ($n in all)", style = st, color = C.dim)
                        }
                    }
                }
                // Step ids are unique; if a Mac ever sends the same one twice, don't let the list crash on it.
                val unique = detail.steps.distinctBy { it.id }.size == detail.steps.size
                itemsIndexed(detail.steps, key = { i, s -> if (unique) s.id else "$i·${s.id}" }) { i, s ->
                    StepView(id, s, last = i == detail.steps.lastIndex, review = if (link.canReview && detail.review?.step == s.id) detail.review else null, onAsk = onAsk, onQuote = onQuote, onAskHeight = { askHeights[s.id] = it })
                }
                items(out, key = { "out ${it.key}" }) { TailBubble(it, Modifier.animateItem(fadeOutSpec = null), onEdit) }
                item(key = "end") { Spacer(Modifier.height(1.dp)) }
            } else if (out.isNotEmpty()) {
                items(out, key = { "out ${it.key}" }) { TailBubble(it, Modifier.animateItem(fadeOutSpec = null), onEdit) }
            } else {
                item { Box(Modifier.fillMaxWidth().padding(top = 60.dp), contentAlignment = Alignment.Center) { Spinner(22.dp) } }
            }
        }
        if (detail != null) PinnedAsk(state, detail, askHeights) { index ->
            // You went to read it: new lines don't pull you back down.
            atEnd = false
            scope.launch { state.animateScrollToItem(index, pad) }
        }
        // The last step you asked yourself (not one Forkspace started): back to what you said.
        val first = if ((detail?.earlier ?: 0) > 0) 1 else 0
        val lastYou = detail?.steps?.indexOfLast { it.prompt.isNotEmpty() && it.started != true && it.auto == null } ?: -1
        val youOff by remember(lastYou, first) {
            derivedStateOf {
                val info = state.layoutInfo
                val ask = askHeights[detail?.steps?.getOrNull(lastYou)?.id] ?: 0
                // Only once the end of your message is above the top: the button points up.
                val seen = info.visibleItemsInfo.firstOrNull { it.index == lastYou + first }
                lastYou >= 0 && (seen?.let { it.offset + ask < info.viewportStartOffset + 4 } ?: (lastYou + first < (info.visibleItemsInfo.firstOrNull()?.index ?: 0)))
            }
        }
        AnimatedVisibility(
            (!atEnd || youOff) && detail != null,
            enter = fadeIn(tween(150)), exit = fadeOut(tween(150)),
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 10.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (youOff) JumpPill("arrow.up", "Your last message", "Jump to your last message") {
                    // You went to read it: new lines don't pull you back down.
                    atEnd = false
                    scope.launch { state.animateScrollToItem(lastYou + first) }
                }
                if (!atEnd) JumpPill("arrow.down", "Latest", "Jump to the latest") {
                    scope.launch {
                        val n = state.layoutInfo.totalItemsCount
                        if (n > 0) state.animateScrollToItem(n - 1)
                        atEnd = true
                    }
                }
            }
        }
    }
}

/** A small round button over the bottom of the chat: Latest, or back to your last message. */
@Composable
private fun JumpPill(icon: String, label: String, description: String, onClick: () -> Unit) {
    Row(
        Modifier.shadow(6.dp, CircleShape, ambientColor = Color.Black.copy(alpha = 0.25f), spotColor = Color.Black.copy(alpha = 0.25f))
            .clip(CircleShape).background(C.raised).border(1.dp, C.line, CircleShape)
            .clickable(onClick = onClick)
            .semantics { contentDescription = description }
            .padding(horizontal = 12.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Icon(sym(icon), null, Modifier.size(13.dp), tint = C.text)
        Text(label, style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.text)
    }
}

private data class AskPin(val step: Step, val index: Int, val nextTop: Int?)
private val pasted = Regex("<([A-Za-z_][\\w.-]*)(\\s[^>]*)?>[\\s\\S]*?</\\1>")
private val spaces = Regex("\\s+")

/**
 * The question whose answer you're reading, once it has scrolled past the top. The next question
 * pushes it up as it arrives, then takes its place. Same as the desktop and the iPhone.
 */
@Composable
private fun PinnedAsk(state: LazyListState, detail: Detail, heights: Map<String, Int>, go: (Int) -> Unit) {
    val steps = detail.steps
    // Steps come after the "Show earlier" button, when there is one.
    val first = if ((detail.earlier ?: 0) > 0) 1 else 0
    val pin by remember(steps, first) {
        derivedStateOf {
            val info = state.layoutInfo
            val top = info.viewportStartOffset
            val seen = info.visibleItemsInfo.filter { it.index - first in steps.indices }
            val lead = seen.firstOrNull() ?: return@derivedStateOf null
            // Between two steps, the one that just left is still being pushed out.
            val past = lead.offset < top
            val i = lead.index - first - (if (past) 0 else 1)
            val s = steps.getOrNull(i) ?: return@derivedStateOf null
            if (s.prompt.isEmpty() || s.role == "fix" || s.role == "build") return@derivedStateOf null
            if (past && lead.offset + (heights[s.id] ?: return@derivedStateOf null) > top + 4) return@derivedStateOf null
            AskPin(s, i + first, seen.firstOrNull { it.index == i + first + 1 }?.let { it.offset - top })
        }
    }
    val p = pin ?: return
    var height by remember { mutableIntStateOf(0) }
    val gap = with(LocalDensity.current) { 6.dp.roundToPx() }
    val text = remember(p.step.prompt, p.step.auto) { (p.step.auto?.let { "${it.title}: ${it.lines.firstOrNull() ?: ""}" } ?: p.step.prompt).replace(pasted, " [pasted] ").replace(spaces, " ").trim() }
    Box(Modifier.fillMaxWidth().clipToBounds()) {
        Column(
            Modifier.fillMaxWidth()
                .onSizeChanged { height = it.height }
                .graphicsLayer { translationY = minOf(0, (pin?.nextTop ?: Int.MAX_VALUE / 2) - height - gap).toFloat() }
                .background(C.page).background(C.accent.copy(alpha = 0.14f))
                .clickable(onClickLabel = "Go to this question") { go(p.index) }
                .semantics { contentDescription = "You asked: $text" },
        ) {
            Text(
                text,
                style = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium), color = C.text,
                maxLines = 2, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 9.dp),
            )
            Box(Modifier.fillMaxWidth().height(1.dp).background(C.line))
        }
    }
}

/** Whether the end of the chat sits within `near` px of the bottom of the visible area. */
private fun nearEnd(state: LazyListState, near: Int): Boolean {
    val info = state.layoutInfo
    val last = info.visibleItemsInfo.lastOrNull() ?: return true
    if (last.index >= info.totalItemsCount - 1) return true
    // The 1 dp end mark sits just under the last step: close enough when that step ends near the bottom.
    return last.index == info.totalItemsCount - 2 && last.offset + last.size - info.viewportEndOffset <= near
}

/** What you can do with a finished step, set by the agent page: branch from it, or turn a reply into to-dos. */
data class StepActions(
    val branch: (Step, Boolean) -> Unit,
    val todos: (List<String>) -> Unit,
    /** "Walk me through it", when the agent changed enough code to be worth a tour. */
    val tour: (() -> Unit)? = null,
)
val LocalStepActions = compositionLocalOf<StepActions?> { null }

/** The agent's pull request: "#128" in its words links there. */
val LocalPrLink = compositionLocalOf<com.nikhils4.forkspace.PrSummary?> { null }

/**
 * "#128" or "PR #128" in an agent's words becomes a link to that pull request, when 128 is the PR
 * this agent's work is linked to. Code and existing links stay as they are. Same as shared/prlink.ts.
 */
object PrLink {
    private val fence = Regex("```[\\s\\S]*?(?:```|$)")
    private val skip = Regex("`[^`\\n]*`|\\[[^\\]\\n]*\\]\\([^)\\s]*\\)")
    // Built once per pull request, not for every reply on every update.
    private val numbers = HashMap<Int, Regex>()

    fun apply(text: String, pr: com.nikhils4.forkspace.PrSummary?): String {
        if (pr == null || !pr.url.startsWith("https://") || !text.contains("#${pr.number}")) return text
        val re = numbers.getOrPut(pr.number) { Regex("(?<![\\w#/\\[])((?:PR|pull request) )?#${pr.number}(?![\\w\\]])", RegexOption.IGNORE_CASE) }
        fun plain(s: String, keep: Regex, inside: (String) -> String): String {
            val out = StringBuilder(); var at = 0
            for (m in keep.findAll(s)) { out.append(inside(s.substring(at, m.range.first))).append(m.value); at = m.range.last + 1 }
            return out.append(inside(s.substring(at))).toString()
        }
        return plain(text, fence) { part -> plain(part, skip) { re.replace(it) { m -> "[${m.value}](${pr.url})" } } }
    }
}

/** The items of a reply's lists (and the first cell of its table rows), for turning into to-dos. */
object ListItems {
    private val item = Regex("^([-*+]|\\d+[.)])\\s+(\\[[ xX]\\]\\s+)?")
    private val rule = Regex("^\\|?\\s*:?-{3,}")

    fun of(text: String): List<String> {
        val out = mutableListOf<String>()
        var fence = false
        val lines = text.split("\n").map { it.trimWs() }
        for ((i, line) in lines.withIndex()) {
            if (line.startsWith("```")) { fence = !fence; continue }
            if (fence || line.isEmpty()) continue
            val r = item.find(line)
            if (r != null) {
                val t = line.substring(r.range.last + 1).replace("**", "").trimWs()
                if (t.isNotEmpty()) out.add(t)
            } else if (line.startsWith("|") && !rule.containsMatchIn(line)) {
                // The header is the row just above the |---| rule.
                if (i + 1 < lines.size && rule.containsMatchIn(lines[i + 1])) continue
                val cells = line.split("|").map { it.trimWs().replace("**", "") }.filter { it.isNotEmpty() }
                cells.firstOrNull()?.let { first -> out.add(if (cells.size > 1) "$first: ${cells[1]}" else first) }
            }
        }
        return out.take(30)
    }
}

private fun String.trimWs(): String = trim { it == ' ' || it == '\t' || (it.isWhitespace() && it != '\n') }

/** Runs of tool calls fold into one line; what it said stays as it is. */
private sealed class Part {
    data class One(val item: Item) : Part()
    data class Tools(val list: List<Item>) : Part()
    /** Screenshots a call took, right after it. */
    data class Shots(val ids: List<String>) : Part()
}

private fun partsOf(step: Step): List<Part> {
    val out = mutableListOf<Part>()
    for (it in step.items) {
        // A command stands on its own, with what it's for and its output, like the desktop's.
        val tool = it.k !in listOf("said", "you", "think", "changed", "info") && it.sub == null && it.nk == null && it.dg == null && !it.isCommand
        val prev = out.lastOrNull()
        if (tool && prev is Part.Tools) out[out.size - 1] = Part.Tools(prev.list + it)
        else if (tool) out.add(Part.Tools(listOf(it)))
        else out.add(Part.One(it))
        it.shots?.takeIf { s -> s.isNotEmpty() }?.let { s -> out.add(Part.Shots(s)) }
    }
    return out
}

@Composable
fun StepView(agent: String, step: Step, last: Boolean = false, review: StepReview? = null, onAsk: ((AskTarget) -> Unit)? = null, onQuote: ((String) -> Unit)? = null, onAskHeight: ((Int) -> Unit)? = null) {
    val link = LocalLink.current
    val router = LocalRouter.current
    val stepActions = LocalStepActions.current

    val actions: SelectionActions? = if (onAsk != null && onQuote != null) {
        val id = step.id
        SelectionActions(ask = { onAsk(AskTarget(id, it)) }, quote = onQuote, save = { link.save(agent, id, quote = it) })
    } else null
    val parts = remember(step.items) { partsOf(step) }

    CompositionLocalProvider(LocalRunSince provides step.at) {
        Column(Modifier.fillMaxWidth().padding(bottom = 6.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            val role = step.role
            if (step.prompt.isNotEmpty() && role != "fix" && role != "build") {
                Box(Modifier.onSizeChanged { onAskHeight?.invoke(it.height) }) {
                    val auto = step.auto
                    if (auto != null) AutoBubble(auto, step.prompt) else YouBubble(step.prompt)
                }
            } else if (role != null) {
                Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(sym("person.3.fill"), null, Modifier.size(12.dp), tint = C.dim)
                    Text(
                        when (role) { "brief" -> "Team is writing the brief"; "build" -> "Team is building"; "fix" -> "Team is fixing what it found"; else -> "Team" },
                        style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.dim,
                    )
                }
            }
            step.hidden?.takeIf { it > 0 }?.let { n -> QuietLine("$n earlier tool call${if (n == 1) "" else "s"} left out. They're on ${Machine.your}.") }
            CompositionLocalProvider(LocalSelectionActions provides actions, LocalAgentId provides agent, LocalStepRunning provides (step.status == "running" || step.status == "waiting")) {
                for (p in parts) when (p) {
                    is Part.One -> ItemView(p.item)
                    is Part.Tools -> if (p.list.size == 1) ToolRow(p.list[0], Modifier.boxed()) else ToolGroup(p.list)
                    is Part.Shots -> ShotStrip(agent, p.ids)
                }
            }
            if (step.buildable == true && last && stepActions != null && link.canPlan) PlanActs(agent)
            if (onAsk != null) AsideMarks(step, onAsk)
            if (step.status == "running" && step.items.lastOrNull()?.open != true) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Spinner(16.dp)
                    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
                    LaunchedEffect(Unit) { while (true) { delay(1000); now = System.currentTimeMillis() } }
                    val ms = maxOf(0.0, now - step.at)
                    Text("${step.slow?.let { "Working: $it… " } ?: (if (step.plan == "plan") "Planning… " else "Working… ")}${Fmt.dur(ms) ?: ""}", style = fs(Fs.footnote).copy(fontFeatureSettings = "tnum"), color = C.dim)
                }
            }
            if (step.outOf != null && last && stepActions != null) OutOfUsage(agent, step.id, step.outOf)
            else if (step.loggedOut == true && last && stepActions != null && LocalLink.current.canLogin) LoggedOut()
            else step.error?.let { e ->
                Column(
                    Modifier.fillMaxWidth().background(C.del.copy(alpha = 0.08f), RoundedCornerShape(10.dp)).padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(sym("exclamationmark.triangle.fill"), null, Modifier.padding(top = 1.dp).size(14.dp), tint = C.del)
                        Text(e, style = fs(Fs.footnote), color = C.del)
                    }
                    if (last && step.status == "error" && stepActions != null) {
                        Row(
                            Modifier.clip(CircleShape).background(C.raised)
                                .clickable { link.reply(agent, "That stopped with an error. Try again.") }
                                .padding(horizontal = 12.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Icon(sym("arrow.clockwise"), null, Modifier.size(14.dp), tint = C.text)
                            Text("Try again", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.text)
                        }
                    }
                }
            }
            Footer(agent, step, stepActions, router, last)
            if (review != null) ReviewLine(agent, review)
        }
    }
}

@Composable
private fun Footer(agent: String, step: Step, stepActions: StepActions?, router: Router, last: Boolean) {
    val finished = step.status != "running" && step.status != "waiting"
    if (!finished || (step.ms == null && step.diff == null && stepActions == null)) return
  Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (step.plan == "plan") {
            Text(
                "Plan", style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold), color = C.accent,
                modifier = Modifier.background(C.accent.copy(alpha = 0.12f), CircleShape).padding(horizontal = 7.dp, vertical = 2.dp)
                    .semantics { contentDescription = "This step only planned. It changed nothing" },
            )
        }
        Fmt.dur(step.ms)?.let { t ->
            Text(if (step.status == "error" || step.status == "stopped") "Stopped after $t" else "Worked for $t", style = fs(Fs.caption), color = C.dim.copy(alpha = 0.8f))
        }
        if (stepActions != null) More(agent, step, stepActions)
        Spacer(Modifier.weight(1f))
        step.diff?.let { d ->
            Row(
                Modifier.clickable { router.open(Route.Changes(agent, step.id)) },
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                DiffChip(d.add, d.del, d.files)
                Icon(sym("chevron.right"), null, Modifier.size(12.dp), tint = C.dim.copy(alpha = 0.7f))
            }
        }
    }
    val tour = stepActions?.tour
    if (last && step.status != "error" && tour != null) {
        Row(
            Modifier.clip(CircleShape).background(C.accent.copy(alpha = 0.12f)).clickable(onClick = tour).padding(horizontal = 12.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(sym("graduationcap"), null, Modifier.size(15.dp), tint = C.accent)
            Text("Walk me through it", style = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium), color = C.accent)
        }
    }
  }
}

/** The step's ⋯ menu. */
@Composable
private fun More(agent: String, step: Step, a: StepActions) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    val said = remember(step.items) { step.items.filter { it.k == "said" }.mapNotNull { it.text }.joinToString("\n\n") }
    val items = remember(said) { ListItems.of(said) }
    val menu = buildList {
        add(MenuItem("Branch from here", "arrow.triangle.branch") { a.branch(step, false) })
        if (step.id != agent && step.prompt.isNotEmpty() && step.role == null) {
            add(MenuItem("Run this step again as a branch", "arrow.clockwise") { a.branch(step, true) })
        }
        if (items.isNotEmpty()) add(MenuItem("Add its list to to-dos (${items.size})", "checklist") { a.todos(items) })
        if (said.isNotEmpty()) {
            add(MenuItem("Save for my Mac", "bookmark") { link.save(agent, step.id) })
            add(MenuItem("Copy what it said", "doc.on.doc") {
                ctx.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("", said))
                Haptics.success(ctx)
                link.toast = "Copied."
            })
        }
    }
    Menu(menu) { open ->
        Box(
            Modifier.size(32.dp, 22.dp).clip(CircleShape).background(C.panel).border(1.dp, C.line, CircleShape)
                .clickable(onClick = open).semantics { contentDescription = "Step actions" },
            contentAlignment = Alignment.Center,
        ) { Icon(sym("ellipsis"), null, Modifier.size(16.dp), tint = C.dim) }
    }
}

/** What you asked: on the right, in the accent's soft tint. */
@Composable
fun YouBubble(text: String) {
    Box(Modifier.fillMaxWidth().padding(start = 48.dp), contentAlignment = Alignment.CenterEnd) {
        SelectionContainer {
            Text(
                Markdown.inline(text, Fs.callout),
                style = fs(Fs.callout).let { it.copy(lineHeight = (it.fontSize.value * 1.2f + 2).sp) },
                color = C.text,
                modifier = Modifier.background(C.accent.copy(alpha = 0.14f), RoundedCornerShape(18.dp)).padding(horizontal = 14.dp, vertical = 10.dp),
            )
        }
    }
}

/** Something that happened to the chat itself, not said by anyone. */
@Composable
fun QuietLine(text: String) {
    Text(text, style = fs(Fs.caption), color = C.dim, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp))
}

@Composable
fun ItemView(item: Item) {
    var open by remember { mutableStateOf(false) }
    when (item.k) {
        "said" -> {
            val pr = LocalPrLink.current
            val text = item.text ?: ""
            Markdown(remember(text, pr) { PrLink.apply(text, pr) })
        }
        "you" -> YouBubble(item.text ?: "")
        "think" -> Column(
            Modifier.fillMaxWidth().animateContentSize().clickable(remember { MutableInteractionSource() }, null) { open = !open },
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(sym("sparkle"), null, Modifier.size(12.dp), tint = C.dim)
                Text("Thought it through", style = fs(Fs.footnote), color = C.dim)
                Icon(sym(if (open) "chevron.up" else "chevron.down"), null, Modifier.size(12.dp), tint = C.dim)
            }
            if (open) SelectionContainer {
                Text(item.text ?: "", style = fs(Fs.footnote).let { it.copy(lineHeight = (it.fontSize.value * 1.2f + 2).sp) }, color = C.dim)
            }
        }
        "info" -> QuietLine(item.text ?: "")
        "changed" -> DiffChip(item.add ?: 0, item.del ?: 0, item.files)
        else -> {
            val sub = item.sub
            val dg = item.dg
            if (item.nk != null) NoteCallout(item)
            else if (dg != null) DiagramCard(dg, item)
            else if (sub != null) SubAgentView(item, sub)
            else if (item.isCommand) CmdRow(item, live = LocalStepRunning.current)
            else ToolRow(item, Modifier.boxed())
        }
    }
}

/** A live note the agent wrote while working, in its kind's colour. */
@Composable
fun NoteCallout(item: Item) {
    val hue = C.note(item.nk)
    val label = when (item.nk) { "concept" -> "CONCEPT"; "decision" -> "DECISION"; "look" -> "HOW IT LOOKS"; else -> "WHY" }
    val shape = RoundedCornerShape(10.dp)
    Column(
        Modifier.fillMaxWidth().background(hue.copy(alpha = 0.09f), shape).border(1.dp, hue.copy(alpha = 0.22f), shape).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(label, style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold, letterSpacing = 0.5.sp), color = hue)
            item.concept?.takeIf { it.isNotEmpty() }?.let { Text(it, style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.text) }
        }
        SelectionContainer {
            Text(item.what ?: "", style = fs(Fs.footnote).let { it.copy(lineHeight = (it.fontSize.value * 1.2f + 2).sp) }, color = C.text)
        }
    }
}

/** On its own, a tool sits in a quiet box like a group does. */
@Composable
private fun Modifier.boxed(): Modifier {
    val shape = RoundedCornerShape(12.dp)
    return this.fillMaxWidth().clip(shape).background(C.panel).border(1.dp, C.line, shape).padding(horizontal = 12.dp, vertical = 9.dp)
}

/** Several tool calls in a row, as one line: what kinds of things it did. Tap to see each. */
@Composable
fun ToolGroup(items: List<Item>) {
    var open by remember { mutableStateOf(false) }
    val live = items.lastOrNull { it.open == true }
    val errors = items.count { it.err == true }
    val summary = remember(items) { toolSummary(items) }
    val shape = RoundedCornerShape(12.dp)

    Column(Modifier.fillMaxWidth().clip(shape).background(C.panel).border(1.dp, C.line, shape).animateContentSize()) {
        Row(
            Modifier.fillMaxWidth().clickable { open = !open }.padding(horizontal = 12.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.width(18.dp), contentAlignment = Alignment.Center) { Icon(sym("wrench.and.screwdriver"), null, Modifier.size(14.dp), tint = C.dim) }
            Row(Modifier.weight(1f).padding(end = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(summary, style = fs(Fs.footnote), color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (errors > 0) Text("$errors failed", style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold), color = C.del)
            }
            if (live != null) Spinner()
            Icon(sym(if (open) "chevron.up" else "chevron.down"), null, Modifier.size(12.dp), tint = C.dim.copy(alpha = 0.7f))
        }
        if (open) {
            for (it in items) {
                Box(Modifier.fillMaxWidth().height(1.dp).background(C.line))
                ToolRow(it, Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
            }
        } else if (live != null) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(C.line))
            ToolRow(live, Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
        }
    }
}

private fun toolSummary(items: List<Item>): String {
    val n = LinkedHashMap<String, Int>()
    for (it in items) {
        val k = when (it.name ?: "") {
            "Read" -> "read"
            "Edit", "MultiEdit", "Write", "NotebookEdit" -> "edit"
            "Bash" -> "bash"
            "Grep", "Glob" -> "search"
            "WebFetch", "WebSearch" -> "web"
            "TodoWrite" -> "plan"
            "mcp__forkspace__recall", "mcp__forkspace__read_chat" -> "past"
            else -> "other"
        }
        n[k] = (n[k] ?: 0) + 1
    }
    fun s(c: Int, one: String, many: String) = if (c == 1) one else many.replace("#", "$c")
    val bits = n.map { (k, c) ->
        when (k) {
            "read" -> s(c, "read a file", "read # files")
            "edit" -> s(c, "edited a file", "made # edits")
            "bash" -> s(c, "ran a command", "ran # commands")
            "search" -> s(c, "searched", "searched # times")
            "web" -> s(c, "looked something up", "looked up # pages")
            "plan" -> "updated the plan"
            "past" -> s(c, "looked through past work", "looked through past work # times")
            else -> s(c, "used a tool", "used # tools")
        }
    }
    val t = bits.joinToString(", ")
    return t.take(1).uppercase() + t.drop(1)
}

/** One tool call: its name and what it touched. Tap for the edit or the output. */
@Composable
fun ToolRow(item: Item, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    val hasMore = item.out != null || item.edit != null
    Column(modifier.fillMaxWidth().animateContentSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                Modifier.weight(1f).clickable(remember { MutableInteractionSource() }, null) { if (hasMore) open = !open },
                verticalAlignment = if (open) Alignment.Top else Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box(Modifier.width(18.dp), contentAlignment = Alignment.Center) {
                    Icon(toolSym(toolIcon(item.name ?: "")), null, Modifier.size(14.dp), tint = if (item.err == true) C.del else C.dim)
                }
                Text(item.name ?: "Tool", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.dim, maxLines = 1)
                Text(
                    item.what ?: "", style = fsMono(Fs.caption), color = C.text,
                    maxLines = if (open) Int.MAX_VALUE else 1,
                    overflow = if (open) TextOverflow.Clip else TextOverflow.MiddleEllipsis,
                    modifier = Modifier.weight(1f),
                )
                if (item.open == true) Spinner()
                if (hasMore) Icon(sym(if (open) "chevron.up" else "chevron.down"), null, Modifier.size(12.dp), tint = C.dim.copy(alpha = 0.7f))
            }
            val c = item.cmd ?: item.what
            if (item.open != true && item.name == "Bash" && !c.isNullOrEmpty() && !c.endsWith("\n…")) RunButton(Shell.clean(c))
        }
        if (!open && item.err == true) {
            lastLine(item.out)?.let { why ->
                Text(why, style = fsMono(Fs.caption2), color = C.del.copy(alpha = 0.9f), maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 26.dp))
            }
        }
        if (open) {
            item.edit?.let { EditView(it) }
            val o = item.out
            if (!o.isNullOrEmpty()) CodeBlock(o, "output", 260.dp)
        }
    }
}

/** The last line of a failed tool's output: usually the reason. */
private fun lastLine(out: String?): String? =
    out?.split("\n")?.map { it.trimWs() }?.lastOrNull { it.isNotEmpty() }?.replace(Regex("</?tool_use_error>"), "")

/** sym(), plus the two tool icons Sym.kt doesn't map. */
private fun toolSym(name: String): androidx.compose.ui.graphics.vector.ImageVector = when (name) {
    "magnifyingglass" -> androidx.compose.material.icons.Icons.Rounded.Search
    "globe" -> androidx.compose.material.icons.Icons.Rounded.Language
    else -> sym(name)
}

private fun toolIcon(name: String): String = when (name) {
    "Bash" -> "terminal"
    "Read" -> "doc.text"
    "Edit", "MultiEdit" -> "pencil"
    "Write" -> "doc.badge.plus"
    "Grep", "Glob", "mcp__forkspace__recall", "mcp__forkspace__read_chat" -> "magnifyingglass"
    "WebFetch", "WebSearch" -> "globe"
    "TodoWrite" -> "checklist"
    "Task", "Agent" -> "person.2"
    else -> "wrench.and.screwdriver"
}

@Composable
fun EditView(edit: Edit) {
    val shape = RoundedCornerShape(8.dp)
    Box(Modifier.fillMaxWidth().heightIn(max = 260.dp).clip(shape).background(C.raised.copy(alpha = 0.6f)).verticalScroll(rememberScrollState())) {
        HScroll {
            SelectionContainer {
                Column(Modifier.padding(vertical = 6.dp)) {
                    val st = fsMono(Fs.caption)
                    if (edit.old.isNotEmpty()) for (l in edit.old.split("\n")) EditLine("-", l, C.del, st)
                    for (l in edit.new.split("\n")) EditLine("+", l, C.add, st)
                }
            }
        }
    }
}

@Composable
private fun EditLine(mark: String, text: String, color: Color, st: TextStyle) {
    Text("$mark $text", style = st, color = C.text, softWrap = false, modifier = Modifier.fillMaxWidth().background(color.copy(alpha = 0.1f)).padding(horizontal = 8.dp))
}

@Composable
fun SubAgentView(item: Item, sub: SubAgent) {
    var open by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(12.dp)
    val status = buildList {
        add(when (sub.state) { "running" -> sub.now ?: "Working"; "failed" -> "Failed"; "stopped" -> "Stopped"; else -> "Done" })
        sub.tools?.takeIf { it > 0 }?.let { n -> add("$n tool${if (n == 1) "" else "s"}") }
        Fmt.dur(sub.ms)?.let { add(it) }
    }.joinToString(" · ")
    Column(
        Modifier.fillMaxWidth().clip(shape).background(C.panel).border(1.dp, C.line, shape).animateContentSize().padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().clickable(remember { MutableInteractionSource() }, null) { open = !open },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(sym("person.2.fill"), null, Modifier.size(14.dp), tint = C.accent)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(if (item.what.isNullOrEmpty()) "Sub-agent" else item.what, style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(status, style = fs(Fs.caption), color = C.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (sub.state == "running") Spinner()
            Icon(sym(if (open) "chevron.up" else "chevron.down"), null, Modifier.size(12.dp), tint = C.tertiary)
        }
        if (open) {
            sub.task?.let { Text(it, style = fs(Fs.caption), color = C.secondary) }
            sub.report?.let { Markdown(it, Fs.footnote) }
        }
    }
}

// MARK: - Plan

@Composable
fun PlanView(items: List<PlanItem>) {
    LazyColumn(Modifier.fillMaxSize().background(C.page)) {
        if (items.isEmpty()) item { EmptyNote("checklist", "No plan yet") }
        else item {
            ListSection {
                items.forEachIndexed { k, i ->
                    val done = i.status == "completed"
                    val now = i.status == "in_progress"
                    ListRow(last = k == items.lastIndex) {
                        Icon(
                            sym(if (done) "checkmark.circle.fill" else if (now) "circle.dotted.circle" else "circle"), null,
                            Modifier.align(Alignment.Top).padding(top = 1.dp).size(20.dp),
                            tint = if (done) C.add else if (now) C.accent else C.dim,
                        )
                        Text(
                            i.text,
                            style = fs(Fs.callout).copy(
                                fontWeight = if (now) FontWeight.SemiBold else FontWeight.Normal,
                                textDecoration = if (done) TextDecoration.LineThrough else null,
                            ),
                            color = if (done) C.dim else C.text,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }
        }
    }
}

/** One model ran out of usage, so trying again on it can't work: pick another and go on. */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun OutOfUsage(agent: String, step: String, model: String) {
    val link = LocalLink.current
    var models by remember { mutableStateOf<List<ModelChoice>>(emptyList()) }
    var picked by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(model) { link.models(outOf = model) { models = it } }
    val project = link.agents.firstOrNull { it.id == agent }?.let { link.project(it.project) }
    // Already switched in another chat: that one is ready to go.
    val chosen = models.firstOrNull { it.value == (picked ?: project?.model ?: "") } ?: models.firstOrNull { it.value != "default" }
    val pill = Modifier.clip(CircleShape).background(C.raised)
    val words = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold)
    Column(
        Modifier.fillMaxWidth().background(C.del.copy(alpha = 0.08f), RoundedCornerShape(10.dp)).padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(sym("exclamationmark.triangle.fill"), null, Modifier.padding(top = 1.dp).size(14.dp), tint = C.del)
            Text("$model is out of usage for now.", style = words, color = C.del)
        }
        Text("Pick another model to carry on. ${project?.name ?: "This project"} keeps it until you change it back.", style = fs(Fs.footnote), color = C.dim)
        if (chosen != null) androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Menu(models.map { m -> MenuItem(m.name, if (m.value == chosen.value) "checkmark" else null) { picked = m.value } }) { open ->
                Row(pill.clickable(onClick = open).padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(chosen.name, style = words, color = C.text, maxLines = 1)
                    Icon(sym("chevron.up.chevron.down"), null, Modifier.size(12.dp), tint = C.text)
                }
            }
            Text("Switch and try again", Modifier.then(pill).clickable { link.again(agent, step, chosen.value) }.padding(horizontal = 12.dp, vertical = 6.dp), style = words, color = C.text)
        }
    }
}

/** Claude Code is logged out on the Mac. Log in opens the browser there. Away from it, the link signs
 *  you in on this phone and its page gives a code to send back. Then the agent starts again by itself. */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun LoggedOut() {
    val link = LocalLink.current
    val uri = androidx.compose.ui.platform.LocalUriHandler.current
    var asked by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var url by remember { mutableStateOf<String?>(null) }
    var code by remember { mutableStateOf("") }
    val pill = Modifier.clip(CircleShape).background(C.raised)
    val words = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold)
    val send = { val c = code.trim(); if (c.isNotEmpty()) { link.loginCode(c); code = "" } }
    Column(
        Modifier.fillMaxWidth().background(C.del.copy(alpha = 0.08f), RoundedCornerShape(10.dp)).padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(sym("exclamationmark.triangle.fill"), null, Modifier.padding(top = 1.dp).size(14.dp), tint = C.del)
            Text("Claude Code is logged out on ${Machine.your}.", style = words, color = C.del)
        }
        Text(
            if (!asked) "Log in and this agent starts again where it stopped."
            else if (url == null) "Finish logging in in ${Machine.your}'s browser. The agent starts again by itself."
            else "Not at ${Machine.your}? Log in here, then paste the code the page gives you. The agent starts again by itself.",
            style = fs(Fs.footnote), color = C.dim,
        )
        if (!asked) {
            Text(
                if (busy) "Opening…" else "Log in",
                pill.clickable(enabled = !busy) {
                    busy = true
                    link.login { u, done -> busy = false; if (!done) { url = u; asked = true } }
                }.padding(horizontal = 12.dp, vertical = 6.dp),
                style = words, color = C.text,
            )
        } else url?.let { u ->
            Row(pill.clickable { runCatching { uri.openUri(u) } }.padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Text("Open the login page", style = words, color = C.text)
                Icon(sym("arrow.up.right"), null, Modifier.size(12.dp), tint = C.text)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PlainField(code, { code = it }, "Paste the code", Modifier.weight(1f).clip(CircleShape).background(C.raised), fs(Fs.footnote), pad = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 7.dp))
                Text("Send", pill.clickable(enabled = code.isNotBlank()) { send() }.padding(horizontal = 12.dp, vertical = 6.dp), style = words, color = if (code.isNotBlank()) C.text else C.dim)
            }
        }
    }
}
