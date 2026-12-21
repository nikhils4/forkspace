package com.nikhils4.forkspace.ui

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

    Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 14.dp).alpha(if (answering) 0.5f else 1f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (ask.question == true) {
            QuickButton("Answer", prominent = true, color = C.accent, enabled = on) { router.open(Route.Agent(agent.id)) }
        } else {
            QuickButton("Deny", prominent = false, color = C.del, enabled = on) {
                link.answer(agent.id, ask.step, ask.requestId, "deny")
            }
            QuickButton("Allow", prominent = true, color = C.add, enabled = on) {
                scope.launch {
                    if (!confirmOwner(ctx, "Allow ${ask.tool} on ${Machine.your}")) return@launch
                    link.answer(agent.id, ask.step, ask.requestId, "allow")
                }
            }
        }
    }
}

/** .bordered (a tint behind coloured text) or .borderedProminent (solid), full width, regular size. */
@Composable
private fun RowScope.QuickButton(text: String, prominent: Boolean, color: Color, enabled: Boolean, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.weight(1f),
        shape = RoundedCornerShape(50),
        colors = ButtonDefaults.buttonColors(
            containerColor = if (prominent) color else C.raised,
            contentColor = if (prominent) Color.White else color,
            disabledContainerColor = C.raised, disabledContentColor = C.dim,
        ),
    ) {
        Text(text, style = fs(Fs.body).copy(fontWeight = FontWeight.Medium))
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


