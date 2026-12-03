package dev.nullsect0r.lapboard.recorder

/**
 * What the recorder does about heat (docs/spec/modes.md "Heat"), checked once a second from
 * PowerManager's thermal status. Pure. Data logging never stops because of heat.
 * - SEVERE during a 4K recording: end the video file and carry on in 1080p in a new part.
 * - CRITICAL: stop the video (any resolution); keep logging.
 */
object HeatPolicy {
    /** PowerManager.THERMAL_STATUS_SEVERE / _CRITICAL. */
    const val SEVERE = 3
    const val CRITICAL = 4

    enum class Action { NONE, TO_1080P, STOP_VIDEO }

    fun decide(thermalStatus: Int, videoOn: Boolean, recording4k: Boolean): Action = when {
        !videoOn -> Action.NONE
        thermalStatus >= CRITICAL -> Action.STOP_VIDEO
        thermalStatus >= SEVERE && recording4k -> Action.TO_1080P
        else -> Action.NONE
    }

    /** The session warning for a switch at [clock] ("12:31"). */
    fun switchedWarning(clock: String) = "Switched to 1080p at $clock (phone too hot)"
    const val STOP_REASON = "phone too hot"
}
