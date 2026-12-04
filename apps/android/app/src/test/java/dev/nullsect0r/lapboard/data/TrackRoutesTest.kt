package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.Api
import dev.nullsect0r.lapboard.ServerTrack
import dev.nullsect0r.lapboard.core.Route
import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import dev.nullsect0r.lapboard.ui.record.RouteSectors
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import kotlin.math.cos
import kotlin.math.sin

class TrackRoutesTest {
    @get:Rule val tmp = TemporaryFolder()

    /** A 500 m-radius circle (≈3.1 km loop) as route JSON, points every ~9 m, starting due north of the centre. */
    private fun loopJson(updatedAt: Long = 100): String {
        val lat0 = 45.0; val lon0 = -123.0
        val kx = cos(Math.toRadians(lat0)) * 111_320.0
        val pts = (0..360).joinToString(",") { k ->
            val a = Math.toRadians(k.toDouble())
            "[${lat0 + 500 * cos(a) / 111_320.0},${lon0 + 500 * sin(a) / kx}]"
        }
        return """{"route":{"points":[$pts],"roadNames":[[0,"Loop Rd"]],"sideRoads":[],"corners":[],"lengthM":3141,"source":"drawn","updatedAt":$updatedAt}}"""
    }

    private fun pointAt(deg: Double): TimingPoint {
        val a = Math.toRadians(deg)
        val kx = cos(Math.toRadians(45.0)) * 111_320.0
        return TimingPoint(45.0 + 500 * cos(a) / 111_320.0, -123.0 + 500 * sin(a) / kx)
    }

    @Test fun listFieldTellsWhatToFetch() {
        fun parse(json: String) = Api.parseTrack(JSONObject(json))
        assertEquals(ServerTrack.ROUTE_UNKNOWN, parse("""{"id":1,"name":"A","definition":null}""").routeUpdatedAt) // older server
        assertNull(parse("""{"id":1,"name":"A","definition":null,"routeUpdatedAt":null}""").routeUpdatedAt)
        assertEquals(1796332631L, parse("""{"id":1,"name":"A","definition":null,"routeUpdatedAt":1796332631}""").routeUpdatedAt)

        val dir = tmp.newFolder("track-routes")
        assertEquals(TrackRoutes.Action.KEEP, TrackRoutes.action(dir, 7, ServerTrack.ROUTE_UNKNOWN))
        assertEquals(TrackRoutes.Action.KEEP, TrackRoutes.action(dir, 7, null))
        assertEquals(TrackRoutes.Action.FETCH, TrackRoutes.action(dir, 7, 100))
        TrackRoutes.store(dir, 7, loopJson(), 100)
        assertEquals(TrackRoutes.Action.KEEP, TrackRoutes.action(dir, 7, 100))
        assertEquals(TrackRoutes.Action.FETCH, TrackRoutes.action(dir, 7, 101))
        assertNotNull(TrackRoutes.load(dir, 7))
        // the route was deleted on the website
        assertEquals(TrackRoutes.Action.DELETE, TrackRoutes.action(dir, 7, null))
        TrackRoutes.delete(dir, 7)
        assertNull(TrackRoutes.load(dir, 7))
        // a {route: null} answer stores nothing
        TrackRoutes.store(dir, 8, """{"route":null}""", 5)
        assertNull(TrackRoutes.load(dir, 8))
        assertNull(TrackRoutes.load(dir, null))
    }

    @Test fun timingPointsLandOnTheRoute() {
        val r = Route.parse(loopJson())!!
        assertTrue(r.closed)
        // finish due north (s = 0), splits at 90° and 180° clockwise
        val def = TrackDefinition(TrackMode.CIRCUIT, null, pointAt(0.0), listOf(pointAt(180.0), pointAt(90.0)))
        val secs = RouteSectors(r, def)
        assertEquals(3, secs.starts.size)
        assertEquals(1, secs.sectorAt(100.0))
        assertEquals(2, secs.sectorAt(r.lengthM * 0.3))
        assertEquals(3, secs.sectorAt(r.lengthM * 0.6))
        assertEquals(3, secs.sectorAt(r.lengthM - 10))
        assertEquals(3, secs.ticks.size)
        assertTrue(secs.ticks.single { it.finish }.sM.let { it < 5 || it > r.lengthM - 5 })
        val line = secs.line()
        assertEquals(r.size, line.size)
        assertEquals(setOf(1, 2, 3), line.map { it.sector }.toSet())
        // a split nowhere near the route is ignored
        val far = TrackDefinition(TrackMode.CIRCUIT, null, pointAt(0.0), listOf(TimingPoint(46.0, -123.0)))
        assertEquals(1, RouteSectors(r, far).starts.size)
        // a best-lap line works as a bare route
        assertNotNull(RouteSectors.lineRoute(line))
        assertNull(RouteSectors.lineRoute(line.take(1)))
    }
}
