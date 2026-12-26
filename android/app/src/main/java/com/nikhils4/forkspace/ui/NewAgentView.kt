package com.nikhils4.forkspace.ui

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer

/** Words (and files) to put in the new agent's box when it opens: from a to-do, or a message that didn't go. */
object ComposeDraft {
    var text = ""
    var files: List<Attachment> = emptyList()
}

/** What you were typing to each agent, kept until you send it (even if the app closes). */
object Drafts {
    private const val key = "drafts"
    private val map = MapSerializer(String.serializer(), String.serializer())
    private val all: LinkedHashMap<String, String> by lazy {
        LinkedHashMap(Prefs.string(key)?.let { runCatching { Wire.decodeFromString(map, it) }.getOrNull() } ?: emptyMap())
    }
    fun get(agent: String): String = all[agent] ?: ""
    fun set(agent: String, text: String) {
        val t = text.ifBlank { null }
        if (all[agent] == t) return
        if (t == null) all.remove(agent) else { all.remove(agent); all[agent] = t }
        while (all.size > 60) all.remove(all.keys.first())
        Prefs.setString(key, Wire.encodeToString(map, all))
    }
}

private const val newDraft = "new"

/**
 * Start an agent: a page to write on, and everything you can set in one row above the keyboard.
 * Send closes it at once and opens the agent's chat with your words already in it.
 */
@Composable
fun NewAgentView(request: ComposeRequest, onDismiss: () -> Unit) {
    val link = LocalLink.current
    val router = LocalRouter.current
    // The asked-for project, else the last one you used, else the one your newest agent is in.
    fun guess(): String = request.project
        ?: Prefs.string("lastProject")?.takeIf { l -> link.projects.any { it.id == l } }
        ?: link.agents.maxByOrNull { it.at }?.project ?: link.projects.firstOrNull()?.id ?: ""
    var project by remember { mutableStateOf(guess()) }
    var team by remember { mutableStateOf(request.team || link.project(project)?.team == true) }
    // Other projects it works in too. Tapping one in the list adds or removes it; the first stays the main one.
    var also by remember { mutableStateOf(listOf<String>()) }
    fun flip(id: String) {
        val q = link.project(id) ?: return
        if (q.home == true || link.project(project)?.home == true) { project = id; also = emptyList() }
        else if (id == project) { if (also.isNotEmpty()) { project = also.first(); also = also.drop(1) } }
        else also = if (id in also) also - id else also + id
        team = link.project(project)?.team == true
    }
    val tray = remember { Tray().apply { restore(ComposeDraft.files); ComposeDraft.files = emptyList() } }
    val box = remember {
        val t = ComposeDraft.text.ifEmpty { Drafts.get(newDraft) }
        ComposeDraft.text = ""
        ComposerState(t)
    }
    val sent = remember { booleanArrayOf(false) }
    val p = link.project(project)
    /** Plan first (Forkspace 0.209): it writes a plan to approve before it changes anything. */
    var planFlip by remember { mutableStateOf<Boolean?>(null) }
    // Not for a team (it writes a brief) or a Plan only project.
    val canPlan = link.canPlan && !team && p != null && p.permissionMode != "plan"
    val planOn = canPlan && (planFlip ?: (p?.planFirst == true))
    val can = project.isNotEmpty() && !tray.uploading && (box.text.isNotBlank() || tray.ready.isNotEmpty())

    LaunchedEffect(Unit) { box.focus() }
    // Opened before the Mac answered: pick the project once they're here.
    LaunchedEffect(link.projects.isEmpty()) { if (project.isEmpty()) { project = guess(); team = request.team || link.project(project)?.team == true } }
    LaunchedEffect(box.text) { delay(500); if (!sent[0]) Drafts.set(newDraft, box.text) }
    DisposableEffect(Unit) { onDispose { if (!sent[0]) Drafts.set(newDraft, box.text) } }

    fun start() {
        val words = box.text.trim()
        if (sent[0] || project.isEmpty() || tray.uploading || (words.isEmpty() && tray.ready.isEmpty())) return
        Prefs.setString("lastProject", project)
        sent[0] = true
        val id = Sending.start(project, words, tray.ready, team, link, also, plan = planOn)
        box.clear()
        Drafts.set(newDraft, "")
        tray.clear()
        onDismiss()
        router.under = Route.Starting(id)
        router.open(Route.Starting(id))
    }
    ComposerTest.Sends(::start)

    // The back gesture pulls the page down a little before you let go.
    var pull by remember { mutableFloatStateOf(0f) }
    PredictiveBackHandler { progress ->
        try {
            progress.collect { pull = it.progress }
            onDismiss()
        } catch (e: CancellationException) { pull = 0f; throw e }
    }

    Column(
        Modifier.fillMaxSize()
            .graphicsLayer { translationY = pull * 72.dp.toPx(); scaleX = 1f - 0.06f * pull; scaleY = scaleX; clip = pull > 0f; shape = RoundedCornerShape(28.dp) }
            .background(C.page)
            // Taps on the blank parts mustn't reach the page under this one.
            .clickable(remember { MutableInteractionSource() }, indication = null) { box.focus() }
            .semantics { paneTitle = "New agent" }
            .statusBarsPadding().navigationBarsPadding().imePadding(),
    ) {
        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { BarButton("Cancel", onDismiss) }
            Text("New agent", style = fs(Fs.headline), color = C.text, maxLines = 1, modifier = Modifier.semantics { heading() })
            Box(Modifier.weight(1f))
        }
        val todos = remember(link.projects, project) {
            val all = if (link.projects.sharedTodos) link.projects.firstOrNull()?.todos else p?.todos
            (all ?: emptyList()).filter { it.status != "done" }.sortedBy { it.priority ?: 9 }.take(4)
        }
        Column(Modifier.fillMaxWidth().weight(1f)) {
            ComposerField(
                box, if (planOn) "What should it plan? It changes nothing yet…" else "What should it do?", Modifier.fillMaxWidth().weight(1f, fill = false),
                style = Fs.title3, maxLines = Int.MAX_VALUE, pad = PaddingValues(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 12.dp),
            )
            // With nothing written yet: your open to-dos, one tap from being the task.
            if (box.text.isEmpty() && todos.isNotEmpty()) {
                Column(Modifier.fillMaxWidth().weight(4f, fill = false).verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 10.dp, bottom = 12.dp)) {
                    Text("From your to-dos", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.dim, modifier = Modifier.padding(bottom = 4.dp))
                    for (t in todos) {
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 44.dp).clip(RoundedCornerShape(10.dp)).clickable { box.put(t.text); box.focus() },
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Box(Modifier.width(16.dp), contentAlignment = Alignment.Center) { PriorityIcon(t.priority ?: 0, faint = true) }
                            Text(t.text, style = fs(Fs.subheadline), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
        // Everything you can set, in one row on the keyboard.
        Box(Modifier.fillMaxWidth().height(1.dp).background(C.line))
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (link.projects.isEmpty()) {
                Text(
                    if (link.loaded || link.demo) "No projects yet. Add one in Forkspace on ${Machine.your}." else "Your projects show once ${Machine.your} answers.",
                    style = fs(Fs.caption), color = C.dim,
                )
            }
            TrayRow(tray)
            if (p != null) Text(
                "${Modes.label(p.permissionMode)} · ${if (!p.model.isNullOrEmpty()) p.model else "default model"}",
                style = fs(Fs.caption), color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp),
            )
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                AttachButton(tray)
                Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    val more = also.mapNotNull { link.project(it)?.name }
                    val label = if (p == null) "Pick a project" else if (more.isEmpty()) p.name else if (more.size == 1) "${p.name} + ${more[0]}" else "${p.name} +${more.size}"
                    Menu(link.projects.map { pr -> MenuItem(pr.name, if (pr.id == project || pr.id in also) "checkmark" else if (pr.home == true) "house" else "folder", stay = true) { flip(pr.id) } }) { open ->
                        SetChip(if (p?.home == true) "house" else "folder", label, "Projects: $label", open)
                    }
                    Menu(
                        listOf(
                            MenuItem("Solo: one agent does it", if (!team) "checkmark" else "person") { team = false },
                            MenuItem("Team: brief, build, then a review", if (team) "checkmark" else "person.3") { team = true },
                        ),
                    ) { open -> SetChip(if (team) "person.3" else "person", if (team) "Team" else "Solo", if (team) "Team" else "Solo", open) }
                    if (canPlan) {
                        Box(
                            Modifier.height(44.dp).clip(CircleShape).clickable(role = Role.Switch) { planFlip = !planOn }
                                .semantics(mergeDescendants = true) { contentDescription = "Plan, ${if (planOn) "On" else "Off"}. Plan first: it reads the code and writes a plan for you to approve, changing nothing" },
                            contentAlignment = Alignment.Center,
                        ) {
                            Box(
                                Modifier.height(36.dp).background(if (planOn) C.accent else C.panel, CircleShape).border(1.dp, if (planOn) Color.Transparent else C.line, CircleShape).padding(horizontal = 14.dp),
                                contentAlignment = Alignment.Center,
                            ) { Text("Plan", style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = if (planOn) C.page else C.text) }
                        }
                    }
                }
                val fill by animateColorAsState(if (can) C.accent else C.raised, label = "send")
                Box(
                    Modifier.size(44.dp).clip(CircleShape).clickable(enabled = can, role = Role.Button, onClick = ::start).semantics { contentDescription = "Start" },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(Modifier.size(40.dp).background(fill, CircleShape), contentAlignment = Alignment.Center) {
                        Icon(sym("arrow.up"), null, Modifier.size(20.dp), tint = if (can) Color.White else C.dim)
                    }
                }
            }
        }
    }
}

@Composable
private fun SetChip(icon: String, text: String, label: String, open: () -> Unit) {
    // 44 to tap, 36 to see.
    Box(Modifier.height(44.dp).clip(CircleShape).clickable(onClick = open).semantics(mergeDescendants = true) { contentDescription = label; role = Role.DropdownList }, contentAlignment = Alignment.Center) {
        Row(
            Modifier.heightIn(min = 36.dp).background(C.panel, CircleShape).border(1.dp, C.line, CircleShape).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(sym(icon), null, Modifier.size(16.dp), tint = C.dim)
            Text(text, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 180.dp))
            Icon(sym("chevron.down"), null, Modifier.size(14.dp), tint = C.dim)
        }
    }
}
