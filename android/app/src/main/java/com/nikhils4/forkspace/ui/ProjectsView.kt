package com.nikhils4.forkspace.ui

import android.content.Context
import android.content.ContextWrapper
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.DragHandle
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.toMutableStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.nikhils4.forkspace.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.math.roundToInt

object Modes {
    data class Mode(val value: String, val label: String, val hint: String)
    val all: List<Mode> = listOf(
        Mode("default", "Ask me", "You approve each risky step"),
        Mode("acceptEdits", "Accept edits", "File edits run on their own, commands ask"),
        Mode("auto", "Auto", "Safe steps run, unsure ones ask"),
        Mode("plan", "Plan only", "Reads and plans, changes nothing"),
        Mode("go", "Go", "Runs everything and commits. Stops only for production"),
        Mode("bypassPermissions", "Full access", "Never asks. Throwaway folders only"),
    )
    fun label(v: String?): String = all.firstOrNull { it.value == v }?.label ?: "Ask me"
    val efforts = listOf("low", "medium", "high", "xhigh", "max")
}

enum class ProjectTab(val label: String) { agents("Agents"), todos("To-dos"), settings("Settings") }

@Composable
fun ProjectView(id: String) {
    val link = LocalLink.current
    val router = LocalRouter.current
    var tab by remember { mutableStateOf(ProjectTab.agents) }
    var editing by remember { mutableStateOf(false) }
    val project = link.project(id)
    val hasTodos = !project?.todos.isNullOrEmpty()

    Column(Modifier.fillMaxSize().background(C.page)) {
        PageBar(project?.name ?: "Project", actions = {
            if (tab == ProjectTab.todos && hasTodos) BarButton(if (editing) "Done" else "Edit", { editing = !editing }, strong = editing)
            RoundIcon("square.and.pencil", "New agent", { router.compose = ComposeRequest(project = id, team = project?.team == true) })
        })
        Segmented(ProjectTab.entries, tab, { it.label }, { tab = it; editing = false }, Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
        when (tab) {
            ProjectTab.agents -> ProjectAgents(id)
            ProjectTab.todos -> TodosView(id, editing)
            ProjectTab.settings -> ProjectSettings(id)
        }
    }
}

@Composable
private fun ProjectAgents(id: String) {
    val link = LocalLink.current
    val router = LocalRouter.current
    val project = link.project(id)
    val live = link.agents.filter { it.project == id }
    val old = link.history.filter { it.project == id }
    LazyColumn(Modifier.fillMaxSize()) {
        if (live.isEmpty() && (link.loaded || link.demo)) item { EmptyNote("sparkles", "Nothing running here", "Start one with the pencil, top right.") }
        item {
            ListSection(headerContent = { Text(project?.path ?: "", style = fsMono(Fs.caption), color = C.dim) }) {
                live.forEachIndexed { i, a -> AgentLine(a, last = i == live.size - 1) { router.open(Route.Agent(a.id)) } }
            }
        }
        if (old.isNotEmpty()) item {
            ListSection(header = "History") {
                val list = old.take(30)
                list.forEachIndexed { i, a -> AgentLine(a, last = i == list.size - 1) { router.open(Route.Agent(a.id)) } }
            }
        }
    }
}

@Composable
private fun AgentLine(a: Agent, last: Boolean, onClick: () -> Unit) {
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick)) {
        AgentRow(a, showProject = false)
        if (!last) HorizontalDivider(Modifier.padding(start = 16.dp), thickness = 0.5.dp, color = C.line)
    }
}

/** The iPhone's segmented Picker. */
@Composable
private fun <T> Segmented(options: List<T>, picked: T, label: (T) -> String, onPick: (T) -> Unit, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth().height(32.dp).background(C.raised, RoundedCornerShape(9.dp)).padding(2.dp)) {
        for (o in options) {
            val on = o == picked
            Box(
                Modifier.weight(1f).fillMaxSize().clip(RoundedCornerShape(7.dp))
                    .background(if (on) C.panel else C.raised)
                    .semantics { selected = on; role = Role.Tab }
                    .clickable { onPick(o) },
                contentAlignment = Alignment.Center,
            ) {
                Text(label(o), style = fs(Fs.footnote).copy(fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium), color = C.text, maxLines = 1)
            }
        }
    }
}

object Priority {
    val label = listOf("No priority", "Urgent", "High", "Medium", "Low")
    val symbol = listOf("minus", "exclamationmark.square.fill", "chart.bar.fill", "chart.bar", "chart.bar")
}

/** The desktop's priority mark: a red square for urgent, bars for the rest, a dash for none. */
@Composable
fun PriorityIcon(p: Int, faint: Boolean = false) {
    when (p) {
        1 -> Icon(sym("exclamationmark.square.fill"), null, Modifier.size(14.dp), tint = C.del)
        0 -> Icon(sym("minus"), null, Modifier.size(12.dp), tint = if (faint) C.dim.copy(alpha = 0.6f) else C.dim)
        else -> Row(Modifier.size(14.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterHorizontally)) {
            for (i in 0 until 3) {
                Box(Modifier.width(3.dp).height((5 + i * 3).dp).background(if (i < 5 - p) C.text.copy(alpha = 0.85f) else C.dim.copy(alpha = 0.35f), RoundedCornerShape(1.dp)))
            }
        }
    }
}

/** Text handed to the new agent sheet (from a to-do) lives in ComposeDraft, in NewAgentView.kt. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun TodosView(project: String, editing: Boolean = false) {
    val link = LocalLink.current
    val router = LocalRouter.current
    var draft by remember { mutableStateOf("") }
    /** The priority a new item gets; 0 is none. */
    var newPriority by remember { mutableStateOf(0) }
    var editingTodo by remember { mutableStateOf<Todo?>(null) }
    var editText by remember { mutableStateOf("") }
    var clearing by remember { mutableStateOf(false) }

    val todos = link.project(project)?.todos ?: emptyList()
    val doneCount = todos.count { it.status == "done" }
    /** Most urgent first; unsorted after Low; done last. */
    val groups = listOf(1, 2, 3, 4, 0)

    fun save(list: List<Todo>) = link.saveTodos(project, list)
    fun add() {
        val text = draft.trim()
        if (text.isEmpty()) return
        save(listOf(Todo(UUID.randomUUID().toString().lowercase().take(8), text, "todo", if (newPriority == 0) null else newPriority, System.currentTimeMillis().toDouble())) + todos)
        draft = ""
    }
    fun set(t: Todo, status: String) = save(todos.map { if (it.id == t.id) t.copy(status = status) else it })

    /** Reorder inside one priority group: the group's items swap places in the whole list. */
    fun move(group: List<Todo>, reordered: List<Todo>) {
        val ids = group.map { it.id }.toSet()
        val slots = todos.withIndex().filter { it.value.id in ids }.map { it.index }
        val all = todos.toMutableList()
        for ((slot, t) in slots.zip(reordered)) all[slot] = t
        save(all)
    }

    fun priorityItems(t: Todo): List<MenuItem> = groups.map { p ->
        MenuItem(Priority.label[p], if ((t.priority ?: 0) == p) "checkmark" else Priority.symbol[p]) {
            save(todos.map { if (it.id == t.id) it.copy(priority = if (p == 0) null else p) else it })
        }
    }

    @Composable
    fun row(t: Todo, last: Boolean, handle: Modifier?) {
        val done = t.status == "done"
        val menu = listOf(
            MenuItem("Edit", "pencil") { editText = t.text; editingTodo = t },
            MenuItem("Priority", "chart.bar", children = priorityItems(t)),
            MenuItem("Start an agent on it", "play.fill") { ComposeDraft.text = t.text; router.compose = ComposeRequest(project = project) },
            MenuItem("Delete", "trash", destructive = true) { save(todos.filter { it.id != t.id }) },
        )
        Menu(menu) { openMenu ->
            Column {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 46.dp)
                        .combinedClickable(onClick = { editText = t.text; editingTodo = t }, onLongClick = openMenu)
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(
                        sym(if (done) "checkmark.circle.fill" else "circle"), null,
                        Modifier.size(24.dp).clip(RoundedCornerShape(50))
                            .clickable { set(t, if (done) "todo" else "done") }
                            .semantics {
                                contentDescription = if (done) "Not done" else "Done"
                                stateDescription = t.text
                                selected = done
                                role = Role.Button
                            },
                        tint = if (done) C.add else C.dim,
                    )
                    Text(
                        t.text, style = fs(Fs.body).copy(textDecoration = if (done) TextDecoration.LineThrough else null),
                        color = if (done) C.dim else C.text, modifier = Modifier.weight(1f),
                    )
                    if (!done) {
                        Menu(priorityItems(t)) { open ->
                            Box(Modifier.size(28.dp).clickable(onClick = open), contentAlignment = Alignment.Center) { PriorityIcon(t.priority ?: 0, faint = true) }
                        }
                    }
                    if (handle != null) Icon(Icons.Rounded.DragHandle, null, handle.size(24.dp), tint = C.tertiary)
                }
                if (!last) HorizontalDivider(Modifier.padding(start = 52.dp), thickness = 0.5.dp, color = C.line)
            }
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ListSection {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 46.dp).padding(start = 16.dp, end = 10.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    if (draft.isEmpty()) Text(if (newPriority == 0) "Add a to-do" else "Add to ${Priority.label[newPriority]}", style = fs(Fs.body), color = C.tertiary)
                    BasicTextField(
                        draft, { draft = it }, singleLine = true,
                        textStyle = fs(Fs.body).copy(color = C.text), cursorBrush = SolidColor(C.accent),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { add() }),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                Menu(groups.map { p -> MenuItem(Priority.label[p], if (newPriority == p) "checkmark" else Priority.symbol[p]) { newPriority = p } }) { open ->
                    Box(
                        Modifier.size(28.dp).clickable(onClick = open).semantics { contentDescription = "Priority for the new to-do: ${Priority.label[newPriority]}" },
                        contentAlignment = Alignment.Center,
                    ) { PriorityIcon(newPriority, faint = true) }
                }
                val can = draft.isNotBlank()
                Icon(
                    sym("plus.circle.fill"), "Add to-do",
                    Modifier.size(26.dp).clip(RoundedCornerShape(50)).clickable(enabled = can) { add() },
                    tint = if (can) C.accent else C.dim.copy(alpha = 0.5f),
                )
            }
        }
        for (p in groups) {
            val list = todos.filter { it.status != "done" && (it.priority ?: 0) == p }
            if (list.isNotEmpty()) {
                ListSection(headerContent = {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        PriorityIcon(p)
                        Text(Priority.label[p], style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.dim)
                        Text("${list.size}", style = fs(Fs.footnote).copy(fontFeatureSettings = "tnum"), color = C.tertiary)
                    }
                }) {
                    Reorderable(list, editing, onMove = { move(list, it) }) { t, last, handle -> row(t, last, handle) }
                }
            }
        }
        val done = todos.filter { it.status == "done" }
        if (done.isNotEmpty()) {
            ListSection(headerContent = {
                Row(Modifier.fillMaxWidth().padding(end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Done", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.dim, modifier = Modifier.weight(1f))
                    Text("Clear", style = fs(Fs.footnote), color = C.accent, modifier = Modifier.clickable { clearing = true }.semantics { role = Role.Button })
                }
            }) {
                done.forEachIndexed { i, t -> row(t, i == done.size - 1, null) }
            }
        }
        if (todos.isEmpty() && link.loaded) {
            ListSection {
                ListRow(last = true) { Text("Only you see this list. Long press an item to set its priority.", style = fs(Fs.footnote), color = C.dim) }
            }
        }
        Spacer(Modifier.height(24.dp))
    }

    Confirm(
        show = clearing,
        title = "Clear $doneCount done to-do${if (doneCount == 1) "" else "s"}?",
        buttons = listOf(DialogButton("Clear", destructive = true) { save(todos.filter { it.status != "done" }) }),
        onDismiss = { clearing = false },
    )
    val t = editingTodo
    Confirm(
        show = t != null,
        title = "Edit to-do",
        buttons = listOf(DialogButton("Save") {
            val text = editText.trim()
            if (t != null && text.isNotEmpty()) save(todos.map { if (it.id == t.id) it.copy(text = text) else it })
            editingTodo = null
        }),
        onDismiss = { editingTodo = null },
        extra = {
            OutlinedTextField(
                editText, { editText = it }, placeholder = { Text("To-do", style = fs(Fs.body), color = C.tertiary) },
                textStyle = fs(Fs.body).copy(color = C.text), modifier = Modifier.fillMaxWidth(),
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = C.accent, unfocusedBorderColor = C.line, cursorColor = C.accent),
            )
        },
    )
}

/**
 * The rows of one priority group. In edit mode each gets a drag handle (like the iPhone's EditButton
 * and onMove); dragging swaps it with its neighbours, and the new order is saved when you let go.
 * TalkBack gets Move up and Move down on the handle.
 */
@Composable
private fun Reorderable(list: List<Todo>, editing: Boolean, onMove: (List<Todo>) -> Unit, row: @Composable (Todo, Boolean, Modifier?) -> Unit) {
    val order = remember(list) { list.toMutableStateList() }
    val heights = remember { mutableStateMapOf<String, Int>() }
    var dragging by remember { mutableStateOf<String?>(null) }
    var offset by remember { mutableFloatStateOf(0f) }
    val latest by rememberUpdatedState(list)
    val save by rememberUpdatedState(onMove)

    fun shift(id: String, by: Int) {
        val i = order.indexOfFirst { it.id == id }
        val j = i + by
        if (i < 0 || j !in order.indices) return
        val t = order.removeAt(i); order.add(j, t)
    }

    for ((i, t) in order.withIndex()) {
        val id = t.id
        val handle = if (!editing) null else Modifier
            .semantics {
                contentDescription = "Reorder"
                customActions = listOf(
                    CustomAccessibilityAction("Move up") { shift(id, -1); save(order.toList()); true },
                    CustomAccessibilityAction("Move down") { shift(id, 1); save(order.toList()); true },
                )
            }
            .pointerInput(id, list) {
                detectDragGestures(
                    onDragStart = { dragging = id; offset = 0f },
                    onDragEnd = { dragging = null; offset = 0f; if (order.map { it.id } != latest.map { it.id }) save(order.toList()) },
                    onDragCancel = { dragging = null; offset = 0f; order.clear(); order.addAll(latest) },
                ) { change, d ->
                    change.consume()
                    offset += d.y
                    val k = order.indexOfFirst { it.id == id }
                    val next = order.getOrNull(k + 1)
                    val prev = order.getOrNull(k - 1)
                    if (offset > 0 && next != null && offset > (heights[next.id] ?: 0) / 2f) { offset -= heights[next.id] ?: 0; shift(id, 1) }
                    else if (offset < 0 && prev != null && -offset > (heights[prev.id] ?: 0) / 2f) { offset += heights[prev.id] ?: 0; shift(id, -1) }
                }
            }
        key(id) {
            Box(
                Modifier.onSizeChanged { heights[id] = it.height }
                    .then(if (dragging == id) Modifier.zIndex(1f).offset { IntOffset(0, offset.roundToInt()) }.background(C.raised) else Modifier),
            ) {
                row(t, i == order.size - 1, handle)
            }
        }
    }
}

@Composable
fun ProjectSettings(project: String) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var models by remember { mutableStateOf<List<ModelChoice>>(emptyList()) }
    val p = link.project(project)

    LaunchedEffect(Unit) { link.models { models = it } }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        if (p == null) return@Column
        ListSection(header = "How much it asks") {
            Modes.all.forEachIndexed { i, m ->
                ListRow(onClick = {
                    scope.launch {
                        if (m.value == "go" || m.value == "bypassPermissions") {
                            if (!confirmOwner(ctx, "Let agents in ${p.name} run without asking")) return@launch
                        }
                        link.updateProject(project, mapOf("permissionMode" to m.value))
                    }
                }, last = i == Modes.all.size - 1) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(m.label, style = fs(Fs.body), color = C.text)
                        Text(m.hint, style = fs(Fs.caption), color = C.secondary)
                    }
                    if ((p.permissionMode ?: "default") == m.value) Icon(sym("checkmark"), null, Modifier.size(18.dp), tint = C.accent)
                }
            }
        }
        ListSection(header = "Model") {
            val cur = p.model ?: ""
            val modelChoices = buildList {
                add("" to "Default")
                models.forEach { add(it.value to it.name) }
                if (cur.isNotEmpty() && models.none { it.value == cur }) add(cur to cur)
            }
            PickerRow("Model", modelChoices, cur, last = false) { link.updateProject(project, mapOf("model" to it)) }
            val effortChoices = listOf("" to "Default") + Modes.efforts.map { it to if (it == "xhigh") "Extra high" else it.replaceFirstChar { c -> c.uppercase() } }
            PickerRow("Effort", effortChoices, p.effort ?: "", last = true) { link.updateProject(project, mapOf("effort" to it)) }
        }
        ListSection(footer = "Team mode: a brief you approve, a build, then an adversary that tries to break it. Pull request fixes: failing checks and review comments get fixed without asking.") {
            ToggleRow("Team mode by default", p.team == true, last = false) { link.updateProject(project, mapOf("team" to it)) }
            ToggleRow("Fix pull requests on their own", p.autoFix == true, last = true) { link.updateProject(project, mapOf("autoFix" to it)) }
        }
        p.path?.let { path ->
            ListSection(header = "Folder") {
                ListRow(last = true) { SelectionContainer { Text(path, style = fsMono(Fs.footnote), color = C.secondary) } }
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

/** A menu Picker in a form row: the title, then the choice, with a check on it in the menu. */
@Composable
private fun PickerRow(title: String, choices: List<Pair<String, String>>, value: String, last: Boolean, onPick: (String) -> Unit) {
    Menu(choices.map { (v, name) -> MenuItem(name, if (v == value) "checkmark" else null) { onPick(v) } }) { open ->
        ListRow(onClick = open, last = last) {
            Text(title, style = fs(Fs.body), color = C.text, modifier = Modifier.weight(1f))
            Text(choices.firstOrNull { it.first == value }?.second ?: value, style = fs(Fs.body), color = C.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Icon(sym("chevron.up.chevron.down"), null, Modifier.size(14.dp), tint = C.secondary)
        }
    }
}

@Composable
private fun ToggleRow(title: String, on: Boolean, last: Boolean, onChange: (Boolean) -> Unit) {
    ListRow(onClick = { onChange(!on) }, last = last) {
        Text(title, style = fs(Fs.body), color = C.text, modifier = Modifier.weight(1f))
        Switch(on, onChange, colors = SwitchDefaults.colors(checkedTrackColor = C.accent, checkedThumbColor = androidx.compose.ui.graphics.Color.White))
    }
}

/**
 * The owner check before something risky, like the iPhone's confirmOwner: only when the app lock
 * is on (or `always`), and only when the phone has a fingerprint, face or screen lock set.
 */
private suspend fun confirmOwner(ctx: Context, reason: String, always: Boolean = false): Boolean {
    if (!always && !Prefs.lockOn) return true
    val act = ctx.findActivity() ?: return true
    val kinds = BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL
    if (BiometricManager.from(act).canAuthenticate(kinds) != BiometricManager.BIOMETRIC_SUCCESS) return true
    return suspendCancellableCoroutine { c ->
        val prompt = BiometricPrompt(act, ContextCompat.getMainExecutor(act), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { if (c.isActive) c.resume(true) }
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) { if (c.isActive) c.resume(false) }
        })
        prompt.authenticate(BiometricPrompt.PromptInfo.Builder().setTitle(reason).setAllowedAuthenticators(kinds).build())
        c.invokeOnCancellation { prompt.cancelAuthentication() }
    }
}

private tailrec fun Context.findActivity(): FragmentActivity? = when (this) {
    is FragmentActivity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
