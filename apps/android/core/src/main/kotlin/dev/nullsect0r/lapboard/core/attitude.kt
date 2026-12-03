package dev.nullsect0r.lapboard.core

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

// Roll / pitch in every mode (docs/spec/recording-screen.md, "Angle / bank sensing"): a
// complementary filter of gyroscope and accelerometer, relative to the mount captured at the start.

/** Standard gravity, m/s². */
internal const val ATT_G = 9.80665

/** Complementary filter time constant: α = τ / (τ + dt) ≈ 0.98 at 50 Hz. */
internal const val ATT_TAU_S = 1.0

/** Accelerometer low-pass (vibration) before it's used as the gravity reference. */
internal const val ATT_ACC_TAU_S = 0.1

/** The accelerometer is only trusted when |a| is within this of 1 g… */
internal const val ATT_G_TOLERANCE = 0.1

/** …and the car is slower than this… */
internal const val ATT_SLOW_MPS = 3.0

/** …or barely turning (yaw rate about the vertical, rad/s; 2°/s). */
internal const val ATT_YAW_STILL = 0.035

/** …and not speeding up or braking hard (from GPS speed, in g), when fixes say. */
internal const val ATT_LONG_G = 0.1

/** Level = the accelerometer averaged over this long at the start. */
internal const val ATT_LEVEL_S = 2.0

/** Stationary for the level capture (the trail tracker's rule). */
internal const val ATT_STILL_MPS = 0.5

/**
 * See [AttitudeFilter]. The estimate is the "up" direction in device axes (what the accelerometer
 * reads at rest, normalised). Each gyro sample rotates it by the body's rotation; each trusted
 * accelerometer sample pulls it towards the low-passed reading. Roll and pitch then compare it with
 * the mount frame: up = the level reading, forward = device −Z (out of the back camera) flattened
 * onto the horizontal plane (device +Y when the phone lies flat), left = up × forward. The same
 * frame and signs as [TrailTrackerImpl] and the worker's trail.py: roll + = right side down,
 * pitch + = nose up.
 */
internal class AttitudeFilterImpl : AttitudeFilter {
    private val v = DoubleArray(3)           // estimated up, unit, device axes
    private var hasV = false
    private val acc = DoubleArray(3)         // low-passed accelerometer
    private var accT: Long? = null
    private var gyroT: Long? = null
    private val bias = DoubleArray(3)
    private val omega = DoubleArray(3)       // latest bias-corrected rate

    // level capture
    private var firstT: Long? = null
    private val accSum = DoubleArray(3)
    private var accN = 0
    private val gyroSum = DoubleArray(3)
    private var gyroN = 0
    private var movedAtStart = false

    private var up: DoubleArray? = null
    private var fwd: DoubleArray? = null
    private var left: DoubleArray? = null

    private var speed = 0.0
    private var longG: Double? = null
    private var lastFix: Fix? = null

    private var roll: Double? = null
    private var pitch: Double? = null
    private var maxRoll: Double? = null
    private var minRoll: Double? = null
    private var maxPitch: Double? = null
    private var minPitch: Double? = null

    override fun onGyro(tNanos: Long, gx: Float, gy: Float, gz: Float) {
        val raw = doubleArrayOf(gx.toDouble(), gy.toDouble(), gz.toDouble())
        if (up == null && firstT != null) { gyroSum[0] += raw[0]; gyroSum[1] += raw[1]; gyroSum[2] += raw[2]; gyroN++ }
        omega[0] = raw[0] - bias[0]; omega[1] = raw[1] - bias[1]; omega[2] = raw[2] - bias[2]
        val last = gyroT
        gyroT = tNanos
        if (last == null || !hasV) return
        val dt = ((tNanos - last) / 1e9).coerceIn(0.0, 0.1)
        // A world-fixed vector seen from the body turns the other way: rotate by −ω·dt.
        val w = norm(omega)
        val angle = w * dt
        if (angle < 1e-12) return
        val k = doubleArrayOf(-omega[0] / w, -omega[1] / w, -omega[2] / w)
        rotate(v, k, angle)
        normalize(v)
        update()
    }

    override fun onAccel(tNanos: Long, ax: Float, ay: Float, az: Float) {
        val x = ax.toDouble(); val y = ay.toDouble(); val z = az.toDouble()
        val last = accT
        accT = tNanos
        if (last == null) {
            acc[0] = x; acc[1] = y; acc[2] = z
            firstT = tNanos
        } else {
            val dt = ((tNanos - last) / 1e9).coerceIn(0.0, 0.5)
            val k = 1 - exp(-dt / ATT_ACC_TAU_S)
            acc[0] += (x - acc[0]) * k; acc[1] += (y - acc[1]) * k; acc[2] += (z - acc[2]) * k
        }
        if (!hasV) {
            val n = sqrt(x * x + y * y + z * z)
            if (n < 1.0) return
            v[0] = x / n; v[1] = y / n; v[2] = z / n
            hasV = true
        }

        if (up == null) {
            accSum[0] += x; accSum[1] += y; accSum[2] += z; accN++
            if ((tNanos - firstT!!) / 1e9 >= ATT_LEVEL_S - 1e-9) captureLevel()
        }

        // Complementary step: pull towards the accelerometer only when it shows gravity alone.
        if (last != null && trustAccel()) {
            val dt = ((tNanos - last) / 1e9).coerceIn(0.0, 0.5)
            val n = norm(acc)
            val k = dt / (ATT_TAU_S + dt)
            for (i in 0..2) v[i] += (acc[i] / n - v[i]) * k
            normalize(v)
        }
        update()
    }

    private fun trustAccel(): Boolean {
        val n = norm(acc)
        if (abs(n / ATT_G - 1) > ATT_G_TOLERANCE) return false
        if (longG?.let { abs(it) > ATT_LONG_G } == true) return false
        if (speed < ATT_SLOW_MPS) return true
        if (gyroT == null) return true // no gyroscope: nothing better to go on
        val yaw = omega[0] * v[0] + omega[1] * v[1] + omega[2] * v[2]
        return abs(yaw) < ATT_YAW_STILL
    }

    private fun captureLevel() {
        val n = sqrt(accSum[0] * accSum[0] + accSum[1] * accSum[1] + accSum[2] * accSum[2])
        if (n < 1e-6) return
        val u = doubleArrayOf(accSum[0] / n, accSum[1] / n, accSum[2] / n)
        if (!movedAtStart && gyroN > 0) {
            for (i in 0..2) bias[i] = gyroSum[i] / gyroN
            v[0] = u[0]; v[1] = u[1]; v[2] = u[2]
        }
        var f = doubleArrayOf(0.0, 0.0, -1.0)
        var d = dot(f, u)
        f = doubleArrayOf(f[0] - d * u[0], f[1] - d * u[1], f[2] - d * u[2])
        if (norm(f) < 0.2) { // lying flat: the top edge points forward
            f = doubleArrayOf(0.0, 1.0, 0.0)
            d = dot(f, u)
            f = doubleArrayOf(f[0] - d * u[0], f[1] - d * u[1], f[2] - d * u[2])
        }
        normalize(f)
        up = u
        fwd = f
        left = cross(u, f)
    }

    private fun update() {
        val u = up ?: return
        val f = fwd!!; val l = left!!
        val gf = dot(v, f); val gl = dot(v, l); val gu = dot(v, u)
        val p = Math.toDegrees(atan2(gf, sqrt(gl * gl + gu * gu)))
        val r = Math.toDegrees(atan2(gl, gu))
        pitch = p; roll = r
        maxPitch = max(maxPitch ?: p, p); minPitch = min(minPitch ?: p, p)
        maxRoll = max(maxRoll ?: r, r); minRoll = min(minRoll ?: r, r)
    }

    override fun onFix(fix: Fix) {
        val prev = lastFix
        if (prev != null) {
            val dt = (fix.tNanos - prev.tNanos) / 1e9
            if (dt in 0.05..3.0) longG = (fix.speedMps - prev.speedMps) / dt / ATT_G
        }
        lastFix = fix
        speed = fix.speedMps
        if (up == null && firstT != null && fix.speedMps >= ATT_STILL_MPS) movedAtStart = true
    }

    override val state: AttitudeState get() = AttitudeState(
        levelCaptured = up != null,
        rollDeg = roll,
        pitchDeg = pitch,
        summary = AttitudeSummary(maxRoll, minRoll, maxPitch, minPitch, up != null && movedAtStart),
    )

    private companion object {
        fun dot(a: DoubleArray, b: DoubleArray) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
        fun norm(a: DoubleArray) = sqrt(dot(a, a))
        fun normalize(a: DoubleArray) { val n = norm(a); if (n > 1e-12) { a[0] /= n; a[1] /= n; a[2] /= n } }
        fun cross(a: DoubleArray, b: DoubleArray) = doubleArrayOf(
            a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
        )

        /** Rodrigues: rotates [v] in place about unit axis [k] by [angle] radians. */
        fun rotate(v: DoubleArray, k: DoubleArray, angle: Double) {
            val c = cos(angle); val s = sin(angle)
            val kxv = cross(k, v)
            val kv = dot(k, v)
            for (i in 0..2) v[i] = v[i] * c + kxv[i] * s + k[i] * kv * (1 - c)
        }
    }
}

internal fun newAttitudeFilter(): AttitudeFilter = AttitudeFilterImpl()
