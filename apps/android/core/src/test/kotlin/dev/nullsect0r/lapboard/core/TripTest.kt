package dev.nullsect0r.lapboard.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class TripTest {
    // ---- polyline

    @Test fun decodesGooglesReferencePolyline() {
        // Google's documented example, precision 5
        val (lat, lon) = Polyline.decode("_p~iF~ps|U_ulLnnqC_mqNvxq`@", 5)
        assertEquals(3, lat.size)
        assertEquals(38.5, lat[0], 1e-9); assertEquals(-120.2, lon[0], 1e-9)
        assertEquals(40.7, lat[1], 1e-9); assertEquals(-120.95, lon[1], 1e-9)
        assertEquals(43.252, lat[2], 1e-9); assertEquals(-126.453, lon[2], 1e-9)
    }

    @Test fun polyline6RoundTrips() {
        val lat = doubleArrayOf(45.512345, 45.513001, 45.499999, -33.8)
        val lon = doubleArrayOf(-122.654321, -122.65, -122.7, 151.2)
        val (a, b) = Polyline.decode(Polyline.encode(lat, lon, 6), 6)
        for (i in lat.indices) { assertEquals(lat[i], a[i], 1e-6); assertEquals(lon[i], b[i], 1e-6) }
    }

    @Test fun truncatedPolylineFails() {
        assertFailsWith<IllegalArgumentException> { Polyline.decode("_p~iF~ps|U_", 5) }
    }

    // ---- geocoding

    @Test fun parsesNominatimJsonv2() {
        val json = """[{"place_id":1,"lat":"45.5152","lon":"-122.6784","name":"Pioneer Square","display_name":"Pioneer Square, SW Broadway, Portland, Oregon, USA","type":"square"},
            {"lat":"45.6","lon":"-122.5","name":"","display_name":"1200 NE Main St, Gresham, Oregon"},
            {"lat":"bad","lon":"1"}]"""
        val p = NominatimParse.parse(json)
        assertEquals(2, p.size)
        assertEquals("Pioneer Square", p[0].name)
        assertEquals("SW Broadway, Portland, Oregon, USA", p[0].detail)
        assertEquals(45.5152, p[0].lat, 1e-9); assertEquals(-122.6784, p[0].lon, 1e-9)
        assertEquals("1200 NE Main St", p[1].name)
    }

    @Test fun nominatimGarbageIsEmpty() {
        assertTrue(NominatimParse.parse("<html>rate limited</html>").isEmpty())
        assertTrue(NominatimParse.parse("{\"error\":\"x\"}").isEmpty())
    }

    // ---- routing

    /** A straight road north 1000 m, then east 500 m; the turn at 1000 m. */
    private fun lRoute(): Pair<String, TripRoute> {
        val lat0 = 45.0; val lon0 = -122.0
        val dLat = 1000.0 / M_PER_DEG
        val dLon = 500.0 / (M_PER_DEG * kotlin.math.cos(Math.toRadians(lat0 + dLat)))
        val lat = ArrayList<Double>(); val lon = ArrayList<Double>()
        for (i in 0..10) { lat += lat0 + dLat * i / 10; lon += lon0 }
        for (i in 1..5) { lat += lat0 + dLat; lon += lon0 + dLon * i / 5 }
        val poly = Polyline.encode(lat.toDoubleArray(), lon.toDoubleArray(), 6)
        val json = """{"code":"Ok","routes":[{"geometry":"$poly","distance":1500,"duration":150,
          "legs":[{"steps":[
            {"distance":1000,"duration":100,"name":"North Rd","maneuver":{"type":"depart","modifier":"","location":[$lon0,$lat0]}},
            {"distance":500,"duration":50,"name":"East St","maneuver":{"type":"turn","modifier":"right","location":[$lon0,${lat0 + dLat}]}},
            {"distance":0,"duration":0,"name":"East St","maneuver":{"type":"arrive","modifier":"left","location":[${lon0 + dLon},${lat0 + dLat}]}}
          ]}]}]}"""
        return json to OsrmParse.parse(json)
    }

    @Test fun parsesOsrmRouteWithSteps() {
        val r = lRoute().second
        assertEquals(16, r.size)
        assertEquals(1500.0, r.distanceM, 1e-6)
        assertEquals(150.0, r.durationS, 1e-6)
        assertEquals(3, r.steps.size)
        assertEquals(1000.0, r.steps[1].startM, 2.0)
        assertEquals(1500.0, r.steps[2].startM, 3.0)
        assertEquals("turn", r.steps[1].type); assertEquals("right", r.steps[1].modifier)
        assertEquals("Turn right", TripPhrases.action(r.steps[1]))
        assertEquals("Arrive, on the left", TripPhrases.action(r.steps[2]))
    }

    @Test fun osrmErrorsAreReadable() {
        val e = assertFailsWith<OsrmParse.RoutingError> { OsrmParse.parse("""{"code":"NoRoute","message":"Impossible route"}""") }
        assertEquals("No road route between these places", e.message)
        assertFailsWith<OsrmParse.RoutingError> { OsrmParse.parse("not json") }
        assertFailsWith<OsrmParse.RoutingError> { OsrmParse.parse("""{"code":"Ok","routes":[]}""") }
    }

    // ---- following

    private fun northOf(m: Double, eastM: Double = 0.0) =
        (45.0 + m / M_PER_DEG) to (-122.0 + eastM / (M_PER_DEG * kotlin.math.cos(Math.toRadians(45.0))))

    /** Blindspot's Navigator following Lapboard's (OSRM) trip through engine.kt, one fix a second. */
    private class Drive(val r: TripRoute) {
        val nav = dev.nullsect0r.blindspot.core.nav.Navigator(EngineRoutes.toEngine(r, metric = true))
        var t = 0L
        val said = ArrayList<String>()
        fun at(m: Double, east: Double = 0.0, speed: Double = 15.0, bearing: Double? = null): TripProgress {
            val (la, lo) = (45.0 + m / M_PER_DEG) to (-122.0 + east / (M_PER_DEG * kotlin.math.cos(Math.toRadians(45.0))))
            t += 1000
            val fix = dev.nullsect0r.blindspot.core.nav.Fix(dev.nullsect0r.blindspot.core.geo.LatLon(la, lo), t, 5.0, speed, bearing)
            val p = nav.update(fix)
            p.speak?.let { said += it }
            return EngineRoutes.progress(p, r, fix.pos)
        }
    }

    @Test fun maneuverAdvancesOnlyAfterPassingTheTurn() {
        val d = Drive(lRoute().second)
        var p = d.at(0.0, bearing = 0.0)
        assertEquals(1, p.stepIndex); assertEquals(1000.0, p.toStepM, 15.0); assertEquals("North Rd", p.roadName)
        p = d.at(600.0, bearing = 0.0)
        assertEquals(1, p.stepIndex); assertEquals(400.0, p.toStepM, 15.0)
        p = d.at(1000.0, 60.0, bearing = 90.0)
        assertEquals(2, p.stepIndex, "past the turn: the arrival is next")
        assertEquals("East St", p.roadName)
        assertFalse(p.offRoute)
    }

    @Test fun speaksEachPromptOnceInOrder() {
        val d = Drive(lRoute().second)
        for (m in 0..1000 step 20) d.at(m.toDouble(), bearing = 0.0)
        assertEquals(listOf("In 400 metres, turn right onto East St", "In 100 metres, turn right onto East St", "Turn right onto East St"), d.said)
    }

    @Test fun offRouteAfterAFewFixesAway() {
        val d = Drive(lRoute().second)
        d.at(0.0, bearing = 0.0); d.at(100.0, bearing = 0.0)
        assertFalse(d.at(150.0, 200.0).offRoute, "one fix away is not enough")
        d.at(160.0, 220.0)
        assertTrue(d.at(170.0, 240.0).offRoute)
        assertTrue(d.at(170.0, 240.0).offRouteM > 150)
    }

    @Test fun arrivesNearTheDestination() {
        val d = Drive(lRoute().second)
        d.at(0.0, bearing = 0.0); d.at(500.0, bearing = 0.0); d.at(1000.0, 100.0, bearing = 90.0)
        val p = d.at(1000.0, 490.0, bearing = 90.0)
        assertTrue(p.arrived)
        assertEquals(2, p.stepIndex)
        assertEquals(0.0, p.remainingM, 15.0)
    }

    @Test fun blindspotRoutesBecomeTripRoutes() {
        val r = lRoute().second
        val back = EngineRoutes.toTrip(EngineRoutes.toEngine(r, metric = false))
        assertEquals(r.size, back.size)
        assertEquals(r.steps.map { it.type to it.modifier }, back.steps.map { it.type to it.modifier })
        assertEquals(r.steps.map { it.name }, back.steps.map { it.name })
        for (i in r.steps.indices) assertEquals(r.steps[i].startM, back.steps[i].startM, 1.0)
        assertEquals(r.distanceM, back.distanceM, 1e-6)
    }

    @Test fun promptsFitTheStep() {
        val turn = TripStep("turn", "left", "Main Street", 0.0, 100.0, 10.0, 0.0, 0.0)
        assertEquals(listOf(400.0, 100.0, 20.0), EngineRoutes.prompts(turn, 3000.0, true).map { it.beforeEndM })
        assertEquals(listOf(100.0, 20.0), EngineRoutes.prompts(turn, 200.0, true).map { it.beforeEndM })
        assertEquals(listOf(250.0, 100.0, 20.0), EngineRoutes.prompts(turn, 300.0, true).map { it.beforeEndM })
        assertEquals(listOf(20.0), EngineRoutes.prompts(turn, 80.0, true).map { it.beforeEndM })
        val arrive = TripStep("arrive", "", "", 0.0, 0.0, 0.0, 0.0, 0.0)
        assertEquals(listOf(400.0, 100.0), EngineRoutes.prompts(arrive, 3000.0, true).map { it.beforeEndM })
    }

    @Test fun beelineGivesDistanceAndCompass() {
        val (la, lo) = northOf(1000.0, 1000.0)
        val b = Beeline.between(45.0, -122.0, la, lo)
        assertEquals(1414.0, b.distanceM, 10.0)
        assertEquals("NE", b.compass)
    }

    @Test fun spokenPhrases() {
        val st = TripStep("turn", "left", "Main Street", 0.0, 100.0, 10.0, 0.0, 0.0)
        assertEquals("In 300 metres, turn left onto Main Street", TripPhrases.spoken(st, 310.0, true))
        assertEquals("Turn left onto Main Street", TripPhrases.spoken(st, 10.0, false))
        assertEquals("In 1000 feet, turn left onto Main Street".replace("1000 feet", TripPhrases.spokenDistance(305.0, false)), TripPhrases.spoken(st, 305.0, false))
        assertEquals("Roundabout, 2nd exit", TripPhrases.action(st.copy(type = "roundabout", exit = 2)))
    }

    @Test fun summaryRoundTrips() {
        val s = TripSummary("Current location", 45.0, -122.0, "Pioneer \"Square\"", 45.5, -122.6, 1500.0, 150.0, 1520.0, 170.0, true, 1, 1796332631000L, "abc")
        assertEquals(s, assertNotNull(TripSummary.parse(s.toJson())))
        val device = s.copy(engine = "device", option = "fewest", cameras = 2)
        assertEquals(device, assertNotNull(TripSummary.parse(device.toJson())))
        // a trip.json written before the engine fields still reads
        val old = s.toJson().replace(Regex(""",\"engine\".*\}$"""), "}")
        assertEquals(s, assertNotNull(TripSummary.parse(old)))
    }
}

class TripFixtureTest {
    @Test fun parsesARealOsrmResponse() {
        val json = javaClass.getResource("/trip/osrm-portland.json")!!.readText()
        val r = OsrmParse.parse(json)
        assertTrue(r.size > 10)
        assertTrue(r.steps.size >= 3)
        assertEquals("depart", r.steps.first().type)
        assertEquals("arrive", r.steps.last().type)
        // steps in order along the line, and the line about as long as the router says
        for (i in 1 until r.steps.size) assertTrue(r.steps[i].startM >= r.steps[i - 1].startM)
        assertEquals(r.distanceM, r.lengthM, r.distanceM * 0.05)
        // following from the start (Blindspot's Navigator): the first real maneuver is next
        val nav = dev.nullsect0r.blindspot.core.nav.Navigator(EngineRoutes.toEngine(r, metric = true))
        val at = dev.nullsect0r.blindspot.core.geo.LatLon(r.lat[0], r.lon[0])
        val p = EngineRoutes.progress(nav.update(dev.nullsect0r.blindspot.core.nav.Fix(at, 1L, 5.0)), r, at)
        assertEquals(1, p.stepIndex)
        assertFalse(p.offRoute)
        assertEquals(r.durationS, p.remainingS, r.durationS * 0.05)
    }
}
