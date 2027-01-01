package dev.nullsect0r.lapboard.car

import dev.nullsect0r.lapboard.core.LiveState
import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.Track
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.recorder.LinePoint
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.RecordingConfig
import dev.nullsect0r.lapboard.recorder.RecordingPhase
import dev.nullsect0r.lapboard.recorder.RecordingState
import dev.nullsect0r.lapboard.recorder.SectorBoard
import dev.nullsect0r.lapboard.recorder.SectorMark
import dev.nullsect0r.lapboard.recorder.TrackReference
import dev.nullsect0r.lapboard.recorder.VideoConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CarTrackTest {
    private val def = TrackDefinition(TrackMode.CIRCUIT, null, TimingPoint(45.0, -122.0), listOf(TimingPoint(45.001, -122.0), TimingPoint(45.002, -122.0)))
    private val line = (0 until 30).map { i -> LinePoint(45.0 + i * 0.0001, -122.0, 1 + i / 10) }

    private fun state(board: SectorBoard = SectorBoard(), live: LiveState = LiveState.IDLE, mode: RecordMode = RecordMode.CIRCUIT) = RecordingState(
        phase = RecordingPhase.RECORDING,
        config = RecordingConfig(mode, Track(1, "Willamina Loop", def), VideoConfig(enabled = false),
            reference = TrackReference(line, null, emptyMap(), "phone", 92.0)),
        live = live, sectors = board,
    )

    private fun mark(s: Int, t: Double, tone: Tone) = SectorMark(3, s, t, tone, true, null, 0L)

    @Test fun sectorsTakeTheBoardsColoursAndTheRestAreGrey() {
        val p = CarTrack.pieces(state(SectorBoard(lap = 3, done = mapOf(1 to mark(1, 31.2, Tone.PB), 2 to mark(2, 30.0, Tone.OK)))), TrackOptions())
        assertEquals(3, p.size)
        assertEquals(listOf("#B57BFF", "#3DD68C", CarTrack.NOT_DRIVEN), p.map { it.color })
        // pieces join: each starts where the last ended
        assertEquals(p[0].lat.last(), p[1].lat.first(), 1e-12)
    }

    @Test fun sectorColoursOffIsOneColour() {
        val p = CarTrack.pieces(state(SectorBoard(lap = 3, done = mapOf(1 to mark(1, 31.2, Tone.SLOW)))), TrackOptions(sectorColours = false))
        assertTrue(p.all { it.color == CarTrack.PLAIN })
    }

    @Test fun paneRowsFollowTheSettingsAndTheRecorder() {
        val live = LiveState(lap = 4, sector = 2, lapElapsedS = 40.0, lastLapS = 92.345, bestLapS = 92.345, predictedLapS = 91.9, deltaS = -0.437, lapDistanceM = 900.0)
        val board = SectorBoard(lap = 4, done = mapOf(1 to mark(1, 31.24, Tone.PB)))
        val c = CarTrack.card(state(board, live), TrackOptions())
        assertEquals("Lap 4", c.title)
        assertEquals(listOf("Delta", "Last lap", "Best lap", "Sectors"), c.rows.map { it.title })
        assertEquals("−0.4", c.rows[0].text)
        assertEquals(Tone.OK, c.rows[0].parts[0].second)
        assertEquals("1:32.345", c.rows[1].text)
        assertEquals(Tone.PB, c.rows[1].parts[0].second) // the last lap is the best
        assertEquals("S1 31.2   S2 —   S3 —", c.rows[3].text)
        assertEquals(Tone.PB, c.rows[3].parts[0].second)
        val fewer = CarTrack.card(state(board, live), TrackOptions(delta = false, sectors = false))
        assertEquals(listOf("Last lap", "Best lap"), fewer.rows.map { it.title })
    }

    @Test fun outLapAndRuns() {
        assertEquals("Out lap", CarTrack.card(state(), TrackOptions()).title)
        assertEquals("Waiting for the start", CarTrack.card(state(mode = RecordMode.SEGMENT), TrackOptions()).title)
        assertEquals("—", CarTrack.card(state(), TrackOptions()).rows[0].text)
    }

    @Test fun deltaIsRoundedToATenthAndMatchesThePhoneWithin005() {
        for (d in listOf(-1.234, -0.05, 0.049, 0.351, 2.0)) {
            val shown = CarTrack.signed(d).replace("−", "-").toDouble()
            assertTrue("$d -> $shown", kotlin.math.abs(shown - d) <= 0.05 + 1e-9)
        }
    }

    @Test fun appliesOnlyToTimedModesWithATrack() {
        assertTrue(CarTrack.applies(state()))
        assertFalse(CarTrack.applies(state().copy(config = RecordingConfig(RecordMode.RAW, null, VideoConfig(enabled = false)))))
    }

    @Test fun marksHaveTheFinishAndSectorLines() {
        val m = CarTrack.marks(state(), TrackOptions())
        assertEquals(listOf(MapMark.Kind.FINISH, MapMark.Kind.SECTOR, MapMark.Kind.SECTOR), m.map { it.kind })
        assertEquals(listOf("Finish", "S2", "S3"), m.map { it.label })
    }

    @Test fun aLongRoadNumbersOnlyItsNextCornersOnTheCar() {
        fun c(n: Int) = dev.nullsect0r.lapboard.core.RouteCorner(n, n * 100.0, n * 100.0 - 20, n * 100.0 + 20, "L", 3, 35.0, -84.0)
        val few = (1..12).map(::c)
        assertEquals(few, CarTrack.cornersShown(few, few.drop(5)))
        val many = (1..156).map(::c)
        assertEquals((40..44).toList(), CarTrack.cornersShown(many, many.drop(39)).map { it.n })
        assertEquals((1..5).toList(), CarTrack.cornersShown(many, null).map { it.n })
    }
}
