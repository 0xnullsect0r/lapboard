package dev.nullsect0r.lapboard.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

class FormatTest {
    @Test fun lapTimes() {
        assertEquals("13:28.937", Fmt.lap(808.937))
        assertEquals("15:19.315", Fmt.lap(919.315))
        assertEquals("59.123", Fmt.lap(59.1234))
        assertEquals("1:00.000", Fmt.lap(59.9999))
        assertEquals("—", Fmt.lap(null))
        assertEquals("—", Fmt.lap(Double.NaN))
    }

    @Test fun tenths() {
        assertEquals("13:27.9", Fmt.lapTenths(807.94))
        assertEquals("8.0", Fmt.lapTenths(7.96))
    }

    @Test fun deltaUsesRealMinusAndSign() {
        assertEquals("−0.82", Fmt.delta(-0.82))
        assertEquals("+1.20", Fmt.delta(1.2))
        assertEquals("0.00", Fmt.delta(-0.001))
        assertEquals("+0.125", Fmt.delta(0.125, 3))
        assertEquals("—", Fmt.delta(null))
    }

    @Test fun durations() {
        assertEquals("38 s", Fmt.duration(38.2))
        assertEquals("42 min", Fmt.duration(42 * 60.0 + 5))
        assertEquals("1 h 05 min", Fmt.duration(3900.0))
        assertEquals("12:31", Fmt.clock(751.9))
        assertEquals("1:02:05", Fmt.clock(3725.0))
    }

    @Test fun bytes() {
        assertEquals("12.4 GB", Fmt.bytes(12_400_000_000))
        assertEquals("830 MB", Fmt.bytes(830_000_000))
        assertEquals("512 B", Fmt.bytes(512))
    }

    @Test fun distanceAndSpeed() {
        assertEquals("2.1 km", Fmt.distance(2100.0, Units.KMH))
        assertEquals("850 m", Fmt.distance(850.0, Units.KMH))
        assertEquals("1.3 mi", Fmt.distance(2100.0, Units.MPH))
        assertEquals("328 ft", Fmt.distance(100.0, Units.MPH))
        assertEquals("62", Fmt.speed(27.72, Units.MPH))
        assertEquals("100", Fmt.speed(27.78, Units.KMH))
        assertEquals("km/h", Fmt.speedUnit(Units.KMH))
    }

    @Test fun startFromTrackAddictId() {
        val utc = ZoneId.of("UTC")
        assertEquals(java.time.Instant.parse("2026-12-02T19:16:36Z").toEpochMilli(), Fmt.startFromId("Log-20261202-191636 Willamina Loop - 13.28.937", utc))
        assertNull(Fmt.startFromId("not a log"))
    }

    @Test fun videoBudgetMatchesSpecExample() {
        val s = VideoBudget.summary(true, false, 30, true, 54_000_000_000)
        // ≈ 19 Mbps → about 2.1 GB per 15 min, as in android.md
        assertTrue(s, s.startsWith("≈ 2.2 GB per 15 min") || s.startsWith("≈ 2.1 GB per 15 min"))
        assertTrue(s, s.contains("54.0 GB free"))
        assertTrue(s, s.contains(" h "))
        assertTrue(VideoBudget.summary(false, false, 30, false, 1_000_000_000).startsWith("Data only"))
        assertTrue(VideoBudget.mbps(true, 60) > VideoBudget.mbps(false, 30))
    }

    @Test fun sectorTones() {
        assertEquals(Tone.PB, SectorColors.tone(30.0, 30.0, 31.0))
        assertEquals(Tone.OK, SectorColors.tone(31.5, 30.0, 31.0))
        assertEquals(Tone.SLOW, SectorColors.tone(33.0, 30.0, 31.0))
        assertEquals(Tone.MUTED, SectorColors.tone(30.0, 30.0, 31.0, complete = false))
        assertEquals(2.5, SectorColors.median(listOf(1.0, 2.0, 3.0, 4.0))!!, 1e-9)
        assertNull(SectorColors.median(emptyList()))
    }
}
