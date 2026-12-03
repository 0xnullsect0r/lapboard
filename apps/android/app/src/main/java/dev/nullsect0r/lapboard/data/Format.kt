package dev.nullsect0r.lapboard.data

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** What a colour means (design.md): the UI maps these to tokens. */
enum class Tone { NEUTRAL, MUTED, ACCENT, PB, OK, SLOW, CRIT }

enum class Units { MPH, KMH }

/** Formatting used across screens. Pure, so it is unit-tested. */
object Fmt {
    private const val MINUS = "−"

    /** 808.937 → "13:28.937"; 59.1234 → "59.123". */
    fun lap(s: Double?): String {
        if (s == null || s.isNaN() || s < 0) return "—"
        val ms = (s * 1000).roundToLong()
        val m = ms / 60_000
        val rest = ms % 60_000
        val sec = rest / 1000
        val milli = rest % 1000
        return if (m > 0) String.format(Locale.ROOT, "%d:%02d.%03d", m, sec, milli)
        else String.format(Locale.ROOT, "%d.%03d", sec, milli)
    }

    /** Lap time with tenths only, for the running timer and predicted lap: "13:27.9". */
    fun lapTenths(s: Double?): String {
        if (s == null || s.isNaN() || s < 0) return "—"
        val t = (s * 10).roundToLong()
        val m = t / 600
        val sec = (t % 600) / 10
        val tenth = t % 10
        return if (m > 0) String.format(Locale.ROOT, "%d:%02d.%d", m, sec, tenth) else String.format(Locale.ROOT, "%d.%d", sec, tenth)
    }

    /** Signed delta with a real minus sign: "−0.82", "+1.20", "0.00". */
    fun delta(s: Double?, decimals: Int = 2): String {
        if (s == null || s.isNaN()) return "—"
        val v = String.format(Locale.ROOT, "%.${decimals}f", abs(s))
        val zero = String.format(Locale.ROOT, "%.${decimals}f", 0.0)
        return when {
            v == zero -> zero
            s < 0 -> MINUS + v
            else -> "+$v"
        }
    }

    /** Session length: "42 min", "1 h 05 min", "38 s". */
    fun duration(s: Double): String {
        val total = s.roundToLong().coerceAtLeast(0)
        if (total < 60) return "$total s"
        val h = total / 3600
        val m = (total % 3600) / 60
        return if (h > 0) String.format(Locale.ROOT, "%d h %02d min", h, m) else "$m min"
    }

    /** Recording clock: "12:31" or "1:02:05". */
    fun clock(s: Double): String {
        val t = s.toLong().coerceAtLeast(0)
        val h = t / 3600
        val m = (t % 3600) / 60
        val sec = t % 60
        return if (h > 0) String.format(Locale.ROOT, "%d:%02d:%02d", h, m, sec) else String.format(Locale.ROOT, "%d:%02d", m, sec)
    }

    fun bytes(n: Long): String = when {
        n >= 1_000_000_000L -> String.format(Locale.ROOT, "%.1f GB", n / 1e9)
        n >= 1_000_000L -> String.format(Locale.ROOT, "%.0f MB", n / 1e6)
        n >= 1_000L -> String.format(Locale.ROOT, "%.0f kB", n / 1e3)
        else -> "$n B"
    }

    fun speed(mps: Double?, units: Units): String {
        if (mps == null || mps.isNaN()) return "—"
        return (mps * if (units == Units.MPH) 2.2369363 else 3.6).roundToInt().toString()
    }

    fun speedUnit(units: Units) = if (units == Units.MPH) "mph" else "km/h"

    /** Distance from you / track length: "850 m", "2.1 km", "0.4 mi", "12 mi". */
    fun distance(m: Double?, units: Units): String {
        if (m == null || m.isNaN()) return "—"
        return if (units == Units.MPH) {
            val mi = m / 1609.344
            when {
                mi < 0.1 -> "${(m * 3.28084).roundToInt()} ft"
                mi < 10 -> String.format(Locale.ROOT, "%.1f mi", mi)
                else -> "${mi.roundToInt()} mi"
            }
        } else {
            when {
                m < 1000 -> "${m.roundToInt()} m"
                m < 10_000 -> String.format(Locale.ROOT, "%.1f km", m / 1000)
                else -> "${(m / 1000).roundToInt()} km"
            }
        }
    }

    private val dateFmt = DateTimeFormatter.ofPattern("EEE d MMM", Locale.US)
    private val timeFmt = DateTimeFormatter.ofPattern("HH:mm", Locale.US)

    fun date(utcMillis: Long, zone: ZoneId = ZoneId.systemDefault()): String = dateFmt.format(Instant.ofEpochMilli(utcMillis).atZone(zone))
    fun time(utcMillis: Long, zone: ZoneId = ZoneId.systemDefault()): String = timeFmt.format(Instant.ofEpochMilli(utcMillis).atZone(zone))

    /** "Log-20261202-191636" → epoch millis in [zone] (TrackAddict names use local time). */
    fun startFromId(id: String, zone: ZoneId = ZoneId.systemDefault()): Long? {
        val m = Regex("^Log-(\\d{4})(\\d{2})(\\d{2})-(\\d{2})(\\d{2})(\\d{2})").find(id) ?: return null
        val (y, mo, d, h, mi, s) = m.destructured
        return runCatching {
            java.time.LocalDateTime.of(y.toInt(), mo.toInt(), d.toInt(), h.toInt(), mi.toInt(), s.toInt()).atZone(zone).toInstant().toEpochMilli()
        }.getOrNull()
    }
}

/** Approximate MP4 size per minute for the video card's estimate. */
object VideoBudget {
    /** Megabits per second CameraX records at (measured on Pixel-class phones, ± 15 %). */
    fun mbps(is4k: Boolean, fps: Int): Double = when {
        is4k && fps >= 60 -> 70.0
        is4k -> 45.0
        fps >= 60 -> 28.0
        else -> 19.0
    }

    fun bytesPerSecond(is4k: Boolean, fps: Int, audio: Boolean): Double = (mbps(is4k, fps) + if (audio) 0.256 else 0.0) * 1e6 / 8

    /** "≈ 2.1 GB per 15 min · 54 GB free (6 h 20 min)". Without video: GPS logs are tiny. */
    fun summary(video: Boolean, is4k: Boolean, fps: Int, audio: Boolean, freeBytes: Long): String {
        if (!video) return "Data only: about 5 MB per 15 min · ${Fmt.bytes(freeBytes)} free"
        val bps = bytesPerSecond(is4k, fps, audio)
        val per15 = Fmt.bytes((bps * 900).toLong())
        val seconds = (freeBytes / bps).toLong()
        val h = seconds / 3600
        val m = (seconds % 3600) / 60
        val left = if (h > 0) "$h h ${m} min" else "$m min"
        return "≈ $per15 per 15 min · ${Fmt.bytes(freeBytes)} free ($left)"
    }
}

/** Purple / green / yellow for a sector or lap against the others (design.md "Colour is information"). */
object SectorColors {
    /** Green = within this fraction of the usual (median) time, same as the worker's SECTOR_MARGIN. */
    const val MARGIN = 0.03

    fun tone(time: Double?, best: Double?, median: Double?, complete: Boolean = true): Tone = when {
        time == null || !complete -> Tone.MUTED
        best != null && time <= best + 1e-6 -> Tone.PB
        median != null && time <= median * (1 + MARGIN) -> Tone.OK
        else -> Tone.SLOW
    }

    fun median(xs: List<Double>): Double? {
        if (xs.isEmpty()) return null
        val s = xs.sorted()
        return if (s.size % 2 == 1) s[s.size / 2] else (s[s.size / 2 - 1] + s[s.size / 2]) / 2
    }
}
