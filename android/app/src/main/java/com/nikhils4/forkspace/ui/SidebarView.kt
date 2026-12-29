package com.nikhils4.forkspace.ui

import androidx.compose.foundation.layout.offset
import androidx.compose.ui.draw.alpha
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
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
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.ripple
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.style.TextAlign
import com.nikhils4.forkspace.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

// The phone's home screen is the desktop's sidebar, a triage inbox: Needs you (a question or a
// failure), Running, then Done, with running sub-agents under them.

private data class HomeGroup(val id: String, val name: String, val list: List<Agent>)

/** The desktop's three groups: Needs you (a question or a failure), Running, Done. Same as client/Sidebar.tsx. */
object Triage {
    internal fun groups(rows: List<Agent>): List<Triple<String, String, List<Agent>>> = listOf(
        Triple("needs", "Needs you", rows.filter { it.state == "needs" || it.state == "failed" }),
        Triple("running", "Running", rows.filter { it.state == "working" }),
        Triple("done", "Done", rows.filter { it.state != "needs" && it.state != "failed" && it.state != "working" }),
    ).filter { it.third.isNotEmpty() }
}

private fun grouped(rows: List<Agent>): List<HomeGroup> = Triage.groups(rows).map { HomeGroup(it.first, it.second, it.third) }

/** What a search finds beyond the open agents. */
private class Found(val projects: List<Project>, val old: List<Agent>, val todos: List<Pair<Project, Todo>>) {
    val empty get() = projects.isEmpty() && old.isEmpty() && todos.isEmpty()
}

/** Home: what needs you, what's running, then the rest. Swipe a row to finish it or move it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SidebarHome() {
    val link = LocalLink.current
    val router = LocalRouter.current
    val ctx = LocalContext.current
    // Debug: -query <text> fills the search, for screenshots.
    var query by rememberSaveable { mutableStateOf(DebugArgs.arg("-query") ?: "") }
    /** Show one project's agents only. */
    var only by rememberSaveable { mutableStateOf<String?>(null) }
    var doneFolded by remember { mutableStateOf(Prefs.bool("doneFolded", false)) }
    var confirming by remember { mutableStateOf<Pair<Agent, String>?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val list = rememberLazyListState()
    val board = remember { SwipeBoard() }
    val focus = LocalFocusManager.current

    // Worked out when the agents or the search change, not on every redraw.
    val q = query
    val found by remember(link) { derivedStateOf { search(link, query) } }
    val groups by remember(link) {
        derivedStateOf {
            grouped(link.agents.distinctBy { it.id }.filter { a -> (only == null || a.project == only) && (query.isEmpty() || hit(link, a, query)) })
        }
    }
    /** Projects with agents open, busiest first: the filter row. */
    val busy by remember(link) {
        derivedStateOf {
            val n = link.agents.groupingBy { it.project }.eachCount()
            link.projects.mapNotNull { p -> n[p.id]?.let { p to it } }.sortedByDescending { it.second }
        }
    }
    val unsent = link.unsent
    val starting = Sending.starting(link).filter { m -> (only == null || m.project == only) && unsent.none { it.op == "new" && it.text == m.text } }

    LaunchedEffect(link.projects) { if (only != null && link.projects.none { it.id == only }) only = null }
    // Scrolling closes a swiped row and puts the keyboard away.
    LaunchedEffect(list) { snapshotFlow { list.isScrollInProgress }.collect { if (it) { board.open = null; focus.clearFocus() } } }
    BackHandler(q.isNotEmpty()) { query = "" }

    fun done(a: Agent) { if (a.held) confirming = a to "done" else link.markDone(a.id) }

    Column(Modifier.fillMaxSize().background(C.page)) {
        val macs = LocalMacs.current
        PageBar(if (macs.many) link.macName else "Forkspace", large = true, onBack = null, actions = {
            RoundIcon("bell", "What just happened", { router.drawer = true })
        }, leading = if (macs.many) ({ MacSwitcher() }) else null)
        SearchField(query, { query = it }, "Search agents, history and to-dos")
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { link.refreshPrefs(); refreshing = true; scope.launch { delay(600); refreshing = false } },
            modifier = Modifier.fillMaxSize().imePadding(),
        ) {
            LazyColumn(Modifier.fillMaxSize(), list, contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = if (q.isEmpty()) 96.dp else 24.dp)) {
                // Never empty: the list holds on to its first row, so what comes in under it (Needs you) is in view.
                item("notes", "notes") { Box(Modifier.heightIn(min = 1.dp)) { StatusNotes() } }
                if (q.isEmpty() && link.canClocks) item("today", "today") { TodayStrip(Modifier.animateItem().padding(top = 6.dp, bottom = 2.dp)) }
                if (q.isEmpty() && busy.size > 1) item("filters", "filters") {
                    Filters(busy, only, link, Modifier.animateItem()) { Haptics.tap(ctx); only = if (only == it) null else it }
                }
                if (q.isEmpty() && unsent.isNotEmpty()) {
                    item("h:unsent", "header") { GroupHeader("Not sent", unsent.size, Modifier.animateItem()) }
                    itemsIndexed(unsent, { _, u -> "u:${u.id}" }, { _, _ -> "unsent" }) { i, u -> UnsentRow(u, board, i == 0, i == unsent.lastIndex, Modifier.animateItem()) }
                }
                if (q.isEmpty()) itemsIndexed(starting, { _, m -> "s:${m.id}" }, { _, _ -> "starting" }) { i, m ->
                    Column(Modifier.animateItem()) {
                        if (i == 0) Spacer(Modifier.height(14.dp))
                        StartingRow(m, i == 0, i == starting.lastIndex)
                    }
                }
                if (q.isEmpty() && groups.isEmpty() && link.loaded && starting.isEmpty() && unsent.isEmpty()) item("none", "none") {
                    Column(Modifier.animateItem().fillMaxWidth().padding(vertical = 40.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Nothing running", style = fs(Fs.headline), color = C.text)
                        Text("Tell an agent what to do and it starts on ${Machine.your}.", style = fs(Fs.subheadline), color = C.dim, textAlign = TextAlign.Center)
                    }
                }
                for (g in groups) {
                    val folded = g.id == "done" && doneFolded && q.isEmpty()
                    item("h:${g.id}", "header") {
                        if (g.id == "done" && q.isEmpty()) GroupHeader(g.name, g.list.size, Modifier.animateItem(), folded = folded) { doneFolded = !doneFolded; Prefs.setBool("doneFolded", doneFolded) }
                        else GroupHeader(g.name, g.list.size, Modifier.animateItem(), if (g.id == "needs") C.amber else C.dim)
                    }
                    if (!folded) itemsIndexed(g.list, { _, a -> "a:${a.id}" }, { _, _ -> "agent" }) { i, a ->
                        val live = a.held
                        SwipeRow(
                            a.id, board, modifier = Modifier.animateItem(),
                            // No long swipe: a scroll that drifted sideways used to mark an agent done.
                            full = false,
                            start = listOfNotNull(
                                if (live) SwipeAction("Stop", "stop.fill", C.amber) { link.stop(a.id, all = true) } else null,
                            ),
                            end = listOf(
                                SwipeAction("Done", "checkmark", C.add) { done(a) },
                                SwipeAction("Discard", "trash", C.del) { confirming = a to "discard" },
                            ),
                        ) { Box(Modifier.groupRow(i == 0, i == g.list.lastIndex, inset = 58.dp)) { SideAgentRow(a, showProject = only == null) } }
                    }
                }
                if (q.isEmpty()) {
                    if (only == null && (link.loaded || link.projects.isNotEmpty() || link.demo)) {
                        item("h:projects", "header") { GroupHeader("Projects", null, Modifier.animateItem()) }
                        if (link.projects.isEmpty() && link.loaded) item("noprojects", "note") {
                            Box(Modifier.animateItem().groupRow(true, true)) { Text("No projects. Add one in Forkspace on ${Machine.your}.", style = fs(Fs.footnote), color = C.dim, modifier = Modifier.fillMaxWidth().padding(14.dp)) }
                        }
                        projectRows(link.projects, router)
                    }
                } else {
                    val f = found
                    if (f.projects.isNotEmpty()) {
                        item("h:projects", "header") { GroupHeader("Projects", f.projects.size) }
                        projectRows(f.projects, router)
                    }
                    if (f.old.isNotEmpty()) {
                        item("h:history", "header") { GroupHeader("History", f.old.size) }
                        itemsIndexed(f.old, { _, a -> "o:${a.id}" }, { _, _ -> "hit" }) { i, a ->
                            Hit(i == 0, i == f.old.lastIndex, a.title, "${link.project(a.project)?.name ?: ""} · ${Fmt.ago(a.at)}", { router.open(Route.Agent(a.id)) }) {
                                Icon(sym(if (a.discarded == true) "trash" else "checkmark.circle"), null, Modifier.size(16.dp), tint = C.dim)
                            }
                        }
                    }
                    if (f.todos.isNotEmpty()) {
                        item("h:todos", "header") { GroupHeader("To-dos", f.todos.size) }
                        itemsIndexed(f.todos, { i, _ -> "t:$i" }, { _, _ -> "hit" }) { i, (p, t) ->
                            Hit(i == 0, i == f.todos.lastIndex, t.text, if (link.projects.sharedTodos) null else p.name, { Prefs.setString("todoProject", p.id); router.tab = Tab.todo }) {
                                PriorityIcon(t.priority ?: 0, faint = true)
                            }
                        }
                    }
                    if (f.empty && groups.isEmpty()) item("nothing", "none") {
                        Text("Nothing matches.", style = fs(Fs.subheadline), color = C.dim, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp))
                    }
                }
            }
            if (q.isEmpty()) NewBar(Modifier.align(Alignment.BottomCenter)) { router.compose = ComposeRequest(project = only) }
        }
    }

    val c = confirming
    ConfirmRow(c?.second, c?.first?.title ?: "", {
        c?.first?.let { a -> link.stop(a.id, all = true); link.markDone(a.id) }
    }, {
        c?.first?.let { a -> if (a.held) link.stop(a.id, all = true); link.discard(a.id) }
    }) { confirming = null }
}

private fun hit(link: Link, a: Agent, q: String): Boolean =
    a.title.contains(q, ignoreCase = true) || a.last.contains(q, ignoreCase = true) || link.project(a.project)?.name?.contains(q, ignoreCase = true) == true

/** Search beyond the open agents: History, to-dos and projects. */
private fun search(link: Link, q: String): Found {
    if (q.isEmpty()) return Found(emptyList(), emptyList(), emptyList())
    return Found(
        link.projects.filter { it.name.contains(q, ignoreCase = true) },
        link.history.filter { hit(link, it, q) }.distinctBy { it.id }.take(20),
        // One shared list: search it once, not once per project.
        (if (link.projects.sharedTodos) link.projects.take(1) else link.projects).flatMap { p ->
            (p.todos ?: emptyList()).filter { it.status != "done" && it.text.contains(q, ignoreCase = true) }.map { p to it }
        },
    )
}

private fun LazyListScope.projectRows(list: List<Project>, router: Router) {
    itemsIndexed(list, { _, p -> "p:${p.id}" }, { _, _ -> "project" }) { i, p ->
        Box(Modifier.animateItem().groupRow(i == 0, i == list.lastIndex, inset = 54.dp).clickable { router.open(Route.Project(p.id)) }) { ProjectRow(p) }
    }
}

/** Where your thumb is: one tap to a new agent, in the project you're looking at. */
@Composable
private fun NewBar(modifier: Modifier, open: () -> Unit) {
    val press = remember { MutableInteractionSource() }
    val down by press.collectIsPressedAsState()
    val give = animateFloatAsState(if (down) 0.97f else 1f, spring(stiffness = 900f), label = "press")
    val page = C.page
    val fade = remember(page) { Brush.verticalGradient(0f to page.copy(alpha = 0f), 0.42f to page, 1f to page) }
    // Rows fade out under it instead of showing through the gap above the tabs.
    Box(modifier.fillMaxWidth().background(fade).padding(start = 16.dp, end = 16.dp, top = 22.dp, bottom = 10.dp)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 52.dp)
                .graphicsLayer { scaleX = give.value; scaleY = give.value }
                .shadow(10.dp, CircleShape, ambientColor = Color.Black.copy(alpha = 0.25f), spotColor = Color.Black.copy(alpha = 0.25f))
                .background(C.raised, CircleShape).border(1.dp, C.line, CircleShape).clip(CircleShape)
                .clickable(press, ripple(), role = Role.Button, onClick = open)
                .semantics(mergeDescendants = true) { contentDescription = "New agent" }
                .padding(start = 20.dp, end = 7.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("What should an agent do?", style = fs(Fs.body), color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Box(Modifier.size(38.dp).background(C.accent, CircleShape), contentAlignment = Alignment.Center) { Icon(sym("plus"), null, Modifier.size(22.dp), tint = Color.White) }
        }
    }
}

/** One project's agents only: tap a chip, tap it again for all. */
@Composable
private fun Filters(busy: List<Pair<Project, Int>>, only: String?, link: Link, modifier: Modifier, pick: (String?) -> Unit) {
    val needs = link.agents.filter { it.state == "needs" }.map { it.project }.toSet()
    Row(
        modifier.wide(16.dp).horizontalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        FilterChip("All", link.agents.size, only == null, false) { pick(null) }
        for ((p, n) in busy) FilterChip(p.name, n, only == p.id, p.id in needs) { pick(p.id) }
    }
}

/** Wider than its column on both sides, so a sideways scroll runs to the edges of the screen. */
private fun Modifier.wide(by: Dp) = layout { m, c ->
    val extra = by.roundToPx() * 2
    val p = m.measure(c.copy(minWidth = c.maxWidth + extra, maxWidth = c.maxWidth + extra))
    layout(c.maxWidth, p.height) { p.place(-extra / 2, 0) }
}

@Composable
private fun FilterChip(name: String, n: Int, on: Boolean, needs: Boolean, pick: () -> Unit) {
    // 44 to tap, 30 to see.
    Box(Modifier.heightIn(min = 44.dp).clip(CircleShape).clickable(onClick = pick).semantics(mergeDescendants = true) { selected = on; role = Role.Tab }, contentAlignment = Alignment.Center) {
        Row(
            Modifier.heightIn(min = 30.dp).background(if (on) C.text else C.panel, CircleShape).border(1.dp, if (on) Color.Transparent else C.line, CircleShape).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (needs) Box(Modifier.size(6.dp).background(C.amber, CircleShape))
            val st = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium, fontFeatureSettings = "tnum")
            Text(name, style = st, color = if (on) C.page else C.text, maxLines = 1)
            Text("$n", style = st, color = if (on) C.page.copy(alpha = 0.7f) else C.dim, maxLines = 1)
        }
    }
}

/** A group's name and how many are in it. With `toggle` it folds. */
@Composable
private fun GroupHeader(name: String, n: Int?, modifier: Modifier = Modifier, color: Color = C.dim, folded: Boolean = false, toggle: (() -> Unit)? = null) {
    val tap = if (toggle == null) Modifier else Modifier.clip(RoundedCornerShape(10.dp)).clickable(onClickLabel = if (folded) "Shows them" else "Hides them", onClick = toggle)
    Row(
        modifier.fillMaxWidth().then(tap).semantics(mergeDescendants = true) { heading() }.heightIn(min = 44.dp).padding(start = 4.dp, end = 4.dp, top = 12.dp, bottom = 6.dp),
        verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(name, style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = color)
        if (n != null) Text("$n", style = fs(Fs.footnote).copy(fontFeatureSettings = "tnum"), color = C.dim)
        if (toggle != null) {
            Spacer(Modifier.weight(1f))
            val turn = animateFloatAsState(if (folded) -90f else 0f, label = "fold")
            Icon(sym("chevron.down"), null, Modifier.size(18.dp).graphicsLayer { rotationZ = turn.value }, tint = C.dim)
        }
    }
}

/** An agent the Mac is still making. */
@Composable
private fun StartingRow(m: Sending.Msg, first: Boolean, last: Boolean) {
    val link = LocalLink.current
    val router = LocalRouter.current
    Row(
        Modifier.groupRow(first, last).fillMaxWidth().clickable { router.open(Route.Starting(m.id)) }.padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.width(16.dp), contentAlignment = Alignment.Center) { Spinner(11.dp) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(m.text.ifEmpty { "New agent" }, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(if (Sending.online(link)) "Starting…" else "Starts when ${Machine.your} is back", style = fs(Fs.caption), color = C.dim)
        }
    }
}

/** Something you did that never reached the Mac: tap to send it again, change it or let it go. */
@Composable
private fun UnsentRow(u: Unsent, board: SwipeBoard, first: Boolean, last: Boolean, modifier: Modifier) {
    val link = LocalLink.current
    val router = LocalRouter.current
    var asking by remember { mutableStateOf(false) }
    val name = u.agent?.let { link.agent(it)?.title } ?: u.project?.let { link.project(it)?.name }
    SwipeRow("u:${u.id}", board, modifier = modifier, start = emptyList(), end = listOf(SwipeAction("Delete", "trash", C.del) { link.dismiss(u) })) {
        Row(
            Modifier.groupRow(first, last).fillMaxWidth().clickable { asking = true }.padding(horizontal = 14.dp, vertical = 11.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(Modifier.size(16.dp, 18.dp), contentAlignment = Alignment.Center) { Icon(sym("exclamationmark.circle.fill"), null, Modifier.size(16.dp), tint = C.del) }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(listOfNotNull(u.title, name).joinToString(" · "), style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (u.text.isNotEmpty()) Text(u.text, style = fs(Fs.caption), color = C.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(u.reason, style = fs(Fs.caption), color = C.dim)
            }
        }
    }
    Confirm(
        show = asking, title = u.title, message = u.reason,
        buttons = listOfNotNull(
            DialogButton("Send again") { link.resend(u) },
            if (u.op == "send" || u.op == "new") DialogButton("Edit") { router.edit(u, link) } else null,
            DialogButton("Delete", destructive = true) { link.dismiss(u) },
        ),
        onDismiss = { asking = false },
    )
}

/** Something a search found outside the open agents. */
@Composable
private fun Hit(first: Boolean, last: Boolean, title: String, sub: String?, open: () -> Unit, icon: @Composable () -> Unit) {
    Row(
        Modifier.groupRow(first, last).fillMaxWidth().clickable(onClick = open).heightIn(min = 44.dp).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.width(16.dp), contentAlignment = Alignment.Center) { icon() }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (sub != null) Text(sub, style = fs(Fs.caption), color = C.dim)
        }
    }
}

/** Both questions a row can ask before it goes: from its menu or a swipe. */
@Composable
private fun ConfirmRow(what: String?, title: String, done: () -> Unit, discard: () -> Unit, onDismiss: () -> Unit) {
    Confirm(
        show = what != null,
        title = if (what == "done") "It's still working. Mark it done?" else "Discard “$title”?",
        message = if (what == "done") "It stops where it is." else "Its work is thrown away. It waits in History until you delete it on ${Machine.your}.",
        buttons = listOf(if (what == "done") DialogButton("Stop and mark done", action = done) else DialogButton("Discard", destructive = true, action = discard)),
        onDismiss = onDismiss,
    )
}

/** Connection, an old Mac, a slow answer, the first load. Shown above every list. */
@Composable
fun StatusNotes() {
    val link = LocalLink.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        ConnectionBar()
        if (link.status == Link.Status.online && link.proto < 2) {
            Note("arrow.down.circle.fill", "Update Forkspace on ${Machine.your} (Settings, Updates) to see history, projects, plans, changes and team mode here.", C.amber)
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
                Text("Your agents show here once it answers. On the ${Machine.noun}, check Forkspace is open and Settings, Phone, Phone link is on.", style = fs(Fs.footnote), color = C.secondary)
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

/** The drawer's agents: titles only, to jump from one to another. */
@Composable
fun SidebarContent() {
    val link = LocalLink.current
    val groups by remember(link) { derivedStateOf { grouped(link.agents) } }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        for (g in groups) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.padding(horizontal = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(g.name, style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = if (g.id == "needs") C.amber else C.dim)
                Text("${g.list.size}", style = fs(Fs.footnote).copy(fontFeatureSettings = "tnum"), color = C.dim)
            }
            Column {
                g.list.forEachIndexed { i, a -> Box(Modifier.groupRow(i == 0, i == g.list.lastIndex)) { SideAgentRow(a, compact = true) } }
            }
        }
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
    val count by remember(link, project.id) { derivedStateOf { link.agents.filter { it.project == project.id }.groupingBy { it.state }.eachCount() } }
    val needs = count["needs"] ?: 0
    val ready = count["ready"] ?: 0
    val working = count["working"] ?: 0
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
fun SideAgentRow(agent: Agent, compact: Boolean = false, showProject: Boolean = true) {
    val link = LocalLink.current
    val router = LocalRouter.current
    var confirming by remember { mutableStateOf<String?>(null) }
    val live = agent.state == "working" || agent.state == "needs"

    val items = buildList {
        add(MenuItem("Open", "arrow.up.right") { router.open(Route.Agent(agent.id)) })
        add(MenuItem("Adversarial review", "shield.lefthalf.filled") { link.challenge(agent.id) })
        if (live) add(MenuItem("Stop", "stop.fill", destructive = true) { link.stop(agent.id, all = true) })
        add(MenuItem("Mark done", "checkmark.circle") { if (live) confirming = "done" else link.markDone(agent.id) })
        add(MenuItem("Discard", "trash", destructive = true) { confirming = "discard" })
    }

    Menu(items) { openMenu ->
        Column(Modifier.fillMaxWidth()) {
            val open = Modifier.fillMaxWidth().combinedClickable(onClick = { link.openLine(agent.id, null); router.open(Route.Agent(agent.id)) }, onLongClick = openMenu)
            if (compact) {
                // The drawer's one-liner: state and title.
                Row(open.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.size(16.dp, 18.dp), contentAlignment = Alignment.Center) {
                        if (agent.state == "working") Spinner(11.dp) else StageDot(agent.state, 9.dp)
                    }
                    Text(agent.title, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    if (agent.state == "ready" || agent.state == "failed") PillView(agent.state)
                }
            } else FullRow(agent, showProject, open)
            for (s in agent.subs ?: emptyList()) {
                Row(
                    Modifier.fillMaxWidth()
                        .combinedClickable(onClick = { router.open(Route.Agent(agent.id)) }, onLongClick = openMenu)
                        .padding(start = if (compact) 40.dp else 58.dp, end = 14.dp, bottom = 6.dp),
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

    ConfirmRow(confirming, agent.title, { link.stop(agent.id, all = true); link.markDone(agent.id) }, {
        if (live) link.stop(agent.id, all = true)
        link.discard(agent.id)
    }) { confirming = null }
}

/** Home's row, like the desktop sidebar: the project's mark with the state on its corner,
 *  the title, one quiet line under it, and the time at the right. */
@Composable
private fun FullRow(agent: Agent, showProject: Boolean, modifier: Modifier) {
    val link = LocalLink.current
    val p = link.project(agent.project)
    val needs = agent.state == "needs"
    Row(modifier.padding(horizontal = 14.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.padding(top = 1.dp)) {
            Box(Modifier.alpha(if (agent.active || needs) 1f else 0.55f)) { ProjectMark(p?.name ?: "?", 32.dp) }
            if (agent.state != "idle" && agent.state != "done") {
                Box(Modifier.align(Alignment.BottomEnd).offset(4.dp, 4.dp).background(C.panel, CircleShape).padding(2.5.dp)) { StageDot(agent.state, 10.dp) }
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(agent.title, style = fs(Fs.body).copy(fontWeight = FontWeight.SemiBold), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (agent.state == "ready" || agent.state == "failed") PillView(agent.state)
                else Text(Fmt.ago(agent.at), style = fs(Fs.caption).copy(fontFeatureSettings = "tnum"), color = C.tertiary)
            }
            val ask = agent.ask
            val what = ask?.what
            if (needs && ask != null && ask.question != true && !what.isNullOrEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(ask.tool, style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.amber)
                    Text(what, style = fsMono(Fs.caption), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            } else {
                val line = if (needs && ask?.question == true) "Has a question for you" else agent.last
                val name = if (showProject && link.projects.size > 1) p?.name else null
                Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (agent.team != null) Icon(sym("person.3.fill"), null, Modifier.size(12.dp), tint = C.accent)
                    Text(if (name == null) line else if (line.isEmpty()) name else "$name · $line", style = fs(Fs.footnote), color = if (needs) C.amber else C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            if ((agent.files ?: 0) > 0 && !needs) {
                Row(Modifier.padding(top = 1.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DiffChip(agent.add ?: 0, agent.del ?: 0)
                    agent.pr?.takeIf { agent.prs == null }?.let { pr ->
                        Text("#${pr.number} ${pr.label}", style = fs(Fs.caption).copy(fontWeight = FontWeight.Medium), color = if (pr.state == "MERGED") C.merged else if (pr.bad) C.del else C.accent, maxLines = 1)
                    }
                }
            }
        }
    }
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
    var query by rememberSaveable { mutableStateOf("") }
    var forgetting by remember { mutableStateOf<Agent?>(null) }
    var found by remember { mutableStateOf<Pair<List<Agent>, Int>>(emptyList<Agent>() to 0) }
    LaunchedEffect(query) {
        val t = query.trim()
        if (t.length < 2) { found = emptyList<Agent>() to 0; return@LaunchedEffect }
        delay(250)
        link.searchHistory(t) { r -> if (query.trim() == t) found = r ?: (emptyList<Agent>() to 0) }
    }

    val days: List<Pair<String, List<Agent>>> = remember(link.history, link.projects, query, found) {
        val here = link.history.filter { a ->
            query.isEmpty() || a.title.contains(query, ignoreCase = true) || a.last.contains(query, ignoreCase = true) ||
                (link.project(a.project)?.name?.contains(query, ignoreCase = true) ?: false)
        }
        // Older ones the Mac found, after the ones already here.
        val ids = here.mapTo(HashSet()) { it.id }
        val list = if (query.isEmpty()) here else here + found.first.filter { it.id !in ids }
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
            item(key = "notes") { Box(Modifier.heightIn(min = 1.dp).padding(horizontal = 16.dp)) { StatusNotes() } }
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
            if (query.isEmpty() && link.historyMore > 0) item(key = "older") {
                LaunchedEffect(Unit) { link.loadHistory() }
                Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).heightIn(min = 44.dp).clip(CircleShape).clickable { link.loadHistory() }, contentAlignment = Alignment.Center) {
                    Text("Show older (${link.historyMore} more)", style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.accent)
                }
            } else if (query.isNotEmpty() && found.second > 0) item(key = "more") {
                Text("${found.second} more match. Add a word to narrow it down.", style = fs(Fs.footnote), color = C.dim, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(16.dp))
            }
        }
    }

    val f = forgetting
    Confirm(
        show = f != null,
        title = "Delete “${f?.title ?: ""}” for good?",
        message = "Its steps and its copy of the code are removed from ${Machine.your}. This can't be undone.",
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
            if (link.loaded || link.demo) EmptyNote("checklist", "No projects yet", "Add one in Forkspace on ${Machine.your}.")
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
        Modifier.padding(horizontal = 16.dp).padding(bottom = 8.dp).fillMaxWidth().heightIn(min = 44.dp)
            .background(C.raised, RoundedCornerShape(12.dp)).padding(horizontal = 10.dp),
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
            Icon(sym("xmark.circle.fill"), "Clear", Modifier.size(18.dp).clickable { onChange("") }, tint = C.dim)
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
