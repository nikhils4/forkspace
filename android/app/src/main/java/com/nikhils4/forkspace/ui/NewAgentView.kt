package com.nikhils4.forkspace.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.*
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer

/** Text handed to the new agent sheet (from a to-do). */
object ComposeDraft { var text = "" }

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

@Composable
fun NewAgentView(request: ComposeRequest, onDismiss: () -> Unit) {
    val link = LocalLink.current
    val router = LocalRouter.current
    // onAppear: the asked-for project (or the first), its team setting, and any text from a to-do.
    var project by remember { mutableStateOf(request.project ?: link.projects.firstOrNull()?.id ?: "") }
    var team by remember { mutableStateOf(request.team || link.project(project)?.team == true) }
    var text by remember { mutableStateOf(ComposeDraft.text.also { ComposeDraft.text = "" }) }
    val tray = remember { Tray() }
    var starting by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { try { focus.requestFocus() } catch (_: IllegalStateException) {} }

    val p = link.project(project)

    fun start() {
        val t = text.trim()
        // Offline it waits in the outbox; online, stay open until the Mac takes it.
        if (link.status != Link.Status.online) {
            link.start(project, t, team, tray.ready) { id -> router.open(Route.Agent(id)) }
            onDismiss(); return
        }
        starting = true
        link.start(project, t, team, tray.ready, failed = { starting = false }) { id ->
            onDismiss()
            router.open(Route.Agent(id))
        }
    }

    Sheet(
        onDismiss = onDismiss,
        title = "New agent",
        leading = { BarButton("Cancel", onDismiss) },
        trailing = {
            if (starting) {
                Spinner(18.dp, modifier = Modifier.padding(end = 12.dp))
            } else {
                BarButton(
                    "Start", ::start, strong = true,
                    enabled = !(project.isEmpty() || tray.uploading || (text.isBlank() && tray.ready.isEmpty())),
                )
            }
        },
    ) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).imePadding().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Project", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.secondary)
                Menu(link.projects.map { pr -> MenuItem(pr.name, if (pr.id == project) "checkmark" else null) { project = pr.id; team = pr.team == true } }) { open ->
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(C.panel).clickable(onClick = open).padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(sym(if (p?.home == true) "house.fill" else "folder.fill"), null, Modifier.size(18.dp), tint = C.accent)
                        Text(p?.name ?: "Pick a project", style = fs(Fs.body), color = C.text, modifier = Modifier.weight(1f))
                        Icon(sym("chevron.up.chevron.down"), null, Modifier.size(14.dp), tint = C.secondary)
                    }
                }
                if (link.projects.isEmpty()) {
                    Text(
                        if (link.loaded || link.demo) "No projects yet. Add one in Forkspace on your Mac." else "Your projects show once your Mac answers.",
                        style = fs(Fs.caption), color = C.secondary,
                    )
                }
                if (p != null) Text("${Modes.label(p.permissionMode)} · ${if (!p.model.isNullOrEmpty()) p.model else "default model"}", style = fs(Fs.caption), color = C.secondary)
            }

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("How", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.secondary)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Mode(team == false, "Solo", "person.fill", "One agent does it. Quick.") { team = false }
                    Mode(team == true, "Team", "person.3.fill", "Brief, build, then an adversary checks it.") { team = true }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("What should it do?", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.secondary)
                Box(Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(12.dp)).padding(12.dp)) {
                    if (text.isEmpty()) Text("Fix the flaky login test, then…", style = fs(Fs.body), color = C.tertiary)
                    BasicTextField(
                        text, { text = it }, minLines = 6, maxLines = 16,
                        textStyle = fs(Fs.body).copy(color = C.text), cursorBrush = SolidColor(C.accent),
                        modifier = Modifier.fillMaxWidth().focusRequester(focus),
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    AttachButton(tray)
                    if (tray.isEmpty) Text("Add a screenshot or a file", style = fs(Fs.footnote), color = C.dim)
                    TrayRow(tray)
                }
            }
        }
    }
}

@Composable
private fun RowScope.Mode(picked: Boolean, title: String, icon: String, hint: String, onClick: () -> Unit) {
    Column(
        Modifier.weight(1f).heightIn(min = 110.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(C.panel)
            .border(2.dp, if (picked) C.accent else Color.Transparent, RoundedCornerShape(14.dp))
            .semantics { selected = picked; role = Role.RadioButton }
            .clickable(onClick = onClick)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(sym(icon), null, Modifier.size(22.dp), tint = if (picked) C.accent else C.secondary)
        Text(title, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = C.text)
        Text(hint, style = fs(Fs.caption), color = C.secondary)
    }
}
