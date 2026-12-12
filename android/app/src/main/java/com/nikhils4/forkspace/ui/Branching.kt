package com.nikhils4.forkspace.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.Detail
import com.nikhils4.forkspace.Link
import com.nikhils4.forkspace.Step

// Port of Branching.swift.

/** Start a new line from a step: try something else after it, or run it again. The first line stays. */
data class BranchTarget(val step: Step, val redo: Boolean) {
    val id: String get() = "${step.id}-$redo"
}

@Composable
fun BranchSheet(agent: String, target: BranchTarget, onDismiss: () -> Unit) {
    val link = LocalLink.current
    var text by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    val tray = remember { Tray() }
    val focused = remember { FocusRequester() }

    val empty = text.isBlank() && tray.ready.isEmpty()

    Sheet(
        onDismiss = onDismiss,
        title = if (target.redo) "Run again" else "New branch",
        half = true,
        leading = { BarButton("Cancel", onDismiss) },
        trailing = {
            BarButton("Branch", {
                val online = link.status == Link.Status.online && !link.demo
                sending = online
                // Online: wait for the Mac, so a refusal keeps what you typed. Offline it's queued.
                link.branch(agent, from = target.step.id, text = text.trim(), redo = target.redo, files = tray.ready) { ok ->
                    sending = false
                    if (ok && online) onDismiss()
                }
                if (!online) onDismiss()
            }, enabled = !(sending || tray.uploading || (!target.redo && empty)), strong = true)
        },
    ) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(
                if (target.redo) "Runs this step again on a new branch. Change the ask if you want it done another way."
                else "A new branch picks up after this step. The first one stays as it is, and you can switch between them.",
                style = fs(Fs.subheadline), color = C.dim,
            )
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(if (target.redo) "The step" else "After", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.dim)
                Text(
                    target.step.prompt.ifEmpty { "Team step" },
                    style = fs(Fs.footnote), color = C.text, maxLines = 4, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(12.dp)).padding(12.dp),
                )
            }
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(if (target.redo) "Ask it this time" else "What should it try?", style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.dim)
                val shape = RoundedCornerShape(12.dp)
                val placeholder = if (target.redo) "Same as before" else "Try a retry instead of waiting…"
                BasicTextField(
                    value = text, onValueChange = { text = it },
                    textStyle = fs(Fs.body).copy(color = C.text), cursorBrush = SolidColor(C.accent),
                    minLines = 4, maxLines = 12,
                    modifier = Modifier.fillMaxWidth().focusRequester(focused)
                        .background(C.panel, shape).border(1.dp, C.line, shape).padding(12.dp),
                    decorationBox = { inner ->
                        Box {
                            if (text.isEmpty()) Text(placeholder, style = fs(Fs.body), color = C.tertiary)
                            inner()
                        }
                    },
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    AttachButton(tray)
                    TrayRow(tray)
                }
            }
        }
    }
    LaunchedEffect(Unit) { if (!target.redo) runCatching { focused.requestFocus() } }
}

/** Which line you're on, and the others to switch to. */
@Composable
fun BranchPill(current: String?, lines: List<Detail.BranchLine>) {
    val link = LocalLink.current
    var expanded by remember { mutableStateOf(false) }
    val on = lines.firstOrNull { it.id == current } ?: lines.firstOrNull()
    val st = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium)

    Box {
        Row(
            Modifier.clip(CircleShape)
                .background(C.panel, CircleShape)
                .border(1.dp, C.line, CircleShape)
                .clickable { expanded = true }
                .semantics(mergeDescendants = true) { contentDescription = "Branch: ${on?.label ?: "Main"}" }
                .padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Icon(sym("arrow.triangle.branch"), null, Modifier.size(14.dp), tint = C.accent)
            Text(on?.label ?: "Main", style = st, color = C.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 110.dp))
            Icon(sym("chevron.up.chevron.down"), null, Modifier.size(11.dp), tint = C.dim.copy(alpha = 0.7f))
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }, containerColor = C.raised) {
            Text("${lines.size} branches", style = fs(Fs.footnote), color = C.dim, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
            for (b in lines) {
                DropdownMenuItem(
                    text = {
                        Column(Modifier.heightIn(min = 0.dp)) {
                            Text(b.label, style = fs(Fs.body), color = C.text)
                            b.from?.let { Text("After: $it", style = fs(Fs.footnote), color = C.dim) }
                        }
                    },
                    leadingIcon = when {
                        b.id == on?.id -> ({ Icon(sym("checkmark"), null, tint = C.text) })
                        b.busy == true -> ({ Icon(sym("circle.dotted"), null, tint = C.text) })
                        else -> null
                    },
                    onClick = { expanded = false; link.switchBranch(b.id) },
                )
            }
        }
    }
}
