package dev.nullsect0r.lapboard.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import kotlin.math.cos
import kotlin.math.sin

/**
 * Phone in a landscape windscreen mount: device X points up, device −Z (back camera) forward,
 * so device Y points left. The mount can lean back by [leanDeg] (a rotation about device Y).
 * [reading] is the accelerometer at rest for a vehicle pitched [pitchDeg] (nose up +) and rolled
 * [rollDeg] (right side down +).
 */
private class Mount(val leanDeg: Double = 0.0) {
    fun reading(pitchDeg: Double, rollDeg: Double): Triple<Float, Float, Float> {
        val g = 9.80665
        val p = Math.toRadians(pitchDeg); val r = Math.toRadians(rollDeg)
        // world up in the vehicle frame (forward, left, up): pitch about left, then roll about forward
        val fwd0 = sin(p); val up0 = cos(p)
        val v = doubleArrayOf(fwd0, up0 * sin(r), up0 * cos(r))
        // vehicle (fwd, left, up) → device: X = up, Y = left, Z = back, then the mount's lean about Y
        val dx = v[2]; val dy = v[1]; val dz = -v[0]
        val l = Math.toRadians(leanDeg)
        val x = dx * cos(l) + dz * sin(l)
        val z = -dx * sin(l) + dz * cos(l)
        return Triple((x * g).toFloat(), (dy * g).toFloat(), (z * g).toFloat())
    }
}

class TrailTest {
    private val hz = 50.0
    private var t = 0.0

    private fun TrailTracker.hold(m: Mount, pitch: Double, roll: Double, seconds: Double, speed: Double = 0.0, alt: Double? = 100.0) {
        val n = (seconds * hz).toInt()
        for (i in 0 until n) {
            if (i % 50 == 0) onFix(Fix((t * 1e9).toLong(), 45.0, -123.0, alt, speed, 0.0, 3.0, 0L))
            val (x, y, z) = m.reading(pitch, roll)
            onImu(Imu((t * 1e9).toLong(), x, y, z))
            t += 1 / hz
        }
    }

    @Test
    fun `level is captured after 2 s stationary and known tilts read back`() {
        val m = Mount(leanDeg = 12.0)
        val tr = Core.trailTracker()
        tr.hold(m, 0.0, 0.0, 1.0)
        assertFalse(tr.state.levelCaptured)
        assertNull(tr.state.pitchDeg)
        tr.hold(m, 0.0, 0.0, 1.5)
        assertTrue(tr.state.levelCaptured)
        assertEquals(0.0, tr.state.pitchDeg!!, 0.2)
        assertEquals(0.0, tr.state.rollDeg!!, 0.2)

        tr.hold(m, 20.0, 0.0, 5.0, speed = 2.0) // climbing a 20° slope
        assertEquals(20.0, tr.state.pitchDeg!!, 0.5)
        assertEquals(0.0, tr.state.rollDeg!!, 0.5)

        tr.hold(m, 0.0, 15.0, 5.0, speed = 2.0) // right side down
        assertEquals(0.0, tr.state.pitchDeg!!, 0.5)
        assertEquals(15.0, tr.state.rollDeg!!, 0.5)

        tr.hold(m, -10.0, -8.0, 5.0, speed = 2.0)
        assertEquals(-10.0, tr.state.pitchDeg!!, 0.6)
        assertEquals(-8.0, tr.state.rollDeg!!, 0.6)

        val s = tr.summary()
        assertEquals(20.0, s.maxPitchDeg!!, 0.5)
        assertEquals(-10.0, s.minPitchDeg!!, 0.6)
        assertEquals(15.0, s.maxRollDeg!!, 0.5)
        assertEquals(-8.0, s.minRollDeg!!, 0.6)

        // the CSV columns carry the phone-frame reading in g (gravity included), as the worker's trail.py reads them
        val (x, y, z) = tr.csvAccelG()!!
        val (ex, ey, ez) = m.reading(-10.0, -8.0)
        assertEquals(ex / 9.80665, x.toDouble(), 0.002)
        assertEquals(ey / 9.80665, y.toDouble(), 0.002)
        assertEquals(ez / 9.80665, z.toDouble(), 0.002)
        assertEquals(1.0, kotlin.math.sqrt((x * x + y * y + z * z).toDouble()), 0.01)
    }

    @Test
    fun `gravity is low-passed with a 0_5 s time constant`() {
        val m = Mount()
        val tr = Core.trailTracker()
        tr.hold(m, 0.0, 0.0, 2.5)
        tr.hold(m, 10.0, 0.0, 0.5, speed = 2.0)
        // after one time constant the step is ~63 % there (angles of small steps are ~linear)
        assertEquals(6.3, tr.state.pitchDeg!!, 0.4)
        tr.hold(m, 10.0, 0.0, 3.0, speed = 2.0)
        assertEquals(10.0, tr.state.pitchDeg!!, 0.1)
    }

    @Test
    fun `moving before 2 s still restarts the capture, and 30 s without a stop falls back to the mean`() {
        val m = Mount(leanDeg = 5.0)
        val tr = Core.trailTracker()
        tr.hold(m, 0.0, 0.0, 1.5)
        tr.hold(m, 0.0, 0.0, 1.0, speed = 3.0)
        assertFalse(tr.state.levelCaptured)
        tr.hold(m, 0.0, 0.0, 2.1)
        assertTrue(tr.state.levelCaptured)

        val moving = Core.trailTracker()
        t = 0.0
        moving.hold(m, 0.0, 0.0, 29.0, speed = 5.0)
        assertFalse(moving.state.levelCaptured)
        moving.hold(m, 0.0, 0.0, 1.5, speed = 5.0)
        assertTrue(moving.state.levelCaptured)
        assertEquals(0.0, moving.state.pitchDeg!!, 0.2)
    }

    @Test
    fun `climb and descent ignore GPS noise under 1 m`() {
        val tr = Core.trailTracker()
        val alts = listOf(100.0, 100.8, 99.5, 100.6) + // noise
            (1..30).map { 100.0 + it } + // up 30 m
            listOf(129.2, 130.5) + // noise at the top
            (1..20).map { 130.0 - it } // down 20 m
        alts.forEachIndexed { i, a -> tr.onFix(Fix(i * 1_000_000_000L, 45.0, -123.0, a, 2.0, 0.0, 3.0, 0L)) }
        val s = tr.summary()
        assertEquals(30.0, s.climbM, 1.0)
        assertEquals(20.0, s.descentM, 2.0)
        assertEquals(110.0, tr.state.altM!!, 1e-9)
    }
}
