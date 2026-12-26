package com.nikhils4.forkspace

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.serialization.Serializable

/** What the Mac seals into a push. Only this phone has the key to open it. */
@Serializable
data class SealedNote(val title: String, val body: String, val agent: String, val kind: String, val mac: String? = null, val room: String? = null)

/**
 * Notifications, like the iPhone's Push: the phone hands the Mac a Firebase token. When the app is
 * closed the Mac seals the alert, the relay passes the blob to Google, and this phone opens it and
 * shows the real text. Google and the relay only see that something happened.
 */
object Push {
    /** Built with Firebase ids (android/firebase.properties). Without them there is no push. */
    val available get() = BuildConfig.FIREBASE_APPID.isNotEmpty()

    fun allowed(ctx: Context) = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /** Set by the activity: asks Android for permission, then registers. */
    var ask: (() -> Unit)? = null

    /** Start Firebase and fetch this phone's token, once paired and allowed. */
    fun register(ctx: Context) {
        if (!available || !allowed(ctx)) return
        val app = ctx.applicationContext
        if (FirebaseApp.getApps(app).isEmpty()) {
            FirebaseApp.initializeApp(app, FirebaseOptions.Builder()
                .setApplicationId(BuildConfig.FIREBASE_APPID).setApiKey(BuildConfig.FIREBASE_APIKEY)
                .setProjectId(BuildConfig.FIREBASE_PROJECTID).setGcmSenderId(BuildConfig.FIREBASE_SENDERID).build())
        }
        channels(app)
        runCatching {
            FirebaseMessaging.getInstance().isAutoInitEnabled = true
            FirebaseMessaging.getInstance().token
                .addOnSuccessListener { tok -> (app as? ForkspaceApp)?.macs?.setPushToken(tok) }
                .addOnFailureListener { android.util.Log.w("Forkspace", "no push token", it) }
        }.onFailure { android.util.Log.w("Forkspace", "push didn't start", it) }
    }

    private fun channels(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(NotificationChannel("needs", "Needs you", NotificationManager.IMPORTANCE_HIGH))
        nm.createNotificationChannel(NotificationChannel("agent", "Done or failed", NotificationManager.IMPORTANCE_DEFAULT))
    }

    /** The sealed blob arrives as "nonce.ciphertext", opened with the Mac-to-phone key. Each paired Mac's key is tried. */
    fun open(ctx: Context, blob: String): SealedNote? {
        val parts = blob.split(".", limit = 2)
        if (parts.size != 2) return null
        for (p in Vault.loadAll(ctx)) {
            val note = runCatching {
                val d = Crypto.open(Crypto.linkKeys(p).inn, parts[0], parts[1])
                Vault.json.decodeFromString(SealedNote.serializer(), d.decodeToString())
            }.getOrNull() ?: continue
            return note.copy(mac = p.shownName, room = p.room)
        }
        return null
    }

    fun show(ctx: Context, note: SealedNote) {
        if (!allowed(ctx)) return.also { if (BuildConfig.DEBUG) android.util.Log.i("Forkspace", "notify not allowed") }
        // App open and linked: the in-app banner covers it, like the iPhone.
        val app = ctx.applicationContext as? ForkspaceApp
        val front = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
        val from = app?.macs?.links?.firstOrNull { it.room == note.room } ?: app?.link
        if (front && from?.status == Link.Status.online) return
        if (BuildConfig.DEBUG) android.util.Log.i("Forkspace", "notify ${note.kind} ${note.agent}")
        channels(ctx)
        val mac = note.room?.let { "&mac=${Uri.encode(it)}" } ?: ""
        val open = Intent(Intent.ACTION_VIEW, Uri.parse("forkspace://agent?id=${Uri.encode(note.agent)}$mac"), ctx, MainActivity::class.java)
        val tap = PendingIntent.getActivity(ctx, note.agent.hashCode(), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(ctx, if (note.kind == "needs") "needs" else "agent")
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(note.title)
            .setContentText(note.body)
            // Paired with more than one Mac: say which one.
            .apply { if (note.mac != null && (app?.macs?.many == true)) setSubText(note.mac) }
            .setStyle(NotificationCompat.BigTextStyle().bigText(note.body))
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setCategory(if (note.kind == "needs") NotificationCompat.CATEGORY_REMINDER else NotificationCompat.CATEGORY_STATUS)
            .build()
        // A timer or alarm has no agent: its notifications stack together.
        runCatching { NotificationManagerCompat.from(ctx).notify(note.agent.ifEmpty { "clocks" }, 1, n) }.onFailure { android.util.Log.w("Forkspace", "notify failed", it) }
    }

    /** Opening an agent clears its notification. */
    fun clear(ctx: Context, agent: String) = runCatching { NotificationManagerCompat.from(ctx).cancel(agent, 1) }
}

class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        (applicationContext as? ForkspaceApp)?.macs?.setPushToken(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val blob = message.data["f"] ?: return
        val note = Push.open(this, blob) ?: SealedNote(
            title = "Forkspace",
            body = when (message.data["kind"]) { "needs" -> "An agent needs you"; "failed" -> "An agent stopped with an error"; else -> "An agent finished" },
            agent = message.data["thread"] ?: "forkspace", kind = message.data["kind"] ?: "done",
        )
        Push.show(this, note)
    }
}
