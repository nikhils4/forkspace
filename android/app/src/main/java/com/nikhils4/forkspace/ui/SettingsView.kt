package com.nikhils4.forkspace.ui

import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.*

@Composable
fun SettingsView() {
    // The Settings tab's own page stack: Settings, then Appearance or Repeats on top. Back closes it.
    var page by rememberSaveable { mutableStateOf(if (DebugArgs.has("-appearance")) "look" else if (DebugArgs.has("-repeats")) "repeats" else "") }
    BackHandler(enabled = page.isNotEmpty()) { page = "" }
    AnimatedContent(
        page,
        transitionSpec = {
            if (targetState.isNotEmpty()) slideInHorizontally { it } togetherWith slideOutHorizontally { -it / 4 } + fadeOut()
            else slideInHorizontally { -it / 4 } + fadeIn() togetherWith slideOutHorizontally { it }
        },
        label = "settings",
    ) { page_ ->
        Box(Modifier.fillMaxSize().background(C.page)) {
            when (page_) {
                "look" -> AppearanceView(onBack = { page = "" })
                "repeats" -> RepeatsView(onBack = { page = "" })
                else -> SettingsList(openLook = { page = "look" }, openRepeats = { page = "repeats" })
            }
        }
    }
}

@Composable
private fun SettingsList(openLook: () -> Unit, openRepeats: () -> Unit) {
    val link = LocalLink.current
    val macs = LocalMacs.current
    val uri = LocalUriHandler.current
    var naming by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    FieldAlert(
        show = naming, title = "Name this ${Machine.noun}", message = "Only on this phone. Leave it empty to use the ${Machine.noun}'s own name.",
        placeholder = link.macOwnName.ifBlank { "Name" }, value = newName, onValue = { newName = it },
        actions = listOf(PageAlertAction("Save") { link.nickname(newName) }),
        onDismiss = { naming = false },
    )
    var lockOn by remember { mutableStateOf(Prefs.lockOn) }
    var notifyNeeds by remember { mutableStateOf(Prefs.notifyNeeds) }
    var notifyDone by remember { mutableStateOf(Prefs.notifyDone) }
    var confirmUnpair by remember { mutableStateOf(false) }
    var privacyOpen by remember { mutableStateOf(false) }
    var updateGone by remember { mutableStateOf(false) }
    val ctx = LocalContext.current
    // Checked again on coming back, in case it was turned on in Android's settings.
    var notifyOn by remember { mutableStateOf(com.nikhils4.forkspace.Push.allowed(ctx)) }
    DisposableEffect(Unit) {
        val o = object : androidx.lifecycle.DefaultLifecycleObserver {
            override fun onStart(owner: androidx.lifecycle.LifecycleOwner) { notifyOn = com.nikhils4.forkspace.Push.allowed(ctx) }
        }
        val lc = androidx.lifecycle.ProcessLifecycleOwner.get().lifecycle
        lc.addObserver(o)
        onDispose { lc.removeObserver(o) }
    }

    val statusText = when (link.status) {
        Link.Status.online -> "Connected"
        Link.Status.connecting -> "Connecting"
        Link.Status.macAway -> "Mac is away"
        Link.Status.offline -> "Offline"
    }

    Column(Modifier.fillMaxSize().background(C.page)) {
        PageBar("Settings", large = true, onBack = null)
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
            ListSection {
                ListRow(onClick = openLook, last = true) {
                    Box(Modifier.width(22.dp), contentAlignment = Alignment.Center) { Icon(sym("paintpalette"), null, Modifier.size(20.dp), tint = C.accent) }
                    Column(Modifier.weight(1f).padding(start = 2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("Appearance", style = fs(Fs.body), color = C.text)
                        Text("${if (Look.theme == "system") "Match phone" else Theme.of(Look.theme).label} · ${Look.text.label}", style = fs(Fs.caption), color = C.dim)
                    }
                    Icon(sym("chevron.right"), null, Modifier.size(16.dp), tint = C.tertiary)
                }
            }

            link.repeats?.let { r ->
                ListSection {
                    ListRow(onClick = openRepeats, last = true) {
                        Box(Modifier.width(22.dp), contentAlignment = Alignment.Center) { Icon(sym("clock"), null, Modifier.size(20.dp), tint = C.accent) }
                        Column(Modifier.weight(1f).padding(start = 2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text("Repeats", style = fs(Fs.body), color = C.text)
                            Text(if (r.isEmpty()) "Tasks ${Machine.your} runs by itself" else "${r.count { it.on }} on", style = fs(Fs.caption), color = C.dim)
                        }
                        Icon(sym("chevron.right"), null, Modifier.size(16.dp), tint = C.tertiary)
                    }
                }
            }

            val showUpdate = (link.status == Link.Status.online || link.demo) && !updateGone
            ListSection(header = "Mac") {
                if (link.demo) Labeled("Name") { Value("Demo") }
                else ListRow(onClick = { newName = link.macName; naming = true }) {
                    Text("Name", style = fs(Fs.body), color = C.text)
                    Text(link.macName, Modifier.weight(1f).padding(start = 12.dp), style = fs(Fs.body), color = C.dim, textAlign = TextAlign.End, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Icon(sym("pencil"), "Rename", Modifier.padding(start = 6.dp).size(14.dp), tint = C.dim)
                }
                Labeled("Status") {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Box(Modifier.size(8.dp).background(if (link.status == Link.Status.online) C.add else if (link.status == Link.Status.connecting) C.amber else C.dim, CircleShape))
                        Value(statusText)
                    }
                }
                val host = link.pairing?.relay?.let { runCatching { java.net.URI(it).host }.getOrNull() }
                if (host != null) Labeled("Relay") { Value(host) }
                Labeled("Code on this phone", last = !showUpdate && link.demo) { Value(if (link.showCode) "Shown" else "Stays on the ${Machine.noun}") }
                if (showUpdate) MacUpdateRow(onGone = { updateGone = true }, last = link.demo)
                if (link.status == Link.Status.online && !Machine.cloud) CloudServerRow()
                if (!link.demo) ListRow(onClick = { macs.adding = macs.newLink() }, last = true) {
                    Box(Modifier.width(22.dp), contentAlignment = Alignment.Center) { Icon(sym("plus.circle"), null, Modifier.size(20.dp), tint = C.accent) }
                    Text("Pair another Mac", style = fs(Fs.body), color = C.accent, modifier = Modifier.weight(1f))
                }
            }

            ListSection(
                header = "Notifications",
                footer = if (com.nikhils4.forkspace.Push.available) "Sealed on ${Machine.your} and opened on this phone. Google and the relay only see that something happened." else null,
            ) {
                if (com.nikhils4.forkspace.Push.available && !notifyOn && !link.demo) {
                    val asked = Prefs.bool("notifyAsked", false)
                    ListRow(onClick = {
                        if (!asked) com.nikhils4.forkspace.Push.ask?.invoke()
                        else ctx.startActivity(android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, ctx.packageName))
                    }) {
                        Text(if (asked) "Turn on notifications in Settings" else "Turn on notifications", style = fs(Fs.body), color = C.accent)
                    }
                }
                ToggleRow("When an agent needs you", notifyNeeds) { notifyNeeds = it; Prefs.notifyNeeds = it; macs.refreshPrefs() }
                ToggleRow("When an agent finishes", notifyDone, last = true) { notifyDone = it; Prefs.notifyDone = it; macs.refreshPrefs() }
            }

            ListSection(footer = "Asks when you open the app, and before you allow something or let agents run without asking.") {
                ToggleRow("Lock with fingerprint or face", lockOn, last = true) { lockOn = it; Prefs.lockOn = it }
            }

            ListSection {
                ListRow(onClick = { privacyOpen = !privacyOpen }) {
                    Text("How this is kept private", style = fs(Fs.body), color = C.text, modifier = Modifier.weight(1f))
                    Icon(sym(if (privacyOpen) "chevron.down" else "chevron.right"), null, Modifier.size(16.dp), tint = C.accent)
                }
                if (privacyOpen) {
                    ListRow {
                        Text(
                            "${Machine.Your} runs every agent and keeps every file. This phone sends what you ask for and shows what ${Machine.your} reports.\n\n" +
                                "The phone and the ${Machine.noun} share a key made when you paired. Every message is sealed with it, so the relay that passes them along can't read or change them. The key never leaves this phone, not even in backups.\n\n" +
                                "Remove this phone on ${Machine.your} (Settings, Phone) and it can't reach ${Machine.your} again. Turn off Show code on your phone there to keep code on the ${Machine.noun}.",
                            style = fs(Fs.footnote), color = C.secondary,
                        )
                    }
                }
                ListRow(onClick = { uri.openUri("https://forkspace-app.netlify.app/privacy") }, last = true) {
                    Text("Privacy policy", style = fs(Fs.body), color = C.accent)
                }
            }

            ListSection(footer = "Forkspace ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})") {
                ListRow(onClick = { if (link.demo) link.unpair() else confirmUnpair = true }, last = true) {
                    Text(if (link.demo) "Leave the demo" else if (macs.many) "Unpair from ${link.macName}" else "Unpair this phone", style = fs(Fs.body), color = C.del)
                }
            }
        }
    }

    Confirm(
        show = confirmUnpair,
        title = "Unpair from ${link.macName}?",
        message = if (macs.many) "Your other Macs stay paired. Your agents keep running on this one." else "Your agents keep running on the ${Machine.noun}. Pair again any time.",
        buttons = listOf(DialogButton("Unpair", destructive = true) {
            // Unpairing shows the next Mac (or pairing), so the note goes there.
            if (!link.unpair()) { macs.active.toastError = true; macs.active.toast = "${Machine.Your} was away. Remove this phone there too, in Settings, Phone." }
        }),
        onDismiss = { confirmUnpair = false },
    )
}

/** The iPhone's LabeledContent: the label on the left, the value on the right. */
@Composable
private fun Labeled(label: String, last: Boolean = false, value: @Composable RowScope.() -> Unit) {
    ListRow(last = last) {
        Text(label, style = fs(Fs.body), color = C.text)
        Spacer(Modifier.weight(1f))
        value()
    }
}

@Composable
private fun Value(text: String) = Text(text, style = fs(Fs.body), color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis)

@Composable
private fun ToggleRow(label: String, on: Boolean, last: Boolean = false, set: (Boolean) -> Unit) {
    ListRow(onClick = { set(!on) }, last = last) {
        Text(label, style = fs(Fs.body), color = C.text, modifier = Modifier.weight(1f))
        Switch(
            checked = on, onCheckedChange = set,
            colors = SwitchDefaults.colors(checkedTrackColor = C.accent, checkedThumbColor = Color.White, checkedBorderColor = C.accent, uncheckedTrackColor = C.raised, uncheckedBorderColor = C.line, uncheckedThumbColor = C.dim),
        )
    }
}

/** The cloud server this Mac set up, and Update when the Mac runs a newer Forkspace: the desktop's
 * Settings → Cloud. The Mac runs the update over SSH, so it needs to be on. Nothing when there's none. */
@Composable
fun CloudServerRow() {
    val link = LocalLink.current
    var info by remember { mutableStateOf<CloudServer?>(null) }
    var confirm by remember { mutableStateOf(false) }
    val busy = info?.busy == true
    // Once, then every few seconds while it updates, so its step stays current.
    LaunchedEffect(busy) {
        if (info == null || busy) link.cloudServer { info = it }
        while (busy) {
            kotlinx.coroutines.delay(3000)
            link.cloudServer { info = it }
        }
    }
    val s = info ?: return
    if (!s.ready) return
    val mine = s.mine
    Labeled("Cloud server", last = false) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (busy) Spinner()
            Value(s.version ?: "…")
        }
    }
    if (busy) {
        ListRow(last = false) { Text(s.step?.let { "$it…" } ?: "Updating…", style = fs(Fs.footnote), color = C.dim) }
    } else if (s.behind && mine != null) {
        ListRow(onClick = { confirm = true }, last = false) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Update cloud server to $mine", style = fs(Fs.body).copy(fontWeight = FontWeight.SemiBold), color = C.accent)
                s.error?.let { Text(it, style = fs(Fs.caption), color = C.del, maxLines = 3, overflow = TextOverflow.Ellipsis) }
            }
        }
    }
    Confirm(
        show = confirm,
        title = "Update the cloud server to ${mine ?: ""}?",
        message = "${Machine.Your} updates it over SSH, so keep ${Machine.your} on. Agents working there stop, and your chats there are kept. A few minutes.",
        buttons = listOf(DialogButton("Update now") { link.updateCloudServer { link.cloudServer { info = it } } }),
        onDismiss = { confirm = false },
    )
}

/** The Mac's Forkspace version, and Update when a newer one is out: the desktop's Settings → Updates. */
@Composable
fun MacUpdateRow(onGone: () -> Unit = {}, last: Boolean = true) {
    val link = LocalLink.current
    var info by remember { mutableStateOf<MacUpdate?>(null) }
    var checking by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }

    val next = info?.releases?.firstOrNull()

    fun load(force: Boolean) {
        checking = true
        link.macUpdate(force) { u, err ->
            checking = false
            if (u != null) { info = u; if (force && u.releases.isNullOrEmpty()) link.toast = "${Machine.Your} is up to date." }
            // A Mac older than 0.131 can't answer this: leave the row out.
            else if (err != null && info == null) onGone()
        }
    }
    LaunchedEffect(Unit) { load(force = false) }

    val i = info
    val more = next != null || i?.restartPending == true || i?.channel == "none" || i != null
    Labeled("Forkspace", last = !more) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (checking) Spinner()
            Value(i?.version ?: "…")
        }
    }
    if (next != null) {
        ListRow(onClick = { confirm = true }, last = last) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Update ${Machine.your} to ${next.version}", style = fs(Fs.body).copy(fontWeight = FontWeight.SemiBold), color = C.accent)
                next.notes?.firstOrNull()?.let { Text(it.replace("**", ""), style = fs(Fs.caption), color = C.dim, maxLines = 2, overflow = TextOverflow.Ellipsis) }
            }
        }
    } else if (i?.restartPending == true) {
        ListRow(last = true) { Text("Newer code is on the ${Machine.noun}. Restart Forkspace there to finish.", style = fs(Fs.footnote), color = C.dim) }
    } else if (i?.channel == "none") {
        ListRow(last = true) { Text("This ${Machine.noun} updates through npm, not from here.", style = fs(Fs.footnote), color = C.dim) }
    } else if (i != null) {
        ListRow(onClick = if (checking) null else ({ load(force = true) }), last = true) {
            Text("Check for updates", style = fs(Fs.body), color = if (checking) C.dim else C.accent)
        }
    }

    Confirm(
        show = confirm,
        title = "Update ${Machine.your} to ${next?.version ?: ""}?",
        message = "Forkspace on ${Machine.your} restarts, and this phone reconnects in a minute. It won't update while an agent is working.",
        buttons = listOf(DialogButton("Update now") { link.applyMacUpdate() }),
        onDismiss = { confirm = false },
    )
}
