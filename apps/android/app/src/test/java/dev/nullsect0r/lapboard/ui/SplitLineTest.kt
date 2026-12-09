package dev.nullsect0r.lapboard.ui

import dev.nullsect0r.lapboard.ui.record.splitLine
import org.junit.Assert.assertEquals
import org.junit.Test

class SplitLineTest {
    private val lat = doubleArrayOf(0.0, 1.0, 2.0, 3.0)
    private val lon = doubleArrayOf(0.0, 0.0, 0.0, 0.0)
    private val cum = doubleArrayOf(0.0, 100.0, 200.0, 300.0)

    @Test fun splitsInsideASegment() {
        val (behind, ahead) = splitLine(lat, lon, cum, 150.0)
        assertEquals(3, behind.size)
        assertEquals(1.5, behind.lat.last(), 1e-9)
        assertEquals(3, ahead.size)
        assertEquals(1.5, ahead.lat.first(), 1e-9)
        assertEquals(3.0, ahead.lat.last(), 1e-9)
    }

    @Test fun nearTheEndKeepsTheLastBitAhead() {
        val (_, ahead) = splitLine(lat, lon, cum, 290.0)
        assertEquals(2, ahead.size)
        assertEquals(2.9, ahead.lat[0], 1e-9)
        assertEquals(3.0, ahead.lat[1], 1e-9)
    }

    @Test fun ends() {
        assertEquals(0, splitLine(lat, lon, cum, -5.0).first.size)
        assertEquals(4, splitLine(lat, lon, cum, -5.0).second.size)
        assertEquals(0, splitLine(lat, lon, cum, 400.0).second.size)
    }
}

class LoopFromTest {
    @Test fun aLoopIsDrawnAllTheWayRoundFromTheCar() {
        // square loop 0,0 → 0,1 → 1,1 → 1,0 → 0,0 (100 m sides)
        val lat = doubleArrayOf(0.0, 0.0, 1.0, 1.0, 0.0)
        val lon = doubleArrayOf(0.0, 1.0, 1.0, 0.0, 0.0)
        val cum = doubleArrayOf(0.0, 100.0, 200.0, 300.0, 400.0)
        val l = dev.nullsect0r.lapboard.ui.record.loopFrom(lat, lon, cum, 350.0)
        assertEquals(0.5, l.lat.first(), 1e-9) // starts at the car
        assertEquals(0.5, l.lat.last(), 1e-9)  // and comes back round to it
        assertEquals(6, l.size)
    }
}
