package dev.nullsect0r.lapboard.core

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * Synthetic drives for the fused roll / pitch. The phone sits in the usual landscape windscreen
 * mount: device +X = car up, +Y = car left, −Z = car forward. The simulator keeps the true "up"
 * direction in device axes, turns it with the body rate in fine steps, and makes the readings a
 * phone would: accelerometer = specific force (gravity + the car's acceleration) with vibration
 * noise, gyroscope = body rate + bias + noise, GPS speed at 10 Hz.
 */
class AttitudeTest {
    private class Sim(val gyro: Boolean = true, seed: Int = 7) {
        val f = AttitudeFilterImpl()
        val rnd = Random(seed)
        val up = doubleArrayOf(1.0, 0.0, 0.0)          // true up in device axes
        val fwd = doubleArrayOf(0.0, 0.0, -1.0)        // car forward in device axes (fixed mount)
        var t = 0L                                      // ns
        var speed = 0.0
        val bias = doubleArrayOf(0.004, -0.003, 0.002) // rad/s
        val rolls = ArrayList<Pair<Double, Double?>>()  // (time s, filter roll)
        val pitches = ArrayList<Pair<Double, Double?>>()
        private var nextFix = 0L

        fun gauss() = sqrt(-2 * kotlin.math.ln(rnd.nextDouble().coerceAtLeast(1e-12))) * cos(2 * Math.PI * rnd.nextDouble())

        /**
         * Runs [seconds] at 100 Hz. [omega] = body rate (device axes, rad/s) as a function of time
         * in the segment; [accel] = longitudinal acceleration m/s².
         */
        fun run(seconds: Double, accel: Double = 0.0, omega: (Double) -> DoubleArray = { doubleArrayOf(0.0, 0.0, 0.0) }) {
            val steps = (seconds * 100).toInt()
            for (s in 0 until steps) {
                val ts = s / 100.0
                val w = omega(ts)
                // true kinematics in 10 fine steps
                repeat(10) {
                    val dt = 0.001
                    val c = cross(w, up)
                    for (i in 0..2) up[i] -= c[i] * dt
                    normalize(up)
                    speed = (speed + accel * dt).coerceAtLeast(0.0)
                }
                t += 10_000_000L
                // specific force: gravity along up, centripetal ω×fwd·v, longitudinal a·fwd
                val wf = cross(w, fwd)
                val sf = DoubleArray(3) { ATT_G * up[it] + wf[it] * speed + fwd[it] * accel + 0.3 * gauss() }
                f.onAccel(t, sf[0].toFloat(), sf[1].toFloat(), sf[2].toFloat())
                if (gyro) {
                    val gw = DoubleArray(3) { w[it] + bias[it] + 0.01 * gauss() }
                    f.onGyro(t + 1_000_000L, gw[0].toFloat(), gw[1].toFloat(), gw[2].toFloat())
                }
                if (t >= nextFix) {
                    f.onFix(Fix(t, 45.0, -123.0, 100.0, speed, 0.0, 3.0, 0L))
                    nextFix = t + 100_000_000L
                }
                rolls += t / 1e9 to f.state.rollDeg
                pitches += t / 1e9 to f.state.pitchDeg
            }
        }

        fun roll() = f.state.rollDeg!!
        fun pitch() = f.state.pitchDeg!!

        companion object {
            fun cross(a: DoubleArray, b: DoubleArray) = doubleArrayOf(
                a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
            )
            fun normalize(a: DoubleArray) { val n = sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); for (i in 0..2) a[i] /= n }
        }
    }

    /** Stationary 2 s for the level, then up to [v] m/s at 2 m/s² (0.2 g: a strong pull for a road car). */
    private fun Sim.levelAndGo(v: Double) {
        run(2.5)
        assertTrue(f.state.levelCaptured)
        run(v / 2.0, accel = 2.0)
        run(3.0)
    }

    private fun maxAbs(xs: List<Pair<Double, Double?>>, from: Double, to: Double) =
        xs.filter { it.first in from..to }.maxOf { abs(it.second ?: 0.0) }

    @Test
    fun `sustained 0_8 g turn on flat ground does not read as roll`() {
        val sim = Sim()
        sim.levelAndGo(20.0)
        val t0 = sim.t / 1e9
        val yaw = 0.8 * ATT_G / 20.0 // rad/s about car up (device +X): a left turn at 0.8 g
        sim.run(20.0) { doubleArrayOf(yaw, 0.0, 0.0) }
        val t1 = sim.t / 1e9
        sim.run(5.0)
        assertTrue(maxAbs(sim.rolls, t0, t1) < 1.5, "roll in the turn: ${maxAbs(sim.rolls, t0, t1)}")
        assertTrue(maxAbs(sim.pitches, t0, t1) < 1.5, "pitch in the turn: ${maxAbs(sim.pitches, t0, t1)}")
        assertTrue(abs(sim.roll()) < 1.0, "roll after: ${sim.roll()}")
    }

    @Test
    fun `gentle 0_3 g turn that passes the 1 g test is held off by the yaw gate`() {
        val sim = Sim()
        sim.levelAndGo(20.0)
        val t0 = sim.t / 1e9
        sim.run(30.0) { doubleArrayOf(-0.3 * ATT_G / 20.0, 0.0, 0.0) } // right turn
        assertTrue(maxAbs(sim.rolls, t0, sim.t / 1e9) < 1.5, "roll: ${maxAbs(sim.rolls, t0, sim.t / 1e9)}")
    }

    @Test
    fun `0_8 g turn without a gyroscope still doesn't read as roll`() {
        val sim = Sim(gyro = false)
        sim.levelAndGo(20.0)
        val t0 = sim.t / 1e9
        sim.run(20.0) { doubleArrayOf(0.8 * ATT_G / 20.0, 0.0, 0.0) }
        assertTrue(maxAbs(sim.rolls, t0, sim.t / 1e9) < 1.5)
    }

    @Test
    fun `a 10 degree banked road reads as 10 degrees of roll, right side down positive`() {
        val sim = Sim()
        sim.levelAndGo(20.0)
        // roll right side down over 2 s: body rate about the forward axis (device −Z)
        val rate = Math.toRadians(10.0) / 2.0
        sim.run(2.0) { doubleArrayOf(0.0, 0.0, -rate) }
        sim.run(15.0)
        assertEquals(10.0, sim.roll(), 1.0)
        assertTrue(abs(sim.pitch()) < 1.0)
        val s = sim.f.state.summary
        assertEquals(10.0, s.maxRollDeg!!, 1.5)
        assertFalse(s.levelWhileMoving)
        // and back to level, then the other way: left side down is negative
        sim.run(4.0) { doubleArrayOf(0.0, 0.0, rate) }
        sim.run(15.0)
        assertEquals(-10.0, sim.roll(), 1.0)
    }

    @Test
    fun `banked road without a gyroscope converges from the accelerometer alone`() {
        val sim = Sim(gyro = false)
        sim.levelAndGo(20.0)
        sim.run(2.0) { doubleArrayOf(0.0, 0.0, -Math.toRadians(10.0) / 2.0) }
        sim.run(15.0)
        assertEquals(10.0, sim.roll(), 1.0)
    }

    @Test
    fun `climbing a 6 degree hill is nose up, and a hard launch doesn't read as pitch`() {
        val sim = Sim()
        sim.run(2.5)
        val t0 = sim.t / 1e9
        sim.run(5.0, accel = 2.0)
        assertTrue(maxAbs(sim.pitches, t0, sim.t / 1e9) < 2.0, "pitch while accelerating: ${maxAbs(sim.pitches, t0, sim.t / 1e9)}")
        sim.run(2.0)
        // nose up: rotation about car left (device +Y) that lifts the front: up tilts towards forward
        sim.run(2.0) { doubleArrayOf(0.0, -Math.toRadians(6.0) / 2.0, 0.0) }
        sim.run(10.0)
        assertEquals(6.0, sim.pitch(), 1.0)
        assertTrue(abs(sim.roll()) < 1.0)
    }

    @Test
    fun `moving at the start takes the level from the first 2 s and flags it`() {
        val sim = Sim()
        sim.speed = 15.0
        sim.run(3.0)
        val st = sim.f.state
        assertTrue(st.levelCaptured)
        assertTrue(st.summary.levelWhileMoving)
        assertNotNull(st.rollDeg)
    }

    @Test
    fun `the tilted mount reads level at rest`() {
        // phone tilted 20° back in its mount: still 0 / 0 relative to the captured level
        val sim = Sim()
        val a = Math.toRadians(20.0)
        sim.up[0] = cos(a); sim.up[2] = sin(a)
        sim.run(5.0)
        assertTrue(abs(sim.roll()) < 0.5 && abs(sim.pitch()) < 0.5, "${sim.roll()} ${sim.pitch()}")
    }
}
