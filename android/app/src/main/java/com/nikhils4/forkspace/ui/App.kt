package com.nikhils4.forkspace.ui

import com.nikhils4.forkspace.Machine
import androidx.activity.compose.BackHandler
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.EaseInOutCubic
import androidx.compose.animation.core.EaseOutCubic
import androidx.compose.animation.core.SeekableTransitionState
import androidx.compose.animation.core.rememberTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import kotlinx.coroutines.launch
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.Link
import com.nikhils4.forkspace.Macs
import com.nikhils4.forkspace.PairOffer
import com.nikhils4.forkspace.Unsent
import kotlinx.coroutines.delay
import java.util.UUID

// The app's frame, the same as the iPhone's RootView.swift and ForkspaceApp.swift: four tabs
// (Agents, History, To-do, Settings), each with its own stack of pages, the sidebar drawer,
// banners, toasts and the lock screen.

val LocalLink = staticCompositionLocalOf<Link> { error("no link") }
/** The agent whose chat this is, for what its cards can do. */
val LocalAgentId = staticCompositionLocalOf<String?> { null }
val LocalMacs = staticCompositionLocalOf<Macs> { error("no macs") }
val LocalRouter = staticCompositionLocalOf<Router> { error("no router") }

enum class Tab { agents, history, todo, settings }

sealed interface Route {
    data class Agent(val id: String) : Route
    /** A new agent the Mac is still making. */
    data class Starting(val id: String) : Route
    data class Project(val id: String) : Route
    data class Changes(val agent: String, val step: String?) : Route
    data class File(val set: DiffSet, val index: Int) : Route
}

/** An agent's page covers the tab bar, like on the iPhone: its reply box sits at the bottom instead. */
private val Route?.full: Boolean get() = this is Route.Agent || this is Route.Starting

/** Set to show the new agent page; the value picks a project. */
data class ComposeRequest(val project: String? = null, val team: Boolean = false, val id: String = UUID.randomUUID().toString())

/** Where you are in the app. Opening an agent from anywhere (sidebar, banner, notification) goes through here. */
class Router {
    var tab by mutableStateOf(Tab.agents)
    val agents: SnapshotStateList<Route> = mutableStateListOf()
    val history: SnapshotStateList<Route> = mutableStateListOf()
    val todo: SnapshotStateList<Route> = mutableStateListOf()
    var drawer by mutableStateOf(false)
    var compose by mutableStateOf<ComposeRequest?>(null)
    /** A page opened underneath the new agent page: it's already there when that one slides away. */
    var under: Route? = null

    fun stack(t: Tab = tab): SnapshotStateList<Route>? = when (t) {
        Tab.agents -> agents; Tab.history -> history; Tab.todo -> todo; Tab.settings -> null
    }

    fun open(r: Route) {
        drawer = false
        when (tab) {
            Tab.history -> history.add(r)
            Tab.todo -> todo.add(r)
            else -> {
                tab = Tab.agents
                // From the sidebar drawer: swap the open agent instead of stacking pages.
                if (agents.lastOrNull() is Route.Starting) agents.removeAt(agents.size - 1)
                if (r is Route.Agent && agents.lastOrNull() is Route.Agent) agents[agents.size - 1] = r else agents.add(r)
            }
        }
    }

    /** Change something that didn't go: its words and files go back in the box they came from. */
    fun edit(u: Unsent, link: Link) {
        link.dismiss(u)
        if (u.op == "new") {
            ComposeDraft.text = u.text
            ComposeDraft.files = u.files
            under = null
            compose = ComposeRequest(project = u.project, team = u.team)
        } else if (u.agent != null) {
            put = u.agent to u
            link.openLine(u.agent, u.branch)
            if (stack()?.lastOrNull() != Route.Agent(u.agent)) open(Route.Agent(u.agent))
        }
    }
    /** Words on their way back to an agent's box. */
    var put by mutableStateOf<Pair<String, Unsent>?>(null)

    /** The Mac made the agent: its page takes the place of the one that was waiting, if you're still on it. */
    fun started(id: String, agent: String) {
        for (s in listOf(agents, history, todo)) {
            val i = s.lastIndexOf(Route.Starting(id))
            if (i >= 0) s[i] = Route.Agent(agent)
        }
    }

    /** Take one page away, wherever it is. */
    fun leave(r: Route) { for (s in listOf(agents, history, todo)) s.remove(r) }

    /** Back one page in the current tab. False when there's nothing to go back to. */
    fun back(): Boolean {
        val s = stack() ?: return false
        if (s.isEmpty()) return false
        s.removeAt(s.size - 1)
        return true
    }

    fun isOpen(r: Route) = r in agents || r in history || r in todo
}

/** Debug launch flags, like the iPhone's: -demo, -agent a1, -tab history, -drawer, -compose, -project p1, -diff a1. */
object DebugArgs {
    var args: List<String> = emptyList()
    fun has(k: String) = k in args
    fun arg(k: String): String? = args.indexOf(k).takeIf { it >= 0 && it + 1 < args.size }?.let { args[it + 1] }
}

@Composable
fun RootView() {
    val link = LocalLink.current
    val router = remember { Router() }
    // Going back to a list finds it as you left it: where it was scrolled to, and what you searched for.
    val saved = rememberSaveableStateHolder()
    val density = LocalDensity.current
    val gestures = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    var barHeight by remember { mutableStateOf(80.dp + gestures) }
    androidx.compose.runtime.CompositionLocalProvider(LocalRouter provides router) {
        LaunchedEffect(Unit) {
            when (DebugArgs.arg("-tab")) { "history" -> router.tab = Tab.history; "todo" -> router.tab = Tab.todo; "settings" -> router.tab = Tab.settings }
            DebugArgs.arg("-project")?.let { router.agents.clear(); router.agents.add(Route.Project(it)) }
            DebugArgs.arg("-agent")?.let { link.openLine(it, DebugArgs.arg("-line")); router.open(Route.Agent(it)) }
            DebugArgs.arg("-diff")?.let { router.open(Route.Changes(it, null)) }
            if (DebugArgs.has("-drawer")) router.drawer = true
            if (DebugArgs.has("-compose")) router.compose = ComposeRequest()
        }
        // Also runs when this Mac's pages first show: a switch from another Mac's banner or notification opens that agent.
        LaunchedEffect(link.openAgent) {
            val id = link.openAgent ?: return@LaunchedEffect
            link.openAgent = null
            router.compose = null
            router.open(Route.Agent(id))
        }
        Box(Modifier.fillMaxSize().background(C.page)) {
            // With the drawer or the new agent page open, TalkBack stays there, like the iPhone's modal panel.
            Box(if (router.drawer || router.compose != null) Modifier.fillMaxSize().clearAndSetSemantics {} else Modifier.fillMaxSize()) {
                // The bar is under the pages: an agent's page slides over it, and nothing is laid out again.
                Box(
                    Modifier.align(Alignment.BottomCenter).onSizeChanged { barHeight = with(density) { it.height.toDp() } }
                        .then(if (router.stack()?.lastOrNull().full) Modifier.clearAndSetSemantics {} else Modifier),
                ) { TabBar(router, link) }
                AnimatedContent(router.tab, transitionSpec = { fadeIn(tween(180)) togetherWith fadeOut(tween(180)) }, label = "tab") { t ->
                    when (t) {
                        Tab.settings -> AboveBar(barHeight) { SettingsView() }
                        else -> TabStack(t, router, saved, barHeight) {
                            when (t) { Tab.agents -> SidebarHome(); Tab.history -> HistoryView(); else -> AllTodosView() }
                        }
                    }
                }
            }
            Drawer()
            BackHandler(enabled = router.drawer) { router.drawer = false }
            // A full page that comes up over everything, like the iPhone's sheet.
            AnimatedContent(
                router.compose, Modifier.fillMaxSize(), contentKey = { it?.id }, label = "compose",
                transitionSpec = {
                    if (targetState != null) slideInVertically(tween(300, easing = EaseOutCubic)) { it } togetherWith ExitTransition.None using null
                    else (EnterTransition.None togetherWith slideOutVertically(tween(240, easing = EaseInOutCubic)) { it } using null).apply { targetContentZIndex = -1f }
                },
            ) { req -> Box(Modifier.fillMaxSize()) { if (req != null) NewAgentView(req) { if (router.compose?.id == req.id) router.compose = null } } }
            AlertBanner(Modifier.align(Alignment.TopCenter))
            RingBanner(Modifier.align(Alignment.TopCenter))
        }
    }
}

/** A page that ends where the tab bar starts. Its keyboard padding knows the bar is already there. */
@Composable
private fun AboveBar(bar: Dp, content: @Composable () -> Unit) {
    val pad = PaddingValues(bottom = bar)
    Box(Modifier.fillMaxSize().padding(pad).consumeWindowInsets(pad).background(C.page)) { content() }
}

@Composable
private fun TabBar(router: Router, link: Link) {
    NavigationBar(containerColor = C.panel, tonalElevation = 0.dp) {
        val items = listOf(Tab.agents to ("Agents" to "sidebar.left"), Tab.history to ("History" to "clock"), Tab.todo to ("To-do" to "checklist"), Tab.settings to ("Settings" to "gearshape"))
        for ((t, li) in items) {
            NavigationBarItem(
                selected = router.tab == t,
                onClick = { if (router.tab == t) router.stack(t)?.clear() else router.tab = t },
                icon = {
                    BadgedBox(badge = { if (t == Tab.agents && link.needsCount > 0) Badge { Text("${link.needsCount}") } }) { Icon(sym(li.second), li.first) }
                },
                label = { Text(li.first, style = fs(Fs.caption2)) },
                colors = NavigationBarItemDefaults.colors(selectedIconColor = C.accent, selectedTextColor = C.accent, indicatorColor = C.accent.copy(alpha = 0.14f), unselectedIconColor = C.dim, unselectedTextColor = C.dim),
            )
        }
    }
}

/** One tab's pages: the root list, then whatever was opened on top. The back gesture drags the page away. */
@Composable
private fun TabStack(tab: Tab, router: Router, saved: SaveableStateHolder, bar: Dp, root: @Composable () -> Unit) {
    val stack = router.stack(tab) ?: return
    val top = stack.lastOrNull()
    val now = stack.size to top
    val seek = remember { SeekableTransitionState<Pair<Int, Route?>>(now) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(now) { if (seek.currentState != now || seek.targetState != now) seek.animateTo(now) }
    PredictiveBackHandler(stack.isNotEmpty()) { progress ->
        val under = stack.getOrNull(stack.size - 2)
        // An agent under an agent isn't shown early: only one can be followed at a time.
        val show = !(under.full && top.full)
        try {
            progress.collect { if (show) seek.seekTo(it.progress, (stack.size - 1) to under) }
            if (stack.isNotEmpty()) stack.removeAt(stack.size - 1)
        } catch (e: kotlinx.coroutines.CancellationException) {
            scope.launch { seek.animateTo(stack.size to stack.lastOrNull()) }
            throw e
        }
    }
    rememberTransition(seek, label = "stack").AnimatedContent(
        transitionSpec = {
            val from = initialState.second
            val covered = router.compose != null || targetState.second.let { it != null && it == router.under }
            // The agent takes the place of its "starting" page, words and all, without moving.
            if (covered || from is Route.Starting && targetState.second is Route.Agent && initialState.first == targetState.first) EnterTransition.None togetherWith ExitTransition.None
            else if (targetState.first >= initialState.first) slideInHorizontally(slide) { it } togetherWith slideOutHorizontally(slide) { -it / 4 }
            else (slideInHorizontally(slide) { -it / 4 } togetherWith slideOutHorizontally(slide) { it }).apply { targetContentZIndex = -1f }
        },
    ) { (depth, r) ->
        when (r) {
            null -> saved.SaveableStateProvider("$tab") { AboveBar(bar, root) }
            // No tab bar here, so the page keeps clear of the gesture bar itself.
            is Route.Agent -> FullPage { androidx.compose.runtime.key(r.id) { AgentView(r.id) } }
            is Route.Starting -> FullPage { StartingView(r.id) }
            is Route.Project -> saved.SaveableStateProvider("$tab $depth ${r.id}") { AboveBar(bar) { ProjectView(r.id) } }
            is Route.Changes -> AboveBar(bar) { ChangesPage(r.agent, r.step) }
            is Route.File -> AboveBar(bar) { FileDiffPage(r.set, r.index) }
        }
    }
}

private val slide = tween<androidx.compose.ui.unit.IntOffset>(300, easing = EaseOutCubic)

@Composable
private fun FullPage(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize().background(C.page).navigationBarsPadding()) { content() }
}

/** Connection state, shown at the top of each list when it isn't plain sailing. */
@Composable
fun ConnectionBar(modifier: Modifier = Modifier) {
    val link = LocalLink.current
    val pending = if (link.waiting > 0) " ${link.waiting} waiting to send." else ""
    // Reconnecting takes a moment each time you open the app. With the last lists already on screen,
    // it's only worth a line when it takes longer.
    var long by androidx.compose.runtime.remember(link, link.status) { mutableStateOf(false) }
    LaunchedEffect(link, link.status) { delay(3000); long = true }
    if (link.demo) { Bar("play.circle.fill", "Demo with sample agents. Pair in Settings.", C.accent, modifier = modifier); return }
    when (link.status) {
        Link.Status.online -> if (link.stale && link.slow && link.loaded) Bar("hourglass", "${link.macName} is slow to answer. This is from ${Fmt.at(link.asOf)}.", C.amber, modifier = modifier)
        Link.Status.connecting -> if (!link.loaded || long) Bar("antenna.radiowaves.left.and.right", "Connecting to ${link.macName}…", C.secondary, spin = true, modifier = modifier)
        Link.Status.macAway -> Bar("moon.zzz.fill", "${link.macName} is away. Open Forkspace on it, or wake it.$pending", C.amber, modifier = modifier)
        Link.Status.offline -> Bar("wifi.slash", "Offline. Your agents keep running on the ${Machine.noun}.$pending", C.secondary, retry = { link.retryNow() }, modifier = modifier)
    }
}

@Composable
private fun Bar(icon: String, text: String, color: androidx.compose.ui.graphics.Color, spin: Boolean = false, retry: (() -> Unit)? = null, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().background(color.copy(alpha = 0.08f), RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (spin) Spinner(16.dp) else Icon(sym(icon), null, Modifier.size(18.dp), tint = color)
        Text(text, style = fs(Fs.footnote), color = C.secondary, modifier = Modifier.weight(1f))
        if (retry != null) TextButton(onClick = retry) { Text("Try now", style = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium), color = C.accent) }
    }
}

/** A banner when an agent needs you or finishes while you're looking at something else. */
@Composable
fun AlertBanner(modifier: Modifier = Modifier) {
    val macs = LocalMacs.current
    val router = LocalRouter.current
    val b = macs.banner
    val a = b?.second
    LaunchedEffect(a?.id) {
        val (from, al) = b ?: return@LaunchedEffect
        delay(5000)
        if (from.alert?.id == al.id) from.alert = null
    }
    AnimatedVisibility(a != null, modifier.statusBarsPadding(), enter = slideInVertically { -it } + fadeIn(), exit = slideOutVertically { -it } + fadeOut()) {
        val (from, al) = b ?: return@AnimatedVisibility
        val other = from !== macs.active
        Surface(
            shape = RoundedCornerShape(18.dp), color = C.raised, shadowElevation = 10.dp,
            modifier = Modifier.padding(horizontal = 12.dp).fillMaxWidth()
                .pointerInput(al.id) { detectVerticalDragGestures { _, dy -> if (dy < -10) from.alert = null } }
                .clickable {
                    from.alert = null
                    router.compose = null
                    if (other) { from.openAgent = al.agent; macs.show(from) } else router.open(Route.Agent(al.agent))
                },
        ) {
            Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                StageDot(if (al.kind == "needs") "needs" else if (al.kind == "failed") "failed" else "ready", 11.dp)
                Column(Modifier.weight(1f)) {
                    if (other) Text(from.macName, style = fs(Fs.caption).copy(fontWeight = FontWeight.Medium), color = C.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(al.title, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(al.body, style = fs(Fs.footnote), color = C.secondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Icon(sym("chevron.right"), null, Modifier.size(14.dp), tint = C.tertiary)
            }
        }
    }
}

/** The toast at the bottom: a note, or a problem shown longer and marked. */
@Composable
fun Toast(text: String?, error: Boolean, clear: () -> Unit, modifier: Modifier = Modifier) {
    LaunchedEffect(text) {
        if (text == null) return@LaunchedEffect
        delay(if (error) 4500 else 2200)
        clear()
    }
    AnimatedVisibility(text != null, modifier.navigationBarsPadding().padding(bottom = 92.dp), enter = slideInVertically { it } + fadeIn(), exit = slideOutVertically { it } + fadeOut()) {
        Row(
            Modifier.shadow(8.dp, RoundedCornerShape(50)).background(C.raised, RoundedCornerShape(50)).clickable { clear() }.padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (error) Icon(sym("exclamationmark.triangle.fill"), null, Modifier.size(15.dp), tint = C.del)
            Text(text ?: "", style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.text)
        }
    }
}

/** Locked with Face ID's Android cousin: the app's content stays hidden until you unlock. */
@Composable
fun LockView(unlock: () -> Unit) {
    Column(Modifier.fillMaxSize().background(C.page).clickable(enabled = false) {}, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Icon(sym("lock.fill"), null, Modifier.size(40.dp), tint = C.dim)
        Spacer(Modifier.size(16.dp))
        Text("Forkspace is locked", style = fs(Fs.headline), color = C.text)
        Spacer(Modifier.size(16.dp))
        androidx.compose.material3.Button(onClick = unlock) { Text("Unlock", style = fs(Fs.body)) }
    }
}

@Composable
fun AppRoot(macs: Macs, locked: Boolean, offer: PairOffer?, setOffer: (PairOffer?) -> Unit, unlock: () -> Unit) {
    val link = macs.active
    androidx.compose.runtime.CompositionLocalProvider(LocalLink provides link, LocalMacs provides macs) {
        FsLook {
            Box(Modifier.fillMaxSize().background(C.page)) {
                // A new Mac shown: a fresh set of pages, like the iPhone.
                androidx.compose.runtime.key(link) { if (link.paired) RootView() else PairView(offer, setOffer, locked) }
                macs.adding?.let { l ->
                    var addOffer by androidx.compose.runtime.remember(l) { mutableStateOf<PairOffer?>(null) }
                    androidx.compose.runtime.CompositionLocalProvider(LocalLink provides l) {
                        // Taps on the pairing screen's blank parts mustn't reach the page under it.
                        Box(Modifier.fillMaxSize().clickable(enabled = false) {})
                        PairView(addOffer, { addOffer = it }, locked, cancel = { macs.adding = null })
                        Toast(l.toast, l.toastError, { l.toast = null; l.toastError = false }, Modifier.align(Alignment.BottomCenter))
                    }
                }
                if (locked) {
                    LockView(unlock)
                    // Open sheets and dialogs are windows of their own, above this page. So is this one, above them.
                    androidx.compose.ui.window.Dialog(
                        onDismissRequest = {},
                        properties = androidx.compose.ui.window.DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
                    ) { LockView(unlock) }
                }
                Toast(link.toast, link.toastError, { link.toast = null; link.toastError = false }, Modifier.align(Alignment.BottomCenter))
            }
        }
    }
}

@Composable
private fun <T> remember(f: () -> T): T = androidx.compose.runtime.remember { f() }
