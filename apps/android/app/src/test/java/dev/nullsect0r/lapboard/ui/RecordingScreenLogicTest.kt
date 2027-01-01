package dev.nullsect0r.lapboard.ui

import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.LiveState
import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.data.TrackReferences
import dev.nullsect0r.lapboard.recorder.AttitudeLive
import dev.nullsect0r.lapboard.recorder.GpsStatus
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.RecordingConfig
import dev.nullsect0r.lapboard.recorder.RecordingState
import dev.nullsect0r.lapboard.recorder.SectorBoard
import dev.nullsect0r.lapboard.recorder.SectorRules
import dev.nullsect0r.lapboard.recorder.VideoConfig
import dev.nullsect0r.lapboard.ui.record.MAP_GREY
import dev.nullsect0r.lapboard.ui.record.MapProjection
import dev.nullsect0r.lapboard.ui.record.RecChannel
import dev.nullsect0r.lapboard.ui.record.RecLayout
import dev.nullsect0r.lapboard.ui.record.RecPreset
import dev.nullsect0r.lapboard.ui.record.RecView
import dev.nullsect0r.lapboard.ui.record.RecorderColors
import dev.nullsect0r.lapboard.ui.record.cellFor
import dev.nullsect0r.lapboard.ui.record.lean
import dev.nullsect0r.lapboard.ui.record.sectorPaint
import dev.nullsect0r.lapboard.ui.record.topCells
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RecordingScreenLogicTest {
    // ------------------------------------------------------------ sector colours (website rule)

    @Test fun sectorTonesFollowTheWebsite() {
        val refs = listOf(30.0, 31.0, 32.0) // median 31, green up to 31.93
        assertEquals(Tone.PB, SectorRules.tone(29.9, true, refs))
        assertEquals(Tone.OK, SectorRules.tone(31.9, true, refs))
        assertEquals(Tone.SLOW, SectorRules.tone(32.0, true, refs))
        assertEquals(Tone.MUTED, SectorRules.tone(29.0, false, refs)) // missed split
        assertEquals(Tone.MUTED, SectorRules.tone(29.0, true, emptyList())) // nothing to compare with
    }

    @Test fun boardColoursSectorsAndMovesThemOnANewLap() {
        val times = HashMap<Int, MutableList<Double>>()
        val hist = mapOf(1 to listOf(30.0, 32.0))
        var b = SectorBoard()
        b = SectorRules.onEvent(b, TimingEvent.LapStarted(1, 0), 1L, hist, times)
        b = SectorRules.onEvent(b, TimingEvent.SectorCompleted(1, 1, 29.0, true, -1.0, 30.0), 2L, hist, times)
        b = SectorRules.onEvent(b, TimingEvent.SectorCompleted(1, 2, 40.0, true), 3L, hist, times)
        assertEquals(Tone.PB, b.done[1]!!.tone)
        assertEquals(Tone.MUTED, b.done[2]!!.tone)
        assertEquals(-1.0, b.done[1]!!.deltaS!!, 1e-9)
        assertEquals(2, b.last!!.sector)
        // lap 2: last lap's colours move to `previous`; this session's 29.0 now counts as history
        b = SectorRules.onEvent(b, TimingEvent.LapStarted(2, 0), 10L, hist, times)
        assertTrue(b.done.isEmpty())
        assertEquals(2, b.previous.size)
        assertEquals(10L, b.lapStartedAtNanos)
        b = SectorRules.onEvent(b, TimingEvent.SectorCompleted(2, 1, 29.5, true), 11L, hist, times)
        assertEquals(Tone.OK, b.done[1]!!.tone) // not under 29.0 any more; median of 30, 32, 29 is 30
    }

    // ------------------------------------------------------------ map

    @Test fun mapSectorPaint() {
        val c = RecorderColors
        val t = HashMap<Int, MutableList<Double>>()
        var b = SectorRules.onEvent(SectorBoard(), TimingEvent.LapStarted(1, 0), 1_000_000_000L, mapOf(1 to listOf(30.0)), t)
        b = SectorRules.onEvent(b, TimingEvent.SectorCompleted(1, 1, 28.0, true), 2_000_000_000L, mapOf(1 to listOf(30.0)), t)
        // driving sector 2 of 3: 1 purple, 2 foreground, 3 grey
        assertEquals(c.pb, sectorPaint(1, true, 2, b, true, 3_000_000_000L).color)
        assertTrue(sectorPaint(2, true, 2, b, true, 3_000_000_000L).current)
        assertEquals(MAP_GREY, sectorPaint(3, true, 2, b, true, 3_000_000_000L).color)
        // colours off: done sectors are plain light grey
        assertEquals(c.muted, sectorPaint(1, true, 2, b, false, 3_000_000_000L).color)
        // new lap: everything grey, last lap's colour fading for 1 s
        b = SectorRules.onEvent(b, TimingEvent.LapStarted(2, 0), 10_000_000_000L, emptyMap(), t)
        val fading = sectorPaint(1, true, 2, b, true, 10_400_000_000L)
        assertEquals(MAP_GREY, fading.color)
        assertEquals(c.pb, fading.fade)
        assertEquals(0.6f, fading.fadeAlpha, 0.01f)
        assertNull(sectorPaint(1, true, 2, b, true, 11_200_000_000L).fade)
    }

    @Test fun projectionNorthUpAndHeadingUp() {
        val pts = listOf(45.0 to -123.0, 45.01 to -123.0, 45.0 to -122.99)
        val north = MapProjection(pts, 1000f, 1000f, 0f, null)
        val a = north.at(45.0, -123.0); val n = north.at(45.01, -123.0)
        assertTrue(n.y < a.y) // north is up
        assertEquals(a.x, n.x, 0.5f)
        // heading east (90°): east points up
        val east = MapProjection(pts, 1000f, 1000f, 0f, 90.0)
        val a2 = east.at(45.0, -123.0); val e2 = east.at(45.0, -122.99)
        assertTrue(e2.y < a2.y)
        assertEquals(a2.x, e2.x, 0.5f)
        assertEquals(0.0, east.screenAngle(90.0), 1e-9)
    }

    // ------------------------------------------------------------ layout prefs

    @Test fun layoutRoundTripsAndFallsBack() {
        val l = RecLayout(
            panes = listOf(RecView.GAUGES, RecView.NAV), split = 0.62f, topBar = false,
            top = listOf(RecChannel.SPEED, RecChannel.LAP_DELTA, RecChannel.CLOCK), side = listOf(RecChannel.LEAN, RecChannel.PITCH),
            headingUp = true, sectorColours = false, navLookaheadS = 18, navTilt = false, cornerNumbers = false, turnBanner = false,
            clusterLeft = listOf(RecChannel.SPEED, RecChannel.LAST_LAP), clusterRight = listOf(RecChannel.BEST_LAP, RecChannel.CLOCK), preset = null,
        )
        val m = l.encode()
        assertEquals(l, RecLayout.decode { m[it] })
        assertEquals(RecLayout(), RecLayout.decode { null })
        // nothing to show on the side is a valid choice
        assertEquals(emptyList<RecChannel>(), RecLayout.decode { if (it == "recSide") "" else null }.side)
        // a top bar that isn't three known channels falls back to the default
        assertEquals(RecLayout.DEFAULT_TOP, RecLayout.decode { if (it == "recTop") "SPEED,NOPE" else null }.top)
        // side channels only take side channels
        assertEquals(listOf(RecChannel.SPEED), RecLayout.decode { if (it == "recSide") "SECTOR_DELTA,SPEED" else null }.side)
        // wings need two known channels; split and lookahead are clamped
        val odd = mapOf("recPanes" to "NAV,MODE,CLUSTER", "recClusterLeft" to "SPEED", "recSplit" to "0.95", "recNavLookahead" to "99", "recPreset" to "NOPE")
        val o = RecLayout.decode { odd[it] }
        assertEquals(listOf(RecView.NAV, RecView.CLUSTER), o.panes) // the mode panel is never saved
        assertEquals(RecLayout.DEFAULT_WING_LEFT, o.clusterLeft)
        assertEquals(0.7f, o.split)
        assertEquals(30, o.navLookaheadS)
        assertNull(o.preset)
        // two cameras can't both preview
        assertEquals(listOf(RecView.CAMERA, RecView.NAV), RecLayout.decode { if (it == "recPanes") "CAMERA,CAMERA" else null }.panes)
    }

    @Test fun oldLayoutsMigrate() {
        // the v0.6 default (Map main view) becomes Nav | Overview, keeping its other choices
        val old = mapOf("recView" to "MAP", "recTop" to "SPEED,LAP_DELTA,CLOCK", "recSide" to "", "recHeadingUp" to "true", "recSectorColours" to "true")
        val m = RecLayout.decode { old[it] }
        assertEquals(listOf(RecView.NAV, RecView.OVERVIEW), m.panes)
        assertEquals(RecPreset.NAV_OVERVIEW, m.preset)
        assertTrue(m.topBar)
        assertEquals(listOf(RecChannel.SPEED, RecChannel.LAP_DELTA, RecChannel.CLOCK), m.top)
        assertTrue(m.side.isEmpty())
        assertTrue(m.headingUp)
        // a user who chose Camera or Gauges keeps it, as one pane
        assertEquals(listOf(RecView.CAMERA), RecLayout.decode { if (it == "recView") "CAMERA" else null }.panes)
        assertEquals(listOf(RecView.GAUGES), RecLayout.decode { if (it == "recView") "GAUGES" else null }.panes)
        assertNull(RecLayout.decode { if (it == "recView") "GAUGES" else null }.preset)
        // new installs: Nav | Overview with the top bar
        assertEquals(RecPreset.NAV_OVERVIEW, RecLayout().preset)
        assertTrue(RecLayout().showsTopBar)
    }

    @Test fun presetsAndCustom() {
        val c = RecLayout().withPreset(RecPreset.CLUSTER)
        assertEquals(listOf(RecView.CLUSTER), c.panes)
        assertEquals(RecPreset.CLUSTER, c.preset)
        assertTrue(!c.showsTopBar) // the cluster hides the top bar by itself
        val edited = c.edited { copy(navTilt = false) }
        assertNull(edited.preset)
        // an "edit" that changes nothing keeps the preset
        assertEquals(RecPreset.CLUSTER, c.edited { copy(navTilt = true) }.preset)
        val cam = RecLayout().withPreset(RecPreset.CAMERA_NAV)
        assertEquals(listOf(RecView.CAMERA, RecView.NAV), cam.panes)
        assertEquals(0.5f, cam.split)
        assertEquals(6, RecPreset.entries.size)
    }

    @Test fun paneSwipesCycleViews() {
        val views = RecLayout.swipeViews(false, RecView.OVERVIEW)
        assertEquals(listOf(RecView.NAV, RecView.OVERVIEW, RecView.CLUSTER, RecView.CAMERA, RecView.GAUGES), views)
        assertEquals(RecView.OVERVIEW, RecLayout.cycle(RecView.NAV, 1, views))
        assertEquals(RecView.GAUGES, RecLayout.cycle(RecView.NAV, -1, views))
        assertEquals(RecView.NAV, RecLayout.cycle(RecView.GAUGES, 1, views))
        // the other pane has the camera: skip it
        assertTrue(RecView.CAMERA !in RecLayout.swipeViews(false, RecView.CAMERA))
        // drag / trail: their panel first
        assertEquals(RecView.MODE, RecLayout.swipeViews(true, null).first())
        assertEquals(listOf(RecView.MODE, RecView.NAV), RecLayout.openingPanes(RecLayout().withPreset(RecPreset.CLUSTER), true))
        assertEquals(listOf(RecView.CLUSTER), RecLayout.openingPanes(RecLayout().withPreset(RecPreset.CLUSTER), false))
    }

    // ------------------------------------------------------------ cells

    private fun state(mode: RecordMode, live: LiveState = LiveState.IDLE, board: SectorBoard = SectorBoard()) = RecordingState(
        config = RecordingConfig(mode, null, VideoConfig(enabled = false)),
        live = live,
        gps = GpsStatus(true, 4.0, 1.0, Fix(0L, 45.0, -123.0, 100.0, 26.8224, 90.0, 4.0, 0L)),
        attitude = AttitudeLive(true, -8.4, 2.6),
        sectors = board,
        elapsedS = 75.0,
        distanceM = 1609.344,
    )

    @Test fun topBarCellsInCircuit() {
        val live = LiveState(4, 3, 372.4, 810.0, 808.9, 807.9, -1.0, 9000.0, sectorDeltaS = -0.42, sectorRefS = 150.0, sectorElapsedS = 40.0, sectorDistanceM = 900.0)
        val cells = topCells(state(RecordMode.CIRCUIT, live), 0L, false, RecLayout())
        assertEquals("S3", cells[0].label)
        assertEquals("−0.42", cells[0].value)
        assertEquals(RecorderColors.ok, cells[0].color)
        assertEquals("Predicted", cells[1].label)
        assertEquals("13:27.9", cells[1].value)
        assertEquals(RecorderColors.ok, cells[1].color)
        assertEquals("Lap 4", cells[2].label)
        assertTrue(cells[2].value.startsWith("6:12."))
    }

    @Test fun sectorCellHoldsTheFinishedSectorFor3s() {
        val live = LiveState(4, 4, 400.0, null, null, null, null, 0.0, sectorDeltaS = 0.31)
        val b = SectorBoard(lap = 4, last = dev.nullsect0r.lapboard.recorder.SectorMark(4, 3, 150.2, Tone.PB, true, -0.8, 1_000_000_000L))
        val held = cellFor(RecChannel.SECTOR_DELTA, state(RecordMode.CIRCUIT, live, b), 3_500_000_000L, false)
        assertEquals("S3", held.label)
        assertEquals("−0.80", held.value)
        assertEquals(RecorderColors.pb, held.color)
        val after = cellFor(RecChannel.SECTOR_DELTA, state(RecordMode.CIRCUIT, live, b), 4_100_000_000L, false)
        assertEquals("S4", after.label)
        assertEquals("+0.31", after.value)
        assertEquals(RecorderColors.crit, after.color)
    }

    @Test fun otherModesShowTheirOwnNumbers() {
        assertEquals(listOf("Speed", "Time", "Distance"), topCells(state(RecordMode.RAW), 0L, false, RecLayout()).map { it.label })
        assertEquals("60", topCells(state(RecordMode.RAW), 0L, false, RecLayout())[0].value)
        assertEquals("1.00", topCells(state(RecordMode.RAW), 0L, false, RecLayout())[2].value)
        assertEquals(listOf("Speed", "Altitude", "Climb"), topCells(state(RecordMode.TRAIL), 0L, false, RecLayout()).map { it.label })
        assertEquals("Speed", topCells(state(RecordMode.DRAG), 0L, false, RecLayout())[0].label)
        val seg = topCells(state(RecordMode.SEGMENT), 0L, false, RecLayout())
        assertEquals(listOf("Sector", "Predicted run", "To start"), seg.map { it.label })
    }

    @Test fun leanAndPitch() {
        assertEquals("L 8°", cellFor(RecChannel.LEAN, state(RecordMode.RAW), 0L, false).value)
        assertEquals("R 12°", lean(12.2))
        assertEquals("0°", lean(0.3))
        assertEquals("+3°", cellFor(RecChannel.PITCH, state(RecordMode.RAW), 0L, false).value)
    }

    // ------------------------------------------------------------ track references

    @Test fun serverLineBecomesAReference() {
        val o = JSONObject(
            """{"trackId":3,"sessionId":"Log-1","lap":2,"lapTimeS":40.0,"layoutKey":"def:x",
               "points":[[45.0,-123.0,1],[45.001,-123.0,1],[45.002,-123.0,2],[45.003,-123.0,2],[45.004,-123.0,3]],
               "t":[0,10,20,30,40],"sectorHistory":{"1":[21.0,22.5],"3":[9.9]}}""",
        )
        val def = TrackDefinition(TrackMode.CIRCUIT, null, TimingPoint(45.0, -123.0), listOf(TimingPoint(45.0015, -123.0), TimingPoint(45.0035, -123.0)))
        val r = TrackReferences.fromServerJson(o, def)!!
        assertEquals("server", r.source)
        assertEquals(5, r.line.size)
        assertEquals(2, r.line[2].sector)
        assertEquals(40.0, r.lapTimeS!!, 1e-9)
        assertEquals(2, r.lap!!.splitDistancesM.size)
        assertEquals(listOf(21.0, 22.5), r.sectorHistory[1])
        assertNull(TrackReferences.fromServerJson(JSONObject("""{"points":[]}"""), def))
    }

    @Test fun localLapBecomesAReferenceWithSplits() {
        // a straight 1 km "lap" north at 20 m/s with splits at 1/3 and 2/3
        val fixes = (0..50).map { i -> Fix(i * 1_000_000_000L, 45.0 + i * 20.0 / 111_320.0, -123.0, 100.0, 20.0, 0.0, 3.0, 0L) }
        val a = dev.nullsect0r.lapboard.core.SessionAnalysis(
            laps = listOf(dev.nullsect0r.lapboard.core.LapResult(1, 0.0, 50.0, 50.0)),
            sectors = listOf(
                dev.nullsect0r.lapboard.core.SectorResult(1, 1, 0.0, 16.0, 16.0, true),
                dev.nullsect0r.lapboard.core.SectorResult(1, 2, 16.0, 33.0, 17.0, true),
                dev.nullsect0r.lapboard.core.SectorResult(1, 3, 33.0, 50.0, 17.0, true),
            ),
            bestLapS = 50.0, distanceM = 1000.0, vmaxMps = 20.0,
        )
        val r = TrackReferences.lapReference(fixes, a, 1, 3)!!
        assertEquals(50.0, r.lapTimeS!!, 1e-9)
        assertEquals(listOf(1, 2, 3), r.line.map { it.sector }.distinct())
        val sp = r.lap!!.splitDistancesM
        assertEquals(2, sp.size)
        assertEquals(320.0, sp[0], 3.0)
        assertEquals(660.0, sp[1], 3.0)
        assertNotNull(Core.referenceTimeAt(r.lap!!, 500.0))
    }
}
