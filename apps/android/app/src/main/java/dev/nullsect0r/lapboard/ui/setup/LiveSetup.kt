package dev.nullsect0r.lapboard.ui.setup

import dev.nullsect0r.lapboard.core.live.LiveChoice
import java.util.Locale

/** The Livestream choices on the Record tab and in Settings (docs/spec/live.md). */
data class LiveSetup(val on: Boolean, val video: Boolean, val choice: LiveChoice, val mic: Boolean) {
    val streamsVideo get() = on && video
    val streamsMic get() = on && mic

    /** The muted note under the Livestream switches, or null when off. */
    fun note(paired: Boolean, localVideo: Boolean, localFps: Int): String? {
        if (!paired) return "Pair this phone with your website first."
        if (!on) return null
        if (streamsVideo && LiveChoice.limitedBy30(choice, localVideo, localFps)) return LIMITED_30
        val fps = LiveChoice.cameraFps(choice, localVideo, localFps)
        val mbps = LiveChoice.mbps(choice, fps, streamsVideo, streamsMic)
        if (mbps <= 0.0) return "Map, timing and events only: about 1 KB/s."
        val gbPerHour = mbps * 3600 / 8 / 1000
        val what = when {
            streamsVideo && choice == LiveChoice.AUTO -> "Live video up to"
            streamsVideo -> "Live video about"
            else -> "Live mic about"
        }
        val rate = if (mbps >= 1) String.format(Locale.ROOT, "%.1f Mbps", mbps).replace(".0 ", " ") else String.format(Locale.ROOT, "%.0f kbps", mbps * 1000)
        val gb = if (gbPerHour >= 1) String.format(Locale.ROOT, "%.1f GB", gbPerHour) else String.format(Locale.ROOT, "%.0f MB", gbPerHour * 1000)
        return "$what $rate of mobile data, about $gb an hour."
    }

    /** What the recorder needs from the camera and mic permissions for the live part alone. */
    val needsCamera get() = streamsVideo
    val needsMic get() = streamsMic

    companion object {
        const val LIMITED_30 = "Live video limited to 30 fps by the 30 fps recording."
        /** The quality picker's options, in the owner's order. */
        val CHOICES: List<Pair<String, LiveChoice>> = LiveChoice.entries.map { it.label to it }
    }
}
