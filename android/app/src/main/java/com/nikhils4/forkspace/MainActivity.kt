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
import androidx.compose.runtime.snapshotFlow
import androidx.activity.result.contract.ActivityResultContracts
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
    private val notifyAsk = registerForActivityResult(ActivityResultContracts.RequestPermission()) { Push.register(this) }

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
            // -notify: a sample notification 4 s later (press Home first), to check how it looks.
            if (DebugArgs.has("-notify")) android.os.Handler(mainLooper).postDelayed({
                Push.show(this, SealedNote("Needs you · acme-shop", "Fix the flaky login test: Allow Bash: npm test -- login --repeat 5?", "a1", "needs"))
            }, 4000)
        }
        intent?.data?.let { open(it.toString()) }
        // Notifications, like the iPhone: ask once you pair; already paired, just register.
        Push.ask = {
            Prefs.setBool("notifyAsked", true)
            if (android.os.Build.VERSION.SDK_INT >= 33) notifyAsk.launch(android.Manifest.permission.POST_NOTIFICATIONS) else Push.register(this)
        }
        lifecycleScope.launch {
            var was: Boolean? = null
            snapshotFlow { link.pairing != null && !link.demo }.collect { p ->
                if (p && was == false && Push.available && !Push.allowed(this@MainActivity)) Push.ask?.invoke()
                else if (p) Push.register(this@MainActivity)
                was = p
            }
        }
        if (Prefs.lockOn) { locked = true; unlock() }
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                if (!locked) link.connect() else if (wasAway) unlock()
                wasAway = false
            }
            override fun onStop(owner: LifecycleOwner) {
                link.disconnect()
                OwnerPass.end()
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
        PairOffer.parse(url, fromLink = true)?.let { o ->
            // Debug runs with -autopair pair straight away, for tests against a local Mac server.
            if (BuildConfig.DEBUG && DebugArgs.has("-autopair")) {
                lifecycleScope.launch {
                    runCatching { link.pair(o, link.phoneName) }.onFailure { android.util.Log.w("Forkspace", "pair failed", it); link.toast = it.message }
                }
            } else if (link.pairing != null) {
                // Already paired: a link can't queue up a new Mac for later.
                link.toastError = true
                link.toast = "This phone is already paired. Remove it in Settings to pair with another Mac."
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
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { OwnerPass.passed(); locked = false; link.connect() }
        })
        prompt.authenticate(BiometricPrompt.PromptInfo.Builder().setTitle("Unlock Forkspace")
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL).build())
    }
}
