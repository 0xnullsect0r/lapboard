package dev.nullsect0r.lapboard.ui.common

import android.app.Activity
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.os.Build
import android.view.WindowManager

/**
 * Window rules shared by the recording screens (docs/spec/play.md → Large screens).
 *
 * The manifest locks nothing (Android 16 ignores orientation/resizability locks on large screens
 * anyway). The recording screen asks for landscape at runtime, and only on phones: smallest
 * width under 600 dp. Tablets, foldables (unfolded), desktop windows and Chromebooks keep
 * whatever orientation and size they're in, and the layouts adapt.
 */
object WindowMode {
    const val LARGE_SCREEN_DP = 600

    fun isPhone(config: Configuration): Boolean =
        config.smallestScreenWidthDp != Configuration.SMALLEST_SCREEN_WIDTH_DP_UNDEFINED &&
            config.smallestScreenWidthDp < LARGE_SCREEN_DP

    /** The orientation to request for a landscape-first screen. */
    fun landscapeRequest(config: Configuration): Int =
        if (isPhone(config)) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED

    /** Requests landscape on phones only; returns the previous request to restore later. */
    fun Activity.requestLandscapeOnPhone(): Int {
        val before = requestedOrientation
        val want = landscapeRequest(resources.configuration)
        if (want != before) requestedOrientation = want
        return before
    }

    /**
     * Draw into the display cutout on every edge. API 30+ uses ALWAYS (SHORT_EDGES/DEFAULT are
     * deprecated for edge-to-edge apps on Android 15); API 29 has only SHORT_EDGES.
     */
    val cutoutAlways: Int
        get() = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        else @Suppress("DEPRECATION") WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
}
