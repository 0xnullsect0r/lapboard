package dev.nullsect0r.lapboard.ui.record

import dev.nullsect0r.lapboard.core.RouteProgress
import dev.nullsect0r.lapboard.recorder.RecordMode

/**
 * Where the car is relative to the track (docs/spec/navigation.md "Track status"): before
 * reaching it (driving there, in the paddock), on the out lap, on it, or off it after having
 * been on it (pits, run-off). The nav views show the label instead of track-position info.
 */
enum class TrackStatus(val label: String?) {
    /** No route or reference line: nothing to be on. */
    NO_ROUTE(null),
    NOT_YET("Not on track yet"),
    OUT_LAP("Out lap"),
    ON_TRACK(null),
    OFF_TRACK("Off track");

    /** Track-position info (turn banner, corner numbers, driven sectors) applies. */
    val positional: Boolean get() = this == ON_TRACK || this == OUT_LAP

    companion object {
        /**
         * [everOn]: the car has been on the route this recording. [lapTiming]: a lap (or run) is
         * being timed. The out lap is circuit only: point to point runs start from where you are.
         */
        fun of(hasRoute: Boolean, progress: RouteProgress?, everOn: Boolean, mode: RecordMode?, lapTiming: Boolean): TrackStatus {
            if (!hasRoute) return NO_ROUTE
            val p = progress ?: return if (everOn) OFF_TRACK else NOT_YET
            val on = p.onRoute && !p.offRoute && !p.searching
            return when {
                !on && !everOn -> NOT_YET
                // a moment away from the line (GPS) isn't "off" until the follower says so
                !on && (p.offRoute || p.searching) -> OFF_TRACK
                mode == RecordMode.CIRCUIT && !lapTiming -> OUT_LAP
                else -> ON_TRACK
            }
        }
    }
}
