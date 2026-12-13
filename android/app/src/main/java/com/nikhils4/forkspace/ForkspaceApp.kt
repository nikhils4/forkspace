package com.nikhils4.forkspace

import android.app.Application
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** Holds the links to every paired Mac for the whole process, so turning the phone doesn't drop them. */
class ForkspaceApp : Application() {
    val macs: Macs by lazy { Macs(this) }
    /** The Mac you're looking at. */
    val link: Link get() = macs.active
}

/**
 * Every Mac this phone is paired with, kept apart, like the iPhone's Macs.swift. Each has its own link
 * and key; the app shows one at a time, and you switch on the home screen. All of them stay connected
 * while the app is open, so an agent that needs you on the other Mac still shows a banner.
 */
class Macs(private val ctx: Context) {
    val links = mutableStateListOf<Link>()
    /** With none paired, a new link waiting to pair. */
    var active by mutableStateOf(Link(ctx)); private set
    /** Pair another Mac is open, with the new link waiting to pair. */
    var adding by mutableStateOf<Link?>(null)

    init {
        val prefs = ctx.getSharedPreferences("macs", Context.MODE_PRIVATE)
        val all = Vault.loadAll(ctx).map { Link(ctx, it) }
        links.addAll(all)
        val saved = prefs.getString("active", null)
        active = all.firstOrNull { it.room == saved } ?: all.firstOrNull() ?: active
        all.forEach(::watch)
        watch(active)
    }

    /** More than one Mac: the home screen shows which one, and a switcher. */
    val many: Boolean get() = links.size > 1

    private fun remember(room: String?) = ctx.getSharedPreferences("macs", Context.MODE_PRIVATE).edit().putString("active", room).apply()

    fun show(l: Link) {
        if (l === active || links.none { it === l }) return
        hide(active)
        active = l
        remember(l.room)
    }

    fun show(room: String) { links.firstOrNull { it.room == room }?.let(::show) }

    /** A new link, for Pair another Mac. It joins the list once it pairs. */
    fun newLink(): Link = Link(ctx).also(::watch)

    private fun watch(l: Link) {
        l.onGone = { gone(l) }
        l.onPaired = { added(l) }
    }

    /** A link that just paired joins the list and is shown. The same Mac paired again replaces its old link. */
    private fun added(l: Link) {
        val room = l.room ?: return
        links.filter { it.room == room && it !== l }.forEach { old -> old.pairing?.nick?.let(l::nickname); old.onGone = null; old.disconnect() }
        links.removeAll { it.room == room && it !== l }
        if (links.none { it === l }) links.add(l)
        if (adding === l) adding = null
        if (active !== l) hide(active)
        active = l
        remember(room)
    }

    private fun gone(l: Link) {
        links.removeAll { it === l }
        if (l !== active) {
            // A Mac you weren't looking at removed this phone: say so on the one you are.
            l.toast?.let { t -> active.toastError = l.toastError; active.toast = t }
            return
        }
        // Show the next Mac, carrying over what the removed one had to say.
        val next = links.firstOrNull { it.status == Link.Status.online } ?: links.firstOrNull() ?: newLink()
        next.toast = l.toast
        next.toastError = l.toastError
        active = next
        remember(next.room)
    }

    /** The Mac going off screen stops following the agent that was open, so its alerts come back. */
    private fun hide(l: Link) = l.watch(null)

    /** Notification settings go to every Mac, not only the one on screen. */
    fun refreshPrefs() = links.forEach { it.refreshPrefs() }

    fun connectAll() { links.forEach { it.connect() }; active.connect() }
    fun disconnectAll() { links.forEach { it.disconnect() }; active.disconnect() }

    fun setPushToken(t: String) { links.forEach { it.pushToken = t }; active.pushToken = t }

    /** The banner to show: the open Mac's first, then any other Mac's (it says which Mac). */
    val banner: Pair<Link, Alert>?
        get() {
            active.alert?.let { return active to it }
            return links.firstOrNull { it !== active && it.alert != null }?.let { it to it.alert!! }
        }
}
