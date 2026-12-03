package dev.nullsect0r.lapboard.recorder

import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.core.TimingPoint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AutoStartStopTest {
    private val finish = TimingPoint(45.0, -123.0, 20.0)
    /** A fix [s] seconds in, [northM] metres north of the finish, at [mps]. */
    private fun fix(s: Double, mps: Double, northM: Double = 0.0) =
        Fix((s * 1e9).toLong(), 45.0 + northM / 111_195.0, -123.0, null, mps, null, 5.0, 0L)

    @Test fun autoStartNeedsTwoConsecutiveFastFixes() {
        val d = AutoStartDetector()
        assertFalse(d.onFix(fix(0.0, 5.0)))
        assertFalse(d.onFix(fix(1.0, 4.0))) // below 4.47 resets
        assertFalse(d.onFix(fix(2.0, 4.47)))
        assertTrue(d.onFix(fix(3.0, 6.0)))
        assertFalse(d.onFix(fix(4.0, 7.0))) // fires once
        assertTrue(d.fired)
    }

    @Test fun autoStartIgnoresRepeatedFixes() {
        val d = AutoStartDetector()
        val f = fix(1.0, 9.0)
        assertFalse(d.onFix(f))
        assertFalse(d.onFix(f)) // the same fix seen twice (state re-emitted) is not two fixes
        assertTrue(d.onFix(fix(1.1, 9.0)))
    }

    @Test fun autoStartModes() {
        assertTrue(AutoStartDetector.applies(RecordMode.CIRCUIT))
        assertTrue(AutoStartDetector.applies(RecordMode.SEGMENT))
        assertFalse(AutoStartDetector.applies(RecordMode.DRAG))
        assertFalse(AutoStartDetector.applies(RecordMode.RAW))
    }

    /** Feeds 1 Hz stopped fixes from [from] s for [n] s; returns the time it fired, or null. */
    private fun stopped(r: AutoStopRule, from: Double, n: Int, northM: Double, fin: TimingPoint? = finish): Double? {
        for (i in 0..n) if (r.onFix(fix(from + i, 0.3, northM), fin)) return from + i
        return null
    }

    @Test fun circuitStopsAfter120sNearTheFinishAfterALap() {
        val r = AutoStopRule(RecordMode.CIRCUIT)
        // stopped at the line before any lap: never
        assertEquals(null, stopped(r, 0.0, 300, 10.0))
        r.onEvent(TimingEvent.LapStarted(1, 0))
        r.onEvent(TimingEvent.LapCompleted(1, 90.0, true))
        assertEquals(1120.0, stopped(r, 1000.0, 200, 50.0))
        assertTrue(r.fired)
    }

    @Test fun circuitIgnoresStopsAwayFromTheFinishOrInterrupted() {
        val r = AutoStopRule(RecordMode.CIRCUIT)
        r.onEvent(TimingEvent.LapCompleted(1, 90.0, true))
        assertEquals(null, stopped(r, 0.0, 300, 150.0)) // 150 m away (pits, paddock)
        // 100 s stopped, a roll forward, then the clock starts again
        assertEquals(null, stopped(r, 1000.0, 100, 20.0))
        assertFalse(r.onFix(fix(1101.0, 3.0, 20.0), finish))
        assertEquals(1222.0, stopped(r, 1102.0, 200, 20.0))
        // no finish point (tap-at-line never tapped): never
        val noFinish = AutoStopRule(RecordMode.CIRCUIT)
        noFinish.onEvent(TimingEvent.LapCompleted(1, 90.0, true))
        assertEquals(null, stopped(noFinish, 0.0, 300, 0.0, fin = null))
    }

    @Test fun segmentStops30sAfterARun() {
        val r = AutoStopRule(RecordMode.SEGMENT)
        assertEquals(null, stopped(r, 0.0, 100, 5000.0)) // waiting at the start, no run yet
        r.onEvent(TimingEvent.LapStarted(1, 0))
        r.onEvent(TimingEvent.RunFinished(1, 45.0))
        assertEquals(230.0, stopped(r, 200.0, 100, 5000.0)) // anywhere: segments end away from the start
    }

    @Test fun segmentNewRunCancels() {
        val r = AutoStopRule(RecordMode.SEGMENT)
        r.onEvent(TimingEvent.RunFinished(1, 45.0))
        assertEquals(null, stopped(r, 0.0, 20, 0.0))
        r.onEvent(TimingEvent.LapStarted(2, 0)) // drove back through the start
        assertEquals(null, stopped(r, 21.0, 100, 0.0))
    }

    @Test fun dragTrailRawNeverStop() {
        for (m in listOf(RecordMode.DRAG, RecordMode.TRAIL, RecordMode.RAW)) {
            val r = AutoStopRule(m)
            r.onEvent(TimingEvent.LapCompleted(1, 90.0, true))
            r.onEvent(TimingEvent.RunFinished(1, 9.0))
            assertEquals(null, stopped(r, 0.0, 400, 0.0))
        }
    }

    @Test fun heatPolicy() {
        assertEquals(HeatPolicy.Action.NONE, HeatPolicy.decide(2, videoOn = true, recording4k = true))
        assertEquals(HeatPolicy.Action.TO_1080P, HeatPolicy.decide(3, videoOn = true, recording4k = true))
        assertEquals(HeatPolicy.Action.NONE, HeatPolicy.decide(3, videoOn = true, recording4k = false))
        assertEquals(HeatPolicy.Action.STOP_VIDEO, HeatPolicy.decide(4, videoOn = true, recording4k = false))
        assertEquals(HeatPolicy.Action.STOP_VIDEO, HeatPolicy.decide(6, videoOn = true, recording4k = true))
        assertEquals(HeatPolicy.Action.NONE, HeatPolicy.decide(6, videoOn = false, recording4k = false))
        assertEquals("Switched to 1080p at 12:31 (phone too hot)", HeatPolicy.switchedWarning("12:31"))
    }
}
