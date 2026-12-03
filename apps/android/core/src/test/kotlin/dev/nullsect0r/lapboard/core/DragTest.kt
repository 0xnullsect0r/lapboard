package dev.nullsect0r.lapboard.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import kotlin.math.sqrt

/**
 * A car on a straight line heading north. [speedAt] gives the true speed at time t (s); fixes at
 * [hz] report it exactly, at [latencyS] after the moment they describe (GPS latency).
 */
class Strip(val speedAt: (Double) -> Double, val durationS: Double, val hz: Double = 10.0, val latencyS: Double = 0.0) {
    fun fixes(t0Nanos: Long = 7_000_000_000L): List<Fix> {
        val n = (durationS * hz).toInt()
        var dist = 0.0
        val out = ArrayList<Fix>()
        var prevT = 0.0
        for (i in 0..n) {
            val t = i / hz
            // distance by fine integration of the true speed
            val steps = 50
            for (k in 1..steps) {
                val a = prevT + (t - prevT) * (k - 1) / steps
                val b = prevT + (t - prevT) * k / steps
                dist += (speedAt(a) + speedAt(b)) / 2 * (b - a)
            }
            prevT = t
            out += Fix(
                tNanos = t0Nanos + ((t + latencyS) * 1e9).toLong(),
                lat = 45.0 + dist / M_PER_DEG, lon = -123.0, altM = 100.0,
                speedMps = speedAt(t), headingDeg = 0.0, accuracyM = 3.0, utcMillis = 1_796_000_000_000L + (t * 1000).toLong(),
            )
        }
        return out
    }
}

class DragTest {
    private val a = 4.0 // m/s²

    /** Constant acceleration [a] from rest at [launchS] for [accelS] s, then braking at 8 m/s² to a stop. */
    private fun launch(launchS: Double, accelS: Double = 30.0): (Double) -> Double = { t ->
        val top = a * accelS
        when {
            t <= launchS -> 0.0
            t <= launchS + accelS -> a * (t - launchS)
            else -> maxOf(0.0, top - 8.0 * (t - launchS - accelS))
        }
    }

    private fun exactTime(d: Double) = sqrt(2 * d / a)

    private fun checkRun(r: DragRun, launchS: Double, tol: Double = 0.02) {
        assertEquals(launchS, r.t0S, tol, "t0")
        for ((k, d) in DRAG_DISTANCES) {
            assertNotNull(r.splits[k], k)
            val s = r.splits.getValue(k)
            assertEquals(exactTime(d), s.timeS, tol, k)
            assertEquals(a * exactTime(d), s.speedMps, 0.1, "$k trap")
        }
        for ((k, v) in DRAG_SPEEDS) {
            if (v > a * 30) continue
            assertEquals(v / a, r.speedSplits.getValue(k), tol, k)
        }
        assertEquals((DRAG_ROLL_TO - DRAG_ROLL_FROM) / a, r.speedSplits.getValue(DRAG_ROLL_KEY), tol, "60-130")
    }

    @Test
    fun `constant acceleration at 10 Hz times every split within 0_02 s`() {
        val launchS = 3.03 // between fixes
        val runs = Core.analyzeDrag(Strip(launch(launchS), 50.0, hz = 10.0).fixes())
        assertEquals(1, runs.size)
        checkRun(runs[0], launchS)
        // 60 ft ≈ 3.024 s, quarter ≈ 14.18 s at 4 m/s²
        assertEquals(3.024, runs[0].splits.getValue("60ft").timeS, 0.02)
        assertEquals(14.18, runs[0].splits.getValue("quarter").timeS, 0.02)
    }

    @Test
    fun `constant acceleration at 1 Hz with the launch on a fix is exact too`() {
        val runs = Core.analyzeDrag(Strip(launch(4.0), 50.0, hz = 1.0).fixes())
        assertEquals(1, runs.size)
        checkRun(runs[0], 4.0)
    }

    @Test
    fun `run ends 5 s after the quarter and distance is integrated to there`() {
        val r = Core.analyzeDrag(Strip(launch(3.0), 50.0).fixes()).single()
        val end = r.splits.getValue("quarter").timeS + 5.0
        assertEquals(a * end, r.vmaxMps, 0.05)
        assertEquals(a * end * end / 2, r.distanceM, 0.5)
    }

    @Test
    fun `run ends when the car stops and a second run is numbered 2`() {
        // pull to 32 m/s (≈ 190 m with braking), stop, wait, then a second one
        val first = launch(3.0, accelS = 8.0)
        val speed: (Double) -> Double = { t -> if (t < 20) first(t) else first(t - 20.0) }
        val runs = Core.analyzeDrag(Strip(speed, 40.0).fixes())
        assertEquals(listOf(1, 2), runs.map { it.run })
        for (r in runs) {
            assertTrue(r.splits.containsKey("60ft") && r.splits.containsKey("330ft"))
            assertFalse(r.splits.containsKey("quarter"))
            assertNull(r.speedSplits[DRAG_ROLL_KEY])
        }
        assertEquals(23.0, runs[1].t0S, 0.02)
        assertEquals(runs[0].splits.getValue("60ft").timeS, runs[1].splits.getValue("60ft").timeS, 1e-6)
    }

    @Test
    fun `a run that stops before 60 ft is discarded`() {
        // 2 m/s² for 2 s (4 m), then brake: about 6 m in total
        val speed: (Double) -> Double = { t ->
            when {
                t <= 3 -> 0.0
                t <= 5 -> 2.0 * (t - 3)
                else -> maxOf(0.0, 4.0 - 4.0 * (t - 5))
            }
        }
        val timer = Core.dragTimer()
        val ev = Strip(speed, 12.0).fixes().flatMap { timer.onFix(it) }
        assertTrue(ev.any { it is DragEvent.Launched })
        val d = ev.filterIsInstance<DragEvent.RunDiscarded>().single()
        assertTrue(d.distanceM < 18.288, "distance ${d.distanceM}")
        assertTrue(timer.runs.isEmpty())
        // stopped again: staged for the next attempt
        assertEquals(DragPhase.STAGED, timer.state.phase)
    }

    @Test
    fun `staging needs 1 s below 0_5 m s and a rolling start is not a launch`() {
        // creeping at 0.8 m/s, never stopped, then accelerating: no run
        val creep: (Double) -> Double = { t -> if (t < 5) 0.8 else 0.8 + a * (t - 5) }
        assertTrue(Core.analyzeDrag(Strip(creep, 30.0).fixes()).isEmpty())

        // stopped for only 0.6 s
        val brief: (Double) -> Double = { t ->
            when {
                t < 2.0 -> 0.8
                t < 2.6 -> 0.0
                else -> a * (t - 2.6)
            }
        }
        assertTrue(Core.analyzeDrag(Strip(brief, 30.0).fixes()).isEmpty())

        // staged, then creeping off at 0.6 m/s counts as a launch (over 0.5 m/s) that never makes 60 ft
        val timer = Core.dragTimer()
        val roll: (Double) -> Double = { t -> if (t < 3) 0.0 else 0.6 }
        val ev = Strip(roll, 6.0).fixes().flatMap { timer.onFix(it) }
        val staged = ev.filterIsInstance<DragEvent.Staged>().single()
        assertEquals(1.0, staged.tS, 1e-6)
        assertTrue(ev.any { it is DragEvent.Launched }) // 0.6 m/s crosses 0.5: a launch attempt…
        assertTrue(ev.any { it is DragEvent.RunDiscarded } || timer.state.phase == DragPhase.RUNNING) // …that can't reach 60 ft
        assertTrue(timer.runs.isEmpty())
    }

    @Test
    fun `live events arrive in order with the right state`() {
        val timer = Core.dragTimer()
        val fixes = Strip(launch(3.0), 25.0).fixes()
        val phases = mutableListOf<DragPhase>()
        val ev = fixes.flatMap { f -> timer.onFix(f).also { phases += timer.state.phase } }
        assertEquals(DragPhase.WAITING, phases.first())
        assertTrue(DragPhase.STAGED in phases)
        val keys = ev.filterIsInstance<DragEvent.Split>().map { it.key }
        assertEquals(DRAG_DISTANCES.map { it.first }, keys)
        val launched = ev.filterIsInstance<DragEvent.Launched>().single()
        assertEquals(1, launched.run)
        assertTrue(ev.indexOf(launched) < ev.indexOfFirst { it is DragEvent.Split })
        assertEquals(1, timer.runs.size)
        val live = Core.analyzeDrag(fixes).single()
        assertEquals(live, timer.runs.single())
    }

    @Test
    fun `IMU launch moves t0 when it is within 1 s before the GPS launch`() {
        // GPS reports 0.4 s late; the accelerometer sees the launch at 3.0 s
        val fixes = Strip(launch(3.0), 25.0, hz = 10.0, latencyS = 0.4).fixes()
        val origin = fixes.first().tNanos - 400_000_000L
        val gpsOnly = Core.analyzeDrag(fixes).single()
        val imu = (0..2500).map { i ->
            val t = i / 100.0
            Imu(origin + (t * 1e9).toLong(), 0.02f, if (t >= 3.0) a.toFloat() else 0.01f, 0f)
        }
        val withImu = Core.analyzeDrag(fixes, imu).single()
        // times are since the first fix (which is 0.4 s after the origin)
        assertEquals(3.0 - 0.0, gpsOnly.t0S, 0.02) // 3.4 true-clock = 3.0 since the first fix
        assertEquals(2.6, withImu.t0S, 0.02)
        assertTrue(withImu.splits.getValue("60ft").timeS > gpsOnly.splits.getValue("60ft").timeS)
    }

    @Test
    fun `IMU bump long before the launch is ignored`() {
        val fixes = Strip(launch(5.0), 25.0, hz = 10.0).fixes()
        val origin = fixes.first().tNanos
        val imu = (0..2500).map { i ->
            val t = i / 100.0
            val bump = t in 2.0..2.3
            Imu(origin + (t * 1e9).toLong(), if (bump) 3f else 0f, if (t >= 5.0) a.toFloat() else 0f, 0f)
        }
        val r = Core.analyzeDrag(fixes, imu).single()
        assertEquals(5.0, r.t0S, 0.02)
    }

    @Test
    fun `60 s cap ends a long run`() {
        val slow: (Double) -> Double = { t -> if (t <= 2) 0.0 else minOf(0.3 * (t - 2), 6.0) } // never reaches the quarter in 60 s
        val r = Core.analyzeDrag(Strip(slow, 90.0, hz = 1.0).fixes()).single()
        assertNull(r.splits["quarter"])
        assertTrue(r.distanceM < 6.0 * 60, "distance ${r.distanceM}")
        // t0 is extrapolated with the 0.5 m/s² floor (2.67 s); 60 s from there ≈ 60 + 6·40.7 m
        assertEquals(304.0, r.distanceM, 3.0)
    }
}
