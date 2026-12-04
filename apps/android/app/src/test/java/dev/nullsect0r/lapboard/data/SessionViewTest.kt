package dev.nullsect0r.lapboard.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** GET /api/device/sessions/:id/view as the local test server sends it (a synthetic three-lap loop, thinned). */
class SessionViewTest {
    private fun text(name: String) = javaClass.classLoader!!.getResource(name)!!.readText()
    private val v = SessionView.parse(text("session-view.json"))

    @Test fun meta() {
        assertEquals(1, v.version)
        assertEquals("Log-20261202-181500", v.meta.id)
        assertEquals("Evening loop", v.meta.title)
        assertEquals("Test Loop", v.meta.track)
        assertEquals("Miata NB", v.meta.car)
        assertEquals("circuit", v.meta.mode)
        assertTrue(v.meta.timed)
        assertFalse(v.meta.segment)
        assertEquals("Lap", v.meta.lapWord)
        assertEquals(1796264100L, v.meta.whenS)
        assertEquals(31.2, v.meta.vmaxMps!!, 1e-9)
        assertTrue(v.imperial)
    }

    @Test fun lapsSectorsBestAndTheoretical() {
        assertEquals(listOf(0, 1, 2, 3, 4), v.laps.map { it.num })
        assertNull(v.laps[0].timeS)
        assertEquals(3, v.timedLaps.size)
        assertEquals(72.569, v.best!!, 1e-9)
        assertEquals(72.568, v.theoretical!!, 1e-9)
        assertTrue(v.pb!!.thisSession)
        assertEquals(3, v.sectorCount)
        assertEquals(listOf("purple", "purple", "purple"), v.laps[2].sectors.map { it.color })
        // lap rows: the PB lap is the best, its sectors purple
        val rows = dev.nullsect0r.lapboard.ui.session.lapViews(v)
        assertTrue(rows.first { it.num == 2 }.isBest)
        assertEquals(Tone.PB, rows.first { it.num == 2 }.sectors.first().tone)
        assertTrue(rows.first { it.num == 0 }.sectors.isEmpty())
    }

    @Test fun speedMap() {
        val sm = v.speedMap!!
        assertEquals("route", sm.source)
        assertEquals("2", sm.bestKey)
        assertEquals("2", sm.initial)
        assertEquals(listOf(1, 2, 3, 4), sm.corners.map { it.n })
        assertTrue(sm.corners.all { it.left && it.angle in 80..100 })
        assertEquals(listOf("1", "2", "3"), sm.lines.map { it.key })
        val l = sm.lines[1]
        assertEquals(l.t.size, l.lat.size)
        assertEquals(l.t.size, l.a.size)
        assertNotNull(l.roll)
        assertNotNull(l.altM)
        assertNotNull(l.startT)
        val runs = sm.runs.getValue("2")
        assertEquals(4, runs.size)
        assertNotNull(runs[0]!!.brake)
        assertTrue(runs[0]!!.min < runs[0]!!.entry)
    }

    @Test fun mapCompareFilesAndVideo() {
        val tr = v.map.trace!!
        assertEquals(tr.t.size, tr.v.size)
        assertTrue(v.map.zones.isEmpty()) // timed with TrackAddict-style points, not a Lapboard definition
        assertEquals(2, v.map.splits.size)
        assertEquals(listOf(1, 2, 3, 4), v.compare!!.laps.map { it.num })
        assertNull(v.compare!!.reference)
        assertNull(v.drag)
        assertNull(v.trail)
        assertEquals(setOf("csv", "render", "video"), v.files.map { it.kind }.toSet())
        assertTrue(v.files.all { it.complete && it.url.startsWith("/api/device/sessions/") })
        assertEquals("ready", v.video.status)
        assertEquals("/api/device/sessions/Log-20261202-181500/file/render", v.video.url)
        assertEquals(listOf("Miata NB"), v.cars.map { it.name })
        assertEquals(listOf("Test Loop"), v.tracks.map { it.name })
        // a session without a speed map replays its whole trace
        val line = v.traceLine()!!
        assertEquals(0.0, line.t[0], 0.0)
        assertEquals(tr.t[0], line.startT!!, 0.0)
    }

    @Test fun olderServersAndMissingFieldsParse() {
        val min = SessionView.parse("""{"session":{"id":"Log-1","createdAt":5},"laps":[],"map":{},"files":[],"video":{}}""")
        assertEquals("Log-1", min.meta.id)
        assertEquals(5L, min.meta.whenS)
        assertNull(min.speedMap)
        assertNull(min.map.trace)
        assertNull(min.traceLine())
        assertEquals("none", min.video.status)
        assertNull(min.video.url)
    }

    @Test fun listParses() {
        val list = ServerListItem.parseList(text("session-list.json"))
        assertEquals(listOf("Log-20261202-181500", "Log-20261128-101500"), list.map { it.id })
        val a = list[0]
        assertEquals("Evening loop", a.title)
        assertEquals("Test Loop", a.track)
        assertEquals(3, a.laps)
        assertEquals(72.568, a.theoreticalS!!, 1e-9)
        assertTrue(a.complete("csv"))
        assertEquals("ready", a.videoStatus)
        // an older server's row: only the original fields
        val old = ServerListItem.parseList("""{"sessions":[{"id":"x","title":"t","status":"ready","video_status":"none","best_lap_s":null,"files":{}}]}""")[0]
        assertNull(old.track)
        assertNull(old.startedAt)
        assertNull(old.bestLapS)
        assertFalse(old.complete("csv"))
    }
}
