package dev.nullsect0r.lapboard.recorder

import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.data.Units
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertsTest {
    @Test fun spokenTimes() {
        assertEquals("1 28 point 9", AlertPhrases.time(88.94))
        assertEquals("1 29 point 0", AlertPhrases.time(88.96)) // rounds into the next second
        assertEquals("1 oh 5 point 3", AlertPhrases.time(65.3))
        assertEquals("2 oh oh point 0", AlertPhrases.time(120.0))
        assertEquals("45 point 1", AlertPhrases.time(45.12))
        assertEquals("0 point 6", AlertPhrases.time(0.6))
        assertEquals("0 point 3", AlertPhrases.time(-0.3))
        assertEquals("13 28 point 9", AlertPhrases.time(808.937))
        assertEquals("1 oh oh point 0", AlertPhrases.time(59.97))
    }

    @Test fun specPhrases() {
        assertEquals("Lap 3, 1 28 point 9", AlertPhrases.lap(3, 88.9))
        assertEquals("Best lap, 1 28 point 9, by 0 point 6", AlertPhrases.bestLap(88.9, 0.6))
        assertEquals("Sector 2, up 0 point 3", AlertPhrases.sector(2, 0.31))
        assertEquals("Sector 2, down 0 point 3", AlertPhrases.sector(2, -0.27))
        assertEquals("Sector 1, even", AlertPhrases.sector(1, 0.04))
        assertEquals("Run 2, 45 point 1", AlertPhrases.run(2, 45.1))
        assertEquals("Quarter, 13 point 2 at 104", AlertPhrases.drag("quarter", 13.21, 104.2 * 0.44704, Units.MPH))
        assertEquals("Quarter, 13 point 2 at 168", AlertPhrases.drag("quarter", 13.21, 104.2 * 0.44704, Units.KMH))
        assertEquals("0 to 60, 4 point 1", AlertPhrases.drag("0-60mph", 4.08, null, Units.MPH))
        assertEquals("60 foot, 2 point 0 at 38", AlertPhrases.drag("60ft", 1.98, 17.0, Units.MPH))
    }

    private val all = AlertSettings(toneLap = true, toneBest = true, speakLap = true, speakSectors = true)
    private fun say(t: String) = AlertAction.Say(t)
    private val lapBeep = AlertAction.Tone(AlertAction.Beep.LAP)
    private val bestBeep = AlertAction.Tone(AlertAction.Beep.BEST)

    @Test fun lapsAndBest() {
        val p = AlertPlanner(all)
        assertEquals(listOf(lapBeep, say("Lap 1, 1 30 point 0")), p.onEvent(TimingEvent.LapCompleted(1, 90.0, true)))
        assertEquals(listOf(lapBeep, say("Lap 2, 1 31 point 2")), p.onEvent(TimingEvent.LapCompleted(2, 91.2, false)))
        assertEquals(listOf(bestBeep, say("Best lap, 1 29 point 4, by 0 point 6")), p.onEvent(TimingEvent.LapCompleted(3, 89.4, true)))
        assertTrue(p.onEvent(TimingEvent.LapStarted(4, 0)).isEmpty())
    }

    @Test fun settingsGateEachAlert() {
        val tonesOnly = AlertPlanner(all.copy(speakLap = false, speakSectors = false))
        assertEquals(listOf(lapBeep), tonesOnly.onEvent(TimingEvent.LapCompleted(1, 90.0, true)))
        assertEquals(listOf(bestBeep), tonesOnly.onEvent(TimingEvent.LapCompleted(2, 89.0, true)))
        // best tone off: a new best still gets the plain lap beep
        val noBest = AlertPlanner(all.copy(toneBest = false, speakLap = false))
        noBest.onEvent(TimingEvent.LapCompleted(1, 90.0, true))
        assertEquals(listOf(lapBeep), noBest.onEvent(TimingEvent.LapCompleted(2, 89.0, true)))
        val speechOnly = AlertPlanner(all.copy(toneLap = false, toneBest = false))
        assertEquals(listOf(say("Lap 1, 1 30 point 0")), speechOnly.onEvent(TimingEvent.LapCompleted(1, 90.0, true)))
        assertTrue(!AlertSettings(false, false, false, false).any)
    }

    @Test fun sectorDeltasAgainstBestSector() {
        val p = AlertPlanner(all)
        assertTrue(p.onEvent(TimingEvent.SectorCompleted(1, 1, 30.0, true)).isEmpty()) // first time: nothing to compare
        assertEquals(listOf(say("Sector 1, up 0 point 5")), p.onEvent(TimingEvent.SectorCompleted(2, 1, 30.5, true)))
        assertEquals(listOf(say("Sector 1, down 0 point 2")), p.onEvent(TimingEvent.SectorCompleted(3, 1, 29.8, true)))
        // best is now 29.8
        assertEquals(listOf(say("Sector 1, up 0 point 1")), p.onEvent(TimingEvent.SectorCompleted(4, 1, 29.9, true)))
        // a sector with a missed split is neither spoken nor a best
        assertTrue(p.onEvent(TimingEvent.SectorCompleted(5, 1, 10.0, false)).isEmpty())
        assertEquals(listOf(say("Sector 1, up 0 point 1")), p.onEvent(TimingEvent.SectorCompleted(6, 1, 29.9, true)))
        val off = AlertPlanner(all.copy(speakSectors = false))
        off.onEvent(TimingEvent.SectorCompleted(1, 1, 30.0, true))
        assertTrue(off.onEvent(TimingEvent.SectorCompleted(2, 1, 29.0, true)).isEmpty())
    }

    @Test fun segmentRunsAndDragSplits() {
        val p = AlertPlanner(all)
        assertEquals(listOf(lapBeep, say("Run 1, 46 point 0")), p.onEvent(TimingEvent.RunFinished(1, 46.0)))
        assertEquals(listOf(bestBeep, say("Run 2, 45 point 1")), p.onEvent(TimingEvent.RunFinished(2, 45.1)))
        assertEquals(
            listOf(AlertAction.Tone(AlertAction.Beep.SPLIT), say("Quarter, 13 point 2 at 104")),
            p.dragSplit("quarter", 13.21, 104.0 * 0.44704),
        )
        assertTrue(AlertPlanner(AlertSettings(false, true, false, true)).dragSplit("60ft", 2.0, 17.0).isEmpty())
    }
}
