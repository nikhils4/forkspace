package com.nikhils4.forkspace

import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import com.nikhils4.forkspace.ui.AppRoot
import com.nikhils4.forkspace.ui.DebugArgs
import com.nikhils4.forkspace.ui.Look
import com.nikhils4.forkspace.ui.Remarks

/** The same as the iPhone's ForkspaceApp.swift: one link to the Mac, the lock, and links that open the app. */
class MainActivity : FragmentActivity() {
    private lateinit var link: Link
    private var locked by mutableStateOf(false)
    /** Came back from the background locked: ask to unlock once, not on every prompt closing. */
    private var wasAway = false
    private var offer by mutableStateOf<PairOffer?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        Seen.init(this); Look.init(this); Prefs.init(this); Remarks.init(this)
        link = (application as ForkspaceApp).link
        // Debug runs: adb shell am start -n com.nikhils4.forkspace/.MainActivity --es args "-demo -agent a1"
        if (BuildConfig.DEBUG) {
            DebugArgs.args = intent.getStringExtra("args")?.split(" ")?.filter { it.isNotBlank() } ?: emptyList()
            DebugArgs.arg("-theme")?.let { Look.theme = it }
            DebugArgs.arg("-scale")?.toDoubleOrNull()?.let { Look.scale = it }
            if (DebugArgs.has("-demo") && !link.demo) link.startDemo()
        }
        intent?.data?.let { open(it.toString()) }
        if (Prefs.lockOn) { locked = true; unlock() }
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                if (!locked) link.connect() else if (wasAway) unlock()
                wasAway = false
            }
            override fun onStop(owner: LifecycleOwner) {
                link.disconnect()
                if (Prefs.lockOn) locked = true
                wasAway = true
            }
        })
        setContent { AppRoot(link, locked, offer, { offer = it }, ::unlock) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.data?.let { open(it.toString()) }
    }

    private fun open(url: String) {
        PairOffer.parse(url)?.let { o ->
            // Debug runs with -autopair pair straight away, for tests against a local Mac server.
            if (BuildConfig.DEBUG && DebugArgs.has("-autopair")) {
                lifecycleScope.launch {
                    runCatching { link.pair(o, link.phoneName) }.onFailure { android.util.Log.w("Forkspace", "pair failed", it); link.toast = it.message }
                }
            } else offer = o
            return
        }
        val u = android.net.Uri.parse(url)
        if (u.scheme == "forkspace" && u.host == "agent") u.getQueryParameter("id")?.let { link.openAgent = it }
    }

    fun unlock() {
        val can = BiometricManager.from(this).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL)
        if (can != BiometricManager.BIOMETRIC_SUCCESS) { locked = false; link.connect(); return }
        val prompt = BiometricPrompt(this, ContextCompat.getMainExecutor(this), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { locked = false; link.connect() }
        })
        prompt.authenticate(BiometricPrompt.PromptInfo.Builder().setTitle("Unlock Forkspace")
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL).build())
    }
}
