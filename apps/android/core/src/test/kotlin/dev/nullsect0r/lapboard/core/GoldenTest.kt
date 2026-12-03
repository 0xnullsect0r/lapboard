package dev.nullsect0r.lapboard.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test
import java.io.File

/**
 * Replays the owner's real TrackAddict log (Willamina Loop, Dec 2 2026). The log is private and
 * never committed: these tests are skipped when it isn't on this machine.
 */
class GoldenTest {
    private val base = "Log-20261202-191636 Willamina Loop - 13.28.937"
    private val dir = File(System.getProperty("trackaddict.dir") ?: (System.getProperty("user.home") + "/TrackAddict"))
    private val csv = listOf(File(dir, "$base/$base.csv"), File(dir, "$base.csv")).firstOrNull { it.isFile }

    private fun load(): Pair<List<Fix>, TrackDefinition> {
        assumeTrue(csv != null, "golden TrackAddict log not present")
        val fixes = csv!!.reader().use { Core.readFixes(it) }
        val def = csv.reader().use { readRaceRenderDefinition(it, radiusM = 20.0) }!!
        return fixes to def
    }

    @Test
    fun `analyzer reproduces TrackAddict laps`() {
        val (fixes, def) = load()
        assertEquals(5, def.splits.size)
        val a = Core.analyze(fixes, def)
        val laps = a.laps.filter { it.timeS != null }
        println("golden analyzer laps: ${laps.map { "%.3f".format(it.timeS) }}")
        assertEquals(2, laps.size)
        assertEquals(919.315, laps[0].timeS!!, 0.05)
        assertEquals(808.937, laps[1].timeS!!, 0.05)
        assertEquals(808.937, a.bestLapS!!, 0.05)
        // lap 1 missed split 5 (a detour), so its sector 4 runs to the finish and is incomplete
        val lap1 = a.sectors.filter { it.lap == 1 }
        assertFalse(lap1.single { it.sector == 4 }.complete)
        assertTrue(lap1.none { it.sector == 5 })
        assertTrue(a.sectors.filter { it.lap == 2 }.all { it.complete })
        assertEquals(6, a.sectors.count { it.lap == 2 })
    }

    @Test
    fun `live timer matches the analyzer`() {
        val (fixes, def) = load()
        val timer = Core.liveTimer(def)
        val ev = fixes.flatMap { timer.onFix(it) }
        val laps = ev.filterIsInstance<TimingEvent.LapCompleted>()
        assertEquals(2, laps.size)
        assertEquals(919.315, laps[0].timeS, 0.1)
        assertEquals(808.937, laps[1].timeS, 0.1)
        assertTrue(laps[1].isSessionBest)
        val lap1 = ev.filterIsInstance<TimingEvent.SectorCompleted>().filter { it.lap == 1 }
        assertFalse(lap1.single { it.sector == 4 }.complete)
        println("golden live laps: ${laps.map { "%.3f".format(it.timeS) }}")

        // optional: write the session back out with our writer for the Python worker check
        System.getProperty("lapboard.goldenCsvOut")?.takeIf { it.isNotBlank() }?.let { path -> writeCsv(File(path), fixes, def) }
    }

    /** Re-records the fixes as a Lapboard CSV with live lap/sector/prediction columns. */
    private fun writeCsv(out: File, fixes: List<Fix>, def: TrackDefinition) {
        val timer = Core.liveTimer(def)
        val t0 = fixes.first().tNanos
        Core.csvWriter(out.bufferedWriter(), CsvHeader("test", "17", "JVM", def)).use { w ->
            for (fx in fixes) {
                timer.onFix(fx)
                val s = timer.state
                w.row(
                    CsvRow(
                        (fx.tNanos - t0) / 1e9, fx.utcMillis / 1000.0, s.lap, s.sector, s.predictedLapS,
                        s.deltaS, true, fx, null, false, null, null,
                    ),
                )
            }
        }
    }
}
