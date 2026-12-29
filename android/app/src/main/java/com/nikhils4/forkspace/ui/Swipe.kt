package com.nikhils4.forkspace.ui

import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.Haptics
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

// The iPhone's .swipeActions: a swipe uncovers the buttons, a long swipe runs the first one.
// SwipeToDismissBox has one action a side and takes the row away, so this is drawn here.

/** A button behind a row. */
class SwipeAction(val label: String, val icon: String, val color: Color, val run: () -> Unit)

/** Which row of a list is swiped open: only one at a time. */
@Stable
class SwipeBoard { var open by mutableStateOf<Any?>(null) }

/** The first action of each side sits at the screen's edge and is the one a long swipe runs.
 * `full = false`: a long swipe only uncovers the buttons, for actions a scroll mustn't run by accident. */
@Composable
fun SwipeRow(id: Any, board: SwipeBoard, start: List<SwipeAction>, end: List<SwipeAction>, modifier: Modifier = Modifier, full: Boolean = true, content: @Composable () -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val one = with(LocalDensity.current) { 84.dp.toPx() }
    val flick = with(LocalDensity.current) { 500.dp.toPx() }
    val x = remember { mutableFloatStateOf(0f) }
    var width by remember { mutableIntStateOf(0) }
    val job = remember { arrayOfNulls<Job>(1) }
    val side by remember { derivedStateOf { if (x.floatValue > 0.5f) 1 else if (x.floatValue < -0.5f) -1 else 0 } }
    val armed by remember(full) { derivedStateOf { full && width > 0 && abs(x.floatValue) > width * 0.55f } }

    fun settle(to: Float) {
        job[0]?.cancel()
        job[0] = scope.launch { animate(x.floatValue, to, animationSpec = spring(stiffness = 600f)) { v, _ -> x.floatValue = v } }
    }
    LaunchedEffect(board.open) { if (board.open != id && x.floatValue != 0f) settle(0f) }

    Box(
        modifier.fillMaxWidth().clipToBounds().onSizeChanged { width = it.width }
            .semantics { customActions = (end + start).map { a -> CustomAccessibilityAction(a.label) { a.run(); true } } }
            .draggable(
                rememberDraggableState { d ->
                    val was = armed
                    x.floatValue = (x.floatValue + d).coerceIn(if (end.isEmpty()) 0f else -width.toFloat(), if (start.isEmpty()) 0f else width.toFloat())
                    if (armed != was) Haptics.tap(ctx)
                },
                Orientation.Horizontal,
                onDragStarted = { job[0]?.cancel(); board.open = id },
                onDragStopped = { v ->
                    val list = if (x.floatValue > 0) start else end
                    val out = if (x.floatValue > 0) v else -v
                    val room = one * list.size
                    if (armed) { board.open = null; settle(0f); list.firstOrNull()?.run?.invoke() }
                    else if (out > -flick && (out > flick || abs(x.floatValue) > room / 2)) settle(if (x.floatValue > 0) room else -room)
                    else { board.open = null; settle(0f) }
                },
            ),
    ) {
        if (side != 0) {
            val list = if (side > 0) start else end
            val lead by animateFloatAsState(if (armed) 1f else 0f, spring(stiffness = 900f), label = "armed")
            Layout(
                content = { for (a in list) ActionButton(a) { board.open = null; settle(0f); a.run() } },
                modifier = Modifier.matchParentSize().clearAndSetSemantics {},
            ) { ms, c ->
                val w = abs(x.floatValue)
                val even = w / ms.size
                // Past the point of no return the first button fills the gap, like on the iPhone.
                val first = even + (w - even) * lead
                val rest = if (ms.size > 1) (w - first) / (ms.size - 1) else 0f
                val ps = ms.mapIndexed { i, m -> m.measure(Constraints.fixed((if (i == 0) first else rest).roundToInt().coerceAtLeast(0), c.maxHeight)) }
                layout(c.maxWidth, c.maxHeight) {
                    var at = 0f
                    ps.forEachIndexed { i, p ->
                        p.place(if (side > 0) at.roundToInt() else c.maxWidth - at.roundToInt() - p.width, 0)
                        at += if (i == 0) first else rest
                    }
                }
            }
        }
        Box(Modifier.absoluteOffset { IntOffset(x.floatValue.roundToInt(), 0) }) {
            content()
            // Open: a tap on the row closes it instead of opening the agent.
            if (side != 0 && board.open == id) Box(Modifier.matchParentSize().clickable(remember { MutableInteractionSource() }, indication = null) { board.open = null }.clearAndSetSemantics {})
        }
    }
}

@Composable
private fun ActionButton(a: SwipeAction, run: () -> Unit) {
    Box(Modifier.clipToBounds().background(a.color).clickable(onClick = run), contentAlignment = Alignment.Center) {
        Column(Modifier.wrapContentWidth(unbounded = true), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Icon(sym(a.icon), null, Modifier.size(20.dp), tint = Color.White)
            Text(a.label, style = fs(Fs.caption2).copy(fontWeight = FontWeight.SemiBold), color = Color.White, maxLines = 1, softWrap = false)
        }
    }
}

/**
 * One row of a rounded group whose rows are separate list items: the panel colour, the soft border and
 * a hairline above every row but the first. Only the first and last rows have round corners.
 */
@Composable
fun Modifier.groupRow(first: Boolean, last: Boolean, hairline: Boolean = !first, inset: androidx.compose.ui.unit.Dp = 40.dp): Modifier {
    val panel = C.panel
    val line = C.line
    val r = 14.dp
    val shape = androidx.compose.foundation.shape.RoundedCornerShape(if (first) r else 0.dp, if (first) r else 0.dp, if (last) r else 0.dp, if (last) r else 0.dp)
    return this.then(if (first || last) Modifier.clip(shape) else Modifier).background(panel).drawWithContent {
        drawContent()
        val one = 1.dp.toPx()
        val c = r.toPx()
        val top = if (first) one / 2 else -2 * c
        val bottom = if (last) size.height - one / 2 else size.height + 2 * c
        clipRect { drawRoundRect(line, Offset(one / 2, top), Size(size.width - one, bottom - top), CornerRadius(c - one / 2), style = Stroke(one)) }
        if (hairline) drawRect(line, Offset(inset.toPx(), 0f), Size(size.width - inset.toPx(), one))
    }
}
