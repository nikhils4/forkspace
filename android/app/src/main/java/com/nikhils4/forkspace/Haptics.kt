package com.nikhils4.forkspace

import android.content.Context
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/** The iPhone's taps and buzzes: light for a tap, a double for a warning or an error. */
object Haptics {
    private fun v(ctx: Context): Vibrator? = (ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
    private fun play(ctx: Context, e: VibrationEffect) { runCatching { v(ctx)?.vibrate(e) } }
    fun tap(ctx: Context) = play(ctx, VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK))
    fun success(ctx: Context) = play(ctx, VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK))
    fun warning(ctx: Context) = play(ctx, VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK))
    fun error(ctx: Context) = play(ctx, VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK))
}
