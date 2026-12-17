package com.nikhils4.forkspace

import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random

// The phone's side of the link, the same as the iPhone's Link.swift. Your Mac stays the only writer:
// this app sends intents ("reply to this agent", "allow that") and shows what the Mac reports back.

/** A pairing code from the Mac (forkspace://pair?...). */
class PairOffer(val relay: String, val room: String, val macKey: String, val secret: String, val macName: String, val fromLink: Boolean = false) {
    /** Where the link would send this phone, shown before you agree to pair. */
    val relayHost: String get() = runCatching { Uri.parse(relay).host }.getOrNull()?.takeIf { it.isNotBlank() } ?: relay.take(60)
    companion object {
        /** `fromLink`: opened by a link from outside the app, which anyone can make. It pairs only after you agree. */
        fun parse(s: String, fromLink: Boolean = false): PairOffer? {
            val u = runCatching { Uri.parse(s.trim()) }.getOrNull() ?: return null
            if (u.scheme != "forkspace" || u.host != "pair") return null
            fun v(k: String) = u.getQueryParameter(k)
            val r = v("r") ?: return null
            if (v("v") != "1" || !(r.startsWith("wss://") || r.startsWith("ws://"))) return null
            val room = v("room")?.takeIf { Regex("^[A-Za-z0-9_-]{16,64}$").matches(it) } ?: return null
            return PairOffer(r, room, v("k") ?: return null, v("p") ?: return null, (v("n") ?: "Mac").trim().take(40).ifBlank { "Mac" }, fromLink)
        }
    }
}

/** The Mac's answer to one command. */
class Reply(val ok: Boolean, val note: String?, val error: String?, val data: JsonElement?, val raw: JsonElement? = null) {
    fun <T> decode(s: KSerializer<T>): T? =
        data?.let { runCatching { Wire.decodeFromJsonElement(s, it) }.getOrNull() } ?: raw?.let { runCatching { Wire.decodeFromJsonElement(s, it) }.getOrNull() }
    fun str(key: String): String? = (data as? JsonObject)?.get(key)?.let { (it as? JsonPrimitive)?.contentOrNull }
    fun int(key: String): Int? = (data as? JsonObject)?.get(key)?.let { (it as? JsonPrimitive)?.intOrNull }
}

/** A banner for something that happened while you were elsewhere in the app. */
data class Alert(val kind: String, val title: String, val body: String, val agent: String, val id: String = UUID.randomUUID().toString())

class LinkError(message: String) : Exception(message)

/** Turns plain Kotlin values into JSON for the wire. */
fun json(v: Any?): JsonElement = when (v) {
    null -> JsonNull
    is JsonElement -> v
    is String -> JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    is Boolean -> JsonPrimitive(v)
    is Map<*, *> -> JsonObject(v.entries.associate { (k, x) -> k.toString() to json(x) })
    is List<*> -> JsonArray(v.map { json(it) })
    else -> JsonPrimitive(v.toString())
}

object Prefs {
    private var p: android.content.SharedPreferences? = null
    fun init(ctx: Context) { p = ctx.getSharedPreferences("prefs", Context.MODE_PRIVATE) }
    var notifyNeeds: Boolean
        get() = p?.getBoolean("notifyNeeds", true) ?: true
        set(v) { p?.edit()?.putBoolean("notifyNeeds", v)?.apply() }
    var notifyDone: Boolean
        get() = p?.getBoolean("notifyDone", true) ?: true
        set(v) { p?.edit()?.putBoolean("notifyDone", v)?.apply() }
    var lockOn: Boolean
        get() = p?.getBoolean("lockOn", false) ?: false
        set(v) { p?.edit()?.putBoolean("lockOn", v)?.apply() }
    fun bool(k: String, d: Boolean) = p?.getBoolean(k, d) ?: d
    fun setBool(k: String, v: Boolean) { p?.edit()?.putBoolean(k, v)?.apply() }
    fun string(k: String): String? = p?.getString(k, null)
    fun setString(k: String, v: String?) { p?.edit()?.putString(k, v)?.apply() }
}

class Link(private val ctx: Context, first: Pairing? = null) {
    enum class Status { offline, connecting, macAway, online }

    var pairing by mutableStateOf<Pairing?>(null); private set
    /** Where Google delivers this phone's notifications. The Mac gets it with hello. */
    var pushToken: String? = Prefs.string("fcm")
        set(v) {
            if (v == field) return
            field = v; Prefs.setString("fcm", v)
            main.post { if (status == Status.online) hello() }
        }
    var status by mutableStateOf(Status.offline); private set
    /** What the Mac calls itself (its computer name). */
    var macOwnName by mutableStateOf(""); private set
    /** The name shown for this Mac: yours if you gave it one on this phone. */
    val macName: String get() = pairing?.nick ?: macOwnName
    var showCode by mutableStateOf(true); private set
    /** The Mac lets this phone run commands (null: an older Mac that can't). */
    var allowRun by mutableStateOf<Boolean?>(null); private set
    /** Tasks the Mac runs by itself. null: the Mac is too old for them. */
    var repeats by mutableStateOf<List<RepeatTask>?>(null)
    var projects by mutableStateOf<List<Project>>(emptyList()); private set
    var agents by mutableStateOf<List<Agent>>(emptyList()); private set
    var history by mutableStateOf<List<Agent>>(emptyList()); private set
    var detail by mutableStateOf<Detail?>(null); private set
    var activity by mutableStateOf<List<Activity>>(emptyList()); private set
    /** True once the first snapshot arrived, so lists can tell "empty" from "loading". */
    var loaded by mutableStateOf(false); private set
    /** What the Mac speaks: 1 is Forkspace 0.123, which knows only the basics. */
    var proto by mutableIntStateOf(2); private set
    /** The Mac's answer is late: say so instead of an empty screen. */
    var slow by mutableStateOf(false); private set
    var toast by mutableStateOf<String?>(null)
    /** The toast is a problem: it shows longer, marked, with a buzz. */
    var toastError by mutableStateOf(false)
    var alert by mutableStateOf<Alert?>(null)
    /** An agent to open (from a link or a notification). */
    var openAgent by mutableStateOf<String?>(null)
    /** Set while a demo with sample agents is running (no Mac needed). */
    var demo by mutableStateOf(false); private set

    private val main = Handler(Looper.getMainLooper())
    private val http = OkHttpClient.Builder().pingInterval(25, TimeUnit.SECONDS).build()
    private var task: WebSocket? = null
    /** Read on the socket's thread too, where messages are opened. */
    @Volatile private var keys: Crypto.Keys? = null
    var watching by mutableStateOf<String?>(null); private set
    /** The open agent was deleted on the Mac: its page says so instead of spinning. */
    var lost by mutableStateOf<String?>(null); private set
    private class Out(val id: String, val body: Map<String, Any?>, val done: (Reply) -> Unit)
    /** Commands not yet confirmed by the Mac. Sent again after a reconnect; the Mac runs each id once. */
    private val outbox = mutableStateListOf<Out>()
    /** Things you did that haven't reached the Mac yet (they go when it's back). */
    val waiting: Int get() = outbox.count { (it.body["op"] as? String ?: "") !in listOf("hello", "watch", "unwatch", "peek", "diff", "models", "explain", "shot") }
    /** Requests from a project's app open on this phone: sent at most 6 at a time, never sent again. */
    private val webOpen = HashMap<String, WebWaiting>()
    private val webLine = ArrayDeque<Triple<String, Map<String, Any?>, (WebAnswer?, String?) -> Unit>>()
    private var retry = 0
    private var wantOnline = false
    /** Said once that the Mac doesn't know this phone, not on every reconnect. */
    private var toldUnknown = false

    /** This link was unpaired or removed: the list of Macs drops it. */
    var onGone: (() -> Unit)? = null
    /** This link just paired: the list of Macs adds it. */
    var onPaired: (() -> Unit)? = null
    val room: String? get() = pairing?.room

    init {
        pairing = first
        macOwnName = first?.macName ?: ""
    }

    /** Your own name for this Mac, kept on this phone. Empty, or the Mac's own name, goes back to the Mac's name. */
    fun nickname(name: String) {
        val p = pairing ?: return
        if (demo) return
        // 40 whole characters, like the iPhone: an emoji or flag at the end isn't split.
        val whole = name.trim()
        val cut = java.text.BreakIterator.getCharacterInstance().apply { setText(whole) }
        var end = 0
        for (i in 0 until 40) end = cut.next().takeIf { it != java.text.BreakIterator.DONE } ?: break
        val n = whole.substring(0, end).trim()
        val np = p.copy(nick = n.takeIf { it.isNotEmpty() && it != macOwnName })
        if (np == p) return
        if (Vault.save(ctx, np)) pairing = np else { toastError = true; toast = "This phone couldn't save that name." }
    }

    val paired: Boolean get() = pairing != null || demo
    val needsCount: Int get() = agents.count { it.state == "needs" }

    fun project(id: String) = projects.firstOrNull { it.id == id }
    fun agent(id: String) = agents.firstOrNull { it.id == id } ?: history.firstOrNull { it.id == id }

    private fun ui(f: () -> Unit) { if (Looper.myLooper() == Looper.getMainLooper()) f() else main.post(f) }

    /** The phone's name, as the Mac lists it. */
    val phoneName: String
        get() = Settings.Global.getString(ctx.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() } ?: "${Build.MANUFACTURER} ${Build.MODEL}".trim()

    // MARK: pairing

    suspend fun pair(offer: PairOffer, phoneName: String) {
        val sk = Crypto.newPrivateKey()
        val p = Pairing(offer.relay, offer.room, offer.macKey, offer.macName, B64.enc(sk))
        val s = Crypto.shared(p.phoneKey, p.macKey)
        val pairKey = Crypto.derive(s, B64.dec(offer.secret) ?: ByteArray(0), "forkspace pair v1")
        val keys = Crypto.linkKeys(p)
        val (sn, sc) = Crypto.seal(pairKey, json(mapOf("name" to phoneName)).toString().toByteArray())
        val env = json(mapOf("v" to 1, "pair" to B64.enc(Crypto.publicOf(sk)), "n" to sn, "c" to sc)).toString()

        val inbox = Channel<String?>(Channel.UNLIMITED)
        val ws = http.newWebSocket(Request.Builder().url(relayHttp("${offer.relay}/phone?room=${offer.room}")).build(), object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) { inbox.trySend(text) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { inbox.trySend(null) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { inbox.trySend(null) }
        })
        try {
            // A relay that never answers would wait forever: give up after 20 seconds, or on Cancel.
            val done = withTimeoutOrNull(20_000) {
                var sent = false
                while (true) {
                    val text = inbox.receive() ?: throw LinkError("Couldn't reach the relay. Check your connection and try again.")
                    val obj = runCatching { Wire.parseToJsonElement(text) as JsonObject }.getOrNull() ?: continue
                    if (obj.s("t") == "mac") {
                        if (obj.b("on") != true) throw LinkError("Your Mac isn't connected to the relay. Check Settings → Phone on the Mac.")
                        if (!sent) { ws.send(env); sent = true }
                        continue
                    }
                    obj.s("err")?.let { throw LinkError(if (it == "pair-expired") "That code expired. Show a new one on your Mac." else "Pairing failed. Show a new code on your Mac.") }
                    val n = obj.s("n"); val c = obj.s("c")
                    if (n != null && c != null) {
                        val body = runCatching { Wire.parseToJsonElement(Crypto.open(keys.inn, n, c).decodeToString()) as JsonObject }.getOrNull() ?: continue
                        if (body.s("op") == "paired") {
                            var fin = p
                            body.s("mac")?.let { fin = fin.copy(macName = it) }
                            return@withTimeoutOrNull fin
                        }
                    }
                }
                @Suppress("UNREACHABLE_CODE") null
            } ?: throw LinkError("Your Mac didn't answer. Is Forkspace running?")
            ui {
                if (!Vault.save(ctx, done)) toast = "Paired, but this phone couldn't save it. You'll need to pair again next time."
                pairing = done
                macOwnName = done.macName
                demo = false
                connect()
                onPaired?.invoke()
            }
        } finally {
            ws.close(1000, null)
        }
    }

    /** Returns false when the Mac couldn't be told (offline): it still lists this phone until removed there. */
    companion object {
        /** The app is locked: nothing is sent from it, whatever is still on screen. */
        var locked = false
    }

    fun unpair(): Boolean {
        val told = status == Status.online || pairing == null || demo
        if (pairing != null) send(mapOf("op" to "bye")) {}
        val t = task
        main.postDelayed({ t?.close(1000, null) }, 600)
        task = null
        pairing?.let { Vault.remove(ctx, it.room) }
        pairing = null
        demo = false
        // What this phone kept to open faster: screenshots, and pages of your apps.
        shotDir.deleteRecursively()
        android.webkit.WebStorage.getInstance().deleteAllData()
        android.webkit.CookieManager.getInstance().removeAllCookies(null)
        reset()
        onGone?.invoke()
        return told
    }

    fun startDemo() {
        demo = true
        status = Status.online
        apply(Demo.snapshot())
        activity = Demo.activity()
    }

    private fun reset() {
        status = Status.offline
        projects = emptyList()
        agents = emptyList()
        history = emptyList()
        activity = emptyList()
        detail = null
        outbox.clear()
        dropWeb("Lost your Mac.")
        keys = null
        loaded = false
        toldUnknown = false
    }

    // MARK: connection

    private fun relayHttp(u: String) = u.replaceFirst("wss://", "https://").replaceFirst("ws://", "http://")

    fun connect() {
        wantOnline = true
        val p = pairing
        if (demo || p == null || task != null) return
        keys = runCatching { Crypto.linkKeys(p) }.getOrNull()
        status = Status.connecting
        lateinit var t: WebSocket
        t = http.newWebSocket(Request.Builder().url(relayHttp("${p.relay}/phone?room=${p.room}")).build(), object : WebSocketListener() {
            // A chat page can be a few hundred KB, three times a second while an agent works:
            // open and read it here, on the socket's thread, and hand the screen only the result.
            override fun onMessage(webSocket: WebSocket, text: String) {
                val m = unseal(text, keys) ?: return
                ui { if (task === webSocket) handle(m) }
            }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { ui { dropped(webSocket) } }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { ui { dropped(webSocket) } }
        })
        task = t
    }

    /** Leaving the app: close the socket. The Mac keeps working; notifications cover the gap. */
    fun disconnect() {
        wantOnline = false
        task?.close(1001, null)
        task = null
        if (!demo) status = Status.offline
    }

    private fun dropped(t: WebSocket) {
        if (task !== t) return
        task = null
        status = Status.offline
        dropWeb("Lost the link to your Mac. Tap Reload.")
        if (!wantOnline) return
        val wait = min(30.0, 2.0.pow(retry)) * Random.nextDouble(0.7, 1.3)
        retry += 1
        main.postDelayed({ if (wantOnline && task == null) connect() }, (wait * 1000).toLong())
    }

    /** A message from the Mac, opened and read off the main thread. */
    private class Opened(
        val envelope: JsonObject,
        val body: JsonObject? = null,
        val detail: Detail? = null,
        val order: List<String>? = null,
        val rows: List<Agent>? = null,
        val projects: List<Project>? = null,
        val repeats: List<RepeatTask>? = null,
    )

    private fun unseal(raw: String, k: Crypto.Keys?): Opened? {
        val obj = runCatching { Wire.parseToJsonElement(raw) as JsonObject }.getOrNull() ?: return null
        val n = obj.s("n"); val c = obj.s("c")
        if (k == null || n == null || c == null) return Opened(obj)
        val body = runCatching { Wire.parseToJsonElement(Crypto.open(k.inn, n, c).decodeToString()) as JsonObject }.getOrNull() ?: return Opened(obj)
        return when (body.s("op")) {
            "detail", "detailPatch" -> Opened(
                obj, body,
                detail = Detail.parse(body["data"]?.takeIf { it !is JsonNull } ?: body),
                order = (body["order"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
            )
            "agents" -> Opened(
                obj, body,
                rows = body["agents"]?.let { runCatching { Wire.decodeFromJsonElement(LossyAgents, it) }.getOrNull() } ?: emptyList(),
                projects = body["projects"]?.takeIf { it !is JsonNull }?.let { p -> runCatching { Wire.decodeFromJsonElement(LossyProjects, p) }.getOrNull() },
                repeats = body["repeats"]?.takeIf { it !is JsonNull }?.let { p -> runCatching { Wire.decodeFromJsonElement(LossyRepeats, p) }.getOrNull() },
            )
            else -> Opened(obj, body)
        }
    }

    private fun handle(m: Opened) {
        val obj = m.envelope
        if (obj.s("t") == "mac") {
            if (obj.b("on") == true) { status = Status.online; retry = 0; hello() } else { status = Status.macAway; dropWeb("Your Mac went away. Tap Reload when it's back.") }
            return
        }
        obj.s("err")?.let { err ->
            // The relay can write this line itself, so it never unpairs the phone. Only the Mac's sealed "removed" does.
            if (err == "unknown-device" && !toldUnknown) {
                toldUnknown = true
                toastError = true
                toast = "Your Mac doesn't know this phone. If you removed it there, remove it here in Settings and pair again."
            }
            return
        }
        val body = m.body ?: return
        when (body.s("op")) {
            "ack" -> {
                val re = body.s("re") ?: return
                if (webOpen.containsKey(re)) return webAck(re, body)
                val i = outbox.indexOfFirst { it.id == re }
                if (i < 0) return
                val item = outbox.removeAt(i)
                item.done(Reply(body.b("ok") == true, body.s("note"), body.s("error"), body["data"]?.takeIf { it !is JsonNull }, body))
            }
            "agents" -> {
                val gone = (body["gone"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
                m.repeats?.let { repeats = it }
                m.projects?.let { if (it != projects) mergeProjects(it) }
                merge(m.rows ?: emptyList(), gone)
            }
            "detail" -> {
                val d = m.detail
                if (d != null && d.agent.id == watching) detail = d
            }
            "detailPatch" -> {
                // Only the steps that changed, and the order of all of them: the rest are the ones we hold.
                val d = m.detail ?: return
                val order = m.order ?: return
                if (d.agent.id != watching) return
                val have = (if (detail?.agent?.id == d.agent.id) detail?.steps.orEmpty() else emptyList()).associateBy { it.id }.toMutableMap()
                for (st in d.steps) have[st.id] = st
                val steps = order.mapNotNull { have[it] }
                if (steps.size != order.size) { watchNow(d.agent.id); return }
                detail = d.copy(steps = steps)
            }
            "alert" -> {
                val a = Alert(body.s("kind") ?: "done", body.s("title") ?: "", body.s("body") ?: "", body.s("agent") ?: "")
                if (a.agent != watching) alert = a
                if (a.kind == "needs") Haptics.warning(ctx)
            }
            "webPart" -> webPart(body)
            "reload" -> hello()
            "removed" -> {
                toast = "${macName.ifBlank { "Your Mac" }} removed this phone. Pair again."
                pairing?.let { Vault.remove(ctx, it.room) }
                pairing = null
                task?.close(1000, null)
                task = null
                reset()
                onGone?.invoke()
            }
        }
    }

    /** New rows from the Mac: update the lists and note what changed for the sidebar. */
    private fun merge(rows: List<Agent>, gone: List<String>) {
        val live = agents.associateBy { it.id }.toMutableMap()
        val old = history.associateBy { it.id }.toMutableMap()
        for (a in rows) {
            val before = live[a.id] ?: old[a.id]
            if (before?.stage != a.stage) note(a, before?.stage)
            seen(a, before?.stage)
            if (a.live) { live[a.id] = a; old.remove(a.id) } else { old[a.id] = a; live.remove(a.id) }
        }
        for (g in gone) {
            live.remove(g); old.remove(g)
            if (g == watching) lost = g
        }
        // Rows come three times a second while an agent works, mostly unchanged: setting the same
        // list again would redraw every list on screen.
        val a = live.values.sortedWith(order)
        val h = old.values.sortedByDescending { it.at }
        if (a != agents) agents = a
        if (h != history) history = h
    }

    /** Finished while you weren't on it: Ready until you open it. Working again, or done: not. */
    private fun seen(a: Agent, was: String?) {
        if (a.quiet == true) return
        if (a.stage == "ready" && (was == "working" || was == "needs") && watching != a.id) Seen.mark(a.id)
        else if (a.stage != "ready") Seen.clear(a.id)
    }

    private fun note(a: Agent, was: String?) {
        if (a.quiet == true) return
        val text = when (a.stage) {
            "needs" -> if (a.ask?.question == true) "Has a question" else "Needs your OK"
            "working" -> if (was == null) "Started" else "Working"
            "failed" -> "Stopped with an error"
            "ready" -> "Finished"
            "done" -> if (a.discarded == true) "Discarded" else if (a.kept != null) "Kept" else "Marked done"
            else -> a.stage
        }
        activity = (listOf(Activity(a.id, a.title, a.project, a.stage, text, System.currentTimeMillis())) + activity).take(80)
    }

    /** An older Mac sends projects with only a name: keep what we knew. */
    private fun mergeProjects(p: List<Project>) {
        projects = p.map { n ->
            val old = projects.firstOrNull { it.id == n.id }
            if (n.permissionMode != null || old == null) n else old.copy(name = n.name)
        }
    }

    private fun apply(s: Snapshot) {
        proto = s.proto
        macOwnName = s.mac
        showCode = s.showCode ?: true
        allowRun = s.allowRun
        projects = s.projects
        repeats = s.repeats
        val before = agents.associate { it.id to it.stage }
        for (a in s.agents) seen(a, before[a.id])
        agents = s.agents.sortedWith(order)
        history = (s.history ?: emptyList()).sortedByDescending { it.at }
        loaded = true
        slow = false
        if (activity.isEmpty()) {
            // Seed the sidebar with what's happening now.
            activity = agents.take(12).map { Activity(it.id, it.title, it.project, it.stage, it.last, it.atMs) }
        }
        val p = pairing
        if (!demo && p != null && p.macName != s.mac) {
            val np = p.copy(macName = s.mac)
            pairing = np
            Vault.save(ctx, np)
        }
    }

    private fun hello() {
        outbox.removeAll { (it.body["op"] as? String) in listOf("hello", "watch", "unwatch") }
        val h = mutableMapOf<String, Any?>("op" to "hello", "name" to phoneName, "notify" to mapOf("needs" to Prefs.notifyNeeds, "done" to Prefs.notifyDone))
        pushToken?.let { h["fcm"] = it }
        slow = false
        send(h) { r -> r.decode(Snapshot.serializer())?.let { apply(it) } ?: run { toast = "Your Mac's answer couldn't be read. Update Forkspace on the Mac." } }
        main.postDelayed({ if (!loaded && status == Status.online) slow = true }, 8000)
        watching?.let { watchNow(it) }
        // Anything still unconfirmed from before goes again, with the same id.
        for (item in outbox.toList()) if ((item.body["op"] as? String) !in listOf("hello", "watch")) transmit(item.id, item.body)
    }

    /** Pull to refresh: ask again when online, or try to reach the Mac now instead of waiting out the backoff. */
    fun refreshPrefs() { if (status == Status.online) hello() else retryNow() }
    fun retryNow() {
        if (demo || pairing == null) return
        retry = 0
        if (task == null) connect()
    }

    private fun transmit(id: String, body: Map<String, Any?>) {
        val k = keys ?: return
        val p = pairing ?: return
        val t = task ?: return
        if (status != Status.online) return
        val b = body + mapOf("id" to id, "at" to System.currentTimeMillis())
        val (n, c) = runCatching { Crypto.seal(k.out, json(b).toString().toByteArray()) }.getOrNull() ?: return
        t.send(json(mapOf("v" to 1, "dev" to p.deviceId, "n" to n, "c" to c)).toString())
    }

    private fun send(body: Map<String, Any?>, done: (Reply) -> Unit) {
        val id = UUID.randomUUID().toString().uppercase()
        outbox.add(Out(id, body, done))
        transmit(id, body)
    }

    /** A command that reports back in a toast. */
    fun act(body: Map<String, Any?>, quiet: Boolean = false, then: ((Reply) -> Unit)? = null) {
        if (locked) return
        Haptics.tap(ctx)
        if (demo) {
            val r = Demo.act(body, this)
            if (!quiet || !r.ok) { toastError = !r.ok; toast = r.note ?: r.error }
            then?.invoke(r)
            return
        }
        if (status != Status.online) toast = "Sends when your Mac is back."
        send(body) { r ->
            if (!r.ok) Haptics.error(ctx)
            if (!quiet || !r.ok) { toastError = !r.ok; toast = if (r.ok) (r.note ?: "Done.") else (r.error ?: "That didn't work.") }
            then?.invoke(r)
        }
    }

    /** A question for the Mac; the answer comes back to `then`. */
    fun ask(body: Map<String, Any?>, then: (Reply) -> Unit) {
        if (locked) return
        if (demo) { then(Demo.act(body, this)); return }
        send(body, then)
    }

    // MARK: what you can do

    fun watch(agent: String?) {
        if (agent == watching) return
        watching = agent
        lost = null
        onBranch = nextLine?.takeIf { it.first == agent }?.second
        nextLine = null
        more = 0
        detail = null
        agent?.let { Seen.clear(it); Push.clear(ctx, it) }
        if (demo) { agent?.let { detail = Demo.detail(it, this) }; return }
        if (agent != null) watchNow(agent) else send(mapOf("op" to "unwatch")) {}
    }

    /** The branch picked on this agent's page. Unset: the one that ran last, like the desktop's tab. */
    var onBranch by mutableStateOf<String?>(null); private set

    /** Show another line of the open agent. Messages then go to that line. */
    fun switchBranch(branch: String) {
        val agent = watching ?: return
        onBranch = branch
        if (demo) { detail = Demo.detail(agent, this); return }
        watchNow(agent)
    }

    /** The line to show when an agent's page opens next. */
    private var nextLine: Pair<String, String>? = null

    /** Open an agent on one of its lines: a pull request's own chat. No line: its main chat. */
    fun openLine(agent: String, branch: String?) {
        if (watching == agent) {
            val b = branch ?: detail?.branches?.firstOrNull()?.id ?: return
            if (b != (onBranch ?: detail?.branch)) switchBranch(b)
        } else nextLine = branch?.let { agent to it }
    }

    /** Earlier steps shown beyond the last 10 (tap "earlier steps" to see more). */
    var more by mutableIntStateOf(0); private set
    fun showEarlier() {
        val agent = watching ?: return
        if (demo) return
        val before = detail?.steps?.size ?: 0
        more += 10
        watchNow(agent) { d ->
            // A Mac before 0.132 ignores "more": say so instead of a button that does nothing.
            if (d.steps.size <= before && (d.earlier ?: 0) > 0) toast = "Update Forkspace on your Mac to see earlier steps here."
        }
    }

    private fun watchNow(agent: String, then: ((Detail) -> Unit)? = null) {
        val body = mutableMapOf<String, Any?>("op" to "watch", "agent" to agent, "more" to more, "delta" to true)
        onBranch?.let { body["branch"] = it }
        send(body) { r ->
            if (watching != agent) return@send
            val d = (r.data ?: r.raw)?.let { Detail.parse(it) }?.takeIf { r.ok }
            when {
                d != null -> { detail = d; then?.invoke(d) }
                r.ok -> toast = "Couldn't read this agent. Update Forkspace on your phone or your Mac."
                !r.ok && r.error?.contains("gone from your Mac") == true -> { lost = agent; detail = null }
                !r.ok -> toast = r.error
            }
        }
    }

    /** `failed` gets the words back when the Mac says no, so nothing typed is lost. */
    fun reply(agent: String, text: String, files: List<Attachment> = emptyList(), failed: (() -> Unit)? = null, sent: (() -> Unit)? = null) {
        act(mapOf("op" to "send", "agent" to agent, "text" to text, "attachments" to files.map { it.dict })) { r -> if (r.ok) sent?.invoke() else failed?.invoke() }
    }
    /** Keep something for when you're back at the Mac: it lands in Notes there, to review, and the
     *  Mac reminds you. A step on its own saves what it said; a quote saves that bit. */
    fun save(agent: String?, step: String? = null, text: String = "", quote: String? = null) {
        val b = mutableMapOf<String, Any?>("op" to "save", "text" to text)
        agent?.let { b["agent"] = it }; step?.let { b["step"] = it }; quote?.let { b["quote"] = it }
        act(b) { r -> if (r.ok) Haptics.success(ctx) }
    }
    /** Start a new line from an earlier step. The phone moves onto it. */
    fun branch(agent: String, from: String, text: String, redo: Boolean = false, files: List<Attachment> = emptyList(), then: ((Boolean) -> Unit)? = null) {
        act(mapOf("op" to "branch", "agent" to agent, "step" to from, "text" to text, "redo" to redo, "attachments" to files.map { it.dict })) { r ->
            then?.invoke(r.ok)
            r.str("branch")?.let { onBranch = it }
        }
    }
    /** Send a photo or file up to the Mac. It comes back as an attachment to put on a message. */
    fun attach(data: ByteArray, name: String, done: (Attachment?, String?) -> Unit) {
        if (demo) { done(Attachment(UUID.randomUUID().toString(), name, "image", data.size), null); return }
        send(mapOf("op" to "attach", "name" to name, "data" to android.util.Base64.encodeToString(data, android.util.Base64.NO_WRAP))) { r ->
            done(r.decode(Attachment.serializer()), if (r.ok) null else (r.error ?: "That didn't upload."))
        }
    }
    /** One screenshot from the watched agent's steps, phone-sized: its bytes, or why not. */
    fun shot(agent: String, id: String, done: (ByteArray?, String?) -> Unit) {
        if (demo) { done(Demo.shot(id), null); return }
        send(mapOf("op" to "shot", "agent" to agent, "shot" to id)) { r ->
            val bytes = r.str("data")?.let { runCatching { android.util.Base64.decode(it, android.util.Base64.DEFAULT) }.getOrNull() }
            done(bytes, if (bytes != null) null else (r.error ?: "Open it on your Mac."))
        }
    }
    /** Where screenshots are kept between launches. */
    val shotDir: java.io.File get() = java.io.File(ctx.cacheDir, "shots").apply { mkdirs() }
    /** Plain words on where an agent stands, what a change does, or what one file's change does. */
    fun explain(agent: String, scope: String, file: String? = null, step: String? = null, fresh: Boolean = false, done: (Explained?, String?) -> Unit) {
        if (demo) { done(Demo.explained(scope), null); return }
        val b = mutableMapOf<String, Any?>("op" to "explain", "agent" to agent, "scope" to scope, "fresh" to fresh)
        file?.let { b["file"] = it }; step?.let { b["step"] = it }
        send(b) { r -> done(r.decode(Explained.serializer()), if (r.ok) null else (r.error ?: "Couldn't explain it.")) }
    }
    fun teamTab(agent: String, on: Boolean) = act(mapOf("op" to "team", "agent" to agent, "action" to if (on) "on" else "off"))
    fun reviewer(agent: String, who: String) = act(mapOf("op" to "team", "agent" to agent, "action" to "reviewer", "reviewer" to who))
    fun macUpdate(check: Boolean, done: (MacUpdate?, String?) -> Unit) {
        if (demo) { done(MacUpdate(channel = "git", version = "0.132.0", releases = emptyList()), null); return }
        send(mapOf("op" to "update", "action" to if (check) "check" else "info")) { r -> done(r.decode(MacUpdate.serializer()), if (r.ok) null else r.error) }
    }
    fun applyMacUpdate() = act(mapOf("op" to "update", "action" to "apply"))
    fun challenge(agent: String, focus: String = "") = act(mapOf("op" to "challenge", "agent" to agent, "text" to focus))
    fun openPr(agent: String) = act(mapOf("op" to "askPr", "agent" to agent))
    fun stop(agent: String) = act(mapOf("op" to "stop", "agent" to agent))
    fun markDone(agent: String) = act(mapOf("op" to "done", "agent" to agent))
    fun reopen(agent: String) = act(mapOf("op" to "reopen", "agent" to agent))
    fun discard(agent: String) = act(mapOf("op" to "discard", "agent" to agent))
    /** Delete a finished task for good. It leaves this phone at once when the Mac says it's done. */
    fun forget(agent: String) = act(mapOf("op" to "forget", "agent" to agent)) { r -> if (r.ok) merge(emptyList(), listOf(agent)) }
    fun linkPr(agent: String, url: String?, then: ((Reply) -> Unit)? = null) {
        val b = mutableMapOf<String, Any?>("op" to "pr", "agent" to agent, "action" to if (url == null) "unlink" else "link")
        url?.let { b["url"] = it }
        act(b, then = then)
    }
    fun keep(agent: String, commit: Boolean, message: String) = act(mapOf("op" to "keep", "agent" to agent, "mode" to if (commit) "commit" else "folder", "text" to message))
    fun rename(agent: String, title: String) = act(mapOf("op" to "rename", "agent" to agent, "text" to title))
    /** Move it to Active or Idle, here and on the Mac. */
    fun shelve(agent: String, to: String) = act(mapOf("op" to "shelf", "agent" to agent, "to" to to))
    fun memo(agent: String, text: String) = act(mapOf("op" to "memo", "agent" to agent, "text" to text))
    fun unqueue(agent: String, id: String) = act(mapOf("op" to "unqueue", "agent" to agent, "item" to id))
    fun sendQueued(agent: String) = act(mapOf("op" to "sendQueued", "agent" to agent))
    fun team(agent: String, action: String, parallel: Boolean = false) = act(mapOf("op" to "team", "agent" to agent, "action" to action, "parallel" to parallel))
    fun pr(agent: String, action: String, quiet: Boolean = false, then: ((Reply) -> Unit)? = null) = act(mapOf("op" to "pr", "agent" to agent, "action" to action), quiet, then)

    /** Answer, retry, check or put away one pull request. */
    fun prDo(agent: String, pr: PrLine, action: String, text: String? = null, then: ((Reply) -> Unit)? = null) {
        val b = mutableMapOf<String, Any?>("op" to "pr", "agent" to agent, "action" to action, "url" to pr.url)
        text?.let { b["text"] = it }
        act(b, quiet = action == "hide", then = then)
    }

    /** Shows the change at once (a toggle or a ticked to-do doesn't snap back while the Mac answers,
     *  and two quick edits build on each other). A refusal asks the Mac for the real values. */
    /** Run a failed step again. With a model, the project uses that one from now on. */
    fun again(agent: String, step: String, model: String) = act(mapOf("op" to "again", "agent" to agent, "step" to step, "model" to model))
    fun updateProject(id: String, patch: Map<String, Any?>, todos: List<Todo>? = null) {
        projects = projects.map { p ->
            if (p.id != id) p else p.copy(
                permissionMode = patch["permissionMode"] as? String ?: p.permissionMode,
                model = patch["model"] as? String ?: p.model,
                effort = patch["effort"] as? String ?: p.effort,
                team = patch["team"] as? Boolean ?: p.team,
                autoFix = patch["autoFix"] as? Boolean ?: p.autoFix,
                todos = todos ?: p.todos,
            )
        }
        act(mapOf("op" to "project", "project" to id, "patch" to patch), quiet = true) { r -> if (!r.ok) refreshPrefs() }
    }

    fun saveTodos(project: String, list: List<Todo>) {
        val raw = list.map { t ->
            val o = mutableMapOf<String, Any?>("id" to t.id, "text" to t.text, "status" to t.status, "at" to (t.at ?: System.currentTimeMillis().toDouble()))
            if (t.status == "done") o["done"] = true
            t.priority?.takeIf { it > 0 }?.let { o["priority"] = it }
            o
        }
        updateProject(project, mapOf("todos" to raw), todos = list)
    }

    /** New to-dos at the top, unsorted, like the desktop's To-do button on a reply. */
    fun addTodos(project: String, texts: List<String>) {
        val now = System.currentTimeMillis().toDouble()
        val have = (project(project)?.todos ?: emptyList()).filter { it.status != "done" }.map { it.text }.toSet()
        val fresh = texts.filter { it !in have }.mapIndexed { i, t -> Todo(UUID.randomUUID().toString().lowercase().take(8), t, "todo", null, now - i) }
        if (fresh.isEmpty()) { toast = "Already in your to-dos."; return }
        saveTodos(project, fresh + (project(project)?.todos ?: emptyList()))
        toast = "Added ${fresh.size} to-do${if (fresh.size == 1) "" else "s"}."
    }

    fun answer(agent: String, step: String, requestId: String, decision: String, answers: Map<String, String>? = null, note: String = "") {
        val b = mutableMapOf<String, Any?>("op" to "answer", "agent" to agent, "step" to step, "requestId" to requestId, "decision" to decision, "text" to note)
        answers?.let { b["answers"] = it }
        act(b)
    }

    fun start(project: String, text: String, team: Boolean, files: List<Attachment> = emptyList(), failed: (() -> Unit)? = null, opened: (String) -> Unit) {
        act(mapOf("op" to "new", "project" to project, "text" to text, "team" to team, "attachments" to files.map { it.dict })) { r ->
            if (!r.ok) { failed?.invoke(); return@act }
            r.str("agent")?.let(opened)
        }
    }

    /** Ask about part of a step's answer. The answer comes back beside it, not in the thread. */
    fun askAside(step: String, quote: String, question: String, root: String?, failed: (() -> Unit)? = null, asked: (String?) -> Unit) {
        val b = mutableMapOf<String, Any?>("op" to "aside", "step" to step, "quote" to quote, "text" to question)
        root?.let { b["root"] = it }
        act(b, quiet = true) { r ->
            if (!r.ok) failed?.invoke()
            asked(r.str("id"))
        }
    }
    fun answerAside(step: String, id: String, requestId: String, decision: String) =
        act(mapOf("op" to "asideAnswer", "step" to step, "item" to id, "requestId" to requestId, "decision" to decision))
    fun dropAside(step: String, id: String) = act(mapOf("op" to "dropAside", "step" to step, "item" to id))

    /** Run a command in the agent's own terminal on the Mac (the desktop's Run button).
     *  `started` gets the terminal and how many commands had finished there before this one. */
    fun run(agent: String, cmd: String, started: (String?, Int) -> Unit) {
        act(mapOf("op" to "run", "agent" to agent, "cmd" to cmd), quiet = true) { r -> started(if (r.ok) r.str("term") else null, r.int("base") ?: 0) }
    }
    /** What that terminal shows now. */
    fun peek(term: String, then: (RunPeek?) -> Unit) = ask(mapOf("op" to "peek", "term" to term)) { r -> then(if (r.ok) r.decode(RunPeek.serializer()) else null) }
    fun interrupt(term: String) = act(mapOf("op" to "interrupt", "term" to term))

    fun diff(agent: String, step: String?, then: (Result<String>) -> Unit) {
        val b = mutableMapOf<String, Any?>("op" to "diff", "agent" to agent)
        step?.let { b["step"] = it }
        ask(b) { r -> if (r.ok && r.data is JsonObject) then(Result.success(r.str("diff") ?: "")) else then(Result.failure(LinkError(r.error ?: "Couldn't load the changes."))) }
    }

    /** outOf: only the models worth switching to when that one has run out. */
    fun models(outOf: String? = null, then: (List<ModelChoice>) -> Unit) =
        ask(if (outOf != null) mapOf("op" to "models", "outOf" to outOf) else mapOf("op" to "models")) { r -> then(r.decode(kotlinx.serialization.builtins.ListSerializer(ModelChoice.serializer())) ?: emptyList()) }

    // MARK: your app on this phone

    /** One request from the app's page, sent to the Mac, which fetches it from the project's app
     *  address there. `done` runs once on the main thread, with an answer or with why not. Any thread. */
    fun web(project: String, method: String, path: String, headers: Map<String, String>, body: ByteArray?, done: (WebAnswer?, String?) -> Unit): String {
        val id = UUID.randomUUID().toString().uppercase()
        // Bigger wouldn't fit through the relay, and the whole link would drop.
        if (body != null && body.size > 1024 * 1024) {
            ui { done(null, "That upload is too big to send from your phone (1 MB at most).") }
            return id
        }
        val b = mutableMapOf<String, Any?>("op" to "web", "project" to project, "method" to method, "path" to path, "headers" to headers)
        if (body != null && body.isNotEmpty()) b["body"] = java.util.Base64.getEncoder().encodeToString(body)
        ui {
            webLine.addLast(Triple(id, b, done))
            webNext()
        }
        return id
    }

    /** The page doesn't want it any more: its answer is dropped, and done isn't called. Any thread. */
    fun cancelWeb(id: String) = ui {
        webLine.removeAll { it.first == id }
        if (webOpen.remove(id) != null) {
            // Tell the Mac, so it stops fetching it. An older Mac doesn't know this and says so; that's ignored.
            transmit(UUID.randomUUID().toString().uppercase(), mapOf("op" to "webCancel", "re" to id))
            webNext()
        }
    }

    private fun webNext() {
        while (webOpen.size < 6 && webLine.isNotEmpty()) {
            val (id, body, done) = webLine.removeFirst()
            if (status != Status.online) { done(null, "Your Mac isn't reachable right now."); continue }
            webOpen[id] = WebWaiting(done)
            transmit(id, body)
            webQuiet(id)
        }
    }

    /** Gives up on a request once nothing has come for it in 90 seconds (a big answer keeps coming in parts). */
    private fun webQuiet(id: String, after: Long = 90_000) {
        main.postDelayed({
            val w = webOpen[id] ?: return@postDelayed
            val idle = System.currentTimeMillis() - w.heard
            if (idle < 89_000) return@postDelayed webQuiet(id, 90_000 - idle)
            webOpen.remove(id)
            transmit(UUID.randomUUID().toString().uppercase(), mapOf("op" to "webCancel", "re" to id))
            w.done(null, "Your Mac took too long to answer.")
            webNext()
        }, after)
    }

    private fun webAck(re: String, o: JsonObject) {
        val w = webOpen[re] ?: return
        val d = o["data"] as? JsonObject
        if (o.b("ok") != true || d == null) {
            webOpen.remove(re)
            w.done(null, o.s("error") ?: "Your Mac couldn't open that.")
            webNext()
            return
        }
        w.status = (d["status"] as? JsonPrimitive)?.intOrNull ?: 502
        w.headers = (d["headers"] as? JsonObject)?.mapNotNull { (k, v) -> (v as? JsonPrimitive)?.contentOrNull?.let { k to it } }?.toMap() ?: emptyMap()
        w.parts = arrayOfNulls(maxOf(1, (d["parts"] as? JsonPrimitive)?.intOrNull ?: 1))
        w.parts[0] = java.util.Base64.getDecoder().decode(d.s("body") ?: "")
        w.heard = System.currentTimeMillis()
        webFinish(re)
    }

    private fun webPart(o: JsonObject) {
        val re = o.s("re") ?: return
        val w = webOpen[re] ?: return
        val i = (o["i"] as? JsonPrimitive)?.intOrNull ?: return
        if (i !in w.parts.indices) return
        w.parts[i] = java.util.Base64.getDecoder().decode(o.s("body") ?: "")
        w.heard = System.currentTimeMillis()
        webFinish(re)
    }

    private fun webFinish(id: String) {
        val w = webOpen[id] ?: return
        if (w.parts.isEmpty() || w.parts.any { it == null }) return
        webOpen.remove(id)
        val out = java.io.ByteArrayOutputStream(w.parts.sumOf { it!!.size })
        for (p in w.parts) out.write(p!!)
        w.done(WebAnswer(w.status, w.headers, out.toByteArray()), null)
        webNext()
    }

    private fun dropWeb(why: String) {
        val open = webOpen.values.toList()
        val line = webLine.toList()
        webOpen.clear()
        webLine.clear()
        for (w in open) w.done(null, why)
        for (l in line) l.third(null, why)
    }

    // Demo plumbing.
    fun demoSet(rows: List<Agent>, detail: Detail?) {
        merge(rows, emptyList())
        if (detail != null) this.detail = detail
    }
    fun demoProjects(p: List<Project>) { projects = p }
}

/** What the app on the Mac answered to one request. */
class WebAnswer(val status: Int, val headers: Map<String, String>, val body: ByteArray)

/** An answer on its way: the first part comes with the status, the rest one by one. */
private class WebWaiting(val done: (WebAnswer?, String?) -> Unit) {
    var status = 0
    var headers: Map<String, String> = emptyMap()
    var parts: Array<ByteArray?> = emptyArray()
    var heard = System.currentTimeMillis()
}

private fun JsonObject.s(k: String): String? = (this[k] as? JsonPrimitive)?.contentOrNull
private fun JsonObject.b(k: String): Boolean? = (this[k] as? JsonPrimitive)?.booleanOrNull

/** What needs you, then what's running, then the rest: the phone can't scroll to find what runs. */
val order = Comparator<Agent> { a, b ->
    val rank = mapOf("needs" to 0, "working" to 1, "failed" to 2, "ready" to 3, "idle" to 4)
    val ra = rank[a.state] ?: 5
    val rb = rank[b.state] ?: 5
    if (ra != rb) ra.compareTo(rb) else b.at.compareTo(a.at)
}
