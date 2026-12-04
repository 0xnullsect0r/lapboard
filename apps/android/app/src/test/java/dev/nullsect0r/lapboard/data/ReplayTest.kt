package dev.nullsect0r.lapboard.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReplayTest {
    /** Due north at a steady [mps] for [dur] seconds, 4 Hz, starting at session second [start]. */
    private fun line(key: String, start: Double?, dur: Double, mps: Double, time: Double? = dur) : ReplayLine {
        val n = (dur * 4).toInt() + 1
        val t = DoubleArray(n) { it / 4.0 }
        val d = DoubleArray(n) { t[it] * mps }
        val lat = DoubleArray(n) { 45.0 + d[it] / 111_195.0 }
        val lon = DoubleArray(n) { -123.0 }
        val v = DoubleArray(n) { mps }
        return ReplayLine(key, key.toIntOrNull() ?: 0, "Lap $key", time, start, t, d, lat, lon, v, altM = DoubleArray(n) { 100.0 + it })
    }

    @Test fun timelinePutsLapsEndToEnd() {
        val tl = Replay.timeline(listOf(line("2", 160.0, 50.0, 20.0), line("1", 100.0, 60.0, 18.0), line("pb", null, 48.0, 21.0)))
        assertEquals(listOf("1", "2"), tl.segs.map { it.key })
        assertEquals(100.0, tl.t0, 0.0)
        assertEquals(210.0, tl.t1, 1e-9)
        assertEquals(listOf("Lap 1", "Lap 2"), tl.ticks.map { it.label })
        assertEquals("1", Replay.segAt(tl, 159.0)!!.key)
        assertEquals("2", Replay.segAt(tl, 160.0)!!.key)
        // the PB from another session replays on its own
        val own = Replay.timeline(listOf(line("1", 100.0, 60.0, 18.0), line("pb", null, 48.0, 21.0)), selected = "pb")
        assertEquals(listOf("pb"), own.segs.map { it.key })
        assertEquals(0.0, own.t0, 0.0)
    }

    @Test fun frameReadsSpeedTimeDistanceAltitudeAndGap() {
        val best = line("2", 160.0, 50.0, 20.0)
        val slow = line("1", 100.0, 60.0, 16.6667)
        val tl = Replay.timeline(listOf(slow, best))
        val f = Replay.frameAt(tl, 130.0, best)!!
        assertEquals("1", f.key)
        assertEquals(30.0, f.lapT, 1e-9)
        assertEquals(500.0, f.d, 0.1)
        assertEquals(16.6667, f.v, 1e-3)
        assertEquals(220.0, f.altM!!, 1e-6)
        assertEquals(0.0, f.heading, 1.0) // due north
        // half way on both laps: 30 s against 25 s
        assertEquals(5.0, f.delta!!, 0.05)
        assertNull(Replay.frameAt(tl, 170.0, best)!!.delta)
        // steady speed: coasting
        assertEquals(0.0, f.g!!, 1e-6)
        assertNull(Replay.frameAt(Timeline(emptyList()), 1.0, null))
    }

    @Test fun samplesAndCornerWindowsMapToSessionTime() {
        val l = line("1", 100.0, 60.0, 20.0)
        val tl = Replay.timeline(listOf(l))
        assertEquals(102.5, Replay.timeOfSample(tl, "1", 10)!!, 1e-9)
        assertNull(Replay.timeOfSample(tl, "x", 1))
        val (a, b) = Replay.windowTimes(tl, "1", 200.0, 400.0)!!
        assertEquals(110.0, a, 1e-9)
        assertEquals(120.0, b, 1e-9)
        assertEquals(37.5, Replay.indexAt(l.t, 9.375), 1e-9)
        val (la, _) = Replay.pointAt(l, 1000.0)
        assertEquals(45.0 + 1000.0 / 111_195.0, la, 1e-9)
    }

    @Test fun longAccelSeesBraking() {
        val t = DoubleArray(41) { it / 4.0 }
        val v = DoubleArray(41) { 30.0 - it * 0.5 } // −2 m/s per s ≈ −0.2 g
        val a = Replay.longAccel(t, v)
        assertEquals(-2.0 / Replay.G, a[20], 1e-6)
    }

    @Test fun coloursMatchTheWebsiteRamps() {
        // lib/ramps.ts: the ends of the speed ramp, coasting grey, braking red
        assertEquals(0xc8322a, Replay.speedColor(10.0, 10.0, 30.0))
        assertEquals(0xbdfcc6, Replay.speedColor(30.0, 10.0, 30.0))
        assertEquals(Replay.COAST, Replay.accelColor(0.05))
        assertEquals(0xf08a80, Replay.accelColor(-0.1))
        assertEquals(0xb3140e, Replay.accelColor(-0.9))
        assertEquals(0x14a15c, Replay.accelColor(0.5))
        assertEquals(0xeef1f4, Replay.leanColor(0.0, 30.0))
        assertEquals(0x2f6fe0, Replay.leanColor(-30.0, 30.0))
        val p = Replay.paint(line("1", 0.0, 10.0, 20.0), Replay.Paint.SPEED)
        assertEquals(40, p.colors.size)
        assertNotNull(p.lo)
        assertTrue(p.hi!! - p.lo!! >= 2)
    }
}
