package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** Review data on a synthetic circle (r = 500 m, 25 m/s → 125.66 s laps) through the real :core analyzer. */
class SessionDataTest {
    private val lat0 = 45.0
    private val lon0 = -123.0
    private val r = 500.0
    private val v = 25.0
    private val mPerDegLat = 111_320.0
    private val mPerDegLon = 111_320.0 * cos(Math.toRadians(lat0))

    private fun at(theta: Double) = (lat0 + r * cos(theta) / mPerDegLat) to (lon0 + r * sin(theta) / mPerDegLon)

    /** Clockwise from just before north; CSV time starts at [t0] (fixes don't begin at video frame 0). */
    private fun circle(laps: Double, t0: Double = 3.0): List<Fix> {
        val period = 2 * PI * r / v
        val n = (laps * period).toInt()
        return (0..n).map { i ->
            val theta = -0.3 + i * v / r
            val (la, lo) = at(theta)
            Fix((((t0 + i) * 1e9).toLong()), la, lo, 100.0, v, (Math.toDegrees(theta) + 90 + 360) % 360, 4.0, 1_796_000_000_000 + i * 1000L)
        }
    }

    private val def: TrackDefinition get() {
        val (fl, fo) = at(0.0)
        val (sl, so) = at(PI)
        return TrackDefinition(TrackMode.CIRCUIT, null, TimingPoint(fl, fo, 20.0), listOf(TimingPoint(sl, so, 20.0)))
    }

    @Test fun lapsComeFromCoreAndShiftToCsvTime() {
        val d = SessionData.fromFixes(circle(4.2), def)
        assertNull(d.error)
        val timed = d.timedLaps
        assertTrue("laps: ${d.laps}", timed.size >= 3)
        timed.forEach { assertEquals(125.66, it.timeS!!, 0.3) }
        // first crossing of the finish happens 0.3 rad in = 6 s after the first fix at t = 3 s
        val lap1 = d.laps.first { it.num == 1 }
        assertEquals(3.0 + 0.3 * r / v, lap1.startS, 0.3)
        assertEquals(lap1, d.lapAt(lap1.startS + 1))
        assertNotNull(d.bestLap)
        assertTrue(d.laps.count { it.isBest } >= 1)
        // two sectors per lap, both complete
        assertEquals(2, lap1.sectors.size)
        assertTrue(lap1.sectors.all { it.complete })
        assertEquals(125.66, d.theoreticalS!!, 0.5)
        assertEquals(25.0, d.topSpeedMps, 0.5)
    }

    @Test fun traceAndComparison() {
        val d = SessionData.fromFixes(circle(3.5), def)
        val laps = d.timedLaps
        val a = d.trace(laps[0])
        assertEquals(2 * PI * r, a.length, 40.0)
        val cmp = Comparison.of(a, d.trace(laps[1]))
        assertNotNull(cmp.delta)
        // same speed both laps → delta near zero everywhere
        assertTrue(cmp.delta!!.all { kotlin.math.abs(it) < 1.5 })
        assertEquals(25.0, cmp.speedA[cmp.speedA.size / 2], 0.01)
        assertNull(Comparison.of(a, null).delta)
    }

    @Test fun overlayFollowsTheVideoClock() {
        val d = SessionData.fromFixes(circle(2.5), def)
        val m = OverlayModel(d)
        val lap1 = d.laps.first { it.num == 1 }
        val f = m.at(lap1.startS + 10.0)
        assertEquals(1, f.lap)
        assertEquals(10.0, f.lapElapsedS!!, 0.01)
        assertEquals(25.0, f.speedMps!!, 0.01)
        assertEquals(0.0, f.deltaS!!, 1.0)
        assertNotNull(f.lat)
        val before = m.at(0.0)
        assertNull(before.lapElapsedS)
    }

    @Test fun noDefinitionMeansNoLapsButNoError() {
        val d = SessionData.fromFixes(circle(1.2), null)
        assertNull(d.error)
        assertTrue(d.timedLaps.isEmpty())
        assertNull(d.theoreticalS)
        assertTrue(d.distanceM > 3000)
    }

    @Test fun tooFewFixes() {
        assertEquals("No GPS fixes in this recording.", SessionData.fromFixes(emptyList(), def).error)
    }

    @Test fun lapTraceInterpolates() {
        val t = LapTrace(doubleArrayOf(0.0, 10.0, 20.0), doubleArrayOf(0.0, 1.0, 3.0), doubleArrayOf(5.0, 10.0, 20.0), DoubleArray(3), DoubleArray(3))
        assertEquals(2.0, t.timeAt(15.0), 1e-9)
        assertEquals(7.5, t.speedAt(5.0), 1e-9)
        assertEquals(3.0, t.timeAt(99.0), 1e-9)
    }
}
