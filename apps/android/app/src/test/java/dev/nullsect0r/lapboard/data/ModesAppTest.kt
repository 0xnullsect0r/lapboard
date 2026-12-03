package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.Api
import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.CsvHeader
import dev.nullsect0r.lapboard.core.CsvRow
import dev.nullsect0r.lapboard.core.DragRun
import dev.nullsect0r.lapboard.core.DragSplit
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import dev.nullsect0r.lapboard.core.TrailSummary
import dev.nullsect0r.lapboard.recorder.ModeJson
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.SessionMeta
import dev.nullsect0r.lapboard.recorder.SessionStore
import dev.nullsect0r.lapboard.recorder.timingDefinition
import dev.nullsect0r.lapboard.recorder.wire
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import kotlin.math.sqrt

/** Phase 3 modes on the app side: mode names, timing definitions, session.json, upload body, review data. */
class ModesAppTest {
    private val fin = TimingPoint(45.0, -123.0, 20.0)
    private val circuit = TrackDefinition(TrackMode.CIRCUIT, null, fin, emptyList())

    @Test
    fun `wire names match the CSV and upload values`() {
        assertEquals(listOf("circuit", "segment", "drag", "trail", "raw"), RecordMode.entries.map { it.wire })
    }

    @Test
    fun `point to point turns a circuit track into start-on-movement runs`() {
        val seg = timingDefinition(RecordMode.SEGMENT, circuit)!!
        assertEquals(TrackMode.SEGMENT, seg.mode)
        assertNull(seg.start)
        assertEquals(fin, seg.finish)
        val withStart = TrackDefinition(TrackMode.SEGMENT, TimingPoint(45.01, -123.0), fin, emptyList())
        assertEquals(withStart, timingDefinition(RecordMode.SEGMENT, withStart))
        assertEquals(circuit, timingDefinition(RecordMode.CIRCUIT, circuit))
        assertNull(timingDefinition(RecordMode.DRAG, circuit))
        assertNull(timingDefinition(RecordMode.TRAIL, circuit))
    }

    @Test
    fun `session json keeps drag runs and the trail summary`() {
        val run = DragRun(1, 12.5, linkedMapOf("60ft" to DragSplit(2.1, 12.0), "quarter" to DragSplit(13.2, 46.5)),
            linkedMapOf("0-60mph" to 5.4, "60-130mph" to 9.1), 50.0, 420.0)
        val trail = TrailSummary(22.0, -15.5, 8.0, null, 120.0, 80.0)
        val meta = SessionMeta("Log-20261203-100000", "Log-20261203-100000 Drag", 1L, 60.0, RecordMode.DRAG, null, null,
            1, null, false, false, emptyList(), "0.4.0", dragRuns = listOf(run), trail = trail)
        val dir = Files.createTempDirectory("lb").toFile()
        SessionStore.writeMeta(dir, meta)
        val o = JSONObject(File(dir, SessionStore.META_FILE).readText())
        // the server's sessions.meta shape (modes.md)
        assertEquals(13.2, o.getJSONObject("drag").getJSONArray("runs").getJSONObject(0).getJSONObject("splits").getJSONObject("quarter").getDouble("timeS"), 1e-9)
        assertTrue(o.getJSONObject("trail").isNull("minRollDeg"))
        val back = SessionStore.readMeta(File(dir, SessionStore.META_FILE))
        assertEquals(listOf(run), back.dragRuns)
        assertEquals(trail, back.trail)
        assertEquals(listOf(run), ModeJson.runs(ModeJson.runsJson(listOf(run))))
        dir.deleteRecursively()
    }

    @Test
    fun `old session json without modes still reads`() {
        val dir = Files.createTempDirectory("lb").toFile()
        SessionStore.writeMeta(dir, SessionMeta("Log-1", "Log-1", 1L, 1.0, RecordMode.CIRCUIT, null, null, 0, null, false, false, emptyList(), "0.3"))
        val back = SessionStore.readMeta(File(dir, SessionStore.META_FILE))
        assertNull(back.dragRuns)
        assertNull(back.trail)
        dir.deleteRecursively()
    }

    @Test
    fun `upload body carries the mode only when known`() {
        val api = Api("https://example.invalid", "t")
        val with = api.startBody("Log-1", listOf("a.csv" to 10L), 7L, "drag")
        assertEquals("drag", with.getString("mode"))
        assertEquals(7L, with.getLong("trackId"))
        assertFalse(api.startBody("Log-1", listOf("a.csv" to 10L), null, null).has("mode"))
    }

    @Test
    fun `drag runs table picks the best of each column`() {
        fun r(n: Int, sixty: Double, q: Double?, z60: Double?) = DragRun(n, 0.0,
            buildMap { put("60ft", DragSplit(sixty, 10.0)); q?.let { put("quarter", DragSplit(it, 45.0)) } },
            buildMap { z60?.let { put("0-60mph", it) } }, 45.0, 400.0)
        val runs = listOf(r(1, 2.2, 13.5, 5.6), r(2, 2.1, null, 5.9), r(3, 2.3, 13.1, null))
        val best = DragFmt.bests(runs)
        assertEquals(2.1, best["60ft"]!!, 1e-9)
        assertEquals(13.1, best["quarter"]!!, 1e-9)
        assertEquals(5.6, best["0-60mph"]!!, 1e-9)
        assertNull(best["330ft"])
        assertEquals("2.100", DragFmt.time(2.1))
        assertEquals("—", DragFmt.time(null))
        assertEquals(listOf("60 ft", "330 ft", "1/8", "1000 ft", "1/4", "0-60", "0-100 km/h"), DragFmt.columns.map { it.title })
    }

    /** A drag session written by the CSV writer, then loaded the way the summary and review load it. */
    @Test
    fun `drag CSV with the mode line loads with runs timed from the fixes`() {
        val a = 4.0
        val fixes = (0..250).map { i ->
            val t = i / 10.0
            val v = if (t <= 3.0) 0.0 else a * (t - 3.0)
            val d = if (t <= 3.0) 0.0 else a * (t - 3.0) * (t - 3.0) / 2
            Fix((t * 1e9).toLong(), 45.0 + d / 111_320.0, -123.0, 100.0, v, 0.0, 3.0, 0L)
        }
        val f = Files.createTempFile("drag", ".csv").toFile()
        f.writer().use { w ->
            Core.csvWriter(w, CsvHeader("0.4", "17", "P", null, mode = "drag")).use { c ->
                fixes.forEach { x -> c.row(CsvRow(x.tNanos / 1e9, 0.0, 0, 0, null, null, true, x, null, false, null, null)) }
            }
        }
        assertEquals("drag", f.reader().use { Core.readMode(it) })
        val d = SessionData.withModes(SessionData.load(f, circuit, RecordMode.DRAG), RecordMode.DRAG, null)
        assertNull(d.definition) // drag sessions aren't lap-timed, even with a track
        val run = d.dragRuns!!.single()
        assertEquals(3.0, run.t0S, 0.02)
        // CSV speeds are rounded to 0.1 mph, so allow a little more than the core's exact tests
        assertEquals(sqrt(2 * 18.288 / a), run.splits.getValue("60ft").timeS, 0.03)
        assertEquals(sqrt(2 * 402.336 / a), run.splits.getValue("quarter").timeS, 0.03)
        f.delete()
    }
}
