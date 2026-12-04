package dev.nullsect0r.lapboard.ui.setup

import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Tone
import java.util.Locale

/** Everything the readiness checklist looks at, sampled from the system. */
data class Readiness(
    val recorderAvailable: Boolean = true,
    val location: Boolean = false,
    val gpsFix: Boolean = false,
    val gpsAccuracyM: Double? = null,
    val gpsRateHz: Double? = null,
    val camera: Boolean = false,
    val mic: Boolean = false,
    val notifications: Boolean = true,
    val freeBytes: Long = Long.MAX_VALUE,
    val batteryPct: Int = 100,
    val charging: Boolean = false,
    /** PowerManager thermal status (0 none … 6 shutdown); SEVERE = 3. */
    val thermal: Int = 0,
)

enum class Check { LOCATION, GPS, CAMERA, MIC, NOTIFICATIONS, STORAGE, BATTERY, HEAT }

data class CheckRow(val check: Check, val text: String, val tone: Tone, val required: Boolean, val ok: Boolean, val fix: String? = null)

object ReadinessRules {
    const val MIN_FREE = 2_000_000_000L
    const val LOW_FREE = 5_000_000_000L
    const val GOOD_ACCURACY_M = 10.0
    const val THERMAL_SEVERE = 3

    /** [liveCamera] / [liveMic]: the livestream needs them even with local video off (docs/spec/live.md). */
    fun rows(r: Readiness, video: Boolean, audio: Boolean, liveCamera: Boolean = false, liveMic: Boolean = false): List<CheckRow> = buildList {
        add(
            if (r.location) CheckRow(Check.LOCATION, "Precise location allowed", Tone.OK, true, true)
            else CheckRow(Check.LOCATION, "Location permission needed (precise)", Tone.CRIT, true, false, "Allow"),
        )
        add(
            when {
                !r.location -> CheckRow(Check.GPS, "GPS: needs location permission", Tone.MUTED, true, false)
                !r.gpsFix -> CheckRow(Check.GPS, "Waiting for GPS…", Tone.SLOW, true, false)
                else -> {
                    val acc = r.gpsAccuracyM?.let { "±${it.toInt()} m" } ?: "±? m"
                    val rate = r.gpsRateHz?.let { String.format(Locale.ROOT, "%.0f Hz", it) }
                    val good = (r.gpsAccuracyM ?: 99.0) <= GOOD_ACCURACY_M
                    CheckRow(Check.GPS, listOfNotNull("GPS ready", acc, rate).joinToString(" · "), if (good) Tone.OK else Tone.SLOW, true, true)
                }
            },
        )
        if (video || liveCamera) add(
            if (r.camera) CheckRow(Check.CAMERA, "Camera allowed", Tone.OK, true, true)
            else CheckRow(Check.CAMERA, if (video) "Camera permission needed for video" else "Camera permission needed for live video", Tone.CRIT, true, false, "Allow"),
        )
        if ((video && audio) || liveMic) add(
            if (r.mic) CheckRow(Check.MIC, "Microphone allowed", Tone.OK, true, true)
            else CheckRow(Check.MIC, if (video && audio) "Microphone permission needed for audio" else "Microphone permission needed for the live mic", Tone.CRIT, true, false, "Allow"),
        )
        add(
            if (r.notifications) CheckRow(Check.NOTIFICATIONS, "Notifications allowed", Tone.OK, false, true)
            else CheckRow(Check.NOTIFICATIONS, "Notifications off: you won't see the recording notification", Tone.SLOW, false, false, "Allow"),
        )
        add(
            when {
                r.freeBytes < MIN_FREE -> CheckRow(Check.STORAGE, "Only ${Fmt.bytes(r.freeBytes)} free: need 2 GB", Tone.CRIT, true, false, "Free up")
                r.freeBytes < LOW_FREE -> CheckRow(Check.STORAGE, "${Fmt.bytes(r.freeBytes)} free: getting low", Tone.SLOW, true, true, "Manage")
                else -> CheckRow(Check.STORAGE, "${Fmt.bytes(r.freeBytes)} free", Tone.OK, true, true)
            },
        )
        add(
            when {
                r.charging -> CheckRow(Check.BATTERY, "Battery ${r.batteryPct} % · charging", Tone.OK, false, true)
                r.batteryPct >= 20 -> CheckRow(Check.BATTERY, "Battery ${r.batteryPct} %", Tone.OK, false, true)
                else -> CheckRow(Check.BATTERY, "Battery ${r.batteryPct} %: plug in for a long session", Tone.SLOW, false, false)
            },
        )
        add(
            if (r.thermal >= THERMAL_SEVERE) CheckRow(Check.HEAT, "Phone is hot: video may stop. Shade it or turn video off", Tone.SLOW, false, false)
            else CheckRow(Check.HEAT, "Temperature normal", Tone.OK, false, true),
        )
    }

    /** The Start button's label when it can't start yet, or null when it can. */
    fun blocker(r: Readiness, video: Boolean, audio: Boolean, liveCamera: Boolean = false, liveMic: Boolean = false): String? = when {
        !r.recorderAvailable -> "Recorder unavailable"
        !r.location -> "Allow location"
        (video || liveCamera) && !r.camera -> "Allow camera"
        ((video && audio) || liveMic) && !r.mic -> "Allow microphone"
        r.freeBytes < MIN_FREE -> "Not enough storage"
        !r.gpsFix -> "Waiting for GPS"
        else -> null
    }
}
