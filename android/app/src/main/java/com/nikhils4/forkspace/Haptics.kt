package com.nikhils4.forkspace

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/** The iPhone's taps and buzzes: light for a tap, a double for a warning or an error. Never throws. */
object Haptics {
    private fun v(ctx: Context): Vibrator? =
        if (Build.VERSION.SDK_INT >= 31) (ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
        else @Suppress("DEPRECATION") (ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator)

    /** Predefined effects need Android 10; Android 9 gets a short buzz instead. */
    private fun play(ctx: Context, effect: Int, ms: Long) {
        runCatching {
            val e = if (Build.VERSION.SDK_INT >= 29) VibrationEffect.createPredefined(effect) else VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE)
            v(ctx)?.vibrate(e)
        }
    }
    fun tap(ctx: Context) = play(ctx, VibrationEffect.EFFECT_TICK, 10)
    fun success(ctx: Context) = play(ctx, VibrationEffect.EFFECT_CLICK, 20)
    fun warning(ctx: Context) = play(ctx, VibrationEffect.EFFECT_DOUBLE_CLICK, 30)
    fun error(ctx: Context) = play(ctx, VibrationEffect.EFFECT_HEAVY_CLICK, 40)
}
