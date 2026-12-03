package dev.nullsect0r.lapboard.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.io.StringReader
import java.io.StringWriter
import kotlin.math.PI

class SegmentModeTest {
    private val c = Circle()

    /** Still at [fromDeg] for [stillS] s, then 25 m/s round the circle for [driveS] s; times continue from [t0]. */
    private fun leg(fromDeg: Double, stillS: Double, driveS: Double, t0: Double): List<Pair<Double, Fix>> {
        val out = ArrayList<Pair<Double, Fix>>()
        val (lat, lon) = c.at(fromDeg)
        for (i in 0 until stillS.toInt()) out += (t0 + i) to Fix(0, lat, lon, 100.0, 0.2, normDeg(fromDeg + 90), 3.0, 0)
        for (f in c.fixes(fromDeg, driveS)) {
            val t = t0 + stillS + (f.tNanos - 5_000_000_000L) / 1e9
            out += t to f
        }
        return out
    }

    private fun stamp(list: List<Pair<Double, Fix>>) = list.map { (t, f) -> f.copy(tNanos = 1_000_000_000L + (t * 1e9).toLong()) }

    // finish at 180°; no start point: runs start on movement
    private val def = TrackDefinition(TrackMode.SEGMENT, null, c.point(180.0), listOf(c.point(90.0)))

    private val session: List<Fix> by lazy {
        val lap = c.lapS
        val first = leg(0.0, 5.0, lap * 0.55, 0.0) // to ~198°
        val end1 = first.last().first + 1
        val second = leg(360 * 0.55, 6.0, lap * 1.0, end1) // from 198° round to 558°
        stamp(first + second)
    }

    @Test
    fun `runs start on movement after a stop when the segment has no start point`() {
        val half = PI * c.radiusM / c.speedMps // 0° → 180°
        val a = Core.analyze(session, def)
        val runs = a.laps.filter { it.num > 0 && it.timeS != null }
        assertEquals(2, runs.size, a.laps.toString())
        assertEquals(half, runs[0].timeS!!, 0.05)
        // second leg starts at 198° and finishes at 540°
        assertEquals(c.lapS * (540.0 - 360 * 0.55) / 360, runs[1].timeS!!, 0.05)
        assertEquals(5.0, runs[0].startS, 1e-6)
        // sector 1 of run 1: 0° → 90°
        assertEquals(half / 2, a.sectors.first { it.lap == 1 && it.sector == 1 }.timeS, 0.05)

        val live = Core.liveTimer(def)
        val ev = session.flatMap { live.onFix(it) }
        val finished = ev.filterIsInstance<TimingEvent.RunFinished>()
        assertEquals(listOf(1, 2), finished.map { it.run })
        finished.zip(runs).forEach { (e, r) -> assertEquals(r.timeS!!, e.timeS, 0.1) }
    }

    @Test
    fun `no run without a stop first`() {
        val rolling = c.fixes(0.0, 100.0) // moving from the first fix
        assertTrue(Core.analyze(rolling, def).laps.none { it.timeS != null })
        val live = Core.liveTimer(def)
        assertTrue(rolling.flatMap { live.onFix(it) }.none { it is TimingEvent.RunFinished })
    }

    @Test
    fun `a segment with a start point still starts at the point`() {
        val withStart = def.copy(start = c.point(30.0))
        val a = Core.analyze(session, withStart)
        val first = a.laps.first { it.num == 1 }
        assertEquals(c.lapS * 150 / 360, first.timeS!!, 0.05)
    }

    @Test
    fun `mode line follows the RaceRender line and readers skip it`() {
        val sw = StringWriter()
        Core.csvWriter(sw, CsvHeader("0.4.0", "17", "Phone", def, mode = "segment")).use { w ->
            session.forEachIndexed { i, f -> w.row(CsvRow(i.toDouble(), 0.0, 0, 0, null, null, true, f.copy(tNanos = i * 1_000_000_000L), null, false, null, null)) }
        }
        val text = sw.toString()
        val lines = text.lines()
        assertTrue(lines[0].startsWith("# RaceRender Data: Lapboard 0.4.0"))
        assertEquals("# Lapboard Mode: segment", lines[1])
        assertEquals(session.size, Core.readFixes(StringReader(text)).size)
        assertEquals("segment", Core.readMode(StringReader(text)))
        assertEquals(def.finish.lat, readRaceRenderDefinition(StringReader(text))!!.finish.lat, 1e-6)
    }

    @Test
    fun `files without the mode line are circuit with timing points, else raw`() {
        fun csv(d: TrackDefinition?, mode: String? = null) = StringWriter().also { sw ->
            Core.csvWriter(sw, CsvHeader("1", "17", "P", d, mode)).close()
        }.toString()
        assertEquals("circuit", Core.readMode(StringReader(csv(def))))
        assertEquals("raw", Core.readMode(StringReader(csv(null))))
        assertEquals("drag", Core.readMode(StringReader(csv(null, "drag"))))
        assertEquals("trail", Core.readMode(StringReader(csv(def, "trail"))))
        // unknown values fall back like a missing line
        assertEquals("raw", Core.readMode(StringReader("# RaceRender Data: x\n# Lapboard Mode: hovercraft\n\"Time\"\n")))
    }
}
