package com.nikhils4.forkspace

import android.content.Context
import android.content.ContextWrapper
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/** One check covers the next five minutes, so a run of commands asks once. Leaving the app ends it. The iPhone's OwnerPass. */
object OwnerPass {
    private const val MS = 5 * 60_000L
    @Volatile private var at = 0L
    val fresh: Boolean get() = at != 0L && android.os.SystemClock.elapsedRealtime() - at < MS
    fun passed() { at = android.os.SystemClock.elapsedRealtime() }
    fun end() { at = 0L }
}

/**
 * Ask for fingerprint, face or the screen lock before something that runs on your Mac, when the lock
 * is on. `always`: ask even with the lock off (running a shell command). A check in the last five
 * minutes counts. The iPhone's confirmOwner.
 */
suspend fun confirmOwner(ctx: Context, reason: String, always: Boolean = false): Boolean {
    if (!always && !Prefs.lockOn) return true
    if (OwnerPass.fresh) return true
    val act = ctx.findActivity() ?: return true
    if (BiometricManager.from(act).canAuthenticate(BIOMETRIC_WEAK or DEVICE_CREDENTIAL) != BiometricManager.BIOMETRIC_SUCCESS) return true
    return suspendCancellableCoroutine { cont ->
        val prompt = BiometricPrompt(act, ContextCompat.getMainExecutor(act), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { OwnerPass.passed(); if (cont.isActive) cont.resume(true) }
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) { if (cont.isActive) cont.resume(false) }
        })
        prompt.authenticate(BiometricPrompt.PromptInfo.Builder().setTitle(reason).setAllowedAuthenticators(BIOMETRIC_WEAK or DEVICE_CREDENTIAL).build())
    }
}

fun Context.findActivity(): FragmentActivity? {
    var c: Context? = this
    while (c is ContextWrapper) { if (c is FragmentActivity) return c; c = c.baseContext }
    return null
}
