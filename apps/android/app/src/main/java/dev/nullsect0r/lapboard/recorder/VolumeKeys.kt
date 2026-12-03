package dev.nullsect0r.lapboard.recorder

import android.content.Context
import android.view.KeyEvent

/**
 * Volume-up starts and stops recording (Settings → Recording → Volume keys). Call from the
 * Activity's onKeyDown while the setup or recording screen is in front:
 *
 * ```
 * override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean =
 *     (volumeKeysOn && RecorderKeys.onKeyDown(this, keyCode, event) { currentSetupConfig() })
 *         || super.onKeyDown(keyCode, event)
 * ```
 * [startConfig] supplies the config to start with (null = can't start now, key not consumed).
 * Returns true when the key was used. Key repeats are swallowed so holding the key doesn't toggle.
 */
object RecorderKeys {
    fun onKeyDown(context: Context, keyCode: Int, event: KeyEvent, startConfig: () -> RecordingConfig?): Boolean {
        if (keyCode != KeyEvent.KEYCODE_VOLUME_UP) return false
        if (event.repeatCount > 0) return true
        Recorder.controller(context)
        val engine = RecorderHolder.engine ?: return false
        return engine.toggle(startConfig)
    }
}
