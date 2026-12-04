package dev.nullsect0r.lapboard.data

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * One lap's line for the session map and its replay (the website's LapLine, lib/corners.ts).
 * Speeds m/s, distances metres, [t] seconds from the line's start, [startT] session seconds of
 * that start (null: a lap from another session, e.g. the PB). [a]: longitudinal g per sample.
 */
class ReplayLine(
    val key: String,
    val num: Int,
    val label: String,
    val time: Double?,
    val startT: Double?,
    val t: DoubleArray,
    val d: DoubleArray,
    val lat: DoubleArray,
    val lon: DoubleArray,
    val v: DoubleArray,
    a: DoubleArray? = null,
    val roll: DoubleArray? = null,
    val altM: DoubleArray? = null,
) {
    val size get() = t.size
    val length get() = d.lastOrNull() ?: 0.0
    /** Longitudinal g: the server's when it sent it, else worked out here the same way. */
    val a: DoubleArray by lazy { a ?: Replay.longAccel(t, v) }
}

/** A segment of the replay timeline: one line placed at its session start. */
class ReplaySeg(val line: ReplayLine, val start: Double) {
    val key get() = line.key
    val end get() = start + (line.t.lastOrNull() ?: 0.0)
}

data class ReplayTick(val t: Double, val label: String, val key: String)

class Timeline(val segs: List<ReplaySeg>) {
    val t0 = segs.firstOrNull()?.start ?: 0.0
    val t1 = segs.lastOrNull()?.end ?: 0.0
    val ticks = segs.map { ReplayTick(it.start, it.line.label, it.key) }
    val isEmpty get() = segs.isEmpty()
}

/** What the readouts show at one moment of the replay. */
data class ReplayFrame(
    val key: String,
    val label: String,
    /** fractional sample index on the line */
    val f: Double,
    val lat: Double,
    val lon: Double,
    /** compass degrees, 0 = north */
    val heading: Double,
    val v: Double,
    val lapT: Double,
    val d: Double,
    val g: Double?,
    val roll: Double?,
    val altM: Double?,
    /** seconds against the best lap at this point (− ahead); null on the best lap */
    val delta: Double?,
)

/**
 * The Slopes-style replay, ported from the website's lib/replay.ts so both read the same numbers:
 * a session's laps end to end in session seconds, the frame at any moment, and the speed map's
 * colours (lib/ramps.ts). Pure; unit-tested.
 */
object Replay {
    val SPEEDS = listOf(1, 2, 5, 10, 30)
    const val G = 9.80665
    const val ACCEL_G = 0.1
    const val BRAKE_FULL = 0.6
    const val THROTTLE_FULL = 0.4
    /** Within this many seconds a corner counts as even with the best lap. */
    const val EVEN = 0.05

    /** One segment per line with a session start, in time order; a selected line without one gets its own timeline. */
    fun timeline(lines: List<ReplayLine>, selected: String? = null): Timeline {
        var segs = lines.filter { it.startT != null && it.size > 1 }.map { ReplaySeg(it, it.startT!!) }.sortedBy { it.start }
        if (selected != null && segs.none { it.key == selected }) {
            lines.firstOrNull { it.key == selected && it.size > 1 }?.let { segs = listOf(ReplaySeg(it, 0.0)) }
        }
        return Timeline(segs)
    }

    fun segAt(tl: Timeline, t: Double): ReplaySeg? {
        var s = tl.segs.firstOrNull() ?: return null
        for (q in tl.segs) if (q.start <= t + 1e-9) s = q
        return s
    }

    /** Fractional sample index of time [tau] (seconds from the line's start). */
    fun indexAt(xs: DoubleArray, tau: Double): Double {
        val n = xs.size
        if (n == 0) return 0.0
        if (tau <= xs[0]) return 0.0
        if (tau >= xs[n - 1]) return (n - 1).toDouble()
        var lo = 0
        var hi = n - 1
        while (hi - lo > 1) {
            val m = (lo + hi) ushr 1
            if (xs[m] <= tau) lo = m else hi = m
        }
        val span = xs[hi] - xs[lo]
        return lo + if (span > 0) (tau - xs[lo]) / span else 0.0
    }

    fun lerp(xs: DoubleArray?, f: Double): Double? {
        if (xs == null || xs.isEmpty()) return null
        val i = floor(f).toInt().coerceIn(0, xs.size - 1)
        val j = min(xs.size - 1, i + 1)
        return xs[i] + (xs[j] - xs[i]) * (f - i)
    }

    /** Linear interpolation of ys at x over non-decreasing xs, clamped. */
    fun interp(xs: DoubleArray, ys: DoubleArray, x: Double): Double {
        if (xs.isEmpty()) return Double.NaN
        val f = indexAt(xs, x)
        return lerp(ys, f)!!
    }

    fun headingAt(l: ReplayLine, f: Double): Double {
        val n = l.lat.size
        if (n < 2) return 0.0
        var i = max(0, floor(f).toInt() - 1)
        var j = min(n - 1, floor(f).toInt() + 2)
        val k = cos(Math.toRadians(l.lat[i]))
        var dx = (l.lon[j] - l.lon[i]) * k
        var dy = l.lat[j] - l.lat[i]
        while (dx == 0.0 && dy == 0.0 && (i > 0 || j < n - 1)) {
            i = max(0, i - 1)
            j = min(n - 1, j + 1)
            dx = (l.lon[j] - l.lon[i]) * k
            dy = l.lat[j] - l.lat[i]
        }
        return (Math.toDegrees(atan2(dx, dy)) + 360) % 360
    }

    /** Time gained or lost against [best] at distance d of [l], matched by share of the lap (lib/corners.ts deltaAt). */
    fun deltaAt(l: ReplayLine, best: ReplayLine, d: Double): Double {
        val len = l.length.takeIf { it > 0 } ?: 1.0
        val b = best.length.takeIf { it > 0 } ?: 1.0
        return interp(l.d, l.t, d) - interp(best.d, best.t, d / len * b)
    }

    /** Position on a line at distance d (lib/corners.ts pointAt). */
    fun pointAt(l: ReplayLine, d: Double): Pair<Double, Double> {
        val f = indexAt(l.d, d)
        return lerp(l.lat, f)!! to lerp(l.lon, f)!!
    }

    fun frameAt(tl: Timeline, t: Double, best: ReplayLine?): ReplayFrame? {
        val seg = segAt(tl, t) ?: return null
        val l = seg.line
        val tau = (t - seg.start).coerceIn(0.0, l.t.lastOrNull() ?: 0.0)
        val f = indexAt(l.t, tau)
        val d = lerp(l.d, f)!!
        return ReplayFrame(
            key = l.key, label = l.label, f = f,
            lat = lerp(l.lat, f)!!, lon = lerp(l.lon, f)!!, heading = headingAt(l, f),
            v = lerp(l.v, f)!!, lapT = tau, d = d,
            g = lerp(l.a, f), roll = lerp(l.roll, f), altM = lerp(l.altM, f),
            delta = if (best != null && best.key != l.key) deltaAt(l, best, d) else null,
        )
    }

    fun timeOfSample(tl: Timeline, key: String, i: Int): Double? {
        val s = tl.segs.firstOrNull { it.key == key } ?: return null
        return s.start + s.line.t[i.coerceIn(0, s.line.size - 1)]
    }

    /** Session times of the corner window [from, to] (metres on the lap) of segment [key]. */
    fun windowTimes(tl: Timeline, key: String, from: Double, to: Double): Pair<Double, Double>? {
        val s = tl.segs.firstOrNull { it.key == key } ?: return null
        return (s.start + interp(s.line.d, s.line.t, from)) to (s.start + interp(s.line.d, s.line.t, to))
    }

    /** Longitudinal acceleration (g) per sample from the speed's time derivative over ±0.5 s, smoothed (lib/corners.ts longAccel). */
    fun longAccel(t: DoubleArray, v: DoubleArray): DoubleArray {
        val n = t.size
        val raw = DoubleArray(n)
        for (i in 0 until n) {
            var a = i
            var b = i
            while (a > 0 && t[i] - t[a - 1] <= 0.5) a--
            while (b < n - 1 && t[b + 1] - t[i] <= 0.5) b++
            raw[i] = if (b > a && t[b] > t[a]) (v[b] - v[a]) / (t[b] - t[a]) / G else 0.0
        }
        // ±1 sample moving average (smooth(raw, 1))
        return DoubleArray(n) { i ->
            val lo = max(0, i - 1)
            val hi = min(n - 1, i + 1)
            var s = 0.0
            for (k in lo..hi) s += raw[k]
            s / (hi - lo + 1)
        }
    }

    /* ------------------------------------------------------------ colours (lib/ramps.ts) */

    val SPEED_STOPS = intArrayOf(0xc8322a, 0xe8662a, 0xf2a93b, 0xf5d94a, 0xddf37a, 0xbdfcc6)
    private val BRAKE_STOPS = intArrayOf(0xf08a80, 0xe2382d, 0xb3140e)
    private val THROTTLE_STOPS = intArrayOf(0xa6edbf, 0x3dd68c, 0x14a15c)
    const val COAST = 0xc4cad2
    private val LEAN_L = intArrayOf(0xeef1f4, 0x7fb2ff, 0x2f6fe0)
    private val LEAN_R = intArrayOf(0xeef1f4, 0xffc46b, 0xe88a10)

    /** RGB (no alpha) along a ramp at fraction f. */
    fun ramp(stops: IntArray, f: Double): Int {
        val x = (if (f.isFinite()) f else 0.0).coerceIn(0.0, 1.0) * (stops.size - 1)
        val i = min(stops.size - 2, floor(x).toInt())
        val k = x - i
        fun ch(c: Int, s: Int) = (c shr s) and 0xFF
        fun mix(s: Int) = (ch(stops[i], s) + (ch(stops[i + 1], s) - ch(stops[i], s)) * k).roundToInt().coerceIn(0, 255)
        return (mix(16) shl 16) or (mix(8) shl 8) or mix(0)
    }

    fun speedColor(v: Double, lo: Double, hi: Double) = ramp(SPEED_STOPS, if (hi > lo) (v - lo) / (hi - lo) else 1.0)

    fun accelColor(g: Double): Int = when {
        g <= -ACCEL_G -> ramp(BRAKE_STOPS, (-g - ACCEL_G) / (BRAKE_FULL - ACCEL_G))
        g >= ACCEL_G -> ramp(THROTTLE_STOPS, (g - ACCEL_G) / (THROTTLE_FULL - ACCEL_G))
        else -> COAST
    }

    fun leanColor(deg: Double, maxDeg: Double): Int {
        val f = if (maxDeg > 0) (deg / maxDeg).coerceIn(-1.0, 1.0) else 0.0
        return if (f < 0) ramp(LEAN_L, -f) else ramp(LEAN_R, f)
    }

    enum class Paint { SPEED, ACCEL, LEAN }

    /** Segment colours (sample i → i + 1) and the legend range, like the website's paint(). */
    class Painted(val colors: IntArray, val lo: Double? = null, val hi: Double? = null, val maxLean: Double? = null)

    fun paint(l: ReplayLine, mode: Paint, from: Double? = null, to: Double? = null): Painted {
        val n = l.size
        if (n < 2) return Painted(IntArray(0))
        if (mode == Paint.ACCEL) {
            val a = l.a
            return Painted(IntArray(n - 1) { i -> accelColor(((a[i] + a[i + 1]) / 2 * 40).roundToInt() / 40.0) })
        }
        val roll = l.roll
        if (mode == Paint.LEAN && roll != null) {
            val m = max(5.0, roll.maxOf { abs(it) })
            return Painted(IntArray(n - 1) { i -> leanColor(((roll[i] + roll[i + 1]) / 2).roundToInt().toDouble(), m) }, maxLean = m)
        }
        var lo: Double
        var hi: Double
        if (from != null && to != null) {
            val vs = l.v.filterIndexed { i, _ -> l.d[i] >= from - 15 && l.d[i] <= to + 15 }
            lo = vs.minOrNull() ?: 0.0
            hi = vs.maxOrNull() ?: 1.0
        } else {
            val sorted = l.v.sorted()
            lo = sorted[floor(sorted.size * 0.02).toInt().coerceIn(0, sorted.size - 1)]
            hi = sorted.last()
        }
        if (!(hi - lo >= 2)) hi = lo + 2
        val q = (hi - lo) / 40
        return Painted(IntArray(n - 1) { i ->
            val v = ((l.v[i] + l.v[i + 1]) / 2).coerceIn(lo, hi)
            speedColor(lo + ((v - lo) / q).roundToInt() * q, lo, hi)
        }, lo, hi)
    }
}
