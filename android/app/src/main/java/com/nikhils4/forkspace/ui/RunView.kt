package com.nikhils4.forkspace.ui

import android.content.Context
import android.content.ContextWrapper
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.nikhils4.forkspace.*
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

// Run: a command goes to your Mac and runs in the agent's own terminal there, the same shell the
// desktop's Run button uses (it starts in the agent's folder and stays open). The phone shows what
// the terminal shows, with Stop.

object Shell {
    private val langs = setOf("", "sh", "bash", "zsh", "shell", "console", "terminal", "fish")
    private val starts = Regex("^\\$?\\s*(npm|npx|yarn|pnpm|bun|node|git|cd|ls|make|cargo|go|python3?|pip|uv|docker|curl|brew|deno|tsc|vite|pytest|bundle|rails|swift|xcodebuild|open|cat|mkdir|rm|cp|mv|chmod|export|source|\\./)\\b")

    /** Shell code blocks only. One with no language counts when it reads like a short command. */
    fun runnable(code: String, lang: String): Boolean {
        val l = lang.trim { it == ' ' || it == '\t' }.lowercase()
        if (l !in langs) return false
        if (l.isNotEmpty()) return true
        val lines = code.trim().split("\n")
        return lines.size <= 3 && starts.containsMatchIn(lines[0])
    }

    /** Drop prompt marks ("$ npm test") and the output lines of a pasted session. */
    fun clean(code: String): String {
        val lines = code.replace(Regex("\\s+$"), "").split("\n")
        val mark = Regex("^\\s*\\$ ")
        val marked = lines.filter { mark.containsMatchIn(it) }
        if (marked.isEmpty()) return lines.joinToString("\n")
        return marked.joinToString("\n") { it.replaceFirst(mark, "") }
    }

    /** The same command however it was spaced or prompted. Same rule as the Mac's. */
    fun norm(c: String): String =
        c.split("\n")
            .joinToString("\n") { it.replaceFirst(Regex("^\\s*\\$\\s+"), "") }
            .replace(Regex("\\s+"), " ")
            .trim { it == ' ' || it == '\t' }
}

/** Run this command on the Mac (null: Run is off). Set where the Mac lets this phone run commands: code blocks show Run. */
val LocalRunCommand = androidx.compose.runtime.compositionLocalOf<((String) -> Unit)?> { null }
/** Every run the Mac knows for the open agent. */
val LocalRunLog = androidx.compose.runtime.compositionLocalOf<List<RunLog>> { emptyList() }
/** When the step these buttons sit in started: earlier runs were for an earlier ask. */
val LocalRunSince = androidx.compose.runtime.compositionLocalOf { 0.0 }

/**
 * Run, then Running, then a green Ran or a red Failed that stays, the same as the desktop's.
 * Ran or Failed asks once more before running again.
 */
@Composable
fun RunButton(cmd: String) {
    val runCommand = LocalRunCommand.current ?: return
    val log = LocalRunLog.current
    val since = LocalRunSince.current
    /** Tapped here: Running until the Mac's own entry shows up. */
    var tapped by remember { mutableStateOf<Double?>(null) }
    var again by remember { mutableStateOf(false) }
    var tick by remember { mutableIntStateOf(0) }

    val text = remember(cmd) { Shell.norm(cmd) }
    val last = log.filter { it.at >= since && Shell.norm(it.cmd) == text }.maxByOrNull { it.at }
    val ticked = tick // read so a give-up tick redraws
    val t = tapped
    val state = if (ticked >= 0 && t != null && (last?.at ?: 0.0) < t - 2000 && System.currentTimeMillis() - t < 15000) "running" else last?.state ?: "idle"

    // Running from a tap gives up after 15 seconds without the Mac's entry: look again then.
    LaunchedEffect(tapped) { if (tapped != null) { delay(15_100); tick++ } }
    LaunchedEffect(again) { if (again) { delay(3000); again = false } }

    val color by animateColorAsState(
        if (again) C.accent else if (state == "done") C.add else if (state == "failed") C.del else if (state == "running") C.dim else C.accent,
        label = "run",
    )
    val st = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold)
    val px = st.fontSize.value
    Row(
        Modifier
            .clickable(remember { MutableInteractionSource() }, null, enabled = state != "running") {
                when (state) {
                    "running" -> return@clickable
                    "done", "failed" -> if (!again) { again = true; return@clickable }
                }
                again = false
                tapped = System.currentTimeMillis().toDouble()
                runCommand(cmd)
            }
            .semantics { contentDescription = if (state == "done") "Ran. Run again" else if (state == "failed") "Failed. Run again" else if (state == "running") "Running" else "Run this command" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        val icon = Modifier.size((px * 0.95f).dp)
        if (again) {
            Icon(sym("play.fill"), null, icon, tint = color); Text("Run again?", style = st, color = color)
        } else when (state) {
            "running" -> { Spinner(px.dp, color); Text("Running", style = st, color = color) }
            "done" -> { Icon(sym("checkmark"), null, icon, tint = color); Text("Ran", style = st, color = color) }
            "failed" -> { Icon(sym("xmark"), null, icon, tint = color); Text("Failed${last?.code?.let { " ($it)" } ?: ""}", style = st, color = color) }
            else -> { Icon(sym("play.fill"), null, icon, tint = color); Text("Run", style = st, color = color) }
        }
    }
}

data class RunTarget(val cmd: String, val id: String = java.util.UUID.randomUUID().toString())

@Composable
fun RunSheet(agent: String, target: RunTarget, onDismiss: () -> Unit) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val focusManager = LocalFocusManager.current
    var cmd by remember { mutableStateOf(target.cmd) }
    var term by remember { mutableStateOf<String?>(null) }
    var peek by remember { mutableStateOf<RunPeek?>(null) }
    var starting by remember { mutableStateOf(false) }
    /** Commands finished in that terminal before this run, and reads since it started. */
    var base by remember { mutableIntStateOf(0) }
    var reads by remember { mutableIntStateOf(0) }
    var poll by remember { mutableStateOf<Job?>(null) }
    val typing = remember { FocusRequester() }

    /** This run is done once the shell counts one more finished command (with its exit code), or,
     *  in a shell without those marks, once nothing has been running for a few reads. */
    fun busy(): Boolean {
        if (starting) return true
        val p = peek ?: return false
        if (p.gone == true) return false
        if (p.busy == true || p.running != null) return true
        return (p.finished ?: 0) <= base && reads < 4
    }
    val exitCode: Int? = if ((peek?.finished ?: 0) > base) peek?.lastExit else null
    val project = link.agent(agent)?.let { a -> link.projects.firstOrNull { it.id == a.project }?.name } ?: ""

    /** Read the terminal about once a second while the sheet is open; slower once it's idle. */
    fun watch(t: String) {
        poll?.cancel()
        poll = scope.launch {
            var idle = 0
            while (isActive) {
                val p: RunPeek? = suspendCancellableCoroutine { k -> link.peek(t) { if (k.isActive) k.resume(it) } }
                if (!isActive) return@launch
                if (p != null) { peek = p; reads += 1 }
                if (p?.gone == true) return@launch
                idle = if (busy()) 0 else idle + 1
                delay(if (idle > 3) 3000 else 800)
            }
        }
    }

    fun run() {
        val c = cmd.trim()
        if (c.isEmpty() || busy()) return
        focusManager.clearFocus()
        scope.launch {
            if (!link.demo) { if (!askOwner(ctx, "Run a command on your Mac", always = true)) return@launch }
            starting = true
            link.run(agent, c) { t, b ->
                starting = false
                if (t == null) return@run
                term = t
                base = b
                reads = 0
                peek = null
                watch(t)
            }
        }
    }

    LaunchedEffect(Unit) {
        if (cmd.isEmpty()) { delay(350); runCatching { typing.requestFocus() } }
        if (BuildConfig.DEBUG && DebugArgs.has("-autorun")) run()
    }
    DisposableEffect(Unit) { onDispose { poll?.cancel() } }

    val busy = busy()
    Sheet(onDismiss = onDismiss, title = "Run on your Mac", half = true, trailing = { BarButton("Done", onDismiss, strong = true) }) {
        // The command.
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                val cap = fs(Fs.caption)
                Icon(sym("terminal"), null, Modifier.size(14.dp), tint = C.secondary)
                Text(if (project.isEmpty()) "This agent's terminal" else "$project · this agent's terminal", style = cap, color = C.secondary)
                Spacer(Modifier.weight(1f))
                // Status.
                val p = peek
                if (starting) {
                    Text("Starting…", style = cap, color = C.secondary)
                } else if (p != null) {
                    if (p.gone == true) {
                        Text("Terminal closed", style = cap, color = C.secondary)
                    } else if (busy) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) { Spinner(); Text(p.running ?: "Running", style = cap, color = C.secondary) }
                    } else if (exitCode != null) {
                        val col = if (exitCode == 0) C.add else C.del
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            Icon(sym(if (exitCode == 0) "checkmark.circle.fill" else "xmark.circle.fill"), null, Modifier.size(13.dp), tint = col)
                            Text(if (exitCode == 0) "Ran" else "Failed ($exitCode)", style = cap.copy(fontWeight = FontWeight.SemiBold), color = col)
                        }
                    } else {
                        Text("Done", style = cap, color = C.secondary)
                    }
                }
            }
            BasicTextField(
                cmd, { cmd = it },
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().focusRequester(typing),
                textStyle = fsMono(Fs.subheadline).copy(color = C.text),
                cursorBrush = SolidColor(C.accent),
                maxLines = 6,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { run() }),
                decorationBox = { inner ->
                    Box {
                        if (cmd.isEmpty()) Text("npm test", style = fsMono(Fs.subheadline), color = C.tertiary)
                        inner()
                    }
                },
            )
        }
        Box(Modifier.fillMaxWidth().height(0.5.dp).background(C.line))
        // The output.
        val scroll = rememberScrollState()
        LaunchedEffect(peek?.out) { scroll.scrollTo(scroll.maxValue) }
        Column(Modifier.fillMaxWidth().weight(1f, fill = false).heightIn(min = 120.dp).verticalScroll(scroll)) {
            val out = peek?.out
            if (!out.isNullOrEmpty()) {
                HScroll {
                    SelectionContainer { Text(out, style = fsMono(Fs.caption), color = C.text, modifier = Modifier.padding(12.dp)) }
                }
            } else if (term != null && !link.showCode) {
                Text("It's running in the terminal on your Mac. Output stays there while \"Show code on your phone\" is off.", style = fs(Fs.footnote), color = C.secondary, modifier = Modifier.padding(16.dp))
            } else if (term == null) {
                Text("Runs in this agent's own terminal on your Mac, in its folder. The Mac's terminal panel opens on it too.", style = fs(Fs.footnote), color = C.secondary, modifier = Modifier.padding(16.dp))
            }
        }
        // The bar.
        Row(Modifier.fillMaxWidth().background(C.panel).padding(horizontal = 16.dp, vertical = 10.dp).navigationBarsPadding()) {
            val t = term
            val label = fs(Fs.body).copy(fontWeight = FontWeight.SemiBold)
            if (busy && t != null) {
                OutlinedButton(
                    onClick = { link.interrupt(t) },
                    modifier = Modifier.fillMaxWidth().height(50.dp),
                    colors = ButtonDefaults.outlinedButtonColors(containerColor = C.del.copy(alpha = 0.12f), contentColor = C.del),
                    border = null,
                ) {
                    Icon(sym("stop.fill"), null, Modifier.size(18.dp)); Spacer(Modifier.size(6.dp)); Text("Stop", style = label)
                }
            } else {
                Button(
                    onClick = { run() },
                    enabled = cmd.trim().isNotEmpty(),
                    modifier = Modifier.fillMaxWidth().height(50.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = C.accent, contentColor = androidx.compose.ui.graphics.Color.White, disabledContainerColor = C.raised, disabledContentColor = C.dim),
                ) {
                    Icon(sym("play.fill"), null, Modifier.size(18.dp)); Spacer(Modifier.size(6.dp)); Text(if (t == null) "Run" else "Run again", style = label)
                }
            }
        }
    }
}

/**
 * Ask for fingerprint or face unlock (or the screen lock) before something that runs on your Mac,
 * when the lock is on. `always`: ask even with the lock off (running a shell command).
 * The iPhone's confirmOwner in ForkspaceApp.swift.
 */
suspend fun askOwner(context: Context, reason: String, always: Boolean = false): Boolean {
    if (!always && !Prefs.lockOn) return true
    var c: Context? = context
    while (c != null && c !is FragmentActivity) c = (c as? ContextWrapper)?.baseContext
    val activity = c as? FragmentActivity ?: return true
    val kinds = BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL
    if (BiometricManager.from(activity).canAuthenticate(kinds) != BiometricManager.BIOMETRIC_SUCCESS) return true
    return suspendCancellableCoroutine { k ->
        val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { if (k.isActive) k.resume(true) }
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) { if (k.isActive) k.resume(false) }
        })
        prompt.authenticate(BiometricPrompt.PromptInfo.Builder().setTitle(reason).setAllowedAuthenticators(kinds).build())
        k.invokeOnCancellation { runCatching { prompt.cancelAuthentication() } }
    }
}
