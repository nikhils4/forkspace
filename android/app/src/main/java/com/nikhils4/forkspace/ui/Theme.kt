package com.nikhils4.forkspace.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// Small shared pieces, the same as the iPhone's Theme.swift: how each stage looks, cards, chips.
// Markdown, tables and code blocks live in Markdown.kt.

data class StageStyle(val label: String, val icon: String, val color: Color) {
    companion object {
        @Composable
        fun of(stage: String): StageStyle = when (stage) {
            "needs" -> StageStyle("Needs you", "hand.raised.fill", C.amber)
            "working" -> StageStyle("Working", "circle.dotted", C.accent)
            "failed" -> StageStyle("Failed", "exclamationmark.triangle.fill", C.del)
            "ready" -> StageStyle("Ready", "checkmark.circle.fill", C.add)
            "idle" -> StageStyle("Idle", "circle", C.dim)
            else -> StageStyle("Done", "checkmark", C.dim)
        }
    }
}

/** A dot in the stage's colour; working and needs pulse. */
@Composable
fun StageDot(stage: String, size: Dp = 10.dp, modifier: Modifier = Modifier) {
    val s = StageStyle.of(stage)
    val live = stage == "working" || stage == "needs"
    Box(modifier.size(size).semantics { contentDescription = s.label }, contentAlignment = Alignment.Center) {
        if (live) {
            val t = rememberInfiniteTransition(label = "pulse")
            // Read while drawing only: a dot that pulses never lays its row out again.
            val p = t.animateFloat(0f, 1f, infiniteRepeatable(tween(1400, easing = LinearEasing), RepeatMode.Restart), label = "p")
            Box(Modifier.size(size).graphicsLayer { scaleX = 1f + 1.2f * p.value; scaleY = scaleX; alpha = 1f - p.value }.border(2.dp, s.color.copy(alpha = 0.5f), CircleShape))
        }
        Box(Modifier.size(size).background(s.color, CircleShape))
    }
}

/** A small spinner, like iOS ProgressView().controlSize(.mini). */
@Composable
fun Spinner(size: Dp = 12.dp, color: Color = C.dim, modifier: Modifier = Modifier) {
    CircularProgressIndicator(modifier.size(size), color = color, strokeWidth = 1.6.dp)
}

@Composable
fun StagePill(stage: String) {
    val s = StageStyle.of(stage)
    Row(
        Modifier.background(s.color.copy(alpha = 0.13f), CircleShape).padding(horizontal = 9.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (stage == "working") Spinner(10.dp, s.color) else Icon(sym(s.icon), null, Modifier.size(11.dp), tint = s.color)
        Text(s.label, style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = s.color)
    }
}

@Composable
fun Chip(text: String, icon: String? = null, color: Color = C.dim) {
    Row(
        Modifier.background(color.copy(alpha = 0.12f), CircleShape).padding(horizontal = 8.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (icon != null) Icon(sym(icon), null, Modifier.size(11.dp), tint = color)
        Text(text, style = fs(Fs.caption).copy(fontWeight = FontWeight.Medium), color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

fun Int.grouped(): String = NumberFormat.getIntegerInstance().format(this)

@Composable
fun DiffChip(add: Int, del: Int, files: Int? = null) {
    val st = fs(Fs.caption).copy(fontWeight = FontWeight.Medium)
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (files != null) Text("$files file${if (files == 1) "" else "s"}", style = st, color = C.dim, maxLines = 1)
        Text("+${add.grouped()}", style = st, color = C.add, maxLines = 1)
        Text("−${del.grouped()}", style = st, color = C.del, maxLines = 1)
    }
}

/** The iPhone's .card(): panel colour, rounded 16, a soft border. */
@Composable
fun Modifier.card(padding: Dp = 14.dp): Modifier = this
    .fillMaxWidth()
    .clip(RoundedCornerShape(16.dp))
    .background(C.panel)
    .border(1.dp, C.line.copy(alpha = 0.7f), RoundedCornerShape(16.dp))
    .padding(padding)

object Fmt {
    /** "10:42", or the day too when it's older. */
    fun at(ms: Long?): String {
        if (ms == null) return "before"
        val today = SimpleDateFormat("yyyyMMdd", Locale.US).let { it.format(Date(ms)) == it.format(Date()) }
        return if (today) java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(Date(ms))
        else SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(Locale.getDefault(), "MMMdjmm"), Locale.getDefault()).format(Date(ms))
    }
    fun ago(ms: Double): String = ago(ms.toLong())
    fun ago(ms: Long): String {
        val s = (System.currentTimeMillis() - ms) / 1000.0
        return when {
            s < 45 -> "now"
            s < 3600 -> "${(s / 60).toInt()}m"
            s < 86400 -> "${(s / 3600).toInt()}h"
            s < 7 * 86400 -> "${(s / 86400).toInt()}d"
            else -> SimpleDateFormat("MMM d", Locale.getDefault()).format(Date(ms))
        }
    }
    fun cost(c: Double?): String? {
        if (c == null || c <= 0) return null
        return if (c < 0.01) "<$0.01" else String.format(Locale.US, "$%.2f", c)
    }
    fun dur(ms: Double?): String? {
        if (ms == null || ms <= 0) return null
        val s = (ms / 1000).toInt()
        return if (s < 60) "${s}s" else if (s < 3600) "${s / 60}m ${s % 60}s" else "${s / 3600}h ${s / 60 % 60}m"
    }
}

/** The empty state for a list. */
@Composable
fun EmptyNote(icon: String, title: String, text: String? = null, modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxWidth().padding(vertical = 48.dp, horizontal = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(sym(icon), null, Modifier.size(34.dp), tint = C.dim.copy(alpha = 0.6f))
        Text(title, style = fs(Fs.headline), color = C.text, textAlign = TextAlign.Center)
        if (text != null) Text(text, style = fs(Fs.subheadline), color = C.secondary, textAlign = TextAlign.Center)
    }
}

/** Scrolls sideways when the content is wide; otherwise sits at the leading edge. */
@Composable
fun HScroll(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val w = maxWidth
        Box(Modifier.horizontalScroll(rememberScrollState())) {
            Box(Modifier.widthIn(min = w)) { content() }
        }
    }
}
