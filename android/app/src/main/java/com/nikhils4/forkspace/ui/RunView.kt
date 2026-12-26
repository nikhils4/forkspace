package com.nikhils4.forkspace.ui

import com.nikhils4.forkspace.confirmOwner
import android.content.Context
import android.content.ContextWrapper
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.border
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
    private val starts = Regex("^\\\$?\\s*(sudo\\s+)?([A-Z_][A-Z0-9_]*=\\S*\\s+)*(\\.{0,2}/|~/|(npm|npx|yarn|pnpm|bun|bunx|node|deno|tsx|git|gh|cd|ls|pwd|make|cmake|cargo|rustup|go|python3?|pip3?|uv|poetry|pipenv|conda|docker|docker-compose|podman|kubectl|helm|terraform|curl|wget|brew|tsc|vite|vitest|jest|playwright|eslint|prettier|pytest|bundle|rails|ruby|gem|rake|php|composer|swift|xcodebuild|xcrun|pod|flutter|dart|expo|eas|java|mvn|gradle|dotnet|open|code|cat|echo|printf|grep|rg|find|sed|awk|head|tail|touch|mkdir|rm|cp|mv|ln|chmod|chown|tar|unzip|zip|jq|kill|pkill|lsof|ps|env|which|export|source|unset|alias|ssh|scp|rsync|psql|mysql|sqlite3|redis-cli|mongosh|fly|flyctl|vercel|netlify|heroku|aws|gcloud|az|supabase|firebase|prisma|wrangler|turbo|nx|corepack|nvm|claude|ollama|launchctl|defaults)(\\s|\$))")

    /** Shell code blocks only. One with no language counts when it reads like a command. */
    fun runnable(code: String, lang: String): Boolean {
        val l = lang.trim { it == ' ' || it == '\t' }.lowercase()
        if (l !in langs) return false
        if (l.isNotEmpty()) return true
        val lines = code.trim().split("\n")
        // Up to 12 lines, # comments skipped. Same rule as the Mac's.
        val first = lines.firstOrNull { it.isNotBlank() && !Regex("^\\s*#").containsMatchIn(it) } ?: return false
        return lines.size <= 12 && starts.containsMatchIn(first)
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
            .clickable(remember { MutableInteractionSource() }, null) {
                when (state) {
                    // Running: show it in the terminal.
                    "running" -> { runCommand(""); return@clickable }
                    "done", "failed" -> if (!again) { again = true; return@clickable }
                }
                again = false
                tapped = System.currentTimeMillis().toDouble()
                runCommand(cmd)
            }
            .semantics { contentDescription = if (state == "done") "Ran. Run again" else if (state == "failed") "Failed. Run again" else if (state == "running") "Running. Show the terminal" else "Run this command" },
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

/** `now`: a Run button from the project's settings: it runs at once, like the desktop's. */
data class RunTarget(val cmd: String, val now: Boolean = false, val id: String = java.util.UUID.randomUUID().toString())

/**
 * The agent's terminal on the Mac, and every other one in its project: pick one at the top, read each
 * command as its own card, type at the bottom. Closing it loses nothing: open it again from ⋯ → Terminal.
 */
@Composable
fun RunSheet(agent: String, target: RunTarget, onDismiss: () -> Unit) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val focusManager = LocalFocusManager.current
    val prefs = remember { ctx.getSharedPreferences("terminal", Context.MODE_PRIVATE) }
    var cmd by remember { mutableStateOf(target.cmd) }
    /** The terminal shown. null: this agent's own, made by the first run. */
    var term by remember { mutableStateOf<String?>(null) }
    /** The project's terminals. null from a Mac before 0.185. */
    var terms by remember { mutableStateOf<List<TermItem>?>(null) }
    var peek by remember { mutableStateOf<RunPeek?>(null) }
    var starting by remember { mutableStateOf(false) }
    /** Commands finished there before the one sent from here, and reads since. */
    var base by remember { mutableIntStateOf(0) }
    var reads by remember { mutableIntStateOf(0) }
    var sent by remember { mutableStateOf(false) }
    /** Commands and answers sent from this sheet. */
    var sentCount by remember { mutableIntStateOf(0) }
    var poll by remember { mutableStateOf<Job?>(null) }
    var wrap by remember { mutableStateOf(prefs.getBoolean("wrap", true)) }
    /** Cards shown in full. */
    var whole by remember { mutableStateOf(setOf<String>()) }
    /** Keep the newest output in view, until you scroll up to read. */
    var follow by remember { mutableStateOf(true) }
    var confirmRestart by remember { mutableStateOf(false) }
    val typing = remember { FocusRequester() }

    val current = terms?.firstOrNull { it.id == term }
    fun busy(): Boolean {
        if (starting) return true
        val p = peek ?: return false
        if (p.gone == true) return false
        if (p.busy == true || p.running != null) return true
        return sent && (p.finished ?: 0) <= base && reads < 4
    }
    val gone = term != null && (peek?.gone == true || peek?.exited != null)
    val busy = busy()
    val canType = cmd.isNotBlank() && !starting && !gone
    val title = current?.label ?: "This agent"
    fun allText(): String {
        val p = peek ?: return ""
        val b = p.blocks ?: return p.out ?: ""
        return (listOf(p.before ?: "") + b.map { "$ ${it.cmd}\n${it.out}" }).filter { it.isNotEmpty() }.joinToString("\n\n")
    }
    fun copy(s: String) {
        ctx.getSystemService(android.content.ClipboardManager::class.java)?.setPrimaryClip(android.content.ClipData.newPlainText("", s))
        Haptics.success(ctx)
    }

    /** Read the terminal about once a second while it's open, slower once it's idle, and the list now and then. */
    fun watch() {
        poll?.cancel()
        poll = scope.launch {
            var idle = 0
            var tick = 0
            while (isActive) {
                if (tick % 6 == 0) {
                    val list: List<TermItem>? = suspendCancellableCoroutine { k -> link.terms(agent) { if (k.isActive) k.resume(it) } }
                    if (!isActive) return@launch
                    // A failed read keeps what it had: a hiccup mustn't switch the terminal under you.
                    if (list != null) terms = list
                    // Opened again later: show its own terminal as it is now.
                    if (term == null && !starting) list?.firstOrNull { it.mine == true && it.exited == null }?.let { term = it.id }
                }
                tick++
                val t = term
                if (t != null) {
                    val p: RunPeek? = suspendCancellableCoroutine { k -> link.peek(t, agent) { if (k.isActive) k.resume(it) } }
                    if (!isActive) return@launch
                    if (t == term && p != null) { peek = p; reads += 1 }
                }
                idle = if (busy()) 0 else idle + 1
                delay(if (idle > 3) 2500 else 800)
            }
        }
    }
    fun pick(id: String?) {
        if (id == term) return
        term = id; peek = null; whole = emptySet(); sent = false; follow = true
        watch()
    }
    fun run() {
        val c = cmd.trim()
        if (!canType) return
        scope.launch {
            if (!link.demo) { if (!confirmOwner(ctx, "Run a command on ${Machine.your}", always = true)) return@launch }
            val t = term
            // Something runs there now: what you typed here is its answer. A command brought from the chat always runs as one.
            if (busy() && t != null && terms != null && !(sentCount == 0 && c == target.cmd.trim())) { link.termInput(t, agent, c); sentCount++; cmd = ""; return@launch }
            focusManager.clearFocus()
            starting = true
            follow = true
            link.run(agent, c, if (terms != null) term else null) { got, b ->
                starting = false
                if (got == null) return@run
                if (got != term) { peek = null; whole = emptySet() }
                term = got; base = b; reads = 0; sent = true; sentCount++; cmd = ""
                watch()
            }
        }
    }
    fun restart() {
        val t = term ?: return
        link.restartTerm(t, agent) { next ->
            if (next == null) return@restartTerm
            term = next; peek = null; whole = emptySet(); sent = false
            watch()
        }
    }

    LaunchedEffect(Unit) {
        watch()
        if (target.now && cmd.isNotEmpty()) run()
        if (cmd.isEmpty()) { delay(350); runCatching { typing.requestFocus() } }
        if (BuildConfig.DEBUG && DebugArgs.has("-autorun")) run()
    }
    DisposableEffect(Unit) { onDispose { poll?.cancel() } }

    val dot = when {
        gone -> C.dim
        busy -> C.accent
        (peek?.finished ?: 0) > 0 && peek?.lastExit != null -> if (peek?.lastExit == 0) C.add else C.del
        else -> C.dim.copy(alpha = 0.5f)
    }
    val more = buildList {
        add(MenuItem(if (wrap) "Don't wrap lines" else "Wrap lines", "text.alignleft") { wrap = !wrap; prefs.edit().putBoolean("wrap", wrap).apply() })
        if (allText().isNotEmpty()) add(MenuItem("Copy all output", "doc.on.doc") { copy(allText()) })
        val t = term
        if (terms != null && t != null) {
            if (!gone) add(MenuItem("Clear", "eraser") { link.clearTerm(t, agent); peek = peek?.copy(blocks = emptyList(), before = "", out = ""); whole = emptySet() })
            add(MenuItem("Restart terminal", "arrow.clockwise", destructive = true) { confirmRestart = true })
        }
    }

    Sheet(
        onDismiss = onDismiss,
        leading = { BarButton("Done", onDismiss, strong = true) },
        trailing = { Menu(more) { open -> RoundIcon("ellipsis.circle", "More", open) } },
    ) {
        // Which terminal.
        val list = terms
        val pickItems = if (list == null) emptyList() else buildList {
            if (list.none { it.mine == true }) add(MenuItem("This agent", if (term == null) "checkmark" else "terminal") { pick(null) })
            for (t in list) {
                val tail = if (t.exited != null) " · closed" else if (t.busy == true || t.running != null) " · running" else if ((t.lastExit ?: 0) != 0) " · failed" else ""
                add(MenuItem(t.label + tail, if (t.id == term) "checkmark" else "terminal") { pick(t.id) })
            }
        }
        Box(Modifier.fillMaxWidth().padding(bottom = 6.dp), contentAlignment = Alignment.Center) {
            Menu(pickItems) { open ->
                Row(
                    Modifier.clickable(remember { MutableInteractionSource() }, null, enabled = list != null) { open() }.padding(horizontal = 12.dp, vertical = 4.dp)
                        .semantics { contentDescription = "Terminal: $title. Pick another" },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Box(Modifier.size(7.dp).background(dot, androidx.compose.foundation.shape.CircleShape))
                    Text(title, style = fs(Fs.headline), color = C.text, maxLines = 1)
                    if (list != null) Icon(sym("chevron.down"), null, Modifier.size(12.dp), tint = C.dim)
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(0.5.dp).background(C.line))

        // The output.
        val scroll = rememberScrollState()
        LaunchedEffect(peek) { if (follow) scroll.scrollTo(scroll.maxValue) }
        LaunchedEffect(scroll.isScrollInProgress) { if (scroll.isScrollInProgress && scroll.value < scroll.maxValue - 40) follow = false }
        Box(Modifier.fillMaxWidth().weight(1f)) {
            Column(Modifier.fillMaxWidth().verticalScroll(scroll).padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                val p = peek
                val note = @Composable { s: String -> Text(s, style = fs(Fs.footnote), color = C.dim, modifier = Modifier.padding(4.dp)) }
                if (term != null && !link.showCode) {
                    note("It runs in the terminal on ${Machine.your}. Output stays there while \"Show code on your phone\" is off.")
                } else if (p != null && term != null) {
                    if (!p.before.isNullOrEmpty()) OutText(p.before, wrap, dim = true)
                    val blocks = p.blocks
                    if (blocks != null) {
                        blocks.forEachIndexed { i, b -> TermCard(b, last = i == blocks.size - 1, busy = busy, wrap = wrap, whole = cardKey(b) in whole, onWhole = { whole = whole + cardKey(b) }, onAgain = { cmd = b.cmd; runCatching { typing.requestFocus() } }, onCopy = ::copy) }
                        if (blocks.isEmpty() && p.before.isNullOrEmpty()) note("Nothing here yet. Type a command below.")
                    } else if (!p.out.isNullOrEmpty()) OutText(p.out, wrap)
                } else if (term == null) {
                    note("Runs in this agent's own terminal on ${Machine.your}, in its folder. The Mac's terminal panel opens on it too.")
                }
            }
            if (!follow) {
                Row(
                    Modifier.align(Alignment.BottomCenter).padding(bottom = 8.dp).background(C.raised, RoundedCornerShape(50))
                        .clickable { follow = true; scope.launch { scroll.animateScrollTo(scroll.maxValue) } }.padding(horizontal = 12.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(sym("arrow.down"), null, Modifier.size(12.dp), tint = C.text)
                    Text("Latest", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.text)
                }
            }
        }

        // The bar.
        Column(Modifier.fillMaxWidth().background(C.panel).navigationBarsPadding().imePadding()) {
            Box(Modifier.fillMaxWidth().height(0.5.dp).background(C.line))
            if (gone) {
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("This terminal has closed.", style = fs(Fs.footnote), color = C.dim, modifier = Modifier.weight(1f))
                    Text("Restart", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.accent, modifier = Modifier.clickable { restart() })
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                BasicTextField(
                    cmd, { cmd = it },
                    enabled = !gone,
                    modifier = Modifier.weight(1f).focusRequester(typing).background(C.raised, RoundedCornerShape(20.dp)).padding(horizontal = 14.dp, vertical = 11.dp),
                    textStyle = fsMono(Fs.subheadline).copy(color = C.text),
                    cursorBrush = SolidColor(C.accent),
                    maxLines = 5,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { run() }),
                    decorationBox = { inner ->
                        Box {
                            if (cmd.isEmpty()) Text(if (busy) "Answer the program" else "Type a command", style = fsMono(Fs.subheadline), color = C.tertiary)
                            inner()
                        }
                    },
                )
                val t = term
                if (busy && t != null) {
                    Box(Modifier.size(40.dp).background(C.del, androidx.compose.foundation.shape.CircleShape).clickable { link.interrupt(t, agent) }.semantics { contentDescription = "Stop" }, contentAlignment = Alignment.Center) {
                        Icon(sym("stop.fill"), null, Modifier.size(15.dp), tint = androidx.compose.ui.graphics.Color.White)
                    }
                }
                Box(Modifier.size(40.dp).background(if (canType) C.accent else C.line, androidx.compose.foundation.shape.CircleShape).clickable(enabled = canType) { run() }.semantics { contentDescription = if (busy) "Send to the program" else "Run" }, contentAlignment = Alignment.Center) {
                    Icon(sym(if (busy) "return" else "play.fill"), null, Modifier.size(16.dp), tint = androidx.compose.ui.graphics.Color.White)
                }
            }
        }
    }
    Confirm(
        confirmRestart, "Restart this terminal?", "What runs in it stops, and a fresh shell opens in the same folder.",
        listOf(DialogButton("Restart", destructive = true) { restart() }), onDismiss = { confirmRestart = false },
    )
}

/** A card's own key, so Show all stays on it when older ones scroll off. */
private fun cardKey(b: TermBlock) = b.cmd + "\u0000" + b.out.take(120)

@Composable
private fun OutText(s: String, wrap: Boolean, dim: Boolean = false) {
    val t = @Composable { SelectionContainer { Text(s, style = fsMono(Fs.caption), color = if (dim) C.dim else C.text, softWrap = wrap) } }
    if (wrap) Box(Modifier.fillMaxWidth()) { t() } else HScroll { t() }
}

/** One command: what you ran, how it ended, and what it printed (the last 40 lines until you ask for all). */
@Composable
private fun TermCard(b: TermBlock, last: Boolean, busy: Boolean, wrap: Boolean, whole: Boolean, onWhole: () -> Unit, onAgain: () -> Unit, onCopy: (String) -> Unit) {
    val lines = b.out.split("\n")
    val cut = lines.size > 40 && !whole
    val failed = (b.exit ?: 0) != 0
    var menu by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(10.dp)
    Column(
        Modifier.fillMaxWidth().background(C.raised.copy(alpha = 0.6f), shape)
            .border(1.dp, if (failed) C.del.copy(alpha = 0.45f) else C.line, shape),
    ) {
        Menu(listOf(
            MenuItem("Copy command", "doc.on.doc") { onCopy(b.cmd) },
            *(if (b.out.isNotEmpty()) arrayOf(MenuItem("Copy output", "doc.on.clipboard") { onCopy(b.out) }) else emptyArray()),
            MenuItem("Run again", "arrow.counterclockwise") { onAgain() },
        )) { open ->
            Row(
                Modifier.fillMaxWidth().clickable { open() }.padding(horizontal = 12.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("$", style = fsMono(Fs.footnote).copy(fontWeight = FontWeight.Bold), color = C.dim)
                Text(b.cmd, style = fsMono(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.text, maxLines = 4, modifier = Modifier.weight(1f))
                val cap = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold)
                val e = b.exit
                if (e != null) {
                    val col = if (e == 0) C.add else C.del
                    Icon(sym(if (e == 0) "checkmark" else "xmark"), null, Modifier.size(11.dp), tint = col)
                    Text(if (e == 0) "Ran" else "Failed ($e)", style = cap, color = col)
                } else if (last && busy) {
                    Spinner(11.dp); Text("Running", style = fs(Fs.caption2), color = C.dim)
                }
            }
        }
        if (b.out.isNotEmpty()) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(C.line))
            if (cut) Text("Show all ${lines.size} lines", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.accent, modifier = Modifier.padding(start = 12.dp, top = 8.dp).clickable { onWhole() })
            Box(Modifier.padding(12.dp)) { OutText(if (cut) lines.takeLast(40).joinToString("\n") else b.out, wrap) }
        }
    }
}
