package dev.nullsect0r.lapboard.core

import kotlin.math.atan2
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

// Trail (4x4) attitude: pitch and roll from the accelerometer's gravity vector, relative to the
// mount captured while the vehicle stood still (docs/spec/modes.md, "Trail").

/** Gravity low-pass time constant, seconds. */
internal const val TRAIL_TAU_S = 0.5

/** Level = the gravity vector averaged over this long while stationary. */
internal const val TRAIL_LEVEL_S = 2.0

/** Stationary = GPS speed under this (or no fix yet). */
internal const val TRAIL_STILL_MPS = 1.0

/** With no stationary stretch by then, the mean of every sample so far is taken as level. */
internal const val TRAIL_LEVEL_FALLBACK_S = 30.0

/** Altitude changes smaller than this (GPS noise) don't count towards climb / descent. */
internal const val TRAIL_ALT_STEP_M = 2.0

/**
 * See [TrailTracker]. Mount frame: up = the level gravity reading; forward = the device's −Z axis
 * (out of the back camera, the usual windscreen mount) flattened onto the horizontal plane, or the
 * device's +Y axis (top edge) when the phone lies flat; left = up × forward.
 */
internal class TrailTrackerImpl : TrailTracker {
    private val g = DoubleArray(3)
    private var gT: Long? = null
    private var firstT: Long? = null

    // level capture
    private val win = DoubleArray(3)
    private var winN = 0
    private var winStart: Long? = null
    private val all = DoubleArray(3)
    private var allN = 0
    private var still = true

    private var up: DoubleArray? = null
    private var fwd: DoubleArray? = null
    private var left: DoubleArray? = null

    private var pitch: Double? = null
    private var roll: Double? = null
    private var maxPitch: Double? = null
    private var minPitch: Double? = null
    private var maxRoll: Double? = null
    private var minRoll: Double? = null

    private var altAnchor: Double? = null
    private var alt: Double? = null
    private var climb = 0.0
    private var descent = 0.0
    private var speed = 0.0

    override fun onImu(imu: Imu) {
        val t = imu.tNanos
        val x = imu.ax.toDouble(); val y = imu.ay.toDouble(); val z = imu.az.toDouble()
        val last = gT
        if (last == null) {
            g[0] = x; g[1] = y; g[2] = z
            firstT = t
        } else {
            val dt = ((t - last) / 1e9).coerceIn(0.0, 0.5)
            val k = 1 - exp(-dt / TRAIL_TAU_S)
            g[0] += (x - g[0]) * k; g[1] += (y - g[1]) * k; g[2] += (z - g[2]) * k
        }
        gT = t

        if (up == null) {
            all[0] += x; all[1] += y; all[2] += z; allN++
            if (still) {
                if (winStart == null) winStart = t
                win[0] += x; win[1] += y; win[2] += z; winN++
                if ((t - winStart!!) / 1e9 >= TRAIL_LEVEL_S - 1e-9) setLevel(win[0] / winN, win[1] / winN, win[2] / winN)
            }
            if (up == null && (t - firstT!!) / 1e9 >= TRAIL_LEVEL_FALLBACK_S) setLevel(all[0] / allN, all[1] / allN, all[2] / allN)
        }
        val u = up ?: return
        val f = fwd!!; val l = left!!
        val gf = dot(g, f); val gl = dot(g, l); val gu = dot(g, u)
        pitch = Math.toDegrees(atan2(gf, sqrt(gl * gl + gu * gu)))
        roll = Math.toDegrees(atan2(gl, gu))
        val p = pitch!!; val r = roll!!
        maxPitch = max(maxPitch ?: p, p); minPitch = min(minPitch ?: p, p)
        maxRoll = max(maxRoll ?: r, r); minRoll = min(minRoll ?: r, r)
    }

    private fun setLevel(x: Double, y: Double, z: Double) {
        val n = sqrt(x * x + y * y + z * z)
        if (n < 1e-6) return
        val u = doubleArrayOf(x / n, y / n, z / n)
        // device −Z flattened onto the horizontal plane
        var f = doubleArrayOf(0.0, 0.0, -1.0)
        var d = dot(f, u)
        f = doubleArrayOf(f[0] - d * u[0], f[1] - d * u[1], f[2] - d * u[2])
        if (norm(f) < 0.2) { // lying flat: the top edge points forward
            f = doubleArrayOf(0.0, 1.0, 0.0)
            d = dot(f, u)
            f = doubleArrayOf(f[0] - d * u[0], f[1] - d * u[1], f[2] - d * u[2])
        }
        val fn = norm(f)
        f = doubleArrayOf(f[0] / fn, f[1] / fn, f[2] / fn)
        up = u
        fwd = f
        left = cross(u, f)
    }

    override fun onFix(fix: Fix) {
        speed = fix.speedMps
        still = fix.speedMps < TRAIL_STILL_MPS
        if (!still && up == null) { winStart = null; winN = 0; win.fill(0.0) }
        val a = fix.altM ?: return
        alt = a
        val anchor = altAnchor
        if (anchor == null) { altAnchor = a; return }
        if (a - anchor >= TRAIL_ALT_STEP_M) { climb += a - anchor; altAnchor = a }
        else if (anchor - a >= TRAIL_ALT_STEP_M) { descent += anchor - a; altAnchor = a }
    }

    override val state: TrailState get() = TrailState(
        levelCaptured = up != null,
        pitchDeg = pitch, rollDeg = roll,
        speedMps = speed, altM = alt,
        summary = summary(),
    )

    override fun summary() = TrailSummary(maxPitch, minPitch, maxRoll, minRoll, climb, descent)

    override fun mountAccelG(): Triple<Float, Float, Float>? {
        val u = up ?: return null
        if (gT == null) return null
        val n = G_STD
        // (rearward, left, up): the spec's pitch = atan2(−X, √(Y²+Z²)), roll = atan2(Y, Z) apply as written
        return Triple((-dot(g, fwd!!) / n).toFloat(), (dot(g, left!!) / n).toFloat(), (dot(g, u) / n).toFloat())
    }

    private companion object {
        const val G_STD = 9.80665
        fun dot(a: DoubleArray, b: DoubleArray) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
        fun norm(a: DoubleArray) = sqrt(dot(a, a))
        fun cross(a: DoubleArray, b: DoubleArray) = doubleArrayOf(
            a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
        )
    }
}

internal fun newTrailTracker(): TrailTracker = TrailTrackerImpl()

/** Pitch and roll of a trail CSV's accel columns as written by [TrailTracker.mountAccelG]. */
internal fun trailAnglesOf(x: Double, y: Double, z: Double): Pair<Double, Double> =
    Math.toDegrees(atan2(-x, sqrt(y * y + z * z))) to Math.toDegrees(atan2(y, z))
