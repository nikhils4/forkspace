package com.nikhils4.forkspace.ui

import com.nikhils4.forkspace.Machine
import android.app.TimePickerDialog
import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.Link
import com.nikhils4.forkspace.RepeatTask
import java.util.Calendar
import java.util.Locale

// Port of Repeats.swift. Repeating tasks: the Mac runs them by itself, with nothing open. Set one up
// from a chat or from Settings; see, change and stop them here.

/** What the setup sheet opens with: a chat, one you already have, or nothing. */
data class RepeatTarget(val task: RepeatTask? = null, val agent: String? = null, val prompt: String = "")

private val GAPS = listOf(15, 30, 60, 120, 180, 240, 360, 480, 720, 1440)
private val LETTERS = listOf("S", "M", "T", "W", "T", "F", "S")
private val NAMES = listOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")
private fun gap(m: Int) = if (m == 60) "Hour" else if (m > 60 && m % 60 == 0) "${m / 60} hours" else "$m minutes"

@Composable
fun RepeatForm(target: RepeatTarget, onDismiss: () -> Unit) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    val old = target.task
    var prompt by remember { mutableStateOf(old?.prompt ?: target.prompt) }
    var project by remember { mutableStateOf((link.projects.firstOrNull { it.home != true } ?: link.projects.firstOrNull())?.id ?: "") }
    var daily by remember { mutableStateOf(old?.every == null) }
    var time by remember { mutableStateOf(old?.time ?: "09:00") }
    var days by remember { mutableStateOf((old?.days ?: (0..6).toList()).toSet()) }
    var every by remember { mutableIntStateOf(old?.every ?: 60) }
    // Asked every time: nothing is picked for you.
    var notify by remember { mutableStateOf(old?.notify) }
    var remember_ by remember { mutableStateOf(old?.fresh != true) }
    var sending by remember { mutableStateOf(false) }
    val ready = prompt.isNotBlank() && notify != null && (!daily || days.isNotEmpty()) && (old != null || target.agent != null || project.isNotEmpty())

    fun save() {
        val b = mutableMapOf<String, Any?>("op" to "saveRepeat", "text" to prompt.trim(), "notify" to notify, "fresh" to !remember_)
        if (old != null) b["item"] = old.id else if (target.agent != null) b["agent"] = target.agent else b["project"] = project
        if (daily) { b["time"] = time; b["days"] = days.sorted() } else b["every"] = every
        // Online: wait for the Mac, so a refusal keeps what you typed. Offline it's queued.
        val online = link.status == Link.Status.online && !link.demo
        sending = online
        link.act(b) { r -> sending = false; if (r.ok && online) onDismiss() }
        if (!online) onDismiss()
    }

    Sheet(
        onDismiss = onDismiss,
        title = if (old == null) "Repeat on a schedule" else "Repeating task",
        leading = { BarButton("Cancel", onDismiss) },
        trailing = { BarButton("Save", { save() }, enabled = ready && !sending, strong = true) },
    ) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).imePadding().padding(bottom = 24.dp)) {
            ListSection(header = "What to do each time") {
                BasicTextField(
                    value = prompt, onValueChange = { prompt = it },
                    textStyle = fs(Fs.body).copy(color = C.text), cursorBrush = SolidColor(C.accent), minLines = 3, maxLines = 8,
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    decorationBox = { inner ->
                        Box { if (prompt.isEmpty()) Text("Check the error log and tell me what's new", style = fs(Fs.body), color = C.tertiary); inner() }
                    },
                )
            }
            if (old == null && target.agent == null) ListSection(footer = "The first run starts a chat there. Later runs go on in it.") {
                PickerRow("Project", link.projects.map { it.id to it.name }, project, last = true) { project = it }
            }
            ListSection(header = "When", footer = if (daily) "${Machine.Your}'s time." else null) {
                Segmented(listOf(true, false), daily, { if (it) "At a time" else "Every so often" }, { daily = it }, Modifier.padding(12.dp))
                if (daily) {
                    val (h, m) = time.split(":").map { it.toIntOrNull() ?: 0 }
                    val shown = DateFormat.getTimeFormat(ctx).format(Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY, h); set(Calendar.MINUTE, m) }.time)
                    ListRow(onClick = { TimePickerDialog(ctx, { _, hh, mm -> time = String.format(Locale.US, "%02d:%02d", hh, mm) }, h, m, DateFormat.is24HourFormat(ctx)).show() }) {
                        Text("Time", style = fs(Fs.body), color = C.text, modifier = Modifier.weight(1f))
                        Text(shown, style = fs(Fs.body), color = C.accent)
                    }
                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        for (d in listOf(1, 2, 3, 4, 5, 6, 0)) {
                            val on = d in days
                            Box(
                                Modifier.size(38.dp).clip(CircleShape)
                                    .background(if (on) C.accent.copy(alpha = 0.18f) else Color.Transparent, CircleShape)
                                    .border(1.dp, if (on) C.accent else C.line, CircleShape)
                                    .clickable { days = if (on) days - d else days + d }
                                    .semantics { contentDescription = NAMES[d]; selected = on },
                                contentAlignment = Alignment.Center,
                            ) { Text(LETTERS[d], style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = if (on) C.text else C.dim) }
                        }
                    }
                } else PickerRow("Every", (GAPS + every).distinct().sorted().map { "$it" to gap(it) }, "$every", last = true) { every = it.toInt() }
            }
            ListSection(header = "When a run finishes", footer = "You always hear about it when a run needs you or fails.") {
                Segmented(listOf(true, false), notify, { if (it) "Notify me" else "Don't notify me" }, { notify = it }, Modifier.padding(12.dp))
            }
            ListSection(footer = "Off: each run starts clean, which costs less when runs are frequent.\n\nIt runs as long as Forkspace is running on ${Machine.your} and the ${Machine.noun} is awake. If a time is missed, it runs once when it's back.") {
                OnOff("Remember this chat", remember_, last = true) { remember_ = it }
            }
        }
    }
}

@Composable
private fun OnOff(label: String, on: Boolean, last: Boolean = false, set: (Boolean) -> Unit) {
    ListRow(onClick = { set(!on) }, last = last) {
        Text(label, style = fs(Fs.body), color = C.text, modifier = Modifier.weight(1f))
        Switch(
            checked = on, onCheckedChange = set,
            colors = SwitchDefaults.colors(checkedTrackColor = C.accent, checkedThumbColor = Color.White, checkedBorderColor = C.accent, uncheckedTrackColor = C.raised, uncheckedBorderColor = C.line, uncheckedThumbColor = C.dim),
        )
    }
}

/** The page in Settings. */
@Composable
fun RepeatsView(onBack: () -> Unit) {
    Column(Modifier.fillMaxSize().background(C.page)) {
        PageBar("Repeats", onBack = onBack)
        RepeatsList()
    }
}

/** Every repeating task, or just one chat's. `prompt` is what a new one for this chat starts with. */
@Composable
fun RepeatsList(agent: String? = null, prompt: String = "") {
    val link = LocalLink.current
    var editing by remember { mutableStateOf<RepeatTarget?>(null) }
    var deleting by remember { mutableStateOf<RepeatTask?>(null) }
    val list = (link.repeats ?: emptyList()).filter { agent == null || it.agent == agent }

    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
        if (list.isEmpty()) Text(
            "Something you want done every morning, or every hour? Set it up once and ${Machine.your} does it by itself, with nothing open.",
            style = fs(Fs.subheadline), color = C.dim, modifier = Modifier.padding(horizontal = 32.dp, vertical = 16.dp),
        )
        for (t in list) ListSection {
            ListRow(onClick = { editing = RepeatTarget(task = t) }) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(t.prompt, style = fs(Fs.body), color = if (t.on) C.text else C.dim, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(t.whenText, style = fs(Fs.footnote), color = C.dim)
                    Text(t.status, style = fs(Fs.footnote), color = if (t.failed == true) C.del else C.dim)
                    Text(listOfNotNull(if (agent == null) link.projects.firstOrNull { it.id == t.project }?.name else null, if (t.notify) "Notifies you" else "Quiet").joinToString(" · "), style = fs(Fs.footnote), color = C.dim)
                }
                Icon(sym("chevron.right"), null, Modifier.size(16.dp), tint = C.tertiary)
            }
            OnOff("On", t.on) { link.act(mapOf("op" to "saveRepeat", "item" to t.id, "on" to it)) }
            ListRow(last = true) {
                Text("Run now", style = fs(Fs.body), color = if (t.on) C.accent else C.tertiary, modifier = Modifier.clickable(enabled = t.on) { link.act(mapOf("op" to "runRepeat", "item" to t.id)) }.padding(vertical = 6.dp))
                Spacer(Modifier.weight(1f))
                Text("Delete", style = fs(Fs.body), color = C.del, modifier = Modifier.clickable { deleting = t }.padding(vertical = 6.dp))
            }
        }
        ListSection {
            ListRow(onClick = { editing = RepeatTarget(agent = agent, prompt = prompt) }, last = true) {
                Icon(sym("plus.circle"), null, Modifier.size(20.dp), tint = C.accent)
                Text("New repeating task", style = fs(Fs.body), color = C.accent)
            }
        }
        Spacer(Modifier.height(8.dp))
    }

    editing?.let { RepeatForm(it) { editing = null } }
    val going = deleting
    Confirm(
        show = deleting != null, title = "Delete this repeating task?", message = "It stops running. Its chat stays.",
        buttons = listOf(DialogButton("Delete", destructive = true) { going?.let { link.act(mapOf("op" to "deleteRepeat", "item" to it.id)) } }),
        onDismiss = { deleting = null },
    )
}
