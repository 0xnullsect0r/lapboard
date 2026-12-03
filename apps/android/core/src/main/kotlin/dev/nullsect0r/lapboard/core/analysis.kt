package dev.nullsect0r.lapboard.core

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.sign

// Offline session analysis: the same lap/sector timing as the Python worker's
// Telemetry + apply_definition + analyze, over a smoothed path through the fixes.

/** Coarse sampling step for finding visits, seconds (worker: 20 Hz). */
private const val COARSE_STEP_S = 0.05

/** Closest-approach refinement step, seconds (worker: 2 ms). */
private const val FINE_STEP_S = 0.002

/** Distance/vmax integration rate (worker's trace: 4 Hz). */
private const val TRACE_HZ = 4.0

/**
 * Piecewise cubic Hermite interpolating polynomial with Fritsch–Carlson slopes; a port of
 * scipy.interpolate.PchipInterpolator (including its end conditions) so smoothed paths match the
 * worker's. Evaluating outside [x] extrapolates the end polynomials, like scipy.
 */
internal class Pchip(private val x: DoubleArray, private val y: DoubleArray) {
    private val d = DoubleArray(x.size)

    init {
        require(x.size == y.size && x.size >= 2) { "pchip needs at least two points" }
        val n = x.size
        val h = DoubleArray(n - 1) { x[it + 1] - x[it] }
        val m = DoubleArray(n - 1) { (y[it + 1] - y[it]) / h[it] }
        if (n == 2) {
            d[0] = m[0]; d[1] = m[0]
        } else {
            for (k in 1 until n - 1) {
                val m0 = m[k - 1]; val m1 = m[k]
                d[k] = if (sign(m0) != sign(m1) || m0 == 0.0 || m1 == 0.0) 0.0 else {
                    val w1 = 2 * h[k] + h[k - 1]
                    val w2 = h[k] + 2 * h[k - 1]
                    (w1 + w2) / (w1 / m0 + w2 / m1)
                }
            }
            d[0] = edge(h[0], h[1], m[0], m[1])
            d[n - 1] = edge(h[n - 2], h[n - 3], m[n - 2], m[n - 3])
        }
    }

    private fun edge(h0: Double, h1: Double, m0: Double, m1: Double): Double {
        val e = ((2 * h0 + h1) * m0 - h0 * m1) / (h0 + h1)
        return when {
            sign(e) != sign(m0) -> 0.0
            sign(m0) != sign(m1) && abs(e) > 3 * abs(m0) -> 3 * m0
            else -> e
        }
    }

    operator fun invoke(t: Double): Double {
        val k = segment(t)
        val h = x[k + 1] - x[k]
        val s = (t - x[k]) / h
        val s2 = s * s; val s3 = s2 * s
        return (2 * s3 - 3 * s2 + 1) * y[k] + (s3 - 2 * s2 + s) * h * d[k] +
            (-2 * s3 + 3 * s2) * y[k + 1] + (s3 - s2) * h * d[k + 1]
    }

    private fun segment(t: Double): Int {
        if (t <= x[1]) return 0
        if (t >= x[x.size - 2]) return x.size - 2
        var lo = 1
        var hi = x.size - 2
        while (lo < hi) { // largest k with x[k] <= t
            val mid = (lo + hi + 1) ushr 1
            if (x[mid] <= t) lo = mid else hi = mid - 1
        }
        return lo
    }
}

/** Smooth path through a session's fixes; times are seconds since the first fix. */
internal class SmoothPath(fixes: List<Fix>) {
    val tEnd: Double
    private val latF: Pchip
    private val lonF: Pchip
    private val speedF: Pchip
    private val headingRadF: Pchip

    init {
        val sorted = fixes.sortedBy { it.tNanos }
        val t0 = sorted.first().tNanos
        // drop fixes with repeated timestamps (the worker keeps diff > 1 µs)
        val kept = ArrayList<Fix>(sorted.size)
        for (f in sorted) if (kept.isEmpty() || (f.tNanos - kept.last().tNanos) > 1_000L) kept += f
        require(kept.size >= 2) { "need at least two fixes" }
        val t = DoubleArray(kept.size) { (kept[it].tNanos - t0) / 1e9 }
        tEnd = t.last()
        latF = Pchip(t, DoubleArray(kept.size) { kept[it].lat })
        lonF = Pchip(t, DoubleArray(kept.size) { kept[it].lon })
        speedF = Pchip(t, DoubleArray(kept.size) { max(kept[it].speedMps, 0.0) })
        headingRadF = Pchip(t, unwrap(DoubleArray(kept.size) { Math.toRadians(headingOf(kept, it)) }))
    }

    fun lat(t: Double) = latF(t)
    fun lon(t: Double) = lonF(t)
    fun speed(t: Double) = speedF(t)
    fun headingDeg(t: Double) = normDeg(Math.toDegrees(headingRadF(t)))

    private companion object {
        /** The fix's heading, or the direction of travel through it when the fix has none. */
        fun headingOf(f: List<Fix>, i: Int): Double = f[i].headingDeg ?: run {
            val a = f[maxOf(0, i - 1)]
            val b = f[minOf(f.size - 1, i + 1)]
            bearingDeg(a.lat, a.lon, b.lat, b.lon)
        }

        /** numpy.unwrap: removes jumps larger than π between consecutive angles. */
        fun unwrap(r: DoubleArray): DoubleArray {
            val out = r.copyOf()
            var correction = 0.0
            for (i in 1 until r.size) {
                val dd = r[i] - r[i - 1]
                var mod = ((dd + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI
                if (mod == -Math.PI && dd > 0) mod = Math.PI
                if (abs(dd) >= Math.PI) correction += mod - dd
                out[i] = r[i] + correction
            }
            return out
        }
    }
}

/** The worker's point_passes: closest approach during each visit inside the radius, to 2 ms. */
internal fun offlinePasses(path: SmoothPath, p: TimingPoint, kind: PointKind, split: Int): List<Pass> {
    val n = floor(path.tEnd / COARSE_STEP_S).toInt().let { if (it * COARSE_STEP_S < path.tEnd) it + 1 else it }
    if (n < 3) return emptyList()
    val kx = cos(Math.toRadians(p.lat))
    fun degDist(t: Double) = hypot((path.lon(t) - p.lon) * kx, path.lat(t) - p.lat)
    val dist = DoubleArray(n) { degDist(it * COARSE_STEP_S) * M_PER_DEG }
    val out = ArrayList<Pass>()
    var i = 0
    while (i < n) {
        if (dist[i] > p.radiusM) { i++; continue }
        var j = i
        var k = i
        while (j < n && dist[j] <= p.radiusM) {
            if (dist[j] < dist[k]) k = j
            j++
        }
        // refine around the coarse minimum
        val tk = k * COARSE_STEP_S
        val lo = max(0.0, tk - COARSE_STEP_S)
        val hi = minOf(path.tEnd, tk + COARSE_STEP_S)
        var tc = tk
        var best = Double.MAX_VALUE
        var s = 0
        while (lo + s * FINE_STEP_S < hi) {
            val ts = lo + s * FINE_STEP_S
            val d = degDist(ts)
            if (d < best) { best = d; tc = ts }
            s++
        }
        if (passAccepted(p, path.headingDeg(tc), path.speed(tc)) && (out.isEmpty() || tc - out.last().t >= MIN_GAP_S)) {
            out += Pass(tc, kind, split)
        }
        i = j
    }
    return out
}

/** Laps and sectors from the worker's sector marks (analyze.py), plus distance and top speed. */
internal fun analyzeSession(fixes: List<Fix>, definition: TrackDefinition?): SessionAnalysis {
    if (fixes.size < 2) return SessionAnalysis(listOf(LapResult(0, 0.0, null, null)), emptyList(), null, 0.0, 0.0)
    val path = SmoothPath(fixes)

    // distance integrates the smoothed speed (trapezoid at TRACE_HZ), vmax over the 20 Hz grid
    var distance = 0.0
    var prevV = max(path.speed(0.0), 0.0)
    val dt = 1.0 / TRACE_HZ
    var t = dt
    while (t < path.tEnd) {
        val v = max(path.speed(t), 0.0)
        distance += (v + prevV) / 2 * dt
        prevV = v
        t += dt
    }
    var vmax = 0.0
    var g = 0.0
    while (g < path.tEnd) { vmax = max(vmax, path.speed(g)); g += COARSE_STEP_S }

    if (definition == null) {
        return SessionAnalysis(listOf(LapResult(0, 0.0, null, null)), emptyList(), null, distance, vmax)
    }

    val passes = timingPoints(definition).flatMap { (p, k, i) -> offlinePasses(path, p, k, i) }.sortedWith(passOrder)
    val seq = LapSequencer(definition.mode, definition.splits.size)
    if (startsOnMovement(definition)) {
        // runs open on movement: walk the fixes, letting the point passes before each fix land first
        val movement = MovementStart()
        val sorted = fixes.sortedBy { it.tNanos }
        val t0 = sorted.first().tNanos
        var i = 0
        var lastT = Double.NEGATIVE_INFINITY
        for (f in sorted) {
            val t = (f.tNanos - t0) / 1e9
            if (t <= lastT) continue
            lastT = t
            while (i < passes.size && passes[i].t <= t) seq.onPass(passes[i++])
            if (movement.onFix(t, f.speedMps, seq.timing)) seq.onPass(Pass(t, PointKind.START, 0))
        }
        while (i < passes.size) seq.onPass(passes[i++])
    } else {
        passes.forEach { seq.onPass(it) }
    }

    val nums = seq.lapStarts.keys.sorted()
    val laps = nums.mapIndexed { idx, num ->
        val start = seq.lapStarts.getValue(num)
        val time = seq.lapTimes[num]
        val end = when {
            time != null -> start + time
            idx + 1 < nums.size -> seq.lapStarts.getValue(nums[idx + 1])
            else -> null
        }
        LapResult(num, start, end, time)
    }

    val nSec = definition.sectorCount
    val sectors = seq.marks.zipWithNext().mapNotNull { (a, b) ->
        if (a.lap < 1 || a.sector < 1 || a.sector > nSec) return@mapNotNull null // out lap / after a segment finish
        val ok = (b.lap == a.lap && b.sector == a.sector + 1) || (b.lap == a.lap + 1 && b.sector == 1 && a.sector == nSec)
        SectorResult(a.lap, a.sector, a.t, b.t, b.t - a.t, ok)
    }
    return SessionAnalysis(laps, sectors, seq.lapTimes.values.minOrNull(), distance, vmax)
}
