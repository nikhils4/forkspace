package com.nikhils4.forkspace.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.dismiss
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.*
import kotlin.math.min
import kotlin.math.roundToInt

/** The sidebar: what's running right now, your projects, and what just happened. */
@Composable
fun Drawer() {
    val router = LocalRouter.current
    var offset by remember { mutableFloatStateOf(0f) }
    val density = LocalDensity.current
    val width = 316.dp

    fun close() { router.drawer = false }

    Box(Modifier.fillMaxSize()) {
        AnimatedVisibility(router.drawer, enter = fadeIn(tween(300)), exit = fadeOut(tween(300))) {
            Box(
                Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.28f))
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { close() }
                    .clearAndSetSemantics {},
            )
        }
        AnimatedVisibility(
            router.drawer,
            enter = slideInHorizontally(tween(300)) { -it },
            exit = slideOutHorizontally(tween(300)) { -it },
        ) {
            val shape = RoundedCornerShape(topEnd = 22.dp, bottomEnd = 22.dp)
            Box(
                Modifier.width(width).fillMaxHeight()
                    .offset { IntOffset(min(0f, offset).roundToInt(), 0) }
                    .shadow(24.dp, shape, ambientColor = Color.Black.copy(alpha = 0.2f), spotColor = Color.Black.copy(alpha = 0.2f))
                    .clip(shape)
                    .background(C.page)
                    .draggable(
                        rememberDraggableState { d -> offset += d },
                        Orientation.Horizontal,
                        onDragStopped = {
                            if (offset < -with(density) { 80.dp.toPx() }) close()
                            // withAnimation(.snappy) { offset = 0 }
                            animate(offset, 0f, animationSpec = tween(220)) { v, _ -> offset = v }
                        },
                    )
                    // Modal for TalkBack: read first, named as a pane, and Escape (dismiss) closes it.
                    .semantics {
                        isTraversalGroup = true
                        traversalIndex = -1f
                        paneTitle = "Sidebar"
                        dismiss { close(); true }
                    },
            ) {
                Panel(::close)
            }
        }
    }
}

@Composable
private fun Panel(close: () -> Unit) {
    val link = LocalLink.current
    val router = LocalRouter.current
    Column(
        Modifier.fillMaxSize().statusBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        Header(close)
        Button(
            onClick = {
                router.drawer = false
                router.compose = ComposeRequest()
            },
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(containerColor = C.accent, contentColor = Color.White),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(vertical = 11.dp),
        ) {
            Icon(sym("plus"), null, Modifier.size(17.dp))
            Spacer(Modifier.width(6.dp))
            Text("New agent", style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold))
        }

        SidebarContent(compact = true)

        Section("Activity", count = null) {
            if (link.activity.isEmpty()) {
                Text("Things your agents do show up here.", style = fs(Fs.footnote), color = C.secondary)
            }
            for (e in link.activity.take(40)) {
                Row(
                    Modifier.fillMaxWidth().clickable { router.open(Route.Agent(e.agent)) }.padding(vertical = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    val s = StageStyle.of(e.stage)
                    Box(Modifier.width(16.dp).padding(top = 2.dp), contentAlignment = Alignment.Center) {
                        Icon(sym(s.icon), null, Modifier.size(13.dp), tint = s.color)
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(e.title, style = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(e.text, style = fs(Fs.caption), color = C.secondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    Text(Fmt.ago(e.at), style = fs(Fs.caption2), color = C.tertiary)
                }
            }
        }
    }
}

@Composable
private fun Header(close: () -> Unit) {
    val link = LocalLink.current
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(
            Modifier.size(40.dp).background(
                // The Mac mark's own gradient, as on the iPhone (not a theme colour).
                Brush.linearGradient(listOf(Color(0.6f, 0.65f, 1f), Color(0.42f, 0.38f, 1f))),
                RoundedCornerShape(10.dp),
            ),
            contentAlignment = Alignment.Center,
        ) {
            Icon(sym("laptopcomputer"), null, Modifier.size(20.dp), tint = Color.White)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(if (link.demo) "Demo Mac" else link.macName, style = fs(Fs.headline), color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                val dot = when (link.status) { Link.Status.online -> C.add; Link.Status.connecting -> C.amber; else -> C.dim }
                Box(Modifier.size(7.dp).background(dot, CircleShape))
                Text(
                    when (link.status) { Link.Status.online -> "Connected"; Link.Status.connecting -> "Connecting"; Link.Status.macAway -> "Away"; else -> "Offline" },
                    style = fs(Fs.caption), color = C.secondary,
                )
            }
        }
        IconButton(onClick = close, modifier = Modifier.size(30.dp).background(C.raised, CircleShape)) {
            Icon(sym("xmark"), "Close", Modifier.size(14.dp), tint = C.secondary)
        }
    }
}

@Composable
private fun Section(title: String, count: Int?, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(title.uppercase(), style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.secondary)
            if (count != null && count > 0) Text("$count", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum"), color = C.secondary)
        }
        content()
    }
}
