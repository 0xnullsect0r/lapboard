package dev.nullsect0r.lapboard.core

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sqrt

// Drag timing (docs/spec/modes.md, "Drag"). One state machine for live and offline use:
// Core.analyzeDrag feeds a whole session through the same DragTimer the recorder uses, so the
// phone, the review screen and the worker's drag.py (same rules) agree.

/** Below this the car is stopped; staging, launch and the end of a run all use it. */
internal const val DRAG_STOP_MPS = 0.5

/** Staged = stopped for at least this long. */
internal const val DRAG_STAGE_S = 1.0

/** Launch acceleration floor for the zero-speed extrapolation. */
internal const val DRAG_MIN_ACCEL = 0.5

/** IMU launch: horizontal acceleration change of at least this, sustained [DRAG_IMU_HOLD_S]. */
internal const val DRAG_IMU_G = 0.15
internal const val DRAG_IMU_HOLD_S = 0.1

/** An IMU launch counts when it is at most this long before the GPS launch time. */
internal const val DRAG_IMU_WINDOW_S = 1.0

internal const val DRAG_MAX_RUN_S = 60.0
internal const val DRAG_AFTER_QUARTER_S = 5.0

private const val G = 9.80665

/** Distance splits: key → metres, in order. */
val DRAG_DISTANCES: List<Pair<String, Double>> = listOf(
    "60ft" to 18.288, "330ft" to 100.584, "eighth" to 201.168, "1000ft" to 304.8, "quarter" to 402.336,
)

/** Speed splits from a standstill: key → m/s, in order. */
val DRAG_SPEEDS: List<Pair<String, Double>> = listOf(
    "0-30mph" to 13.4112, "0-60mph" to 26.8224, "0-100kmh" to 27.7778, "0-100mph" to 44.704,
)

/** The rolling split: time from 60 mph to 130 mph. */
const val DRAG_ROLL_KEY = "60-130mph"
internal const val DRAG_ROLL_FROM = 26.8224
internal const val DRAG_ROLL_TO = 58.1152

private class Knot(val t: Double, val v: Double)

/**
 * Live drag timer. Feed fixes (and optionally IMU samples) in time order. Times inside are seconds
 * since [originNanos] (the first fix when null). See [DragTimer] for the contract.
 */
internal class DragTimerImpl(private val originNanos: Long?) : DragTimer {
    private var origin: Long? = originNanos
    private fun sec(tNanos: Long): Double {
        val o = origin ?: tNanos.also { origin = it }
        return (tNanos - o) / 1e9
    }

    private var prev: Knot? = null
    private var slowSince: Double? = null
    private var staged = false

    // IMU launch detection (only while staged)
    private var imuBase: DoubleArray? = null
    private var imuBaseN = 0
    private var onsetCandidate: Double? = null
    private val onsets = ArrayList<Double>()

    // the run being timed
    private var running = false
    private var gpsT0 = 0.0
    private var t0 = 0.0
    private var limitT = Double.MAX_VALUE
    private val knots = ArrayList<Knot>()
    private var current: DragRun? = null
    private val emitted = HashSet<String>()

    private val done = ArrayList<DragRun>()
    override val runs: List<DragRun> get() = done.toList()

    override var state: DragLiveState = DragLiveState(DragPhase.WAITING, 1, null, null, 0.0, 0.0, null, null)
        private set

    override fun onImu(imu: Imu): List<DragEvent> {
        val t = sec(imu.tNanos)
        // horizontal = the two axes other than vertical (Imu.az); values in m/s², gravity removed
        if (!staged || running) { onsetCandidate = null; return emptyList() }
        val base = imuBase
        if (base == null || imuBaseN < 10) {
            // learn the resting bias while staged
            val b = base ?: DoubleArray(2).also { imuBase = it }
            imuBaseN++
            b[0] += (imu.ax - b[0]) / imuBaseN
            b[1] += (imu.ay - b[1]) / imuBaseN
            return emptyList()
        }
        val dx = imu.ax - base[0]
        val dy = imu.ay - base[1]
        val mag = sqrt(dx * dx + dy * dy) / G
        if (mag >= DRAG_IMU_G) {
            val c = onsetCandidate ?: t.also { onsetCandidate = it }
            if (t - c >= DRAG_IMU_HOLD_S - 1e-9 && onsets.lastOrNull() != c) onsets += c
        } else {
            onsetCandidate = null
            // slow drift of the bias while still
            base[0] += (imu.ax - base[0]) * 0.02
            base[1] += (imu.ay - base[1]) * 0.02
        }
        return emptyList()
    }

    override fun onFix(fix: Fix): List<DragEvent> {
        val t = sec(fix.tNanos)
        val v = max(fix.speedMps, 0.0)
        val a = prev
        if (a != null && t <= a.t) return emptyList()
        val b = Knot(t, v)
        prev = b
        val ev = ArrayList<DragEvent>()
        if (running) {
            onRunFix(b, ev)
        } else if (a != null && staged && v >= DRAG_STOP_MPS) {
            launch(a, b, ev)
        }
        if (!running) {
            if (v < DRAG_STOP_MPS) {
                val since = slowSince ?: t.also { slowSince = it }
                if (!staged && t - since >= DRAG_STAGE_S - 1e-9) {
                    staged = true
                    imuBase = null; imuBaseN = 0; onsets.clear(); onsetCandidate = null
                    ev += DragEvent.Staged(t)
                }
            } else {
                slowSince = null
                staged = false
            }
        }
        updateState(b)
        return ev
    }

    private fun launch(a: Knot, b: Knot, ev: MutableList<DragEvent>) {
        val dt = b.t - a.t
        val tc = a.t + (DRAG_STOP_MPS - a.v) / (b.v - a.v) * dt
        val acc = max((b.v - a.v) / dt, DRAG_MIN_ACCEL)
        gpsT0 = tc - DRAG_STOP_MPS / acc
        val imuT0 = onsets.firstOrNull { it >= gpsT0 - DRAG_IMU_WINDOW_S - 1e-9 && it <= gpsT0 + 1e-9 }
        t0 = imuT0 ?: gpsT0
        running = true
        staged = false
        slowSince = null
        limitT = t0 + DRAG_MAX_RUN_S
        knots.clear()
        knots += Knot(t0, 0.0)
        if (a.t > t0) knots += a
        knots += b
        emitted.clear()
        current = null
        ev += DragEvent.Launched(done.size + 1, t0)
        recompute(ev)
        if (running && b.t >= limitT) endRun(ev)
    }

    private fun onRunFix(b: Knot, ev: MutableList<DragEvent>) {
        knots += b
        recompute(ev)
        val r = current
        val quarter = r?.splits?.get("quarter")
        if (quarter != null) limitT = minOf(limitT, t0 + quarter.timeS + DRAG_AFTER_QUARTER_S)
        if (b.v < DRAG_STOP_MPS || b.t >= limitT) {
            if (b.t > limitT) { // clip the last interval at the limit
                val last = knots.removeAt(knots.size - 1)
                val p = knots.last()
                val u = (limitT - p.t) / (last.t - p.t)
                knots += Knot(limitT, p.v + u * (last.v - p.v))
                recompute(ev)
            }
            endRun(ev)
            if (b.v < DRAG_STOP_MPS) slowSince = b.t
        }
    }

    private fun endRun(ev: MutableList<DragEvent>) {
        running = false
        val r = current
        if (r != null && r.splits.containsKey("60ft")) {
            done += r
            ev += DragEvent.RunFinished(r)
        } else {
            ev += DragEvent.RunDiscarded(done.size + 1, r?.distanceM ?: 0.0)
        }
        current = null
    }

    /** Rebuilds the current run from its knots and emits splits that are new. */
    private fun recompute(ev: MutableList<DragEvent>) {
        val r = dragRun(done.size + 1, t0, knots)
        current = r
        for ((k, _) in DRAG_DISTANCES) {
            val s = r.splits[k] ?: continue
            if (emitted.add(k)) ev += DragEvent.Split(r.run, k, s.timeS, s.speedMps)
        }
        for ((k, s) in r.speedSplits) if (emitted.add(k)) ev += DragEvent.SpeedSplit(r.run, k, s)
    }

    private fun updateState(b: Knot) {
        val r = current
        val phase = when { running -> DragPhase.RUNNING; staged -> DragPhase.STAGED; else -> DragPhase.WAITING }
        state = DragLiveState(
            phase = phase,
            run = done.size + 1,
            t0S = if (running) t0 else null,
            elapsedS = if (running) b.t - t0 else null,
            distanceM = r?.distanceM ?: 0.0,
            speedMps = b.v,
            current = if (running) r else null,
            lastRun = done.lastOrNull(),
        )
    }
}

/** Splits, speed splits, top speed and distance of a run from its speed knots (first = t0 at 0 m/s). */
private fun dragRun(run: Int, t0: Double, knots: List<Knot>): DragRun {
    val splits = LinkedHashMap<String, DragSplit>()
    val speeds = LinkedHashMap<String, Double>()
    var dist = 0.0
    var vmax = 0.0
    var di = 0
    var rollFrom: Double? = null
    var rollTo: Double? = null
    var si = 0
    for (k in 1 until knots.size) {
        val p = knots[k - 1]
        val q = knots[k]
        val dt = q.t - p.t
        if (dt <= 0) continue
        val acc = (q.v - p.v) / dt
        val seg = (p.v + q.v) / 2 * dt
        // distance splits inside this interval: d(τ) = dist + p.v τ + acc τ² / 2
        while (di < DRAG_DISTANCES.size && dist + seg >= DRAG_DISTANCES[di].second) {
            val (key, target) = DRAG_DISTANCES[di]
            val need = target - dist
            val tau = solveTau(p.v, acc, need, dt)
            splits[key] = DragSplit(p.t + tau - t0, p.v + acc * tau)
            di++
        }
        // speed splits: first moment speed reaches the target (linear speed inside the interval)
        while (si < DRAG_SPEEDS.size && q.v >= DRAG_SPEEDS[si].second) {
            val target = DRAG_SPEEDS[si].second
            speeds[DRAG_SPEEDS[si].first] = crossTime(p, q, target) - t0
            si++
        }
        if (rollFrom == null && q.v >= DRAG_ROLL_FROM) rollFrom = crossTime(p, q, DRAG_ROLL_FROM)
        if (rollTo == null && q.v >= DRAG_ROLL_TO) rollTo = crossTime(p, q, DRAG_ROLL_TO)
        dist += seg
        vmax = max(vmax, q.v)
    }
    if (rollFrom != null && rollTo != null) speeds[DRAG_ROLL_KEY] = rollTo - rollFrom
    return DragRun(run, t0, splits, speeds, vmax, dist)
}

private fun crossTime(p: Knot, q: Knot, v: Double): Double =
    if (p.v >= v) p.t else p.t + (v - p.v) / (q.v - p.v) * (q.t - p.t)

/** Smallest τ in [0, dt] with v0 τ + a τ² / 2 = d. */
private fun solveTau(v0: Double, a: Double, d: Double, dt: Double): Double {
    if (d <= 0) return 0.0
    val tau = if (abs(a) < 1e-9) {
        if (v0 <= 0) dt else d / v0
    } else {
        val disc = v0 * v0 + 2 * a * d
        if (disc < 0) dt else (-v0 + sqrt(disc)) / a
    }
    return tau.coerceIn(0.0, dt)
}

internal fun newDragTimer(originNanos: Long?): DragTimer = DragTimerImpl(originNanos)

/** Offline: feeds fixes (and IMU samples, if any) in time order through a [DragTimer]. */
internal fun analyzeDragSession(fixes: List<Fix>, imu: List<Imu>): List<DragRun> {
    val sorted = fixes.sortedBy { it.tNanos }
    if (sorted.isEmpty()) return emptyList()
    val timer = DragTimerImpl(sorted.first().tNanos)
    val samples = imu.sortedBy { it.tNanos }
    var j = 0
    for (f in sorted) {
        while (j < samples.size && samples[j].tNanos <= f.tNanos) timer.onImu(samples[j++])
        timer.onFix(f)
    }
    return timer.runs
}
