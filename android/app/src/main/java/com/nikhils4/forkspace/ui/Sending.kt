package com.nikhils4.forkspace.ui

import com.nikhils4.forkspace.Machine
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
import com.nikhils4.forkspace.Unsent
import java.util.UUID

/**
 * Messages on their way to the Mac. The box is empty the moment you send, so this is where the words
 * show until the chat has them. Link keeps the message itself (on disk too), and hands it back in
 * `unsent` when the Mac says no. Words are never put back in the box by themselves.
 */
object Sending {
    data class Msg(
        val id: String = UUID.randomUUID().toString(),
        /** The Mac it goes to. */
        val link: Link,
        /** The agent it's for. A new agent has none until the Mac has made it. */
        val agent: String? = null,
        val project: String = "",
        val text: String,
        val files: List<Attachment>,
        val branch: String? = null,
        /** Same words already in the chat before this one was sent. */
        val before: Int = 0,
        val sent: Boolean = false,
    )

    var list by mutableStateOf<List<Msg>>(emptyList())
        private set
    /** The agents made from a "starting" message, for a page that is still waiting on one. */
    private var made by mutableStateOf<Map<String, String>>(emptyMap())
    /** What was asked, for a "starting" page when the Mac says no and it's no longer on its way. */
    private val asks = HashMap<String, Msg>()
    private val main = Handler(Looper.getMainLooper())

    fun to(agent: String, detail: Detail?, link: Link): List<Msg> = list.filter { m ->
        if (m.agent != agent || m.link !== link) return@filter false
        if (detail == null) return@filter true
        if (m.branch != null && detail.branch != null && m.branch != detail.branch) return@filter false
        count(m.text, detail) <= m.before
    }

    fun msg(id: String): Msg? = list.firstOrNull { it.id == id }
    fun asked(id: String): Msg? = asks[id]
    fun starting(link: Link): List<Msg> = list.filter { it.agent == null && it.link === link }
    /** The agent the Mac made for this message. */
    fun agent(id: String): String? = made[id]

    fun reply(agent: String, text: String, files: List<Attachment>, detail: Detail?, link: Link, plan: Boolean = false) {
        val m = Msg(link = link, agent = agent, text = text, files = files, branch = detail?.branch, before = detail?.let { count(text, it) } ?: 0)
        list = list + m
        if (held(link)) return
        link.reply(agent, text, files, plan = plan, keep = true, failed = { failed(m.id, link) }) { link.toast = null; arrived(m.id) }
        // Its bubble already says it's waiting.
        if (link.status != Link.Status.online && !link.demo) link.toast = null
    }

    fun start(project: String, text: String, files: List<Attachment>, team: Boolean, link: Link, also: List<String> = emptyList(), plan: Boolean = false): String {
        val m = Msg(link = link, project = project, text = text, files = files)
        list = list + m
        asks[m.id] = m
        if (held(link)) return m.id
        link.start(project, text, team, files, keep = true, also = also, plan = plan, failed = { failed(m.id, link) }) { a ->
            link.toast = null
            made = made + (m.id to a)
            edit(m.id) { it.copy(agent = a) }
            arrived(m.id)
        }
        if (link.status != Link.Status.online && !link.demo) link.toast = null
        return m.id
    }

    fun online(link: Link): Boolean =
        if (BuildConfig.DEBUG && DebugArgs.has("-offline")) false else link.demo || link.status == Link.Status.online

    /** Debug, for the demo, where everything arrives at once: `-offline` and `-sending` leave it waiting. */
    private fun held(link: Link) = BuildConfig.DEBUG && link.demo && (DebugArgs.has("-offline") || DebugArgs.has("-sending"))

    private fun drop(id: String) { list = list.filterNot { it.id == id } }
    private fun edit(id: String, f: (Msg) -> Msg) { list = list.map { if (it.id == id) f(it) else it } }

    /** It's in `unsent` now, which says why where the message was. */
    private fun failed(id: String, link: Link) { link.toast = null; drop(id) }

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

/** Why it's back with you. */
val Unsent.reason: String get() = error
    ?: if (tried) "${Machine.Your} never confirmed it, so it may have it already. Check before you send it again." else "It waited more than a day, so it wasn't sent."

/** One thing under the chat: on its way to it, or back because it didn't go. */
class Tail(val key: String, val text: String, val files: List<Attachment>, val sent: Boolean = false, val back: Unsent? = null)

/** Under the chat: what's on its way to it, and what didn't go. */
fun chatTail(agent: String, detail: Detail?, link: Link): List<Tail> {
    fun here(b: String?) = b == null || detail?.branch == null || b == detail.branch
    val mine = Sending.list.filter { it.agent == agent && it.link === link }
    val failed = link.unsent.filter { it.op == "send" && it.agent == agent && here(it.branch) }
    return Sending.to(agent, detail, link).filter { m -> failed.none { it.text == m.text } }.map { Tail(it.id, it.text, it.files, it.sent) } +
        // From an earlier launch: still waiting for the Mac.
        link.outgoing(agent).filter { o -> here(o.branch) && mine.none { it.text == o.text } }.map { Tail(it.id, it.text, it.files) } +
        failed.map { Tail("u:${it.id}", it.text, it.files, back = it) }
}

@Composable
fun TailBubble(t: Tail, modifier: Modifier = Modifier, edit: (Unsent) -> Unit) {
    val link = LocalLink.current
    val u = t.back
    if (u == null) SentBubble(t.text, t.files, t.sent, modifier) else UnsentBubble(u, modifier, { link.dismiss(u) }) { edit(u) }
}

@Composable
private fun FileLine(files: List<Attachment>) {
    if (files.isEmpty()) return
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Icon(sym("paperclip"), null, Modifier.size(13.dp), tint = C.dim)
        Text(if (files.size == 1) files[0].name else "${files.size} files", style = fs(Fs.caption), color = C.dim)
    }
}

/** A message on its way, in the chat where it will stay. */
@Composable
fun SentBubble(text: String, files: List<Attachment>, sent: Boolean, modifier: Modifier = Modifier) {
    val link = LocalLink.current
    Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (text.isNotEmpty()) Column(Modifier.alpha(0.75f)) { YouBubble(text) }
        FileLine(files)
        Text(if (sent) "Sent" else if (Sending.online(link)) "Sending…" else "Sends when ${Machine.your} is back", style = fs(Fs.caption2), color = C.dim)
    }
}

/** A message that didn't go: why, and what you can do with it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UnsentBubble(u: Unsent, modifier: Modifier = Modifier, delete: () -> Unit, edit: () -> Unit) {
    val link = LocalLink.current
    Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (u.text.isNotEmpty()) YouBubble(u.text)
        FileLine(u.files)
        Text("Not sent. ${u.reason}", style = fs(Fs.caption), color = C.del, textAlign = TextAlign.End, modifier = Modifier.padding(start = 48.dp).semantics { liveRegion = LiveRegionMode.Polite })
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SendChip("Delete", "trash", delete)
            SendChip("Edit", "pencil", edit)
            SendChip("Send again", "arrow.clockwise") { link.resend(u) }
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
    val m = Sending.msg(id)
    val agent = Sending.agent(id)
    val asked = Sending.asked(id)
    val back = if (m == null) link.unsent.lastOrNull { it.op == "new" && it.text == asked?.text } else null
    LaunchedEffect(agent) { if (agent != null) router.started(id, agent) }
    Column(Modifier.fillMaxSize().background(C.page)) {
        PageBar(title = link.project(asked?.project ?: "")?.name ?: "New agent")
        Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            if (m != null) {
                SentBubble(m.text, m.files, m.sent)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Spinner(16.dp)
                    Text(
                        if (Sending.online(link)) "Getting a copy of the code ready…" else "It starts when ${Machine.your} is back. You can leave this page.",
                        style = fs(Fs.footnote), color = C.dim,
                    )
                }
            } else if (back != null) {
                // Deleted from this page: there's nothing left to show.
                UnsentBubble(back, delete = { link.dismiss(back); router.leave(Route.Starting(id)) }) { router.leave(Route.Starting(id)); router.edit(back, link) }
            } else if (agent == null) {
                Text("It's no longer waiting here. Look in the list of agents.", style = fs(Fs.footnote), color = C.dim)
            }
        }
    }
}
