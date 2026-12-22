package com.nikhils4.forkspace.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import com.nikhils4.forkspace.confirmOwner
import android.content.Context
import android.content.ContextWrapper
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.nikhils4.forkspace.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/** Allow or deny right from the list. Questions open the agent, they need more room. */
@Composable
fun QuickAnswer(agent: Agent, ask: Ask) {
    val link = LocalLink.current
    val router = LocalRouter.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    // Saved lists can show a question that's been answered since, and one tap is enough.
    val answering = link.answering(ask.requestId)
    val on = !answering && (link.demo || !link.stale)

    // Small pills under the text, not a slab of buttons: the row stays a row.
    Row(Modifier.fillMaxWidth().padding(start = 58.dp, end = 14.dp, bottom = 12.dp).alpha(if (answering) 0.5f else 1f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (ask.question == true) {
            QuickPill("Answer", "arrow.up.right", C.accent, on) { router.open(Route.Agent(agent.id)) }
        } else {
            QuickPill("Deny", null, null, on) { link.answer(agent.id, ask.step, ask.requestId, "deny") }
            QuickPill("Allow", "checkmark", C.add, on) {
                scope.launch {
                    if (!confirmOwner(ctx, "Allow ${ask.tool} on ${Machine.your}")) return@launch
                    link.answer(agent.id, ask.step, ask.requestId, "allow")
                }
            }
        }
    }
}

/** A small capsule: solid when it has a fill, outlined otherwise. 44 to tap, 32 to see. */
@Composable
private fun QuickPill(text: String, icon: String?, fill: Color?, enabled: Boolean, onClick: () -> Unit) {
    Box(Modifier.heightIn(min = 44.dp).clip(CircleShape).clickable(enabled = enabled, onClick = onClick).semantics(mergeDescendants = true) { role = Role.Button }, contentAlignment = Alignment.Center) {
        Row(
            Modifier.heightIn(min = 32.dp).background(fill ?: C.raised, CircleShape).border(1.dp, if (fill == null) C.line else Color.Transparent, CircleShape).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            val tint = if (fill == null) C.text else Color.White
            if (icon != null) Icon(sym(icon), null, Modifier.size(12.dp), tint = tint)
            Text(text, style = fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold), color = tint)
        }
    }
}

@Composable
fun AgentRow(agent: Agent, showProject: Boolean = true) {
    val link = LocalLink.current
    Row(Modifier.fillMaxWidth().padding(14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        StageDot(agent.state, modifier = Modifier.padding(top = 6.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Text(agent.title, style = fs(Fs.body).copy(fontWeight = FontWeight.SemiBold), color = C.text, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Text(Fmt.ago(agent.at), style = fs(Fs.caption), color = C.tertiary, modifier = Modifier.padding(start = 8.dp, top = 3.dp))
            }
            val ask = agent.ask
            val what = ask?.what
            if (ask != null && ask.question != true && !what.isNullOrEmpty()) {
                Row(
                    Modifier.fillMaxWidth().background(C.amber.copy(alpha = 0.08f), RoundedCornerShape(8.dp)).padding(8.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(ask.tool, style = fs(Fs.caption).copy(fontWeight = FontWeight.SemiBold), color = C.amber)
                    Text(what, style = fsMono(Fs.caption), color = C.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            } else {
                Text(agent.last, style = fs(Fs.subheadline), color = C.secondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            Meta(agent, showProject, link)
        }
    }
}

@Composable
private fun Meta(agent: Agent, showProject: Boolean, link: Link) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        val p = if (showProject) link.project(agent.project) else null
        if (p != null) {
            Row(Modifier.weight(1f, fill = false), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(sym("folder"), null, Modifier.size(13.dp), tint = C.secondary)
                Text(p.name, style = fs(Fs.caption), color = C.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        agent.team?.let { t -> Chip(if (t == "next") "Team next" else "Team · $t", "person.3.fill", C.accent) }
        agent.pr?.let { pr ->
            Chip("#${pr.number} ${pr.label}", "arrow.triangle.pull", if (pr.state == "MERGED") C.merged else if (pr.bad) C.del else C.accent)
        }
        agent.kept?.let { k -> Chip(if (k.mode == "commit") "Committed" else "In folder", "checkmark", C.add) }
        Spacer(Modifier.weight(1f))
        val add = agent.add ?: (if (agent.files != null) 0 else null)
        val del = agent.del ?: (if (agent.files != null) 0 else null)
        if (add != null && del != null) DiffChip(add, del)
    }
}


