package com.nikhils4.forkspace.ui

import android.os.Handler
import android.os.Looper
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.nikhils4.forkspace.Attachment
import com.nikhils4.forkspace.BuildConfig
import com.nikhils4.forkspace.Detail
import com.nikhils4.forkspace.Link
import java.util.UUID

/**
 * Messages on their way to the Mac. The box is empty the moment you send, so this is where the words
 * live until the Mac has them: shown in the chat at once, and kept with a way to send them again if
 * the Mac says no. They are never put back in the box by themselves.
 */
object Outgoing {
    data class Msg(
        val id: String = UUID.randomUUID().toString(),
        /** The Mac it goes to. */
        val link: Link,
        /** The agent it's for. A new agent has none until the Mac has made it. */
        val agent: String? = null,
        val project: String = "",
        val team: Boolean = false,
        val text: String,
        val files: List<Attachment>,
        val branch: String? = null,
        /** Same words already in the chat before this one was sent. */
        val before: Int = 0,
        val sent: Boolean = false,
        val failed: String? = null,
    )

    var list by mutableStateOf<List<Msg>>(emptyList())
        private set
    /** The agents made from a "starting" message, for a page that is still waiting on one. */
    private var made by mutableStateOf<Map<String, String>>(emptyMap())
    private val main = Handler(Looper.getMainLooper())

    fun to(agent: String, detail: Detail?): List<Msg> = list.filter { m ->
        if (m.agent != agent) return@filter false
        if (m.failed != null) return@filter m.branch == null || detail?.branch == null || m.branch == detail.branch
        if (detail == null) return@filter true
        if (m.branch != null && detail.branch != null && m.branch != detail.branch) return@filter false
        count(m.text, detail) <= m.before
    }

    fun msg(id: String): Msg? = list.firstOrNull { it.id == id }
    fun starting(link: Link): List<Msg> = list.filter { it.agent == null && it.link === link }
    /** The agent the Mac made for this message. */
    fun agent(id: String): String? = made[id]

    fun reply(agent: String, text: String, files: List<Attachment>, detail: Detail?, link: Link) {
        val m = Msg(link = link, agent = agent, text = text, files = files, branch = detail?.branch, before = detail?.let { count(text, it) } ?: 0)
        list = list + m
        go(m.id)
    }

    fun start(project: String, text: String, files: List<Attachment>, team: Boolean, link: Link): String {
        val m = Msg(link = link, project = project, team = team, text = text, files = files)
        list = list + m
        go(m.id)
        return m.id
    }

    fun again(id: String) {
        edit(id) { it.copy(failed = null) }
        go(id)
    }

    fun drop(id: String) { list = list.filterNot { it.id == id } }

    private fun edit(id: String, f: (Msg) -> Msg) { list = list.map { if (it.id == id) f(it) else it } }

    fun online(link: Link): Boolean =
        if (BuildConfig.DEBUG && DebugArgs.has("-offline")) false else link.demo || link.status == Link.Status.online

    private fun go(id: String) {
        val m = msg(id) ?: return
        // Debug, for the demo, where everything arrives at once: `-offline` and `-sending` leave it waiting.
        if (BuildConfig.DEBUG && m.link.demo && (DebugArgs.has("-offline") || DebugArgs.has("-sending"))) return
        val link = m.link
        val failed = {
            val why = if (link.toastError) link.toast else null
            edit(id) { it.copy(failed = why ?: "Your Mac didn't take it.") }
            link.toast = null
        }
        if (m.agent != null) {
            link.reply(m.agent, m.text, m.files, failed = failed) { link.toast = null; arrived(id) }
        } else {
            link.start(m.project, m.text, m.team, m.files, failed = failed) { a ->
                link.toast = null
                made = made + (id to a)
                edit(id) { it.copy(agent = a) }
                arrived(id)
            }
        }
    }

    /** The Mac has it. It leaves as soon as the chat shows it, or after a moment if the chat words it differently. */
    private fun arrived(id: String) {
        edit(id) { it.copy(sent = true) }
        main.postDelayed({ drop(id) }, 6000)
    }

    private fun count(text: String, d: Detail): Int {
        val t = text.trim().take(160)
        if (t.isEmpty()) return 0
        return d.steps.sumOf { s -> (if (s.prompt.contains(t)) 1 else 0) + s.items.count { it.k == "you" && it.text?.contains(t) == true } } +
            d.queued.count { it.text.contains(t) }
    }
}

/** A message on its way, in the chat where it will stay. `edit` puts the words back in a box to change them. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun OutgoingBubble(msg: Outgoing.Msg, modifier: Modifier = Modifier, edit: (Outgoing.Msg) -> Unit) {
    val link = LocalLink.current
    Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (msg.text.isNotEmpty()) Column(Modifier.alpha(if (msg.failed == null) 0.75f else 1f)) { YouBubble(msg.text) }
        if (msg.files.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Icon(sym("paperclip"), null, Modifier.size(13.dp), tint = C.dim)
                Text(if (msg.files.size == 1) msg.files[0].name else "${msg.files.size} files", style = fs(Fs.caption), color = C.dim)
            }
        }
        val why = msg.failed
        if (why != null) {
            Text("Not sent. $why", style = fs(Fs.caption), color = C.del, textAlign = TextAlign.End, modifier = Modifier.padding(start = 48.dp).semantics { liveRegion = LiveRegionMode.Polite })
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SendChip("Delete", "trash") { Outgoing.drop(msg.id) }
                SendChip("Edit", "pencil") { edit(msg) }
                SendChip("Send again", "arrow.clockwise") { Outgoing.again(msg.id) }
            }
        } else {
            Text(
                if (msg.sent) "Sent" else if (Outgoing.online(link)) "Sending…" else "Sends when your Mac is back",
                style = fs(Fs.caption2), color = C.dim,
            )
        }
    }
}

@Composable
private fun SendChip(text: String, icon: String, run: () -> Unit) {
    Row(
        Modifier.heightIn(min = 44.dp).clip(CircleShape).background(C.raised).clickable(onClick = run).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(sym(icon), null, Modifier.size(15.dp), tint = C.text)
        Text(text, style = fs(Fs.footnote).copy(fontWeight = FontWeight.Medium), color = C.text, maxLines = 1)
    }
}

/** The page of an agent that is still being made: your words at once, then the agent itself in its place. */
@Composable
fun StartingView(id: String) {
    val link = LocalLink.current
    val router = LocalRouter.current
    val m = Outgoing.msg(id)
    val agent = Outgoing.agent(id)
    LaunchedEffect(agent, m == null) {
        if (agent != null) router.started(id, agent)
        // Deleted from this page: there's nothing left to show.
        else if (m == null) router.leave(Route.Starting(id))
    }
    Column(Modifier.fillMaxSize().background(C.page)) {
        PageBar(title = link.project(m?.project ?: "")?.name ?: "New agent")
        Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            if (m != null) {
                OutgoingBubble(m) { old ->
                    Outgoing.drop(old.id)
                    ComposeDraft.text = old.text
                    ComposeDraft.files = old.files
                    router.leave(Route.Starting(id))
                    router.under = null
                    router.compose = ComposeRequest(project = old.project, team = old.team)
                }
                if (m.failed == null) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Spinner(16.dp)
                        Text(
                            if (Outgoing.online(link)) "Getting a copy of the code ready…" else "It starts when your Mac is back. You can leave this page.",
                            style = fs(Fs.footnote), color = C.dim,
                        )
                    }
                }
            }
        }
    }
}
