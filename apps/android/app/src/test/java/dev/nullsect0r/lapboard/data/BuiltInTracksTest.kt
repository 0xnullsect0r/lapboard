package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.core.TrackMode
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/** The built-in Tail of the Dragon tracks time a drive along US 129's real (OpenStreetMap) geometry. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class BuiltInTracksTest {
    private val seeds = BuiltInTracks.parse(File("src/main/assets/${BuiltInTracks.ASSET}").readText())
    private val north: List<Pair<Double, Double>> = JSONObject(javaClass.getResource("/tail-of-the-dragon.json")!!.readText())
        .getJSONArray("northbound").let { a -> (0 until a.length()).map { a.getJSONArray(it).let { p -> p.getDouble(0) to p.getDouble(1) } } }

    private fun metres(a: Pair<Double, Double>, b: Pair<Double, Double>): Double {
        val k = Math.toRadians((a.first + b.first) / 2)
        return 6_371_000.0 * hypot(Math.toRadians(b.first - a.first), Math.toRadians(b.second - a.second) * cos(k))
    }

    private fun bearing(a: Pair<Double, Double>, b: Pair<Double, Double>): Double {
        val y = sin(Math.toRadians(b.second - a.second)) * cos(Math.toRadians(b.first))
        val x = cos(Math.toRadians(a.first)) * sin(Math.toRadians(b.first)) - sin(Math.toRadians(a.first)) * cos(Math.toRadians(b.first)) * cos(Math.toRadians(b.second - a.second))
        return (Math.toDegrees(atan2(y, x)) + 360) % 360
    }

    /** Fixes every [dt] s at [v] m/s along [line]. */
    private fun drive(line: List<Pair<Double, Double>>, v: Double, dt: Double): List<Fix> {
        val out = ArrayList<Fix>()
        var t = 0.0; var i = 0; var along = 0.0
        while (i < line.size - 1) {
            val seg = metres(line[i], line[i + 1])
            if (along > seg) { along -= seg; i++; continue }
            val f = if (seg == 0.0) 0.0 else along / seg
            val lat = line[i].first + (line[i + 1].first - line[i].first) * f
            val lon = line[i].second + (line[i + 1].second - line[i].second) * f
            out += Fix((1e9 + t * 1e9).toLong(), lat, lon, 300.0, v, bearing(line[i], line[i + 1]), 4.0, 0)
            t += dt; along += v * dt
        }
        return out
    }

    private fun lengthBetweenGates(line: List<Pair<Double, Double>>): Double = line.zipWithNext { a, b -> metres(a, b) }.sum() - 80.0 // gates sit 40 m in from each end

    private fun check(name: String, line: List<Pair<Double, Double>>, dt: Double) {
        val def = TrackJson.parse(seeds.single { it.name == name }.definition)!!
        assertEquals(TrackMode.SEGMENT, def.mode)
        val v = 20.0
        val fixes = drive(line, v, dt)
        val a = Core.analyze(fixes, def)
        val runs = a.laps.filter { it.num > 0 && it.timeS != null }
        assertEquals(a.laps.toString(), 1, runs.size)
        assertEquals(lengthBetweenGates(line) / v, runs[0].timeS!!, 3.0)
        val live = Core.liveTimer(def).let { lt -> fixes.flatMap { lt.onFix(it) } }.filterIsInstance<TimingEvent.RunFinished>()
        assertEquals(1, live.size)
        assertEquals(runs[0].timeS!!, live[0].timeS, 0.5)
    }

    @Test fun northboundTimesOneRun() = check("Tail of the Dragon (US-129) northbound", north, 0.1)
    @Test fun southboundTimesOneRun() = check("Tail of the Dragon (US-129) southbound", north.reversed(), 0.1)
    @Test fun northboundAtOneHertz() = check("Tail of the Dragon (US-129) northbound", north, 1.0)

    @Test fun theSectionIsAboutElevenMiles() {
        val miles = north.zipWithNext { a, b -> metres(a, b) }.sum() / 1609.34
        assertTrue("$miles", miles in 10.0..13.0)
    }

    @Test fun eachDirectionHasItsPlannedRouteForTheStreetMap() {
        for (s in seeds) {
            val r = dev.nullsect0r.lapboard.core.Route.parse(BuiltInTracks.routeFor(seeds, s.name.uppercase()))!!
            assertTrue(s.name, r.lengthM in 19_000.0..21_000.0)
            assertTrue(s.name, r.corners.size > 100)
            val start = TrackJson.parse(s.definition)!!.start!!
            assertTrue(s.name, metres(r.lat.first() to r.lon.first(), start.lat to start.lon) < 100)
        }
    }

    @Test fun atDealsGapPointToPointPicksNorthboundAndCircuitPicksNothing() {
        val tracks = seeds.mapIndexed { i, s -> TrackEntity(localId = i + 1L, serverId = null, name = s.name, definition = s.definition, version = 0, isDefault = false, dirty = true, updatedAt = 0) }
        val infos = dev.nullsect0r.lapboard.ui.tracks.TrackInfos.build(tracks, emptyList(), 35.46575, -83.9199)
        assertEquals("Tail of the Dragon (US-129) northbound", dev.nullsect0r.lapboard.ui.tracks.TrackInfos.nearest(infos, mode = TrackMode.SEGMENT)?.track?.name)
        assertEquals(null, dev.nullsect0r.lapboard.ui.tracks.TrackInfos.nearest(infos, mode = TrackMode.CIRCUIT))
    }

    @Test fun seedsOnceAndLeavesExistingNamesAlone() {
        val names = seeds.map { it.name }
        assertEquals(names, BuiltInTracks.toAdd(seeds, listOf("Willamina Loop"), emptySet()).map { it.name })
        assertEquals(names.drop(1), BuiltInTracks.toAdd(seeds, listOf(names[0].uppercase()), emptySet()).map { it.name })
        assertEquals(emptyList<String>(), BuiltInTracks.toAdd(seeds, emptyList(), names.toSet()).map { it.name })
    }
}
