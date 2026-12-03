package dev.nullsect0r.lapboard.recorder

import dev.nullsect0r.lapboard.data.Units
import kotlin.math.abs
import kotlin.math.roundToLong

/**
 * What the alerts say (docs/spec/modes.md "Alerts"). Pure, so it is unit-tested. Numbers are
 * written the way a person reads a lap time aloud, so the TTS engine says them naturally:
 * 88.94 → "1 28 point 9", 65.3 → "1 oh 5 point 3", 120.0 → "2 oh oh point 0", 45.12 → "45 point 1",
 * 0.6 → "0 point 6".
 */
object AlertPhrases {
    /** A time or delta in tenths, spoken: "1 28 point 9" (minutes only when ≥ 60 s). */
    fun time(s: Double): String {
        val t = (abs(s) * 10).roundToLong()
        val m = t / 600
        val sec = (t % 600) / 10
        val tenth = t % 10
        val secs = when {
            m == 0L -> "$sec"
            sec == 0L -> "oh oh"
            sec < 10 -> "oh $sec"
            else -> "$sec"
        }
        return if (m > 0) "$m $secs point $tenth" else "$secs point $tenth"
    }

    /** "Lap 3, 1 28 point 9". */
    fun lap(lap: Int, timeS: Double) = "Lap $lap, ${time(timeS)}"

    /** "Best lap, 1 28 point 9, by 0 point 6" ([byS] = how much faster than the previous best). */
    fun bestLap(timeS: Double, byS: Double?) =
        "Best lap, ${time(timeS)}" + (byS?.takeIf { it > 0 }?.let { ", by ${time(it)}" } ?: "")

    /** "Run 2, 45 point 1" (segment). */
    fun run(run: Int, timeS: Double) = "Run $run, ${time(timeS)}"

    /**
     * Sector delta against the session's best for that sector: "Sector 2, up 0 point 3".
     * "up" = slower (the delta is positive, time went up), "down" = faster, "even" within 0.05 s.
     */
    fun sector(sector: Int, deltaS: Double): String {
        val tenths = (abs(deltaS) * 10).roundToLong()
        val word = when {
            tenths == 0L -> return "Sector $sector, even"
            deltaS > 0 -> "up"
            else -> "down"
        }
        return "Sector $sector, $word ${time(deltaS)}"
    }

    /** Spoken name of a drag split key from the spec. */
    fun dragName(key: String): String = when (key) {
        "60ft" -> "60 foot"
        "330ft" -> "330 foot"
        "eighth" -> "Eighth"
        "1000ft" -> "1000 foot"
        "quarter" -> "Quarter"
        "0-30mph" -> "0 to 30"
        "0-60mph" -> "0 to 60"
        "0-100kmh" -> "0 to 100 k"
        "0-100mph" -> "0 to 100"
        "60-130mph" -> "60 to 130"
        else -> key
    }

    /** "Quarter, 13 point 2 at 104" (speed in the user's units, whole numbers); speed splits have no trap speed. */
    fun drag(key: String, timeS: Double, speedMps: Double?, units: Units): String {
        val at = speedMps?.let { " at " + (if (units == Units.MPH) it / 0.44704 else it * 3.6).roundToLong() } ?: ""
        return "${dragName(key)}, ${time(timeS)}$at"
    }
}
