package dev.nullsect0r.lapboard.ui

import dev.nullsect0r.lapboard.core.RouteProgress
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.ui.record.TrackStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TrackStatusTest {
    private fun p(on: Boolean, off: Boolean = !on, searching: Boolean = false) =
        RouteProgress(100.0, if (on) 3.0 else 400.0, on, off, "", emptyList(), 0.1, 900.0, 0.0, searching)

    @Test fun noRouteHasNoStatus() {
        assertEquals(TrackStatus.NO_ROUTE, TrackStatus.of(false, null, false, RecordMode.CIRCUIT, false))
        assertEquals(null, TrackStatus.NO_ROUTE.label)
    }

    @Test fun drivingToTheTrackIsNotOnTrackYet() {
        assertEquals(TrackStatus.NOT_YET, TrackStatus.of(true, null, false, RecordMode.CIRCUIT, false))
        assertEquals(TrackStatus.NOT_YET, TrackStatus.of(true, p(on = false, searching = true), false, RecordMode.CIRCUIT, false))
        assertEquals(TrackStatus.NOT_YET, TrackStatus.of(true, p(on = false), false, RecordMode.SEGMENT, false))
        assertEquals("Not on track yet", TrackStatus.NOT_YET.label)
        assertFalse(TrackStatus.NOT_YET.positional)
    }

    @Test fun onTheRouteBeforeTheLineIsTheOutLap() {
        val s = TrackStatus.of(true, p(on = true), true, RecordMode.CIRCUIT, lapTiming = false)
        assertEquals(TrackStatus.OUT_LAP, s)
        assertEquals("Out lap", s.label)
        assertTrue(s.positional)
        assertEquals(TrackStatus.ON_TRACK, TrackStatus.of(true, p(on = true), true, RecordMode.CIRCUIT, lapTiming = true))
        // point to point has no out lap
        assertEquals(TrackStatus.ON_TRACK, TrackStatus.of(true, p(on = true), true, RecordMode.SEGMENT, lapTiming = false))
    }

    @Test fun leavingAfterBeingOnIsOffTrack() {
        assertEquals(TrackStatus.OFF_TRACK, TrackStatus.of(true, p(on = false, off = true), true, RecordMode.CIRCUIT, true))
        assertEquals(TrackStatus.OFF_TRACK, TrackStatus.of(true, null, true, RecordMode.CIRCUIT, true))
    }
}
