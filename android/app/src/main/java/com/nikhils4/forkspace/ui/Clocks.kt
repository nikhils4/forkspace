package com.nikhils4.forkspace.ui

import android.content.Context
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.Clock
import com.nikhils4.forkspace.Demo
import com.nikhils4.forkspace.Machine
import com.nikhils4.forkspace.WeatherPlace
import kotlinx.coroutines.delay
import java.util.Calendar
import java.util.UUID
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.roundToLong

// Port of Clocks.swift. Timers, alarms and the weather, kept by the Mac (Forkspace 0.209). The Mac
// rings them, so they ring with this app closed too: a notification here, a chime and a banner there.
// Same words as the desktop's Today widgets: "10m tea", "1h30m", "7:30 standup daily".

/** A timer or alarm from a few words, before it's set. Same rules as shared/clock.ts. */
data class ClockDraft(
    /** timer or alarm */
    val kind: String,
    val len: Double = 0.0,
    val at: Double = 0.0,
    val label: String = "",
    val daily: Boolean = false,
)

object ClockText {
    private const val MIN = 60_000.0
    private const val HOUR = 60 * MIN
    /** The longest timer: anything longer is an alarm. */
    const val maxTimer = 24 * HOUR
    private val unit = mapOf(
        "s" to 1000.0, "sec" to 1000.0, "secs" to 1000.0, "second" to 1000.0, "seconds" to 1000.0,
        "m" to MIN, "min" to MIN, "mins" to MIN, "minute" to MIN, "minutes" to MIN,
        "h" to HOUR, "hr" to HOUR, "hrs" to HOUR, "hour" to HOUR, "hours" to HOUR,
    )

    private fun re(p: String) = Regex(p, RegexOption.IGNORE_CASE)
    private val dailyRe = re("""\s(daily|every ?day|each day)\s""")
    private val runRe = re("""(?:^|\s)(?:in\s+)?((?:\d+(?:\.\d+)?\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\s*)+)(?=\s)""")
    private val ampmRe = re("""\d\s*(am|pm)""")
    private val partRe = re("""(\d+(?:\.\d+)?)\s*([a-z]+)""")
    private val timeRe = re("""(?:^|\s)(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?=\s)""")
    private val bareRe = re("""^\s(\d{1,3})(?=\s)""")
    private val spaces = Regex("""\s+""")
    private val ends = re("""^(for|in|at|to)\s+|\s+(for|in|at|to)$""")

    private fun tidy(s: String): String {
        var t = s.replace(spaces, " ").trim(' ', '\t')
        t = t.replace(ends, "").trim(' ', '\t')
        return t.take(60)
    }

    /** The next time the clock shows h:m, after now. */
    fun nextAt(h: Int, m: Int, now: Long = System.currentTimeMillis()): Double {
        val c = Calendar.getInstance().apply { timeInMillis = now; set(Calendar.HOUR_OF_DAY, h); set(Calendar.MINUTE, m); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }
        if (c.timeInMillis <= now) c.add(Calendar.DAY_OF_YEAR, 1)
        return c.timeInMillis.toDouble()
    }

    /** What a line asks for, or null when it isn't a time. */
    fun parse(text: String, now: Long = System.currentTimeMillis()): ClockDraft? {
        var s = " ${text.trim()} "
        val daily = dailyRe.containsMatchIn(s)
        s = s.replace(dailyRe, " ")

        // A length: 10m, 1h30m, 90 sec, 1.5h, 25 minutes.
        val run = runRe.find(s)
        val body = run?.groups?.get(1)?.value
        if (run != null && body != null && !ampmRe.containsMatchIn(body)) {
            var len = 0.0
            for (p in partRe.findAll(body)) {
                len += (p.groupValues[1].toDoubleOrNull() ?: 0.0) * (unit[p.groupValues[2].lowercase()] ?: 0.0)
            }
            len = (len / 1000).roundToLong() * 1000.0
            if (len >= 1000 && len <= maxTimer && !daily) return ClockDraft(kind = "timer", len = len, label = tidy(s.replaceRange(run.range, " ")))
        }

        // A time of day: 7:30, 7:30pm, 19:30, 7pm, at 7 am.
        val t = timeRe.find(s)
        if (t != null && (t.groups[2] != null || t.groups[3] != null)) {
            var h = t.groups[1]?.value?.toIntOrNull() ?: 0
            val m = t.groups[2]?.value?.toIntOrNull() ?: 0
            val ap = t.groups[3]?.value?.lowercase()?.firstOrNull()
            if (m > 59 || h > 23 || (ap != null && (h < 1 || h > 12))) return null
            if (ap == 'p' && h < 12) h += 12
            if (ap == 'a' && h == 12) h = 0
            return ClockDraft(kind = "alarm", at = nextAt(h, m, now), label = tidy(s.replaceRange(t.range, " ")), daily = daily)
        }
        // A bare number is minutes: "5" or "5 tea".
        val n = bareRe.find(s)
        val v = n?.groups?.get(1)?.value?.toIntOrNull()
        if (n != null && v != null && v >= 1 && !daily) {
            return ClockDraft(kind = "timer", len = v * MIN, label = tidy(s.substring(n.range.last + 1)))
        }
        return null
    }

    /** 4:05 or 1:02:09: what's left on a timer. */
    fun left(ms: Double): String {
        val s = ceil(maxOf(0.0, ms / 1000)).toInt()
        val h = s / 3600
        val m = (s % 3600) / 60
        val ss = "%02d".format(s % 60)
        return if (h > 0) "$h:${"%02d".format(m)}:$ss" else "$m:$ss"
    }

    /** "10 min", "1 h 30 min", "45 s": a length in words. */
    fun len(ms: Double): String {
        val s = (ms / 1000).roundToLong().toInt()
        val h = s / 3600
        val m = (s % 3600) / 60
        val r = s % 60
        val bits = listOfNotNull(if (h > 0) "$h h" else null, if (m > 0) "$m min" else null, if (r > 0 && h == 0) "$r s" else null)
        return if (bits.isEmpty()) "0 s" else bits.joinToString(" ")
    }

    /** 7:30 AM, as this phone shows times. */
    fun time(at: Double, ctx: Context): String = android.text.format.DateFormat.getTimeFormat(ctx).format(java.util.Date(at.toLong()))

    /** What a draft will be, in a few words: "10 min", "Daily 7:30 AM". */
    fun hint(d: ClockDraft, ctx: Context): String = if (d.kind == "timer") len(d.len) else "${if (d.daily) "Daily " else ""}${time(d.at, ctx)}"

    /** A clock's name: its label, or what it is. */
    fun name(c: Clock): String {
        val l = c.label
        if (!l.isNullOrEmpty()) return l
        return if (c.kind == "timer") "${len(c.len ?: 0.0)} timer" else "Alarm"
    }
}

/** Ms left on a timer now, paused or not. */
fun Clock.rest(now: Double): Double = paused ?: maxOf(0.0, at - now)
/** How far a timer has run, 0 to 1. Null for an alarm. */
fun Clock.done(now: Double): Double? {
    val l = len
    if (kind != "timer" || l == null || l <= 0) return null
    return if (rang != null) 1.0 else 1 - rest(now) / l
}

/** A picture for the sky, from the Mac's word for it. */
object Sky {
    fun symbol(scene: String?): String = when (scene) {
        "moon" -> "moon.stars"
        "cloud" -> "cloud"
        "fog" -> "cloud.fog"
        "rain" -> "cloud.rain"
        "snow" -> "cloud.snow"
        "storm" -> "cloud.bolt.rain"
        else -> "sun.max"
    }
}

/** Now, in ms, ticking every second while it's on screen. */
@Composable
private fun tick(): Double {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    return now.toDouble()
}

/** Rung first, then running, then paused, soonest first. Same as the desktop. */
val clockOrder: Comparator<Clock> = compareBy<Clock>({ if (it.rang != null) 0 else 1 }, { if (it.paused != null) 1 else 0 }, { it.at })

/** On home: the weather and your timers, small. Tap for all of it. */
@Composable
fun TodayStrip(modifier: Modifier = Modifier) {
    val link = LocalLink.current
    var open by remember { mutableStateOf(com.nikhils4.forkspace.BuildConfig.DEBUG && DebugArgs.has("-clocks")) }
    val list = link.clocks.sortedWith(clockOrder)
    Row(
        modifier.fillMaxWidth().clickable { open = true }.semantics { contentDescription = "Timers and weather" },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        val w = link.weather
        if (w != null) {
            StripChip {
                Icon(sym(Sky.symbol(w.scene)), null, Modifier.size(13.dp), tint = C.accent)
                Text("${w.temp}°", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum"), color = C.text)
                Text(link.weatherPlace?.name?.split(",")?.first() ?: w.label ?: "", style = fs(Fs.footnote), color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (list.isEmpty()) {
            StripChip {
                Icon(sym("timer"), null, Modifier.size(13.dp), tint = C.dim)
                Text(if (link.weatherPlace == null && link.weather == null) "Timers and weather" else "Timer", style = fs(Fs.footnote), color = C.dim)
            }
        } else {
            val now = tick()
            for (c in list.take(2)) ClockChip(c, now)
            if (list.size > 2) Text("+${list.size - 2}", style = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium), color = C.dim)
        }
        Spacer(Modifier.weight(1f))
    }
    if (open) ClocksSheet { open = false }
}

@Composable
private fun StripChip(content: @Composable () -> Unit) {
    Row(
        Modifier.height(30.dp).background(C.panel, CircleShape).border(1.dp, C.line, CircleShape).padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) { content() }
}

/** One timer or alarm as a chip: its ring, the time, its name. */
@Composable
private fun ClockChip(c: Clock, now: Double) {
    val ctx = LocalContext.current
    val rang = c.rang != null
    Row(
        Modifier.height(30.dp).background(if (rang) C.accent.copy(alpha = 0.14f) else C.panel, CircleShape)
            .border(1.dp, if (rang) C.accent.copy(alpha = 0.5f) else C.line, CircleShape).padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        ClockRing(c, now, 14.dp)
        Text(
            if (rang) (if (c.kind == "timer") "Done" else ClockText.time(c.at, ctx)) else if (c.kind == "timer") ClockText.left(c.rest(now)) else ClockText.time(c.at, ctx),
            style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum"), color = if (rang) C.accent else C.text,
        )
        val l = c.label
        if (!l.isNullOrEmpty()) Text(l, style = fs(Fs.footnote), color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** How far a timer has run, as a ring. An alarm is a dot. */
@Composable
fun ClockRing(c: Clock, now: Double, size: Dp = 22.dp) {
    val line = C.line
    val accent = C.accent
    val dim = C.dim
    val p = c.done(now)
    val color = if (c.rang != null) accent else accent.copy(alpha = if (c.paused != null) 0.5f else 1f)
    val dot = if (c.rang != null) accent else dim
    Canvas(Modifier.size(size).clearAndSetSemantics {}) {
        val w = 2.dp.toPx()
        val inset = w / 2
        val arc = androidx.compose.ui.geometry.Size(this.size.width - w, this.size.height - w)
        drawCircle(line, radius = this.size.minDimension / 2 - inset, style = Stroke(w))
        if (p != null) {
            drawArc(color, -90f, 360f * p.coerceIn(0.001, 1.0).toFloat(), false, topLeft = Offset(inset, inset), size = arc, style = Stroke(w, cap = StrokeCap.Round))
        } else {
            drawCircle(dot, radius = this.size.minDimension * 0.14f)
        }
    }
}

/** Every timer and alarm, a box to set one, and the weather. */
@Composable
fun ClocksSheet(onDismiss: () -> Unit) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    var text by remember { mutableStateOf("") }
    var city by remember { mutableStateOf("") }
    var found by remember { mutableStateOf<List<WeatherPlace>?>(null) }
    var finding by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    val draft = if (text.isBlank()) null else ClockText.parse(text)

    LaunchedEffect(Unit) { if (link.weatherPlace != null) link.weatherGet() }

    fun add(d: ClockDraft?) {
        if (d == null) return
        if (link.demo) {
            val now = System.currentTimeMillis().toDouble()
            link.demoClocks(link.clocks + Clock(id = UUID.randomUUID().toString(), kind = d.kind, label = d.label, at = if (d.kind == "timer") now + d.len else d.at, len = if (d.kind == "timer") d.len else null, daily = if (d.daily) true else null))
            text = ""
            return
        }
        link.clockAdd(d) { ok -> if (ok) text = "" }
    }

    fun find() {
        val q = city.trim()
        if (q.length < 2 || finding) return
        if (link.demo) { found = Demo.places(q); return }
        finding = true
        link.weatherFind(q) { got ->
            finding = false
            found = got
        }
    }

    Sheet(onDismiss = onDismiss, title = "Today", half = true, trailing = { BarButton("Done", onDismiss, strong = true) }) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).imePadding().padding(bottom = 24.dp)) {
            ListSection(
                headerContent = { Head("Timers and alarms") },
                footer = "${Machine.Your} rings them, so they ring with this app closed. Type a length like 10m, or a time like 7:30. Add daily for every day.",
            ) {
                ListRow {
                    Icon(sym("timer"), null, Modifier.size(18.dp), tint = C.dim)
                    BasicTextField(
                        value = text, onValueChange = { text = it }, singleLine = true,
                        textStyle = fs(Fs.body).copy(color = C.text), cursorBrush = SolidColor(C.accent),
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { add(draft) }),
                        modifier = Modifier.weight(1f),
                        decorationBox = { inner -> Box { if (text.isEmpty()) Text("10m tea · 7:30 standup", style = fs(Fs.body), color = C.tertiary); inner() } },
                    )
                    if (text.isNotBlank()) {
                        Text(draft?.let { ClockText.hint(it, ctx) } ?: "Say a time", style = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium), color = if (draft == null) C.dim else C.accent, maxLines = 1)
                        Icon(
                            sym("plus.circle.fill"), "Set it", tint = if (draft == null) C.dim else C.accent,
                            modifier = Modifier.size(26.dp).clip(CircleShape).clickable(enabled = draft != null) { add(draft) },
                        )
                    }
                }
                if (link.clocks.isEmpty()) {
                    ListRow(last = true) {
                        for (m in listOf(5, 15, 25)) {
                            Box(
                                Modifier.height(32.dp).clip(CircleShape).background(C.raised).clickable { add(ClockDraft(kind = "timer", len = m * 60_000.0)) }.padding(horizontal = 14.dp),
                                contentAlignment = Alignment.Center,
                            ) { Text("$m min", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.text) }
                        }
                        Spacer(Modifier.weight(1f))
                    }
                } else {
                    val now = tick()
                    Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp)) {
                        link.clocks.sortedWith(clockOrder).forEachIndexed { i, c ->
                            if (i > 0) Box(Modifier.padding(vertical = 8.dp).fillMaxWidth().height(1.dp).background(C.line))
                            ClockRow(c, now)
                        }
                    }
                }
            }
            // Weather
            ListSection(
                headerContent = { Head("Weather") },
                footer = "Off until you add a city. ${Machine.Your} reads it from Open-Meteo, free with no account. Only the city and its position are sent.",
            ) {
                val p = link.weatherPlace
                if (p != null && !picking) {
                    ListRow {
                        Icon(sym(Sky.symbol(link.weather?.scene)), null, Modifier.size(30.dp), tint = C.accent)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            val w = link.weather
                            if (w != null) {
                                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text("${w.temp}°", style = fs(Fs.title).copy(fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum"), color = C.text)
                                    Text(w.label ?: "", style = fs(Fs.callout), color = C.dim, modifier = Modifier.padding(bottom = 4.dp))
                                }
                                val bits = listOfNotNull(w.high?.let { "H $it°" }, w.low?.let { "L $it°" }, w.feels?.let { if (abs(it - w.temp) >= 3) "Feels $it°" else null })
                                Text(bits.joinToString(" · "), style = fs(Fs.footnote).copy(fontFeatureSettings = "tnum"), color = C.dim)
                            } else {
                                Text("Reading the weather…", style = fs(Fs.callout), color = C.dim)
                            }
                            Text(p.name, style = fs(Fs.footnote), color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Box(
                            Modifier.height(28.dp).clip(CircleShape).background(C.raised)
                                .clickable { link.weatherSet(p.copy(units = if (p.units == "c") "f" else "c")) }
                                .semantics { contentDescription = "Switch °C and °F" }.padding(horizontal = 10.dp),
                            contentAlignment = Alignment.Center,
                        ) { Text("°${p.units.uppercase()}", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.text) }
                    }
                    ListRow(onClick = { picking = true; found = null; city = "" }) { Text("Change the place", style = fs(Fs.body), color = C.accent) }
                    ListRow(onClick = { link.weatherSet(null) }, last = true) { Text("Turn weather off", style = fs(Fs.body), color = C.del) }
                } else {
                    val rows = found
                    ListRow(last = rows == null && !picking) {
                        Icon(sym("magnifyingglass"), null, Modifier.size(18.dp), tint = C.dim)
                        BasicTextField(
                            value = city, onValueChange = { city = it }, singleLine = true,
                            textStyle = fs(Fs.body).copy(color = C.text), cursorBrush = SolidColor(C.accent),
                            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Search),
                            keyboardActions = KeyboardActions(onSearch = { find() }),
                            modifier = Modifier.weight(1f),
                            decorationBox = { inner -> Box { if (city.isEmpty()) Text("Your city", style = fs(Fs.body), color = C.tertiary); inner() } },
                        )
                        if (finding) Spinner(14.dp)
                        else if (city.trim().length >= 2) {
                            Text("Find", style = fs(Fs.body).copy(fontWeight = FontWeight.SemiBold), color = C.accent, modifier = Modifier.clickable { find() }.padding(vertical = 4.dp))
                        }
                    }
                    if (rows != null) {
                        if (rows.isEmpty()) ListRow(last = !picking) { Text("Nothing by that name", style = fs(Fs.footnote), color = C.dim) }
                        rows.forEachIndexed { i, pl ->
                            ListRow(onClick = { link.weatherSet(pl); picking = false; found = null }, last = i == rows.lastIndex && !picking) {
                                Text(pl.name, style = fs(Fs.body), color = C.text, modifier = Modifier.weight(1f))
                            }
                        }
                    }
                    if (picking) ListRow(onClick = { picking = false; found = null }, last = true) { Text("Cancel", style = fs(Fs.body), color = C.accent) }
                }
            }
        }
    }
}

@Composable
private fun Head(t: String) = Text(t, style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.dim)

/** One timer or alarm: what's left, its name, and what you can do with it. */
@Composable
fun ClockRow(c: Clock, now: Double) {
    val link = LocalLink.current
    val ctx = LocalContext.current
    val rang = c.rang != null

    fun stop(remove: Boolean) {
        if (link.demo) { link.demoClocks(link.clocks.filter { it.id != c.id }); return }
        link.clockStop(c, remove = remove)
    }
    fun pause() {
        if (link.demo) {
            val t = System.currentTimeMillis().toDouble()
            link.demoClocks(link.clocks.map { x ->
                if (x.id != c.id) x
                else {
                    val p = x.paused
                    if (p != null) Clock(id = x.id, kind = x.kind, label = x.label, at = t + p, len = x.len) else x.copy(paused = maxOf(1000.0, x.at - t))
                }
            })
            return
        }
        link.clockPause(c)
    }
    fun snooze() {
        if (link.demo) {
            val t = System.currentTimeMillis().toDouble()
            link.demoClocks(link.clocks.map { if (it.id == c.id) Clock(id = c.id, kind = c.kind, label = c.label, at = t + 300_000, len = if (c.kind == "timer") 300_000.0 else null) else it })
            return
        }
        link.clockSnooze(c)
    }

    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        ClockRing(c, now)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                if (rang) (if (c.kind == "timer") "Done" else ClockText.time(c.at, ctx)) else if (c.kind == "timer") ClockText.left(c.rest(now)) else ClockText.time(c.at, ctx),
                style = fs(Fs.headline).copy(fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum"), color = if (rang) C.accent else C.text,
            )
            Text(
                c.label?.takeIf { it.isNotEmpty() } ?: if (c.kind == "timer") ClockText.len(c.len ?: 0.0) else if (c.daily == true) "Every day" else "Alarm",
                style = fs(Fs.footnote), color = C.dim, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        if (rang) {
            Pill("+5", primary = false, label = "Ring again in 5 minutes") { snooze() }
            Pill("Stop", primary = true) { stop(remove = false) }
        } else {
            if (c.kind == "timer") RoundBtn(if (c.paused != null) "play.fill" else "pause.fill", if (c.paused != null) "Carry on" else "Pause") { pause() }
            RoundBtn("xmark", if (c.kind == "timer") "Cancel" else "Remove") { stop(remove = true) }
        }
    }
}

@Composable
private fun Pill(t: String, primary: Boolean, label: String? = null, run: () -> Unit) {
    Box(
        Modifier.height(30.dp).clip(CircleShape).background(if (primary) C.accent else C.raised).clickable(onClick = run)
            .then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) { Text(t, style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = if (primary) C.page else C.text) }
}

@Composable
private fun RoundBtn(icon: String, label: String, run: () -> Unit) {
    Box(Modifier.size(30.dp).clip(CircleShape).background(C.raised).clickable(onClick = run), contentAlignment = Alignment.Center) {
        Icon(sym(icon), label, Modifier.size(13.dp), tint = C.text)
    }
}

/** A timer or alarm that just rang, over everything until you stop it or it has shown a minute. */
@Composable
fun RingBanner(modifier: Modifier = Modifier) {
    val macs = LocalMacs.current
    val link = macs.active
    val ctx = LocalContext.current
    val c = link.rung
    LaunchedEffect(c?.id, c?.rang) {
        val id = c?.id ?: return@LaunchedEffect
        delay(60_000)
        if (link.rung?.id == id) link.rung = null
    }
    AnimatedVisibility(c != null, modifier.statusBarsPadding(), enter = slideInVertically { -it } + fadeIn(), exit = slideOutVertically { -it } + fadeOut()) {
        val r = c ?: return@AnimatedVisibility
        Surface(
            shape = RoundedCornerShape(18.dp), color = C.raised, shadowElevation = 10.dp,
            modifier = Modifier.padding(horizontal = 12.dp).fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(18.dp))
                .pointerInput(r.id) { detectVerticalDragGestures { _, dy -> if (dy < -10) link.rung = null } },
        ) {
            Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.size(32.dp).background(C.accent.copy(alpha = 0.14f), CircleShape), contentAlignment = Alignment.Center) {
                    Icon(sym("bell.fill"), null, Modifier.size(15.dp), tint = C.accent)
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(ClockText.name(r), style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(if (r.kind == "timer") "Done" else ClockText.time(r.at, ctx), style = fs(Fs.footnote), color = C.dim)
                }
                Pill("+5 min", primary = false) { link.rung = null; link.clockSnooze(r) }
                Pill("Stop", primary = true) { link.rung = null; link.clockStop(r) }
            }
        }
    }
}
