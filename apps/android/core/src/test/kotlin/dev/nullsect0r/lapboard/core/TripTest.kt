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

    @Test fun maneuverAdvancesOnlyAfterPassingTheTurn() {
        val f = TripFollower(lRoute().second)
        var t = 0L
        fun at(m: Double, east: Double = 0.0): TripProgress { val (la, lo) = northOf(m, east); t += 1_000_000_000L; return f.onFix(la, lo, t, 5.0) }
        val a = at(100.0)
        assertEquals(1, a.stepIndex)
        assertEquals(900.0, a.toStepM, 3.0)
        assertEquals("North Rd", a.roadName)
        assertEquals(1400.0, a.remainingM, 3.0)
        assertEquals(140.0, a.remainingS, 2.0)
        val b = at(995.0)
        assertEquals(1, b.stepIndex) // at the turn: still the turn ("now")
        // past the corner, on East St
        val c = at(1000.0, 40.0)
        assertEquals(2, c.stepIndex)
        assertEquals("East St", c.roadName)
        assertFalse(c.arrived)
        // never goes back to an earlier maneuver
        assertEquals(2, at(1000.0, 5.0).stepIndex)
    }

    @Test fun offRouteNeedsDistanceAndTime() {
        val f = TripFollower(lRoute().second)
        var t = 0L
        fun at(m: Double, east: Double): TripProgress { val (la, lo) = northOf(m, east); t += 1_000_000_000L; return f.onFix(la, lo, t, 5.0) }
        assertFalse(at(200.0, 0.0).offRoute)
        // 30 m off: GPS noise, never off route
        repeat(8) { assertFalse(at(220.0, 30.0).offRoute) }
        // 120 m off: only after 4 s
        val p1 = at(240.0, -120.0)
        assertFalse(p1.offRoute)
        assertTrue(p1.offRouteM > 100)
        at(240.0, -120.0); at(240.0, -120.0); at(240.0, -120.0)
        assertTrue(at(240.0, -120.0).offRoute)
        // back on: clears at once
        assertFalse(at(260.0, 0.0).offRoute)
    }

    @Test fun arrivesNearTheDestination() {
        val f = TripFollower(lRoute().second)
        val (la, lo) = northOf(1000.0, 490.0)
        val p = f.onFix(la, lo, 1L, 5.0)
        assertTrue(p.arrived)
        assertTrue(p.remainingM < 30)
    }

    @Test fun roadDrivenTwiceDoesNotJump() {
        // out and back on the same road: progress stays on the pass being driven
        val lat = DoubleArray(21) { i -> 45.0 + (if (i <= 10) i else 20 - i) * 50.0 / M_PER_DEG }
        val lon = DoubleArray(21) { -122.0 + (if (i(it) > 10) 0.00002 else 0.0) }
        val r = TripRoute(lat, lon, emptyList(), 1000.0, 100.0)
        val f = TripFollower(r)
        var t = 0L
        for (m in listOf(100.0, 200.0, 300.0, 400.0, 480.0, 500.0, 450.0)) { val (a, b) = northOf(m); t += 1_000_000_000L; f.onFix(a, b, t) }
        val (a, b) = northOf(400.0); t += 1_000_000_000L
        val p = f.onFix(a, b, t)
        assertEquals(600.0, p.sM, 15.0) // on the way back, not 400 m on the way out
    }
    private fun i(x: Int) = x

    @Test fun beelineGivesDistanceAndCompass() {
        val (la, lo) = northOf(1000.0, 1000.0)
        val b = Beeline.between(45.0, -122.0, la, lo)
        assertEquals(1414.0, b.distanceM, 10.0)
        assertEquals("NE", b.compass)
    }

    @Test fun voiceStagesFireOnceEach() {
        val said = HashSet<TripVoice.Stage>()
        assertEquals(null, TripVoice.due(2000.0, 20.0, 3000.0, said))
        val e = TripVoice.due(450.0, 20.0, 3000.0, said); assertEquals(TripVoice.Stage.EARLY, e); said += e!!
        assertEquals(null, TripVoice.due(400.0, 20.0, 3000.0, said))
        val c = TripVoice.due(150.0, 20.0, 3000.0, said); assertEquals(TripVoice.Stage.CLOSE, c); said += c!!
        val n = TripVoice.due(10.0, 20.0, 3000.0, said); assertEquals(TripVoice.Stage.NOW, n); said += n!!
        assertEquals(null, TripVoice.due(5.0, 20.0, 3000.0, said))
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
        // following from the start: the first real maneuver is next
        val f = TripFollower(r)
        val p = f.onFix(r.lat[0], r.lon[0], 1L, 5.0)
        assertEquals(1, p.stepIndex)
        assertFalse(p.offRoute)
        assertEquals(r.durationS, p.remainingS, r.durationS * 0.05)
    }
}
