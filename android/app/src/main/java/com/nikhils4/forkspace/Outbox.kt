package com.nikhils4.forkspace

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.util.concurrent.Executors

// What this phone keeps on disk for each Mac, the same as the iPhone's Outbox.swift: commands that
// haven't reached it, and the last things it showed, so the app opens on them at once. In the app's
// private no-backup folder, and gone when the Mac is unpaired.

/** JSON back to plain Kotlin values, the other way from json(). */
fun plain(v: JsonElement?): Any? = when (v) {
    null, is JsonNull -> null
    is JsonObject -> v.mapValues { plain(it.value) }
    is JsonArray -> v.map { plain(it) }
    is JsonPrimitive -> if (v.isString) v.content else v.booleanOrNull ?: v.longOrNull ?: v.doubleOrNull ?: v.contentOrNull
}

/** A command that hasn't been confirmed by the Mac. */
class OutItem(
    val id: String,
    val body: Map<String, Any?>,
    /** When you did it. */
    val made: Long = System.currentTimeMillis(),
    /** It went out at least once, so the Mac may have done it: it only goes again under the same id. */
    var tried: Boolean = false,
    /** null for one kept from an earlier launch: the screen that sent it is gone. */
    val done: ((Reply) -> Unit)? = null,
) {
    val op: String get() = body["op"] as? String ?: ""
    /** Kept on disk until the Mac confirms it. Not a whole to-do list (a Mac before 0.177 takes only that): an old one would undo newer changes there. */
    val lasts: Boolean get() = Outbox.lasts(op) && !(op == "project" && (body["patch"] as? Map<*, *>)?.containsKey("todos") == true)
    /** How long it waits for the Mac before it's handed back. */
    val age: Long get() = if (lasts) 24 * 3_600_000L else 10 * 60_000L

    val dict: Map<String, Any?> get() = mapOf("id" to id, "body" to body, "made" to made, "tried" to tried)
    val files: List<Attachment> get() = (body["attachments"] as? List<*>).orEmpty().mapNotNull { f ->
        val m = f as? Map<*, *> ?: return@mapNotNull null
        Attachment(m["id"] as? String ?: return@mapNotNull null, m["name"] as? String ?: "File", m["kind"] as? String ?: "file", (m["size"] as? Number)?.toInt() ?: 0)
    }

    companion object {
        fun read(o: Map<*, *>): OutItem? {
            val id = o["id"] as? String ?: return null
            val body = (o["body"] as? Map<*, *>)?.entries?.associate { it.key.toString() to it.value } ?: return null
            return OutItem(id, body, (o["made"] as? Number)?.toLong() ?: return null, o["tried"] == true)
        }
    }
}

object Outbox {
    /** Only looking, or about this connection: asked again when it matters. */
    val reads = setOf("hello", "watch", "unwatch", "peek", "diff", "models", "explain", "shot", "history", "update", "attach", "mentions", "weatherFind", "weatherGet")
    /** These make sense only now. An old Stop would stop newer work, an old command would surprise you. */
    val now = setOf("stop", "run", "interrupt", "bye", "clockAdd", "clockPause", "clockSnooze")
    fun lasts(op: String) = op !in reads && op !in now
}

/** Something you did that never reached the Mac, or that it refused. You decide: send it again or let it go. */
data class Unsent(
    val id: String,
    /** send, new, answer, project... */
    val op: String,
    val agent: String?,
    val project: String?,
    /** The chat it was written in. */
    val branch: String?,
    /** Your words, when there are any. */
    val text: String,
    val files: List<Attachment>,
    /** A new agent, to be started as a team. */
    val team: Boolean,
    val at: Long,
    /** The Mac may have done it already: the answer never came back. */
    val tried: Boolean,
    /** Why the Mac said no. null: it waited more than a day. */
    val error: String?,
) {
    /** What it was: "Reply", "New agent", "Answer"... */
    val title: String get() = when (op) {
        "send" -> "Reply"
        "new" -> "New agent"
        "answer", "asideAnswer" -> "Answer"
        "project" -> "Change to your to-dos or settings"
        "branch" -> "New branch"
        "pr", "askPr" -> "Pull request"
        "save" -> "Note for ${Machine.your}"
        "memo" -> "Your note"
        "rename" -> "New name"
        "keep" -> "Keep the work"
        "done" -> "Mark done"
        "discard" -> "Discard"
        "forget" -> "Delete for good"
        "challenge" -> "Adversarial review"
        "aside" -> "Side question"
        "saveRepeat", "runRepeat", "deleteRepeat" -> "Repeating task"
        "team" -> "Team mode"
        "build" -> "Build the plan"
        "review" -> "The review"
        "clockStop", "weatherSet" -> "Timers and weather"
        else -> "Something you did"
    }
}

/** A message waiting to reach the Mac, to show under the chat it's for. */
data class Outgoing(val id: String, val text: String, val files: List<Attachment>, val at: Long, val branch: String?)

/** One Mac's folder on this phone. `base` is the app's no-backup folder; `post` runs something on the main thread. */
class MacDisk(base: File, room: String, private val post: (() -> Unit) -> Unit) {
    private val dir = File(File(base, "macs"), safe(room))
    private val pages = File(dir, "pages")
    private val outbox = File(dir, "outbox.json")
    private val home = File(dir, "home.json")

    companion object {
        /** Everything here reads and writes on this thread, off the main one and in order. */
        private val queue = Executors.newSingleThreadExecutor { r -> Thread(r, "forkspace.disk").apply { isDaemon = true } }
        /** Most pages kept. */
        private const val MOST = 24
        private fun safe(s: String) = s.take(120).map { if (it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' || it == '-' || it == '_') it else '.' }.joinToString("")
    }

    private fun run(f: () -> Unit) { queue.execute { runCatching(f) } }

    /** Whole or not at all: an app killed halfway leaves the old file. */
    private fun write(f: File, s: String) {
        f.parentFile?.mkdirs()
        val tmp = File(f.path + ".tmp")
        java.io.FileOutputStream(tmp).use { o -> o.write(s.toByteArray()); o.fd.sync() }
        if (!tmp.renameTo(f)) tmp.delete()
    }

    // MARK: the outbox

    /** What an earlier launch couldn't send: the commands, and the ones already handed back with why. */
    fun loadOutbox(done: (List<OutItem>, List<Pair<OutItem, String?>>) -> Unit) = run {
        val o = runCatching { plain(Wire.parseToJsonElement(outbox.readText())) as? Map<*, *> }.getOrNull()
        fun list(k: String) = (o?.get(k) as? List<*>).orEmpty().mapNotNull { it as? Map<*, *> }
        val items = list("items").mapNotNull { OutItem.read(it) }
        val unsent = list("unsent").mapNotNull { m -> OutItem.read(m)?.let { it to m["error"] as? String } }
        post { done(items, unsent) }
    }

    fun saveOutbox(items: List<OutItem>, unsent: List<Pair<OutItem, String?>>) {
        val o = mapOf("items" to items.map { it.dict }, "unsent" to unsent.map { (i, e) -> i.dict + ("error" to e) })
        run { write(outbox, json(o).toString()) }
    }

    // MARK: what it last showed

    @Serializable private class Kept(val at: Long, val v: JsonElement)

    private fun <T> read(f: File, s: KSerializer<T>): Pair<T, Long>? = runCatching {
        val k = Wire.decodeFromString(Kept.serializer(), f.readText())
        Wire.decodeFromJsonElement(s, k.v) to k.at
    }.getOrNull()
    private fun <T> keep(f: File, s: KSerializer<T>, v: T, at: Long) = write(f, Wire.encodeToString(Kept.serializer(), Kept(at, Wire.encodeToJsonElement(s, v))))

    fun loadSnapshot(done: (Snapshot, Long) -> Unit) = run { read(home, Snapshot.serializer())?.let { (s, at) -> post { done(s, at) } } }
    fun saveSnapshot(s: Snapshot, at: Long) = run { keep(home, Snapshot.serializer(), s, at) }

    private fun file(agent: String, branch: String?) = File(pages, "${safe(agent)}~${safe(branch ?: "")}.json")

    fun loadPage(agent: String, branch: String?, done: (Detail, Long) -> Unit) = run { read(file(agent, branch), Detail.serializer())?.let { (d, at) -> post { done(d, at) } } }
    fun savePage(d: Detail, branch: String?, at: Long) = run {
        keep(file(d.agent.id, branch), Detail.serializer(), d, at)
        val all = pages.listFiles().orEmpty()
        if (all.size > MOST) all.map { it to it.lastModified() }.sortedByDescending { it.second }.drop(MOST).forEach { it.first.delete() }
    }
    /** An agent deleted on the Mac leaves this phone too. */
    fun dropPages(agents: List<String>) {
        if (agents.isEmpty()) return
        run { pages.listFiles().orEmpty().filter { f -> agents.any { f.name.startsWith("${safe(it)}~") } }.forEach { it.delete() } }
    }
    /** Show code went off: pages from before can hold code. */
    fun dropPages() = run { pages.deleteRecursively() }
    /** Unpaired: nothing of this Mac stays. */
    fun dropAll() = run { dir.deleteRecursively() }
}
