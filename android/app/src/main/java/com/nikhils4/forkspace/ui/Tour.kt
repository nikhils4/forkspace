package com.nikhils4.forkspace.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import com.nikhils4.forkspace.*
import kotlinx.coroutines.launch

/** What to walk through: an agent's whole change, or the change up to one step. */
data class TourTarget(val agent: String, val step: String? = null) { val id: String get() = "$agent ${step ?: ""}" }

/**
 * "Walk me through it": the change as a guided tour, one stop at a time, in the order the code runs.
 * Each stop is a few real lines from the Mac with what they do, what to notice and sometimes a
 * quick check. Swipe or tap Next. The Mac writes it once and keeps it until the change moves on.
 */
@Composable
fun TourSheet(target: TourTarget, onDismiss: () -> Unit) {
    val link = LocalLink.current
    var tour by remember { mutableStateOf<Tour?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    /** A new tour each time it's written again, so the pages start over. */
    var round by remember { mutableStateOf(0) }
    var shown by remember { mutableStateOf<Set<Int>>(emptySet()) }

    fun load(fresh: Boolean) {
        error = null
        if (fresh) { tour = null; shown = emptySet(); round++ }
        link.tour(target.agent, target.step, fresh) { t, err ->
            if (t != null) tour = t else error = err ?: "Couldn't write the tour."
        }
    }
    LaunchedEffect(Unit) { load(fresh = false) }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        // The clock and the gesture bar follow the app's theme here too.
        val view = LocalView.current
        val dark = LocalPal.current.dark
        LaunchedEffect(dark) {
            val w = (view.parent as? DialogWindowProvider)?.window ?: return@LaunchedEffect
            WindowCompat.getInsetsController(w, view).run { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark }
        }
        BackHandler(onBack = onDismiss)
        key(round) {
            val t = tour
            val pager = rememberPagerState { (t?.stops?.size ?: 0) + 1 }
            val end = t?.stops?.size ?: 0
            val at = pager.currentPage
            Column(Modifier.fillMaxSize().background(C.page).statusBarsPadding()) {
                // The bar: Close, and where you are.
                Row(Modifier.fillMaxWidth().height(52.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) { RoundIcon("xmark", "Close", onDismiss) }
                    Text(
                        if (t == null) "Walk me through it" else if (at < end) "Stop ${at + 1} of $end" else "The rest",
                        style = fs(Fs.headline), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
                        modifier = Modifier.weight(1f),
                    )
                    Spacer(Modifier.size(48.dp))
                }
                val err = error
                if (t != null) Pages(t, pager, end, shown, { shown = shown + it }, { load(fresh = true) }, onDismiss)
                else if (err != null) Failed(err) { load(fresh = false) }
                else Waiting(link.status == Link.Status.online || link.demo)
            }
        }
    }
}

@Composable
private fun Waiting(online: Boolean) {
    Column(Modifier.fillMaxSize().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically)) {
        CircularProgressIndicator(Modifier.size(22.dp), color = C.dim, strokeWidth = 2.dp)
        Text(
            if (online) "Reading the change and planning a tour. This takes about 20 seconds." else "Waits for ${Machine.your}. It starts when it's back.",
            style = fs(Fs.footnote), color = C.dim, textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun Failed(e: String, retry: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically)) {
        Text(e, style = fs(Fs.subheadline), color = C.dim, textAlign = TextAlign.Center)
        PageButton("Try again", retry, capsule = true, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium))
    }
}

@Composable
private fun Pages(
    t: Tour,
    pager: androidx.compose.foundation.pager.PagerState,
    end: Int,
    shown: Set<Int>,
    show: (Int) -> Unit,
    again: () -> Unit,
    done: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val at = pager.currentPage
    Column(Modifier.fillMaxSize()) {
        Progress(at, end)
        HorizontalPager(pager, Modifier.weight(1f).fillMaxWidth(), verticalAlignment = Alignment.Top) { i ->
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
                if (i < end) StopPage(t, t.stops[i], i, i in shown) { show(i) } else Rest(t, end, again)
            }
        }
        // Back, then Next stop (Finish on the last stop, Done on the end page).
        Row(
            Modifier.fillMaxWidth().background(C.page).navigationBarsPadding().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            val style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold)
            PageButton("Back", { scope.launch { pager.animateScrollToPage(maxOf(0, at - 1)) } }, Modifier.weight(1f), capsule = true, enabled = at > 0, icon = "chevron.left", style = style)
            if (at < end) NextButton(if (at == end - 1) "Finish" else "Next stop", Modifier.weight(1f)) { scope.launch { pager.animateScrollToPage(at + 1) } }
            else PageButton("Done", done, Modifier.weight(1f), prominent = true, capsule = true, style = style)
        }
    }
}

/** .borderedProminent with the chevron after the words, as the iPhone's Next stop. */
@Composable
private fun NextButton(text: String, modifier: Modifier, onClick: () -> Unit) {
    val fg = androidx.compose.material3.MaterialTheme.colorScheme.onPrimary
    Row(
        modifier.height(44.dp).clip(CircleShape).background(C.accent).clickable(onClick = onClick).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
    ) {
        Text(text, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = fg, maxLines = 1)
        Icon(sym("chevron.right"), null, Modifier.size(18.dp), tint = fg)
    }
}

/** One segment per stop: done, here, to come. */
@Composable
private fun Progress(at: Int, end: Int) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        for (i in 0..end) {
            val color by animateColorAsState(if (i <= at) C.accent else C.line, label = "seg")
            val alpha by animateFloatAsState(if (i < at) 0.5f else 1f, label = "segAlpha")
            Box(Modifier.weight(1f).height(3.dp).clip(CircleShape).background(color.copy(alpha = color.alpha * alpha)))
        }
    }
}

@Composable
private fun StopPage(t: Tour, s: Tour.Stop, i: Int, answered: Boolean, show: () -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (i == 0) {
            Column(Modifier.card(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(t.title, style = fs(Fs.headline), color = C.text)
                Text(inline(t.intro, Fs.subheadline), style = fs(Fs.subheadline), color = C.dim)
                val left = t.left
                if (!left.isNullOrEmpty()) Text(
                    "This change is too big to read at once. The tour doesn't cover ${left.joinToString(", ") { (if (it.part == true) "the end of " else "") + it.file }}.",
                    style = fs(Fs.footnote), color = C.note("decision"),
                )
            }
        }
        Text(s.title, style = fs(Fs.title3).copy(fontWeight = FontWeight.SemiBold), color = C.text)
        TourCode(s)
        Text(inline(s.say, Fs.body), style = fs(Fs.body), color = C.text)
        val n = s.notice
        if (!n.isNullOrEmpty()) {
            val shape = RoundedCornerShape(10.dp)
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).clip(shape).background(C.accent.copy(alpha = 0.08f), shape).padding(end = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.width(3.dp).fillMaxHeight().background(C.accent))
                Column(Modifier.padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("NOTICE", style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold), color = C.accent)
                    Text(inline(n, Fs.subheadline), style = fs(Fs.subheadline), color = C.text)
                }
            }
        }
        val c = s.check
        if (c != null) {
            val line = C.line
            Column(
                Modifier.fillMaxWidth()
                    .drawBehind {
                        val w = 1.dp.toPx()
                        drawRoundRect(
                            line, topLeft = androidx.compose.ui.geometry.Offset(w / 2, w / 2),
                            size = androidx.compose.ui.geometry.Size(size.width - w, size.height - w),
                            cornerRadius = CornerRadius(10.dp.toPx()),
                            style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))),
                        )
                    }
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("QUICK CHECK", style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold), color = C.note("decision"))
                Text(inline(c.q, Fs.subheadline), style = fs(Fs.subheadline), color = C.text)
                AnimatedContent(answered, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "answer") { open ->
                    if (open) Text(inline(c.a, Fs.subheadline), style = fs(Fs.subheadline), color = C.dim)
                    else Text(
                        "Show the answer", style = fs(Fs.subheadline).copy(fontWeight = FontWeight.Medium), color = C.accent,
                        modifier = Modifier.clip(RoundedCornerShape(6.dp)).clickable(onClick = show),
                    )
                }
            }
        }
    }
}

@Composable
private fun Rest(t: Tour, end: Int, again: () -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("That's the tour", style = fs(Fs.title3).copy(fontWeight = FontWeight.SemiBold), color = C.text)
        Text("You saw $end stop${if (end == 1) "" else "s"}. Open Changes to read every line, or ask the agent about any part.", style = fs(Fs.body), color = C.dim)
        if (t.skipped.isNotEmpty()) {
            Column(Modifier.card(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Not on the tour", style = fs(Fs.footnote).copy(fontWeight = FontWeight.SemiBold), color = C.dim)
                for (x in t.skipped) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(x.file.substringAfterLast('/'), style = fsMono(Fs.caption), color = C.text, modifier = Modifier.alignByBaseline())
                        Text(x.why, style = fs(Fs.footnote), color = C.dim, modifier = Modifier.alignByBaseline())
                    }
                }
            }
        }
        Row(
            Modifier.clip(RoundedCornerShape(6.dp)).clickable(onClick = again),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(sym("arrow.clockwise"), null, Modifier.size(16.dp), tint = C.accent)
            Text("Write the tour again", style = fs(Fs.subheadline), color = C.accent)
        }
    }
}

/** A stop's lines: numbered, the ones the change wrote tinted, long lines scroll sideways. */
@Composable
fun TourCode(stop: Tour.Stop) {
    val shape = RoundedCornerShape(12.dp)
    Column(Modifier.fillMaxWidth().clip(shape).background(C.panel).border(1.dp, C.line, shape)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(sym("doc"), null, Modifier.size(12.dp), tint = C.dim)
            Text(stop.file, style = fsMono(Fs.caption2), color = C.dim, maxLines = 1, overflow = TextOverflow.StartEllipsis, modifier = Modifier.weight(1f, fill = false))
            Spacer(Modifier.weight(1f).widthIn(min = 8.dp))
            Text(if (stop.from == stop.to) "line ${stop.from}" else "lines ${stop.from}–${stop.to}", style = fs(Fs.caption2), color = C.dim, maxLines = 1)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(C.line))
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val min = maxWidth
            SelectionContainer {
                Column(Modifier.horizontalScroll(rememberScrollState()).padding(vertical = 6.dp)) {
                    Column(Modifier.widthIn(min = min).width(IntrinsicSize.Max)) {
                        stop.code.forEachIndexed { i, l ->
                            val n = stop.from + i
                            val mine = n in stop.added
                            Row(
                                Modifier.fillMaxWidth().background(if (mine) C.add.copy(alpha = 0.1f) else androidx.compose.ui.graphics.Color.Transparent)
                                    .padding(start = 6.dp, end = 14.dp, top = 1.5.dp, bottom = 1.5.dp),
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text("$n", style = fsMono(Fs.caption), color = C.dim, textAlign = TextAlign.End, modifier = Modifier.widthIn(min = 26.dp), maxLines = 1, softWrap = false)
                                Text(l.ifEmpty { " " }, style = fsMono(Fs.caption), color = if (mine) C.add else C.text, maxLines = 1, softWrap = false)
                            }
                        }
                    }
                }
            }
        }
    }
}
