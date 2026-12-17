package com.nikhils4.forkspace.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.HourglassEmpty
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.nikhils4.forkspace.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

// The phone's home screen is the desktop's sidebar: Projects, then Agents grouped by project,
// in the desktop's order (Needs you, Failed, Ready, Working), with running sub-agents under them.

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SidebarHome() {
    val link = LocalLink.current
    val router = LocalRouter.current
    // Debug: -query <text> fills the search, for screenshots.
    var query by remember { mutableStateOf(DebugArgs.arg("-query") ?: "") }
    var refreshing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Column(Modifier.fillMaxSize().background(C.page)) {
        val macs = LocalMacs.current
        PageBar(if (macs.many) link.macName else "Forkspace", large = true, onBack = null, actions = {
            RoundIcon("plus", "New agent", { router.compose = ComposeRequest() })
        }, leading = if (macs.many) ({ MacSwitcher() }) else null)
        SearchField(query, { query = it }, "Search agents, history and to-dos")
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { link.refreshPrefs(); refreshing = true; scope.launch { delay(600); refreshing = false } },
            modifier = Modifier.fillMaxSize(),
        ) {
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                StatusNotes()
                SidebarContent(query = query, compact = false)
            }
        }
    }
}

/** Connection, an old Mac, a slow answer, the first load. Shown above every list. */
@Composable
fun StatusNotes() {
    val link = LocalLink.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        ConnectionBar()
        if (link.status == Link.Status.online && link.proto < 2) {
            Note("arrow.down.circle.fill", "Update Forkspace on your Mac (Settings, Updates) to see history, projects, plans, changes and team mode here.", C.amber)
        }
        if ((link.status == Link.Status.offline || link.status == Link.Status.macAway) && !link.loaded && !link.demo) {
            // Nothing to show yet: say what to check, and offer another go, instead of an empty list.
            Column(
                Modifier.fillMaxWidth()
                    .background(C.panel, RoundedCornerShape(14.dp))
                    .border(1.dp, C.line, RoundedCornerShape(14.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text("Waiting for ${link.macName}", style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = C.text)
                Text("Your agents show here once it answers. On the Mac, check Forkspace is open and Settings, Phone, Phone link is on.", style = fs(Fs.footnote), color = C.secondary)
                OutlinedButton(
                    onClick = { link.connect() },
                    shape = CircleShape,
                    border = null,
                    colors = ButtonDefaults.outlinedButtonColors(containerColor = C.accent.copy(alpha = 0.14f), contentColor = C.accent),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                ) {
                    Icon(sym("arrow.clockwise"), null, Modifier.size(15.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Try again", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold))
                }
            }
        }
        if (link.status == Link.Status.online && !link.loaded && !link.demo) {
            if (link.slow) {
                Note("hourglass", "${link.macName} is slow to answer. Is Forkspace open on it, and updated?", C.amber)
            } else {
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Spinner(16.dp)
                    Text("Loading from ${link.macName}…", style = fs(Fs.footnote), color = C.secondary)
                }
            }
        }
    }
}

@Composable
private fun Note(icon: String, text: String, color: Color) {
    Row(
        Modifier.fillMaxWidth().background(color.copy(alpha = 0.1f), RoundedCornerShape(12.dp)).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // "hourglass" has no SF name in Sym.kt; the Material hourglass stands in.
        Icon(if (icon == "hourglass") Icons.Rounded.HourglassEmpty else sym(icon), null, Modifier.size(18.dp), tint = color)
        Text(text, style = fs(Fs.footnote), color = C.text, modifier = Modifier.weight(1f))
    }
}

@Composable
fun SidebarContent(query: String = "", compact: Boolean = false) {
    val link = LocalLink.current
    val router = LocalRouter.current

    fun matches(a: Agent): Boolean =
        query.isEmpty() || a.title.contains(query, ignoreCase = true) || a.last.contains(query, ignoreCase = true) ||
            (link.project(a.project)?.name?.contains(query, ignoreCase = true) ?: false)

    // The desktop's open agents: what needs you, then Active and Idle like its sidebar.
    val rows = link.agents.filter(::matches)
    val sections = listOf(
        Triple("needs", "Needs you", rows.filter { it.state == "needs" }),
        Triple("working", "Active", rows.filter { it.state != "needs" && it.active }),
        Triple("idle", "Idle", rows.filter { !it.active }),
    ).filter { it.third.isNotEmpty() }

    // MARK: search beyond the open agents: History, to-dos and projects
    val oldHits = link.history.filter(::matches).take(20)
    // One shared list: search it once, not once per project.
    val todoHits = (if (link.projects.sharedTodos) link.projects.take(1) else link.projects).flatMap { p -> (p.todos ?: emptyList()).filter { it.status != "done" && it.text.contains(query, ignoreCase = true) }.map { p to it } }
    val projectHits = link.projects.filter { it.name.contains(query, ignoreCase = true) }
    val anyHits = sections.isNotEmpty() || oldHits.isNotEmpty() || todoHits.isNotEmpty() || projectHits.isNotEmpty()

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        // agents
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            if (sections.isEmpty() && link.loaded && (query.isEmpty() || !anyHits)) {
                Column(Modifier.fillMaxWidth().padding(vertical = 24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(if (query.isEmpty()) "No agents open." else "Nothing matches.", style = fs(Fs.subheadline), color = C.dim)
                    if (query.isEmpty()) {
                        OutlinedButton(
                            onClick = { router.compose = ComposeRequest() },
                            border = null,
                            colors = ButtonDefaults.outlinedButtonColors(containerColor = C.accent.copy(alpha = 0.14f), contentColor = C.accent),
                        ) { Text("Start one", style = fs(Fs.body)) }
                    }
                }
            }
            for ((st, name, list) in sections) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Header(name) { Text("${list.size}", style = fs(Fs.caption).copy(fontFeatureSettings = "tnum"), color = StageStyle.of(st).color) }
                    Panel {
                        list.forEachIndexed { i, a ->
                            if (i > 0) Hairline(40.dp)
                            SideAgentRow(a, compact = compact, pill = a.state == "ready" || a.state == "failed")
                        }
                    }
                }
            }
        }
        // projects
        if (query.isEmpty() && !compact && (link.loaded || link.projects.isNotEmpty() || link.demo)) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Header("Projects")
                Panel {
                    if (link.projects.isEmpty() && link.loaded) {
                        Text("No projects. Add one in Forkspace on your Mac.", style = fs(Fs.footnote), color = C.dim, modifier = Modifier.padding(14.dp))
                    }
                    link.projects.forEachIndexed { i, p ->
                        if (i > 0) Hairline(54.dp)
                        Box(Modifier.clickable { router.open(Route.Project(p.id)) }) { ProjectRow(p) }
                    }
                }
            }
        }
        // found
        if (query.isNotEmpty()) {
            if (projectHits.isNotEmpty()) {
                Group("Projects", projectHits.size) {
                    projectHits.forEachIndexed { i, p ->
                        if (i > 0) Hairline(54.dp)
                        Box(Modifier.clickable { router.open(Route.Project(p.id)) }) { ProjectRow(p) }
                    }
                }
            }
            if (oldHits.isNotEmpty()) {
                Group("In History", oldHits.size) {
                    oldHits.forEachIndexed { i, a ->
                        if (i > 0) Hairline(40.dp)
                        Row(
                            Modifier.fillMaxWidth().clickable { router.open(Route.Agent(a.id)) }.padding(horizontal = 14.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Icon(sym(if (a.discarded == true) "trash" else "checkmark.circle"), null, Modifier.width(16.dp).size(16.dp), tint = C.dim)
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(a.title, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                Text("${link.project(a.project)?.name ?: ""} · ${Fmt.ago(a.at)}", style = fs(Fs.caption), color = C.dim)
                            }
                        }
                    }
                }
            }
            if (todoHits.isNotEmpty()) {
                Group("To-dos", todoHits.size) {
                    todoHits.forEachIndexed { i, (p, t) ->
                        if (i > 0) Hairline(40.dp)
                        Row(
                            Modifier.fillMaxWidth().clickable {
                                Prefs.setString("todoProject", p.id)
                                router.tab = Tab.todo
                            }.padding(horizontal = 14.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Box(Modifier.width(16.dp), contentAlignment = Alignment.Center) { PriorityIcon(t.priority ?: 0, faint = true) }
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(t.text, style = fs(Fs.subheadline), color = C.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                if (!link.projects.sharedTodos) Text(p.name, style = fs(Fs.caption), color = C.dim)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Group(title: String, n: Int, rows: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Header(title) { Text("$n", style = fs(Fs.caption).copy(fontFeatureSettings = "tnum"), color = C.dim) }
        Panel(rows)
    }
}

/** Rows on the panel colour, rounded 14, with a hairline border. */
@Composable
private fun Panel(rows: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth()
            .background(C.panel, RoundedCornerShape(14.dp))
            .border(1.dp, C.line, RoundedCornerShape(14.dp)),
    ) { rows() }
}

@Composable
private fun Hairline(leading: Dp) {
    Box(Modifier.padding(start = leading).fillMaxWidth().height(1.dp).background(C.line))
}

@Composable
private fun Header(title: String, trailing: (@Composable () -> Unit)? = null) {
    Row(Modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            title.uppercase(),
            style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold, letterSpacing = if (Look.text == TextFont.mono) 0.sp else 0.5.sp),
            color = C.dim,
        )
        trailing?.invoke()
    }
}

/** A coloured initial for a project, like the desktop's project mark. */
@Composable
fun ProjectMark(name: String, size: Dp = 28.dp) {
    // iOS's system indigo, teal, orange, pink, blue, green, purple and brown.
    val palette = listOf(0xFF5856D6, 0xFF30B0C7, 0xFFFF9500, 0xFFFF2D55, 0xFF007AFF, 0xFF34C759, 0xFFAF52DE, 0xFFA2845E).map { Color(it) }
    val color = palette[(Math.abs(name.codePoints().asLongStream().sum()) % palette.size).toInt()]
    Box(
        Modifier.size(size).background(Brush.verticalGradient(listOf(lerp(color, Color.White, 0.12f), color)), RoundedCornerShape(size * 0.28f)),
        contentAlignment = Alignment.Center,
    ) {
        Text(name.take(1).uppercase(), style = TextStyle(fontSize = (size.value * 0.5f).sp, fontWeight = FontWeight.Bold), color = Color.White)
    }
}

@Composable
fun ProjectRow(project: Project) {
    val link = LocalLink.current
    val list = link.agents.filter { it.project == project.id }
    val needs = list.count { it.state == "needs" }
    val ready = list.count { it.state == "ready" }
    val working = list.count { it.state == "working" }
    Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        ProjectMark(project.name)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(project.name, style = fs(Fs.body).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            project.path?.let { Text(it, style = fsMono(Fs.caption2), color = C.tertiary, maxLines = 1, overflow = TextOverflow.StartEllipsis) }
        }
        when {
            needs > 0 -> Chip("Needs you", color = C.amber)
            ready > 0 -> Chip("$ready ready", color = C.add)
            working > 0 -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                StageDot("working", 7.dp)
                Text("$working", style = fs(Fs.caption).copy(fontFeatureSettings = "tnum"), color = C.secondary)
            }
            else -> Box(Modifier.size(7.dp).background(C.dim.copy(alpha = 0.6f), CircleShape))
        }
        Icon(sym("chevron.right"), null, Modifier.size(14.dp), tint = C.tertiary)
    }
}

/** Move an agent between Active and Idle. The Mac and your other phone follow. */
fun shelfItem(link: Link, agent: Agent) =
    MenuItem(if (agent.active) "Move to Idle" else "Move to Active", if (agent.active) "moon.zzz.fill" else "bolt.fill") { link.shelve(agent.id, if (agent.active) "idle" else "active") }

/** An agent in the sidebar: state, title, what it last did, and its running sub-agents. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun SideAgentRow(agent: Agent, compact: Boolean = false, pill: Boolean = true) {
    val link = LocalLink.current
    val router = LocalRouter.current
    var confirming by remember { mutableStateOf<String?>(null) }
    val live = agent.state == "working" || agent.state == "needs"

    val items = buildList {
        add(MenuItem("Open", "arrow.up.right") { router.open(Route.Agent(agent.id)) })
        if (!agent.held) add(shelfItem(link, agent))
        add(MenuItem("Adversarial review", "shield.lefthalf.filled") { link.challenge(agent.id) })
        if (live) add(MenuItem("Stop", "stop.fill", destructive = true) { link.stop(agent.id) })
        add(MenuItem("Mark done", "checkmark.circle") { if (live) confirming = "done" else link.markDone(agent.id) })
        add(MenuItem("Discard", "trash", destructive = true) { confirming = "discard" })
    }

    Menu(items) { openMenu ->
        Column(Modifier.fillMaxWidth()) {
            Row(
                Modifier.fillMaxWidth()
                    .combinedClickable(onClick = { link.openLine(agent.id, null); router.open(Route.Agent(agent.id)) }, onLongClick = openMenu)
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(Modifier.size(16.dp, 18.dp), contentAlignment = Alignment.Center) {
                    if (agent.state == "working") Spinner(11.dp) else StageDot(agent.state, 9.dp)
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(agent.title, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = if (compact) 1 else 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        if (pill && agent.state != "working") PillView(agent.state)
                    }
                    if (!compact) {
                        val ask = agent.ask
                        val what = ask?.what
                        if (ask != null && ask.question != true && !what.isNullOrEmpty()) {
                            Text("${ask.tool}: $what", style = fsMono(Fs.caption), color = C.amber, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        } else {
                            Text(agent.last, style = fs(Fs.caption), color = C.secondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            val p = if (link.projects.size > 1) link.project(agent.project) else null
                            if (p != null) Text(p.name, style = fs(Fs.caption2).copy(fontWeight = FontWeight.Medium), color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                            agent.team?.let { t -> Chip(if (t == "next") "Team next" else "Team", "person.3.fill", C.accent) }
                            agent.pr?.takeIf { agent.prs == null }?.let { pr -> Chip("#${pr.number} ${pr.label}", "arrow.triangle.pull", if (pr.state == "MERGED") C.merged else if (pr.bad) C.del else C.accent) }
                            Spacer(Modifier.weight(1f))
                            Text(Fmt.ago(agent.at), style = fs(Fs.caption2), color = C.tertiary)
                            if ((agent.files ?: 0) > 0) DiffChip(agent.add ?: 0, agent.del ?: 0)
                        }
                    }
                }
            }
            for (s in agent.subs ?: emptyList()) {
                Row(
                    Modifier.fillMaxWidth()
                        .combinedClickable(onClick = { router.open(Route.Agent(agent.id)) }, onLongClick = openMenu)
                        .padding(start = 40.dp, end = 14.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Icon(sym("arrow.turn.down.right"), null, Modifier.size(12.dp), tint = C.tertiary)
                    Text(s.what, style = fs(Fs.caption), color = C.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    s.tools?.takeIf { it > 0 }?.let { n -> Text("$n tool${if (n == 1) "" else "s"}", style = fs(Fs.caption2).copy(fontFeatureSettings = "tnum"), color = C.tertiary) }
                    s.start?.takeIf { it > 0 }?.let { st -> Ticking(st) }
                    Spinner(11.dp)
                }
            }
            PrRows(agent)
            val ask = agent.ask
            if (!compact && agent.state == "needs" && ask != null) QuickAnswer(agent, ask)
        }
    }

    Confirm(
        show = confirming != null,
        title = if (confirming == "done") "It's still working. Mark it done?" else "Discard “${agent.title}”?",
        message = if (confirming == "done") "It stops where it is." else "Its work is thrown away. It waits in History until you delete it on your Mac.",
        buttons = if (confirming == "done") listOf(DialogButton("Stop and mark done") { link.stop(agent.id); link.markDone(agent.id) })
        else listOf(DialogButton("Discard", destructive = true) {
            if (live) link.stop(agent.id)
            link.discard(agent.id)
        }),
        onDismiss = { confirming = null },
    )
}

/** How long a sub-agent has run, ticking every second. */
@Composable
private fun Ticking(start: Double) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(start) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    Text(Fmt.dur(maxOf(1000.0, now - start)) ?: "", style = fs(Fs.caption2).copy(fontFeatureSettings = "tnum"), color = C.tertiary)
}

@Composable
private fun PillView(state: String) {
    val s = StageStyle.of(state)
    Text(
        s.label, style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold), color = s.color,
        modifier = Modifier.background(s.color.copy(alpha = 0.13f), CircleShape).padding(horizontal = 7.dp, vertical = 2.dp),
    )
}

/** Every agent you finished, kept or discarded, newest first, by day. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HistoryView() {
    val link = LocalLink.current
    val router = LocalRouter.current
    var query by remember { mutableStateOf("") }
    var forgetting by remember { mutableStateOf<Agent?>(null) }

    val days: List<Pair<String, List<Agent>>> = run {
        val list = link.history.filter { a ->
            query.isEmpty() || a.title.contains(query, ignoreCase = true) || a.last.contains(query, ignoreCase = true) ||
                (link.project(a.project)?.name?.contains(query, ignoreCase = true) ?: false)
        }
        val out = mutableListOf<Pair<String, MutableList<Agent>>>()
        for (a in list) {
            val key = dayKey(a.atMs)
            if (out.lastOrNull()?.first == key) out.last().second.add(a) else out.add(key to mutableListOf(a))
        }
        out
    }

    Column(Modifier.fillMaxSize().background(C.page)) {
        PageBar("History", large = true, onBack = null)
        SearchField(query, { query = it }, "Search history")
        LazyColumn(Modifier.fillMaxSize()) {
            item { Box(Modifier.padding(horizontal = 16.dp)) { StatusNotes() } }
            if (days.isEmpty() && link.loaded) {
                item {
                    EmptyNote("clock", if (query.isEmpty()) "No history yet" else "Nothing matches", if (query.isEmpty()) "Agents you mark done, keep or discard land here." else null)
                }
            }
            items(days, key = { it.first }) { (day, list) ->
                ListSection(header = day) {
                    list.forEachIndexed { i, a ->
                        val canReopen = a.discarded != true && a.closedBy == null
                        val menu = buildList {
                            add(MenuItem("Open", "arrow.up.right") { router.open(Route.Agent(a.id)) })
                            if (canReopen) add(MenuItem("Reopen", "arrow.uturn.backward") { link.reopen(a.id) })
                            add(MenuItem("Delete for good", "trash", destructive = true) { forgetting = a })
                        }
                        Menu(menu) { open ->
                            ListRow(
                                last = i == list.size - 1,
                                modifier = Modifier.combinedClickable(onClick = { router.open(Route.Agent(a.id)) }, onLongClick = open),
                            ) {
                                val icon = if (a.discarded == true) "trash" else if (a.kept?.mode == "commit") "checkmark.seal.fill" else if (a.kept != null) "folder.fill" else "checkmark.circle"
                                Box(Modifier.width(20.dp), contentAlignment = Alignment.Center) {
                                    Icon(sym(icon), null, Modifier.size(18.dp), tint = if (a.discarded == true) C.secondary else C.add)
                                }
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text(a.title, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text(link.project(a.project)?.name ?: "", style = fs(Fs.caption), color = C.secondary)
                                        a.kept?.let { k ->
                                            Text(if (k.mode == "commit") "Committed${k.commit?.let { " ${it.take(7)}" } ?: ""}" else "In your folder", style = fs(Fs.caption), color = C.add)
                                        }
                                        if (a.discarded == true) Text("Discarded", style = fs(Fs.caption), color = C.secondary)
                                    }
                                }
                                if ((a.files ?: 0) > 0) DiffChip(a.add ?: 0, a.del ?: 0)
                            }
                        }
                    }
                }
            }
        }
    }

    val f = forgetting
    Confirm(
        show = f != null,
        title = "Delete “${f?.title ?: ""}” for good?",
        message = "Its steps and its copy of the code are removed from your Mac. This can't be undone.",
        buttons = listOf(DialogButton("Delete for good", destructive = true) { f?.let { link.forget(it.id) }; forgetting = null }),
        onDismiss = { forgetting = null },
    )
}

/** Today, Yesterday, or the day like the iPhone's: "Friday, Dec 12". */
private fun dayKey(ms: Long): String {
    val d = Calendar.getInstance().apply { timeInMillis = ms }
    val today = Calendar.getInstance()
    fun same(a: Calendar, b: Calendar) = a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR)
    if (same(d, today)) return "Today"
    if (same(d, today.apply { add(Calendar.DAY_OF_YEAR, -1) })) return "Yesterday"
    return SimpleDateFormat("EEEE, MMM d", Locale.getDefault()).format(Date(ms))
}

/** To-dos for every project, like the desktop's To-do panel. */
@Composable
fun AllTodosView() {
    val link = LocalLink.current
    var picked by remember { mutableStateOf(Prefs.string("todoProject") ?: "") }
    var editing by remember { mutableStateOf(false) }

    val project = if (link.projects.any { it.id == picked }) picked else link.projects.firstOrNull()?.id ?: ""
    val hasTodos = project.isNotEmpty() && !link.project(project)?.todos.isNullOrEmpty()
    LaunchedEffect(project) { editing = false }

    Column(Modifier.fillMaxSize().background(C.page)) {
        PageBar("To-do", large = true, onBack = null, actions = {
            if (hasTodos) BarButton(if (editing) "Done" else "Edit", { editing = !editing }, strong = editing)
        })
        Box(Modifier.padding(horizontal = 16.dp)) { StatusNotes() }
        if (link.projects.size > 1 && !link.projects.sharedTodos) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                for (p in link.projects) {
                    val open = (p.todos ?: emptyList()).count { it.status != "done" }
                    val on = project == p.id
                    Row(
                        Modifier.background(if (on) C.accent.copy(alpha = 0.16f) else C.raised, CircleShape)
                            .clickable { picked = p.id; Prefs.setString("todoProject", p.id) }
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        val st = fs(Fs.subheadline).copy(fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal)
                        Text(p.name, style = st, color = if (on) C.accent else C.text)
                        if (open > 0) Text("$open", style = st, color = C.secondary)
                    }
                }
            }
        }
        if (project.isEmpty()) {
            if (link.loaded || link.demo) EmptyNote("checklist", "No projects yet", "Add one in Forkspace on your Mac.")
            Spacer(Modifier.weight(1f))
        } else {
            TodosView(project, editing)
        }
    }
}

/** The iPhone's .searchable field under a large title. */
@Composable
private fun SearchField(text: String, onChange: (String) -> Unit, prompt: String) {
    Row(
        Modifier.padding(horizontal = 16.dp).padding(bottom = 8.dp).fillMaxWidth().height(38.dp)
            .background(C.raised, RoundedCornerShape(10.dp)).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(Icons.Rounded.Search, null, Modifier.size(18.dp), tint = C.secondary)
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (text.isEmpty()) Text(prompt, style = fs(Fs.body), color = C.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            BasicTextField(
                text, onChange, singleLine = true,
                textStyle = fs(Fs.body).copy(color = C.text), cursorBrush = SolidColor(C.accent),
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = prompt },
            )
        }
        if (text.isNotEmpty()) {
            Icon(sym("xmark.circle.fill"), "Clear", Modifier.size(18.dp).clickable { onChange("") }, tint = C.tertiary)
        }
    }
}

/** Paired with more than one Mac: pick which one the app shows. Each stays connected. */
@Composable
fun MacSwitcher() {
    val macs = LocalMacs.current
    var open by remember { mutableStateOf(false) }
    Box {
        Box {
            RoundIcon("desktopcomputer", "Switch Mac", { open = true })
            if (macs.links.any { it !== macs.active && it.needsCount > 0 }) {
                Box(Modifier.align(Alignment.TopEnd).padding(top = 2.dp, end = 2.dp).size(8.dp).background(C.amber, CircleShape))
            }
        }
        androidx.compose.material3.DropdownMenu(open, { open = false }, containerColor = C.raised) {
            for (l in macs.links) {
                val state = when (l.status) {
                    Link.Status.online -> if (l.needsCount > 0) "${l.needsCount} need you" else "Online"
                    Link.Status.connecting -> "Connecting"
                    else -> "Away"
                }
                androidx.compose.material3.DropdownMenuItem(
                    text = { Text("${l.macName} · $state", style = fs(Fs.body), color = C.text) },
                    leadingIcon = { Box(Modifier.size(20.dp)) { if (l === macs.active) Icon(sym("checkmark"), null, Modifier.size(20.dp), tint = C.accent) } },
                    onClick = { open = false; macs.show(l) },
                )
            }
            androidx.compose.material3.HorizontalDivider(color = C.line)
            androidx.compose.material3.DropdownMenuItem(
                text = { Text("Pair another Mac", style = fs(Fs.body), color = C.text) },
                leadingIcon = { Icon(sym("plus"), null, Modifier.size(20.dp), tint = C.text) },
                onClick = { open = false; macs.adding = macs.newLink() },
            )
        }
    }
}
