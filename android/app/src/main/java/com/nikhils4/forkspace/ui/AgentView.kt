package com.nikhils4.forkspace.ui

import com.nikhils4.forkspace.Machine
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.expandVertically
import androidx.compose.animation.AnimatedVisibility
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import com.nikhils4.forkspace.confirmOwner
import android.content.Context
import android.content.ContextWrapper
import android.os.Handler
import android.os.Looper
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.nikhils4.forkspace.Agent
import com.nikhils4.forkspace.Demo
import com.nikhils4.forkspace.RunScript
import com.nikhils4.forkspace.BuildConfig
import com.nikhils4.forkspace.Haptics
import com.nikhils4.forkspace.Link
import com.nikhils4.forkspace.Pending
import com.nikhils4.forkspace.PrLine
import com.nikhils4.forkspace.Prefs
import com.nikhils4.forkspace.Question
import com.nikhils4.forkspace.Team
import com.nikhils4.forkspace.Unsent
import com.nikhils4.forkspace.Wire
import kotlinx.coroutines.delay
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer

// Port of AgentView.swift.

/** What opens over the chat: the team, the plan or the pull request. */
enum class AgentSheet { team, plan, pr, repeats }

/**
 * One agent: a calm header (what it's doing, what it changed), the chat, and a reply box.
 * Everything you can do to it lives in one menu, top right.
 */
@Composable
fun AgentView(id: String) {
    val link = LocalLink.current
    val router = LocalRouter.current

    DisposableEffect(id) {
        link.watch(id)
        onDispose {
            // Changes or a file pushed on top hides this page but it's still open: keep watching, so
            // the branch and earlier steps stay put. Stop only when it's really gone.
            Handler(Looper.getMainLooper()).post {
                if (link.watching == id && !router.isOpen(Route.Agent(id))) link.watch(null)
            }
        }
    }

    if (link.lost == id) {
        Column(Modifier.fillMaxSize().background(C.page)) {
            PageBar(title = "")
            Column(
                Modifier.fillMaxWidth().weight(1f).padding(horizontal = 24.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
            ) {
                Icon(sym("questionmark.folder"), null, Modifier.size(44.dp), tint = C.secondary)
                Spacer(Modifier.height(12.dp))
                Text("Gone from ${Machine.your}", style = fs(Fs.title2).copy(fontWeight = FontWeight.Bold), color = C.text)
                Spacer(Modifier.height(8.dp))
                Text("This agent was deleted on ${Machine.your}.", style = fs(Fs.subheadline), color = C.secondary)
                Spacer(Modifier.height(16.dp))
                PageButton("Back", { router.back() })
            }
        }
    } else {
        AgentPage(id)
    }
}

@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun AgentPage(id: String) {
    val link = LocalLink.current
    val router = LocalRouter.current
    val clipboard = LocalClipboardManager.current
    // Text picked in the chat to quote in your reply. The reply box adds it.
    var quoted by remember { mutableStateOf<Quote?>(null) }
    var renaming by remember { mutableStateOf(false) }
    var newTitle by remember { mutableStateOf("") }
    var noting by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf("") }
    var keeping by remember { mutableStateOf<Boolean?>(null) }
    var keepMessage by remember { mutableStateOf("") }
    var confirmDiscard by remember { mutableStateOf(false) }
    var confirmForget by remember { mutableStateOf(false) }
    var confirmDone by remember { mutableStateOf(false) }
    var noteForMac by remember { mutableStateOf(false) }
    var macNote by remember { mutableStateOf("") }
    var confirmTeamOff by remember { mutableStateOf(false) }
    var challenging by remember { mutableStateOf(false) }
    var focus by remember { mutableStateOf("") }
    var repeating by remember { mutableStateOf<RepeatTarget?>(null) }
    var asking by remember { mutableStateOf<AskTarget?>(null) }
    var running by remember { mutableStateOf<RunTarget?>(null) }
    var previewing by remember { mutableStateOf<PreviewTarget?>(null) }
    var sheet by remember { mutableStateOf<AgentSheet?>(null) }
    val tray = remember { Tray() }
    var branching by remember { mutableStateOf<BranchTarget?>(null) }
    var explaining by remember { mutableStateOf<ExplainTarget?>(null) }
    var touring by remember { mutableStateOf<TourTarget?>(null) }

    val d = link.detail?.takeIf { it.agent.id == id }
    val agent: Agent? = d?.agent ?: link.agent(id)
    /** Any of its chats at work or waiting, for what ends all of them. */
    val anyBusy = agent?.state == "working" || agent?.state == "needs"
    val busy = d?.busy ?: anyBusy
    val team: Team? = d?.team
    /** The pull request whose own chat this is. */
    val onPr = d?.branch?.let { b -> agent?.prs?.firstOrNull { it.branch == b } }
    /** With no chat of its own yet, its question belongs to the main one. */
    fun isHere(p: PrLine) = if (p.branch == null) onPr == null else p.branch == d?.branch
    // In a pull request's chat only its own. A permission it asks for has its own buttons there.
    val needs = if (agent?.open == false || d == null) emptyList() else (agent?.prs ?: emptyList())
        .filter { it.need != null && (onPr == null || isHere(it)) && !(it.waits == true && isHere(it)) }
    val teamOn = team != null || (agent?.team != null && agent.team != "next")

    LaunchedEffect(Unit) {
        if (!BuildConfig.DEBUG) return@LaunchedEffect
        when (DebugArgs.arg("-section")) {
            "Team" -> sheet = AgentSheet.team
            "Plan" -> sheet = AgentSheet.plan
            "PR" -> sheet = AgentSheet.pr
            "Repeat" -> repeating = RepeatTarget(agent = id, prompt = "Check the error log and tell me what's new.")
            "Repeats" -> sheet = AgentSheet.repeats
            "Changes" -> router.open(Route.Changes(id, null))
        }
        DebugArgs.arg("-explain")?.let { explaining = ExplainTarget(scope = it) }
        if (DebugArgs.has("-tour")) touring = TourTarget(agent = id)
        if (DebugArgs.has("-branchsheet")) link.detail?.takeIf { it.agent.id == id }?.steps?.firstOrNull()?.let { branching = BranchTarget(it, false) }
        if (DebugArgs.has("-remark")) {
            Remarks.clear(id)
            Remarks.add(id, Remark(file = "tests/login.test.ts", line = 7, code = "await page.waitForURL('/home')", text = "Use the shared waitForApp helper here"))
        }
        val step = DebugArgs.arg("-askstep")
        val cmd = DebugArgs.arg("-run")
        if (step != null || cmd != null) {
            delay(600)
            step?.let { asking = AskTarget(step = it, quote = "await page.waitForURL('/home')") }
            cmd?.let { running = RunTarget(cmd = it) }
        }
    }

    /** Reply with quote: the picked text goes into your reply as a quote, ready to answer. */
    fun quote(picked: String) {
        val q = picked.split("\n").joinToString("\n") { "> $it" }
        quoted = Quote(q)
    }

    /** A message that didn't go: its words and files back in the box, to change. */
    fun put(u: Unsent) {
        tray.restore(u.files)
        quoted = Quote(u.text, quote = false)
    }
    fun edit(u: Unsent) {
        link.dismiss(u)
        put(u)
    }
    LaunchedEffect(router.put) {
        val p = router.put?.takeIf { it.first == id } ?: return@LaunchedEffect
        router.put = null
        put(p.second)
    }

    // MARK: header

    @Composable
    fun pill(run: () -> Unit, label: @Composable RowScope.() -> Unit) {
        Row(
            Modifier.clip(CircleShape)
                .background(C.panel, CircleShape)
                .border(1.dp, C.line, CircleShape)
                .clickable(onClick = run)
                .padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            label()
            Icon(sym("chevron.right"), null, Modifier.size(11.dp), tint = C.dim.copy(alpha = 0.7f))
        }
    }

    val pillText = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium, fontFeatureSettings = "tnum")

    @Composable
    fun changesPill(a: Agent) {
        val f = a.files
        if (f != null && f > 0) {
            Box(Modifier.semantics(mergeDescendants = true) { contentDescription = "Changes: $f files" }) {
                pill({ router.open(Route.Changes(id, null)) }) {
                    Text("$f file${if (f == 1) "" else "s"}", style = pillText, color = C.text, maxLines = 1, softWrap = false)
                    Text("+${(a.add ?: 0).grouped()}", style = pillText, color = C.add, maxLines = 1, softWrap = false)
                    Text("−${(a.del ?: 0).grouped()}", style = pillText, color = C.del, maxLines = 1, softWrap = false)
                }
            }
        }
    }

    @Composable
    fun branchPill() {
        val lines = d?.branches
        if (lines != null && lines.size > 1) BranchPill(current = d.branch, lines = lines)
    }

    @Composable
    fun prPill() {
        val uri = androidx.compose.ui.platform.LocalUriHandler.current
        // In a pull request's own chat it's that one.
        if (onPr != null) {
            pill({ runCatching { uri.openUri(onPr.url) } }) {
                Icon(sym("arrow.triangle.pull"), null, Modifier.size(14.dp), tint = onPr.color)
                Text(onPr.label, style = pillText, color = C.text, maxLines = 1, softWrap = false)
            }
            return
        }
        val pr = agent?.pr ?: return
        val bad = pr.bad
        // The number goes straight to the pull request; ⋯ has the checks and comments.
        pill({ runCatching { uri.openUri(pr.url) }.onFailure { sheet = AgentSheet.pr } }) {
            Icon(sym("arrow.triangle.pull"), null, Modifier.size(14.dp), tint = if (bad) C.del else C.accent)
            Text("#${pr.number}", style = pillText, color = C.text, maxLines = 1, softWrap = false)
        }
    }

    @Composable
    fun planPill() {
        val p = d?.plan
        if (!p.isNullOrEmpty()) {
            pill({ sheet = AgentSheet.plan }) {
                Icon(sym("checklist"), null, Modifier.size(14.dp), tint = C.dim)
                Text("${p.count { it.status == "completed" }}/${p.size}", style = pillText, color = C.text, maxLines = 1, softWrap = false)
            }
        }
    }

    /** One line: how it's doing, then what it changed, its plan and its pull request, each a tap away. */
    @Composable
    fun status(a: Agent) {
        // Each line is measured whole, so big text drops pills instead of pushing the page wider than the screen.
        FitFirst(
            listOf(
                { fill -> StatusLine(a, fill = fill, working = onPr?.working == true) { Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { branchPill(); planPill(); prPill(); changesPill(a) } } },
                { fill -> StatusLine(a, fill = fill, working = onPr?.working == true) { Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { branchPill(); prPill(); changesPill(a) } } },
                // In a pull request's chat its name and its way to GitHub matter more than the agent's changes.
                *(if (onPr != null) arrayOf<@Composable (Boolean) -> Unit>(
                    { fill -> StatusLine(a, fill = fill, working = onPr?.working == true) { Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { branchPill(); prPill() } } },
                    { fill -> StatusLine(a, fill = fill, working = onPr?.working == true) { branchPill() } },
                    { fill -> StatusLine(a, meta = false, fill = fill, working = onPr?.working == true) { branchPill() } },
                ) else emptyArray()),
                { fill -> StatusLine(a, fill = fill, working = onPr?.working == true) { Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { branchPill(); changesPill(a) } } },
                { fill -> StatusLine(a, fill = fill, working = onPr?.working == true) { changesPill(a) } },
                { fill -> StatusLine(a, fill = fill, working = onPr?.working == true) { branchPill() } },
                { fill -> StatusLine(a, fill = fill, working = onPr?.working == true) {} },
                // Very big text: just how it's doing.
                { fill -> StatusLine(a, meta = false, fill = fill, working = onPr?.working == true) {} },
            ),
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 10.dp),
        )
    }

    // MARK: menus

    val titleItems = buildList {
        add(MenuItem("Rename", "pencil") { newTitle = agent?.title ?: ""; renaming = true })
        add(MenuItem(if (agent?.memo?.isEmpty() == false) "Edit your note" else "Add a note", "note.text") { note = agent?.memo ?: ""; noting = true })
        val others = link.agents.filter { it.project == agent?.project && it.id != id }
        if (others.isNotEmpty()) {
            add(MenuItem(""))
            add(MenuItem("Switch to", enabled = false))
            for (o in others) add(MenuItem(o.title, StageStyle.of(o.state).icon) { router.open(Route.Agent(o.id)) })
            add(MenuItem(""))
        }
        add(MenuItem("All agents", "sidebar.left") { router.drawer = true })
    }

    /** Team mode for this task only, and who reviews it. The project's default stays as it is. */
    val teamMenu: MenuItem = run {
        val on = d?.teamTab?.on ?: (teamOn || agent?.team == "next")
        val children = buildList {
            add(
                if (on) MenuItem(if (teamOn) "Turn Team mode off" else "Next message: solo", "person") { if (on && teamOn && busy) confirmTeamOff = true else link.teamTab(id, on = !on) }
                else MenuItem("Next message: team", "person.3") { link.teamTab(id, on = !on) },
            )
            if (on) {
                val who = d?.teamTab?.reviewer ?: "builder"
                add(MenuItem(""))
                add(MenuItem("Reviewer", enabled = false))
                add(MenuItem("Sonnet, cheaper", if (who == "sonnet") "checkmark" else null) { link.reviewer(id, "sonnet") })
                add(MenuItem("Its own model, most thorough", if (who == "builder") "checkmark" else null) { link.reviewer(id, "builder") })
            }
        }
        MenuItem(if (on) (if (teamOn) "Team mode: on" else "Team mode: next message") else "Team mode: off", "person.3", children = children)
    }

    val menuItems: List<MenuItem> = run {
        val sections = mutableListOf<List<MenuItem>>()
        if (agent?.live != false) {
            sections.add(buildList<MenuItem> {
                if (d?.canKeep != false && (agent?.files ?: 0) > 0) {
                    add(MenuItem("Commit", "checkmark.seal") { keepMessage = agent?.title ?: ""; keeping = true })
                    add(MenuItem("Put in my folder", "folder.badge.plus") { keeping = false })
                }
                val pr = agent?.pr
                if (pr != null) {
                    add(MenuItem("Pull request #${pr.number}", "arrow.triangle.pull") { sheet = AgentSheet.pr })
                } else {
                    add(MenuItem("Open a pull request", "arrow.triangle.pull") { link.openPr(id) })
                    add(MenuItem("Link a pull request", "link") { sheet = AgentSheet.pr })
                }
            })
            sections.add(buildList<MenuItem> {
                if ((agent?.files ?: 0) > 0 && link.canTour && link.showCode) add(MenuItem("Walk me through it", "graduationcap") { touring = TourTarget(agent = id) })
                add(MenuItem("Explain where it stands", "text.bubble") { explaining = ExplainTarget(scope = "thread") })
                add(MenuItem("Adversarial review", "shield.lefthalf.filled") { challenging = true })
                add(teamMenu)
                link.repeats?.let { all ->
                    add(MenuItem("Repeat on a schedule", "clock") {
                        if (all.any { it.agent == id }) sheet = AgentSheet.repeats else repeating = RepeatTarget(agent = id, prompt = d?.steps?.lastOrNull()?.prompt ?: "")
                    })
                }
                if (link.allowRun == true) add(MenuItem("Terminal", "terminal") { running = RunTarget(cmd = "") })
            })
        }
        sections.add(buildList<MenuItem> {
            agent?.project?.takeIf { link.project(it)?.app != null }?.let { p -> add(MenuItem("Open the app", "safari") { previewing = PreviewTarget(p) }) }
            val f = agent?.files
            if (f != null && f > 0) add(MenuItem("Changes", "plusminus") { router.open(Route.Changes(id, null)) })
            if (teamOn) add(MenuItem("Team", "person.3") { sheet = AgentSheet.team })
            if (d?.plan?.isEmpty() == false) add(MenuItem("Plan", "checklist") { sheet = AgentSheet.plan })
            val lines = d?.branches
            if (lines != null && lines.size > 1) {
                add(MenuItem("Switch branch", "arrow.triangle.branch", children = lines.map { b ->
                    MenuItem(b.label, if (b.id == (d.branch ?: lines.firstOrNull()?.id)) "checkmark" else null) { link.switchBranch(b.id) }
                }))
            }
            add(MenuItem("Note for my Mac", "bookmark") { macNote = ""; noteForMac = true })
            add(MenuItem("Copy link", "link") {
                clipboard.setText(AnnotatedString("forkspace://agent?id=$id"))
                link.toast = "Link copied."
            })
        })
        sections.add(buildList<MenuItem> {
            if (agent?.live == false) {
                if (agent.discarded != true && agent.closedBy == null) add(MenuItem("Reopen", "arrow.uturn.backward") { link.reopen(id) })
            } else {
                add(MenuItem("Mark done", "checkmark.circle") { if (anyBusy) confirmDone = true else link.markDone(id) })
            }
            if (busy) add(MenuItem("Stop", "stop.fill", destructive = true) { link.stop(id) })
            if (agent?.live == false) {
                add(MenuItem("Delete for good", "trash", destructive = true) { confirmForget = true })
            } else {
                add(MenuItem("Discard", "trash", destructive = true) { confirmDiscard = true })
            }
        })
        sections.filter { it.isNotEmpty() }.flatMapIndexed { i, s -> if (i == 0) s else listOf(MenuItem("")) + s }
    }

    // MARK: bottom: approvals, queued messages, composer

    @Composable
    fun reopenBar() {
        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (agent?.discarded == true) "Discarded." else if (agent?.closedBy == "merged") "PR merged." else if (agent?.closedBy == "closed") "PR closed." else "Marked done.",
                style = fs(Fs.footnote), color = C.dim, modifier = Modifier.weight(1f),
            )
            if (agent?.discarded != true && agent?.closedBy == null) PageButton("Reopen", { link.reopen(id) })
        }
    }

    /** Play: each saved command runs in this agent's terminal on the Mac, and the terminal opens. */
    @Composable
    fun runMenu(scripts: List<RunScript>) {
        val items = listOf(MenuItem("Run in this agent's terminal", enabled = false)) + scripts.map { r -> MenuItem(r.name, "play.fill") { running = RunTarget(cmd = r.cmd, now = true) } }
        Menu(items) { open -> RoundIcon("play.fill", "Run", open) }
    }

    @Composable
    fun composer() { 
        ReplyBox(
            id = id, agent = agent, busy = busy,
            working = d?.pending == null && (d?.busy ?: (agent?.state == "working")),
            asks = !d?.pending?.questions.isNullOrEmpty() && d?.busy != null,
            tray = tray, quoted = quoted,
            // Plan: not while it works (what you send goes into it), not for a team task or a Plan only project.
            canPlan = link.canPlan && d?.canPlan == true && !busy && !teamOn && agent?.team != "next",
            planNow = d?.steps?.lastOrNull()?.plan == "plan",
        )
    }

    @Composable
    fun bottom() {
        Column(
            Modifier.fillMaxWidth().background(C.page).padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 6.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            d?.pending?.let { p ->
                val qs = p.questions
                if (!qs.isNullOrEmpty()) QuestionCard(agent = id, pending = p, questions = qs)
                else ApprovalCard(agent = id, pending = p)
            }
            val other = d?.pendingElsewhere
            if (other != null && d.pending == null && needs.none { it.branch == other.branch }) AmberRow(other.label, "waits for you") { link.openLine(id, other.branch) }
            // Its own chat shows the question in full; anywhere else it's one line each.
            for (p in needs) androidx.compose.runtime.key(p.url, isHere(p)) { PrNeed(id, p, isHere(p)) }
            val q = d?.queued
            if (!q.isNullOrEmpty()) {
                Column(Modifier.card(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Runs next", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.dim, modifier = Modifier.weight(1f))
                        Text("Send now", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.accent, modifier = Modifier.clickable { link.sendQueued(id) })
                    }
                    for (m in q) {
                        Row(verticalAlignment = Alignment.Top) {
                            Text(m.text, style = fs(Fs.footnote), color = C.text, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            Icon(
                                sym("xmark.circle.fill"), "Don't send this",
                                Modifier.size(20.dp).clickable { link.unqueue(id, m.id) }, tint = C.dim,
                            )
                        }
                    }
                }
            }
            Column {
                // Not while you write: with the keyboard up, the chat needs the room.
                AnimatedVisibility(
                    d?.pending == null && needs.isEmpty() && !WindowInsets.isImeVisible && link.agents.any { it.id != id && it.state == "needs" },
                    enter = expandVertically(tween(200)) + fadeIn(tween(200)), exit = shrinkVertically(tween(200)) + fadeOut(tween(120)),
                ) { Box(Modifier.padding(bottom = 8.dp)) { NextUp(id) } }
                if (agent?.open != false) composer() else reopenBar()
            }
        }
    }

    // MARK: page

    Column(Modifier.fillMaxSize().background(C.page).imePadding()) {
        PageBar(
            title = agent?.title ?: "Agent",
            actions = {
                // The project's Run buttons (Dev, Test), when the Mac lets this phone run commands.
                val scripts = agent?.takeIf { link.allowRun == true && it.live != false }?.let { link.project(it.project)?.runScripts }?.takeIf { it.isNotEmpty() }
                if (scripts != null) runMenu(scripts)
                Menu(menuItems) { open -> RoundIcon("ellipsis", "Actions", open) }
            },
            titleContent = {
                Menu(titleItems) { open ->
                    Row(Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = open).padding(horizontal = 6.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(agent?.title ?: "Agent", style = fs(Fs.headline), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                        Icon(sym("chevron.down"), null, Modifier.size(14.dp), tint = C.dim)
                    }
                }
            },
        )
        if (agent != null) status(agent)
        if (teamOn) Box(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 8.dp)) { TeamBar(agent = id, team = team, stage = agent?.team) { sheet = AgentSheet.team } }
        Box(Modifier.fillMaxWidth().height(1.dp).background(C.line))
        // Ask needs Forkspace 0.126 on the Mac (the one that also reports allowRun).
        CompositionLocalProvider(
            LocalRunCommand provides (if (link.allowRun == true) ({ c: String -> running = RunTarget(cmd = c) }) else null),
            LocalRunLog provides (d?.runs ?: emptyList()),
            LocalPrLink provides agent?.pr,
            LocalStepActions provides (if (agent?.open != false) StepActions(
                branch = { step, redo -> branching = BranchTarget(step, redo) },
                todos = { items -> agent?.project?.let { p -> link.addTodos(p, items) } },
                tour = if (link.canTour && link.showCode && (agent?.add ?: 0) + (agent?.del ?: 0) >= 20) ({ touring = TourTarget(agent = id) }) else null,
            ) else null),
        ) {
            ChatList(
                id = id, detail = d,
                onAsk = if (link.allowRun == null) null else ({ t: AskTarget -> asking = t }),
                onQuote = if (link.allowRun == null) null else ({ s: String -> quote(s) }),
                onEdit = ::edit,
                modifier = Modifier.fillMaxWidth().weight(1f),
            )
        }
        bottom()
    }

    repeating?.let { RepeatForm(it) { repeating = null } }
    asking?.let { AskSheet(it) { asking = null } }
    running?.let { RunSheet(id, it) { running = null } }
    previewing?.let { PreviewSheet(it.project) { previewing = null } }
    branching?.let { BranchSheet(id, it) { branching = null } }
    explaining?.let { ExplainSheet(id, it) { explaining = null } }
    touring?.let { TourSheet(it) { touring = null } }
    sheet?.let { s ->
        Sheet(
            onDismiss = { sheet = null },
            title = if (s == AgentSheet.team) "Team" else if (s == AgentSheet.plan) "Plan" else if (s == AgentSheet.repeats) "Repeats" else "Pull request",
            half = true,
            trailing = { BarButton("Done", { sheet = null }, strong = true) },
        ) {
            when (s) {
                AgentSheet.team -> TeamView(agent = id, team = d?.team)
                AgentSheet.plan -> PlanView(items = d?.plan ?: emptyList())
                AgentSheet.repeats -> RepeatsList(agent = id, prompt = d?.steps?.lastOrNull()?.prompt ?: "")
                AgentSheet.pr -> PRView(agent = id, pr = agent?.pr, items = d?.prItems ?: emptyList())
            }
        }
    }

    FieldAlert(
        show = renaming, title = "Rename", placeholder = "Name", value = newTitle, onValue = { newTitle = it },
        actions = listOf(PageAlertAction("Save", enabled = newTitle.isNotBlank()) { link.rename(id, newTitle) }),
        onDismiss = { renaming = false },
    )
    FieldAlert(
        show = noteForMac, title = "Note for my Mac",
        message = "It goes to Notes on ${Machine.your}, linked to this agent. The Mac reminds you when you're back.",
        placeholder = "Check this when I'm back", value = macNote, onValue = { macNote = it },
        actions = listOf(PageAlertAction("Save") { if (macNote.isNotBlank()) link.save(agent = id, text = macNote) }),
        onDismiss = { noteForMac = false },
    )
    FieldAlert(
        show = noting, title = "Your note", placeholder = "Only you see this", value = note, onValue = { note = it },
        actions = listOf(PageAlertAction("Save") { link.memo(id, note) }),
        onDismiss = { noting = false },
    )
    FieldAlert(
        show = keeping != null,
        title = if (keeping == true) "Commit this work" else "Put it in your folder",
        message = if (keeping == true) "Commits everything this agent changed on your branch, as you." else "Copies the changes into your folder, not committed.",
        placeholder = if (keeping == true) "Commit message" else null, value = keepMessage, onValue = { keepMessage = it },
        actions = listOf(PageAlertAction(if (keeping == true) "Commit" else "Put in folder") { link.keep(id, commit = keeping == true, message = keepMessage) }),
        onDismiss = { keeping = null },
    )
    FieldAlert(
        show = challenging, title = "Adversarial review",
        message = "A fresh agent tries to break what changed and reports what it finds, worst first. No code changes yet.",
        placeholder = "Focus on (optional)", value = focus, onValue = { focus = it },
        actions = listOf(PageAlertAction("Start") { link.challenge(id, focus = focus); focus = "" }),
        onDismiss = { challenging = false },
    )
    Confirm(
        show = confirmForget, title = "Delete this task for good?",
        message = "Its steps and its copy of the code are removed from ${Machine.your}. This can't be undone.",
        buttons = listOf(DialogButton("Delete for good", destructive = true) { link.forget(id); router.back() }),
        onDismiss = { confirmForget = false },
    )
    Confirm(
        show = confirmDone, title = "It's still working. Mark it done?", message = "It stops where it is.",
        buttons = listOf(DialogButton("Stop and mark done") { link.stop(id, all = true); link.markDone(id) }),
        onDismiss = { confirmDone = false },
    )
    Confirm(
        show = confirmTeamOff, title = "Turn Team mode off now?", message = "The team stops where it is. Your next message runs solo.",
        buttons = listOf(DialogButton("Turn it off") { link.teamTab(id, on = false) }),
        onDismiss = { confirmTeamOff = false },
    )
    Confirm(
        show = confirmDiscard, title = "Discard this agent?", message = "Its work is thrown away. It waits in History until you delete it on ${Machine.your}.",
        buttons = listOf(DialogButton("Discard", destructive = true) { if (anyBusy) link.stop(id, all = true); link.discard(id) }),
        onDismiss = { confirmDiscard = false },
    )
}

@Composable
private fun StatusLine(a: Agent, meta: Boolean = true, fill: Boolean, working: Boolean, pills: @Composable () -> Unit) {
    val link = LocalLink.current
    // In a pull request's chat: the agent is at work here, whatever its main chat is doing.
    val state = if (working) "working" else a.state
    val s = StageStyle.of(state)
    // The time redraws every 30 seconds, like TimelineView(.periodic(by: 30)).
    val tick by produceState(0) { while (true) { delay(30_000); value++ } }
    Row(if (fill) Modifier.fillMaxWidth() else Modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (state == "working") Spinner(12.dp, s.color) else StageDot(state, 8.dp)
        Text(
            if (working) s.label else if (a.closedBy == "merged") "Merged" else if (a.closedBy == "closed") "PR closed" else if (a.live) (if (a.state == "idle" && a.active) "Finished" else s.label) else (if (a.discarded == true) "Discarded" else "Done"),
            style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = s.color, maxLines = 1, softWrap = false,
        )
        if (!meta) {
        } else if (!link.demo && link.status != Link.Status.online) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(
                    sym(if (link.status == Link.Status.connecting) "antenna.radiowaves.left.and.right" else if (link.status == Link.Status.macAway) "moon.zzz.fill" else "wifi.slash"),
                    null, Modifier.size(12.dp), tint = C.amber,
                )
                Text(
                    (if (link.status == Link.Status.connecting) "Connecting" else if (link.status == Link.Status.macAway) "Mac away" else "Offline") + (if (link.waiting > 0) " · ${link.waiting} to send" else ""),
                    style = fs(Fs.caption).copy(fontWeight = FontWeight.Medium), color = C.amber, maxLines = 1, softWrap = false,
                )
            }
        } else if (link.detailStale && !link.demo && link.detail?.agent?.id == a.id) {
            Text("Updating…", style = fs(Fs.subheadline), color = C.dim, maxLines = 1, softWrap = false)
        } else {
            Text(tick.let { Fmt.ago(a.at) }, style = fs(Fs.subheadline), color = C.dim, maxLines = 1, softWrap = false)
        }
        if (fill) Spacer(Modifier.weight(1f).widthIn(min = 4.dp)) else Spacer(Modifier.width(4.dp))
        pills()
    }
}

/** Like ViewThatFits(in: .horizontal): the first option that fits the width, else the last. */
@Composable
private fun FitFirst(options: List<@Composable (fill: Boolean) -> Unit>, modifier: Modifier = Modifier) {
    SubcomposeLayout(modifier) { c ->
        var pick = options.lastIndex
        for (i in options.indices) {
            val w = subcompose("m$i") { options[i](false) }.maxOfOrNull { it.measure(Constraints()).width } ?: 0
            if (w <= c.maxWidth) { pick = i; break }
        }
        val ps = subcompose("f$pick") { options[pick](true) }.map { it.measure(c.copy(minWidth = 0)) }
        val h = ps.maxOfOrNull { it.height } ?: 0
        layout(c.maxWidth, h) { ps.forEach { it.placeRelative(0, 0) } }
    }
}

/**
 * Team mode, pinned above the chat: the six stages, what it's doing now, and the one button
 * you need (approve the brief, or carry on). Tap it for the brief and every round.
 * `stage` is the agent row's team stage, for before the detail has loaded.
 */
@Composable
fun TeamBar(agent: String, team: Team?, stage: String?, chevron: Boolean = true, open: () -> Unit) {
    val link = LocalLink.current
    val st = team?.stage ?: stage ?: "understanding"
    val reached: Int = teamAt[st] ?: run {
        val t = team
        if (t == null || t.brief == null) 0
        else {
            val r = t.rounds.lastOrNull()
            if (r == null) 2 else if (r.verdict != null) 4 else if (r.checks.isEmpty()) 2 else 3
        }
    }
    val held = st in listOf("stuck", "paused", "stopped")
    val working = st in listOf("understanding", "building", "fixing", "proving", "challenging")
    val shape = RoundedCornerShape(14.dp)

    Column(
        Modifier.fillMaxWidth()
            .clip(shape)
            .background(C.panel, shape)
            .border(1.dp, C.line, shape)
            .clickable(onClickLabel = "Shows the brief and every round", onClick = open)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            for (i in 0 until 6) {
                Box(
                    Modifier.weight(1f).height(4.dp).background(
                        if (i < reached || (st == "done" && i == reached)) C.add else if (i == reached) (if (held) C.amber else C.accent) else C.raised,
                        CircleShape,
                    ),
                )
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (working) Spinner(12.dp)
            else Icon(
                sym(if (st == "done") "checkmark.circle.fill" else if (st == "brief") "pencil.and.list.clipboard" else "pause.circle.fill"), null, Modifier.size(18.dp),
                tint = if (st == "done") C.add else if (st == "brief") C.accent else C.amber,
            )
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(
                    if (st == "paused" && team?.handoff != null) "Waiting for you to run its steps" else teamNow[st] ?: st.replaceFirstChar { it.uppercase() },
                    style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Text(
                    "Team · ${teamSteps[minOf(5, reached)]}${if (team?.rounds?.isEmpty() == false) " · round ${team.rounds.size}" else ""}",
                    style = fs(Fs.caption), color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.width(6.dp))
            if (st == "brief") {
                PageButton("Approve", { link.team(agent, "approve") }, prominent = true, capsule = true, small = true, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold))
            } else if (held) {
                PageButton("Carry on", { link.team(agent, "resume") }, prominent = true, capsule = true, small = true, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold))
            }
            if (chevron) Icon(sym("chevron.right"), null, Modifier.size(14.dp), tint = C.dim.copy(alpha = 0.7f))
        }
    }
}

private val teamSteps = listOf("Understand", "Approve", "Build", "Check", "Challenge", "Done")
private val teamAt = mapOf("understanding" to 0, "brief" to 1, "building" to 2, "fixing" to 2, "proving" to 3, "challenging" to 4, "done" to 5)
private val teamNow = mapOf(
    "understanding" to "Reading the code, writing a brief",
    "brief" to "Brief ready for you",
    "building" to "Building the brief",
    "fixing" to "Fixing what the checks found",
    "proving" to "Running your checks",
    "challenging" to "A fresh adversary is reviewing",
    "done" to "Done",
    "stuck" to "Needs you",
    "paused" to "Paused",
    "stopped" to "Stopped",
)

// MARK: - Approvals

/** Not while your answer is on its way, or while the page is from before. */
private fun canAnswer(link: Link, p: Pending) = !link.answering(p.requestId) && (link.demo || !link.detailStale)

@Composable
private fun AnswerGoes(link: Link, p: Pending) {
    if (link.answering(p.requestId)) Text(if (link.status == Link.Status.online) "Sending your answer…" else "Your answer goes when ${Machine.your} is back.", style = fs(Fs.caption), color = C.dim)
}

@Composable
fun ApprovalCard(agent: String, pending: Pending) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    val clipboard = LocalClipboardManager.current
    var denying by remember { mutableStateOf(false) }
    var reason by remember { mutableStateOf("") }

    val on = canAnswer(link, pending)
    fun decide(decision: String) = link.answer(agent, step = pending.step, requestId = pending.requestId, decision = decision)
    val scope = rememberCoroutineScope()
    fun allow(decision: String) = scope.launch {
        if (confirmOwner(ctx, "Allow ${pending.tool} on ${Machine.your}")) link.answer(agent, step = pending.step, requestId = pending.requestId, decision = decision)
    }

    Column(
        Modifier.border(1.dp, C.amber.copy(alpha = 0.4f), RoundedCornerShape(16.dp)).card(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(sym("hand.raised.fill"), null, Modifier.size(16.dp), tint = C.amber)
            Text("Wants to use ${pending.tool}", style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = C.text)
        }
        if (pending.what.isNotEmpty()) {
            Box(
                Modifier.fillMaxWidth().background(C.raised, RoundedCornerShape(10.dp)).padding(10.dp)
                    .heightIn(max = 120.dp).verticalScroll(rememberScrollState()),
            ) {
                SelectionContainer { Text(pending.what, style = fsMono(Fs.footnote), color = C.text, modifier = Modifier.fillMaxWidth()) }
            }
        }
        pending.edit?.let { EditView(edit = it) }
        val does = pending.does
        if (does != null) {
            Text(does, style = fs(Fs.footnote), color = C.text)
        } else if (pending.why != null) {
            // A safety rule paused it; the Mac explains it in plain words a moment later.
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Spinner(12.dp)
                Text("Working out what this does…", style = fs(Fs.footnote), color = C.dim)
            }
        }
        (pending.risk ?: pending.why)?.let { risk ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(sym("exclamationmark.triangle"), null, Modifier.padding(top = 1.dp).size(14.dp), tint = C.amber)
                Text(risk, style = fs(Fs.footnote), color = C.amber)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PageButton("Deny", { denying = true }, Modifier.weight(1f), color = C.del, enabled = on)
            PageButton("Allow", { allow("allow") }, Modifier.weight(1f), prominent = true, color = C.add, enabled = on)
            val more = buildList {
                if (pending.canAlways == true) add(MenuItem("Always allow this", "checkmark.seal") { allow("always") })
                if (pending.tool == "Bash") add(MenuItem("I'll run it myself (copies it)", "terminal") {
                    clipboard.setText(AnnotatedString(pending.what))
                    decide("self")
                })
                add(MenuItem("Skip it", "forward") { decide("skip") })
            }
            Menu(more) { open ->
                Box(
                    Modifier.height(44.dp).clip(RoundedCornerShape(10.dp)).background(if (on) C.accent.copy(alpha = 0.15f) else C.raised).clickable(enabled = on, onClick = open)
                        .padding(horizontal = 10.dp).semantics { contentDescription = "More answers" },
                    contentAlignment = Alignment.Center,
                ) { Icon(sym("ellipsis"), null, Modifier.size(width = 30.dp, height = 22.dp), tint = if (on) C.accent else C.dim) }
            }
        }
        AnswerGoes(link, pending)
    }
    FieldAlert(
        show = denying, title = "Deny", placeholder = "Tell it why (optional)", value = reason, onValue = { reason = it },
        actions = listOf(PageAlertAction("Deny", destructive = true) { link.answer(agent, step = pending.step, requestId = pending.requestId, decision = "deny", note = reason) }),
        onDismiss = { denying = false },
    )
}

/** A question from the agent. Several come one at a time: picking an answer moves on to the next. */
@Composable
fun QuestionCard(agent: String, pending: Pending, questions: List<Question>) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    // Another question from the Mac starts clean.
    val picked = remember(pending.requestId) { mutableStateMapOf<String, Set<String>>() }
    val other = remember(pending.requestId) { mutableStateMapOf<String, String>() }
    var at by remember(pending.requestId) { mutableIntStateOf(0) }

    val on = canAnswer(link, pending)
    fun answered(q: Question) = !picked[q.question].isNullOrEmpty() || (other[q.question] ?: "").isNotBlank()
    val here = at.coerceIn(0, questions.lastIndex)
    val isLast = here == questions.lastIndex
    fun move(by: Int) { at = (at + by).coerceIn(0, questions.lastIndex) }

    fun pick(q: Question, label: String, on: Boolean) {
        Haptics.tap(ctx)
        val s = picked[q.question] ?: emptySet()
        if (q.multi == true) { picked[q.question] = if (on) s - label else s + label; return }
        picked[q.question] = if (on) emptySet() else setOf(label)
        if (on) return
        other.remove(q.question)
        // One choice is the whole answer: on to the next question by itself.
        val from = at
        if (from < questions.lastIndex) scope.launch { delay(220); if (at == from) move(1) }
    }

    fun send() {
        val answers = questions.associate { q ->
            val parts = q.options.map { it.label }.filter { picked[q.question]?.contains(it) == true } + listOfNotNull((other[q.question] ?: "").trim().ifEmpty { null })
            q.question to parts.joinToString(", ")
        }
        link.answer(agent, step = pending.step, requestId = pending.requestId, decision = "allow", answers = answers)
    }

    Column(
        Modifier.border(1.dp, C.accent.copy(alpha = 0.35f), RoundedCornerShape(16.dp)).card(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(Modifier.heightIn(min = 28.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(sym("questionmark.bubble.fill"), null, Modifier.size(16.dp), tint = C.accent)
            Text(questions[here].header ?: "It has a question", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.accent, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (questions.size > 1) {
                if (here > 0) Box(Modifier.size(width = 44.dp, height = 28.dp).clip(CircleShape).clickable { move(-1) }.semantics { contentDescription = "Back" }, contentAlignment = Alignment.Center) {
                    Icon(sym("chevron.left"), null, Modifier.size(20.dp), tint = C.dim)
                }
                Text("${here + 1} of ${questions.size}", style = fs(Fs.footnote).copy(fontFeatureSettings = "tnum"), color = C.dim, maxLines = 1)
            }
        }
        AnimatedContent(here, transitionSpec = { fadeIn(tween(180)) togetherWith fadeOut(tween(120)) }, label = "question") { i ->
            val q = questions.getOrNull(i) ?: return@AnimatedContent
            Column(Modifier.fillMaxWidth().heightIn(max = 340.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(q.question, style = fs(Fs.callout).copy(fontWeight = FontWeight.Medium), color = C.text, modifier = Modifier.padding(bottom = 2.dp))
                for (o in q.options) {
                    val on = picked[q.question]?.contains(o.label) == true
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 44.dp).clip(RoundedCornerShape(12.dp))
                            .background(if (on) C.accent.copy(alpha = 0.1f) else C.raised)
                            .clickable { pick(q, o.label, on) }
                            .semantics { selected = on }
                            .padding(horizontal = 12.dp, vertical = 11.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(
                            sym(if (on) (if (q.multi == true) "checkmark.square.fill" else "largecircle.fill.circle") else (if (q.multi == true) "square" else "circle")),
                            null, Modifier.size(20.dp), tint = if (on) C.accent else C.dim,
                        )
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(o.label, style = fs(Fs.subheadline), color = C.text)
                            o.description?.let { Text(it, style = fs(Fs.caption), color = C.dim) }
                        }
                    }
                }
                PlainField(
                    value = other[q.question] ?: "",
                    onValue = { v -> other[q.question] = v; if (q.multi != true && v.isNotEmpty()) picked[q.question] = emptySet() },
                    placeholder = "Something else…",
                    style = fs(Fs.subheadline),
                    modifier = Modifier.fillMaxWidth().background(C.raised, RoundedCornerShape(12.dp)),
                    pad = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
                )
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PageButton("Skip", { link.answer(agent, step = pending.step, requestId = pending.requestId, decision = "deny", note = "Skip the question and use your best judgement.") }, enabled = on)
            PageButton(
                if (isLast) "Answer" else "Next", { if (isLast) send() else move(1) }, Modifier.weight(1f), prominent = true,
                enabled = on && if (isLast) questions.all(::answered) else answered(questions[here]),
            )
        }
        AnswerGoes(link, pending)
    }
}

// MARK: - Small pieces this page needs (private helpers; candidates for Kit.kt)

/**
 * iOS .buttonStyle(.bordered) (tinted, translucent) or .borderedProminent (filled). `capsule` is
 * .buttonBorderShape(.capsule), `small` is .controlSize(.small).
 */
@Composable
internal fun PageButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    prominent: Boolean = false,
    color: Color = C.accent,
    enabled: Boolean = true,
    capsule: Boolean = false,
    small: Boolean = false,
    icon: String? = null,
    style: TextStyle = fs(Fs.body).copy(fontWeight = FontWeight.Medium),
) {
    val shape = if (capsule) CircleShape else RoundedCornerShape(10.dp)
    val bg = if (!enabled) C.raised else if (prominent) color else color.copy(alpha = 0.15f)
    val fg = if (!enabled) C.dim else if (prominent) MaterialTheme.colorScheme.onPrimary else color
    Row(
        modifier.heightIn(min = if (small) 32.dp else 44.dp).clip(shape).background(bg, shape).clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = if (small) 10.dp else 14.dp, vertical = if (small) 5.dp else 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    ) {
        if (icon != null) Icon(sym(icon), null, Modifier.size(16.dp), tint = fg)
        Text(text, style = style, color = fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** A one-line text field with a placeholder, in the app's font. */
@Composable
internal fun PlainField(value: String, onValue: (String) -> Unit, placeholder: String, modifier: Modifier = Modifier, style: TextStyle = fs(Fs.body), focus: FocusRequester? = null, pad: PaddingValues = PaddingValues(0.dp)) {
    BasicTextField(
        value = value, onValueChange = onValue,
        textStyle = style.copy(color = C.text), cursorBrush = SolidColor(C.accent),
        modifier = if (focus != null) modifier.focusRequester(focus) else modifier,
        decorationBox = { inner ->
            Box(Modifier.padding(pad)) {
                if (value.isEmpty()) Text(placeholder, style = style, color = C.dim, maxLines = 1)
                inner()
            }
        },
    )
}

internal data class PageAlertAction(val text: String, val destructive: Boolean = false, val enabled: Boolean = true, val action: () -> Unit)

/** An iOS .alert with a TextField in it (Rename, notes, Deny…). Confirm can't disable a button, so this can. */
@Composable
internal fun FieldAlert(
    show: Boolean,
    title: String,
    message: String? = null,
    placeholder: String?,
    value: String,
    onValue: (String) -> Unit,
    actions: List<PageAlertAction>,
    onDismiss: () -> Unit,
) {
    if (!show) return
    val focus = remember { FocusRequester() }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = C.panel,
        title = { Text(title, style = fs(Fs.headline), color = C.text) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (message != null) Text(message, style = fs(Fs.subheadline), color = C.secondary)
                if (placeholder != null) {
                    PlainField(
                        value, onValue, placeholder, focus = focus,
                        modifier = Modifier.fillMaxWidth().background(C.raised, RoundedCornerShape(8.dp)).border(1.dp, C.line, RoundedCornerShape(8.dp)).padding(horizontal = 10.dp, vertical = 8.dp),
                    )
                    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
                }
            }
        },
        confirmButton = {
            Column(horizontalAlignment = Alignment.End) {
                for (b in actions) TextButton(onClick = { onDismiss(); b.action() }, enabled = b.enabled) {
                    Text(b.text, style = fs(Fs.body).copy(fontWeight = FontWeight.SemiBold), color = if (!b.enabled) C.dim else if (b.destructive) C.del else C.accent)
                }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", style = fs(Fs.body), color = C.text) } },
    )
}

/** Another agent waiting for you, so you can go from one answer to the next without the list. */
@Composable
private fun NextUp(id: String) {
    val link = LocalLink.current
    val router = LocalRouter.current
    val waiting = link.agents.filter { it.id != id && it.state == "needs" }
    val a = waiting.firstOrNull() ?: return
    val more = waiting.size - 1
    AmberRow(a.title, if (more > 0) "and $more more need you" else "needs you") { link.openLine(a.id, null); router.open(Route.Agent(a.id)) }
}

@Composable
private fun AmberRow(title: String, rest: String, open: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().height(44.dp).clip(CircleShape).background(C.amber.copy(alpha = 0.1f))
            .clickable(onClickLabel = "Opens it", onClick = open)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.size(7.dp).background(C.amber, CircleShape))
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            Text(rest, style = fs(Fs.footnote), color = C.dim, maxLines = 1, softWrap = false)
        }
        Icon(sym("chevron.right"), null, Modifier.size(14.dp), tint = C.dim)
    }
}

/** Text picked in the chat, to quote in a reply. Each pick is new, even of the same words. */
internal class Quote(val text: String, /** False: your own words, put back as they were. */ val quote: Boolean = true) {
    /** In the box already. */
    var used = false
}

/** The reply box, on its own: typing recomposes only this box, never the chat above it. Drafts
 *  are saved when you pause, not on every letter. */
@Composable
private fun ReplyBox(
    id: String, agent: Agent?, busy: Boolean,
    /** This chat is at work, so the button stops it. */
    working: Boolean,
    /** It asked you a question: what you write is the answer (Forkspace 0.177). */
    asks: Boolean,
    tray: Tray, quoted: Quote?,
    /** Plan is offered here (Forkspace 0.209). */
    canPlan: Boolean = false,
    /** The latest step planned: Plan starts on, so a reply changes the plan. */
    planNow: Boolean = false,
) {
    val link = LocalLink.current
    val box = remember(id) { ComposerState(Drafts.get(id)) }
    val text = box.text
    val empty = text.isBlank() && tray.ready.isEmpty()
    /** You flipped Plan in this box. */
    var planFlip by remember(id) { mutableStateOf<Boolean?>(null) }
    var picks by remember(id) { mutableStateOf<List<String>>(emptyList()) }
    val planOn = canPlan && (planFlip ?: planNow)
    LaunchedEffect(text) {
        // An @ being typed at the end: the agent's files that match, from the Mac.
        val q = if (link.canMentions) Mention.typing(text) else null
        if (q == null) { if (picks.isNotEmpty()) picks = emptyList() }
        else {
            delay(200)
            if (link.demo) picks = Demo.mentions(q.q)
            else link.mentions(id, q.q) { got -> if (Mention.typing(box.text)?.q == q.q) picks = got }
        }
        delay(300)
        Drafts.set(id, text)
    }
    LaunchedEffect(id) {
        PlanChange.flow.collect { a -> if (a == id) { planFlip = true; box.focus() } }
    }
    DisposableEffect(box) { onDispose { Drafts.set(id, box.text) } }
    LaunchedEffect(quoted) {
        val q = quoted?.takeIf { !it.used } ?: return@LaunchedEffect
        q.used = true
        val end = if (q.quote) "\n\n" else ""
        box.put(if (box.text.isEmpty()) q.text + end else "${box.text}\n\n${q.text}$end")
        box.focus()
    }

    fun send() {
        val t = box.text.trim()
        if ((t.isEmpty() && tray.ready.isEmpty()) || tray.uploading) return
        val files = tray.ready
        box.clear()
        Drafts.set(id, "")
        tray.clear()
        Sending.reply(id, t, files, link.detail?.takeIf { it.agent.id == id }, link, plan = planOn)
        planFlip = null
        picks = emptyList()
    }

    fun put(path: String) {
        val q = Mention.typing(box.text) ?: return
        box.put(box.text.take(q.start) + Mention.text(path) + (if (path.endsWith("/")) "" else " "))
        picks = emptyList()
        box.focus()
    }
    ComposerTest.Sends(::send)

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (picks.isNotEmpty()) MentionPicks(picks) { put(it) }
        TrayRow(tray)
        Row(verticalAlignment = Alignment.Bottom) {
            AttachButton(tray)
            Box(Modifier.weight(1f)) {
                val shape = RoundedCornerShape(22.dp)
                ComposerField(
                    box, if (asks) "Type your answer…" else if (agent?.team == "next") "Reply to start a team…" else if (busy) "Tell it something now…"
                        else if (planOn) (if (planNow) "What should change?" else "What should it plan?") else "Reply…",
                    Modifier.fillMaxWidth().background(C.panel, shape).border(1.dp, if (box.focused) C.accent.copy(alpha = 0.6f) else C.line, shape),
                    pad = PaddingValues(start = 16.dp, end = if (canPlan) 100.dp else 46.dp, top = 11.dp, bottom = 11.dp),
                )
                if (canPlan) PlanToggle(planOn, Modifier.align(Alignment.BottomEnd).padding(end = 44.dp, bottom = 5.dp)) { planFlip = !planOn }
                // 44 to tap, 34 to see.
                val stop = empty && working && tray.isEmpty
                Box(
                    Modifier.align(Alignment.BottomEnd).size(44.dp).clip(CircleShape)
                        .clickable(enabled = stop || !(empty || tray.uploading)) { if (stop) link.stop(id) else send() }
                        .semantics { contentDescription = if (stop) "Stop" else "Send" },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(Modifier.size(34.dp).background(if (empty) C.raised else C.accent, CircleShape), contentAlignment = Alignment.Center) {
                        if (stop) Icon(sym("stop.fill"), null, Modifier.size(16.dp), tint = C.text)
                        else Icon(sym("arrow.up"), null, Modifier.size(18.dp), tint = if (empty) C.dim else Color.White)
                    }
                }
            }
        }
    }
}

/** Plan by the message box: it reads the code and writes a plan for you to approve, changing nothing. */
@Composable
fun PlanToggle(on: Boolean, modifier: Modifier = Modifier, flip: () -> Unit) {
    Box(
        modifier.height(34.dp).clip(CircleShape).background(if (on) C.accent else C.raised).clickable(onClick = flip)
            .semantics {
                contentDescription = "Plan, ${if (on) "On" else "Off"}. " + if (on) "It reads the code and writes a plan for you to approve, changing nothing" else "Plan first: a plan to approve before it changes anything"
            }
            .padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) { Text("Plan", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = if (on) C.page else C.dim) }
}

/** @ a file: mentions as the Mac reads them (shared/mentions.ts). */
object Mention {
    data class Typing(val start: Int, val q: String)
    private val res = listOf(Regex("""(^|[\s(])@("?)([^\s"@]*)$"""), Regex("""(^|[\s(])@(")([^"\n@]*)$"""))

    /** The mention being typed at the end of the text: where its @ is, and what's typed after it. */
    fun typing(text: String): Typing? {
        for (re in res) {
            val m = re.find(text) ?: continue
            val lead = m.groups[1]?.value?.length ?: 0
            return Typing(m.range.first + lead, m.groups[3]?.value ?: "")
        }
        return null
    }
    /** What goes in the box for a path. */
    fun text(p: String): String = if (p.any { it.isWhitespace() }) "@\"$p\"" else "@$p"
}

/** The files and folders that match what's typed after @. Tap one to put it in. */
@Composable
fun MentionPicks(paths: List<String>, pick: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (p in paths) {
            Row(
                Modifier.widthIn(max = 260.dp).height(30.dp).clip(CircleShape).background(C.panel).border(1.dp, C.line, CircleShape)
                    .clickable { pick(p) }.semantics { contentDescription = "Mention $p" }.padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Icon(sym(if (p.endsWith("/")) "folder" else "doc"), null, Modifier.size(12.dp), tint = C.dim)
                Text(p, style = fsMono(Fs.caption), color = C.text, maxLines = 1, overflow = TextOverflow.StartEllipsis)
            }
        }
    }
}
