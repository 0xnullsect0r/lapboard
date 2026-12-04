package dev.nullsect0r.lapboard.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random

/** Synthetic routes in local metres (x east, y north) around 45° N, 123° W. */
private object Geo0 {
    const val LAT0 = 45.0
    const val LON0 = -123.0
    val kx = cos(Math.toRadians(LAT0)) * M_PER_DEG
    fun lat(y: Double) = LAT0 + y / M_PER_DEG
    fun lon(x: Double) = LON0 + x / kx
}

/** Resamples a polyline to ~[step] m spacing. */
private fun resample(xy: List<Pair<Double, Double>>, step: Double = 10.0): List<Pair<Double, Double>> {
    val out = ArrayList<Pair<Double, Double>>()
    out += xy[0]
    var carry = 0.0
    for (k in 1 until xy.size) {
        val (ax, ay) = xy[k - 1]; val (bx, by) = xy[k]
        val len = sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay))
        var d = step - carry
        while (d <= len) { out += (ax + (bx - ax) * d / len) to (ay + (by - ay) * d / len); d += step }
        carry = len - (d - step)
    }
    if (out.last() != xy.last()) out += xy.last()
    return out
}

private fun routeJson(xy: List<Pair<Double, Double>>, extra: String = ""): String {
    val pts = xy.joinToString(",") { (x, y) -> "[${Geo0.lat(y)},${Geo0.lon(x)}]" }
    return """{"points":[$pts]$extra,"source":"drawn","updatedAt":1796332631}"""
}

private fun route(xy: List<Pair<Double, Double>>, extra: String = ""): Route = Route.parse(routeJson(resample(xy), extra))!!

/** A car driving the polyline at [speed] m/s, one fix a second, with optional noise and a lateral offset function. */
private fun drive(
    xy: List<Pair<Double, Double>>, speed: Double = 20.0, fromM: Double = 0.0, toM: Double? = null,
    noise: Double = 0.0, seed: Int = 1, offset: (Double) -> Double = { 0.0 }, t0: Long = 1_000_000_000L,
): List<Pair<Double, Fix>> {
    val pts = resample(xy, 1.0)
    val cum = DoubleArray(pts.size)
    for (i in 1 until pts.size) cum[i] = cum[i - 1] + sqrt((pts[i].first - pts[i - 1].first).let { it * it } + (pts[i].second - pts[i - 1].second).let { it * it })
    val end = toM ?: cum.last()
    val rnd = Random(seed)
    val out = ArrayList<Pair<Double, Fix>>()
    var s = fromM; var t = 0
    while (s <= end) {
        var i = cum.indexOfFirst { it >= s }.let { if (it <= 0) 1 else it }
        if (i >= pts.size) i = pts.size - 1
        val (ax, ay) = pts[i - 1]; val (bx, by) = pts[i]
        val hd = normDeg(Math.toDegrees(atan2(bx - ax, by - ay)))
        val nx = (by - ay); val ny = -(bx - ax) // right-hand normal
        val nl = sqrt(nx * nx + ny * ny).coerceAtLeast(1e-9)
        val off = offset(s)
        val gx = rnd.nextGaussian() * noise; val gy = rnd.nextGaussian() * noise
        val x = ax + nx / nl * off + gx; val y = ay + ny / nl * off + gy
        out += s to Fix(t0 + t * 1_000_000_000L, Geo0.lat(y), Geo0.lon(x), null, speed, hd, if (noise > 0) noise * 1.5 else 4.0, 0L)
        s += speed; t++
    }
    return out
}

private fun kotlin.random.Random.nextGaussian(): Double {
    val u = nextDouble().coerceAtLeast(1e-12); val v = nextDouble()
    return sqrt(-2 * kotlin.math.ln(u)) * cos(2 * PI * v)
}

class RouteTest {
    private val straight = listOf(0.0 to 0.0, 0.0 to 2000.0)

    /** Figure eight (lemniscate of Bernoulli, 1.6 km across): the route crosses itself at the origin at ±45°. */
    private val figure8: List<Pair<Double, Double>> = (0..720).map { k ->
        val t = 2 * PI * k / 720
        val d = 1 + sin(t) * sin(t)
        800 * cos(t) / d to 800 * sin(t) * cos(t) / d
    }

    /** 1 km north, a small turning loop at the top, then back south on the same road. */
    private val outAndBack: List<Pair<Double, Double>> = buildList {
        add(0.0 to 0.0); add(0.0 to 1000.0)
        for (k in 0..330 step 15) { val a = Math.toRadians(k.toDouble()); add(-30.0 + 30.0 * cos(a) to 1000.0 + 30.0 * sin(a)) }
        add(0.0 to 1000.0); add(0.0 to 0.0)
    }

    private val circle: List<Pair<Double, Double>> = (0..360 step 2).map { k -> val a = Math.toRadians(k.toDouble()); 500 * sin(a) to 500 * cos(a) - 500 }

    @Test fun `parses the spec shape with road names, side roads and corners`() {
        val xy = resample(listOf(0.0 to 0.0, 0.0 to 500.0, 500.0 to 500.0))
        val json = routeJson(xy, ""","roadNames":[[0,"Rock Creek Rd"],[50,"Red Prairie Rd"]],
            "sideRoads":[{"name":"SW Houser Rd","paved":false,"points":[[45.001,-123.0],[45.002,-123.0]]},{"name":"bad","points":[[1,2]]}],
            "corners":[{"n":1,"distM":500.0,"startM":470,"endM":530,"dir":"R","grade":2,"apex":[${Geo0.lat(500.0)},${Geo0.lon(0.0)}]}],
            "lengthM":1000.0""")
        val r = Route.parse(json)!!
        assertEquals(1000.0, r.lengthM, 1.0)
        assertEquals(2, r.roadNames.size)
        assertEquals(1, r.sideRoads.size)
        assertFalse(r.sideRoads[0].paved)
        val c = r.corners.single()
        assertEquals("R", c.dir); assertEquals(2, c.grade); assertFalse(c.left)
        assertEquals("Red Prairie Rd", c.onto) // the route turns from Rock Creek onto Red Prairie there
        assertEquals("Rock Creek Rd", r.roadNameAt(100.0))
        assertEquals("Red Prairie Rd", r.roadNameAt(700.0))
        // the wrapper the device API returns, and nothing
        assertNotNull(Route.parse("""{"route":${json}}"""))
        assertNull(Route.parse("""{"route":null}"""))
        assertNull(Route.parse(""))
        assertNull(Route.parse("""{"points":[[45,-123]]}"""))
        assertNull(Route.parse("not json"))
    }

    @Test fun `follows a straight road and counts down to corners`() {
        val r = route(straight, ""","corners":[{"n":1,"distM":1500,"startM":1450,"endM":1550,"dir":"L","grade":3}]""")
        val f = RouteFollower(r)
        assertFalse(f.loop)
        var last: RouteProgress? = null
        for ((s, fix) in drive(straight, toM = 1400.0)) {
            val p = f.onFix(fix)
            assertTrue(p.onRoute)
            assertEquals(s, p.sM, 2.0)
            last = p
        }
        val p = last!!
        assertEquals(1, p.next.first().corner.n)
        assertEquals(1450.0 - p.sM, p.next.first().distanceToM, 0.5)
        assertEquals(2000.0 - p.sM, p.remainingM, 2.0)
        assertEquals(0.0, p.routeHeadingDeg, 1.0)
    }

    @Test fun `self-crossing loop never jumps to the other pass at the crossing`() {
        val r = route(figure8)
        val f = RouteFollower(r)
        assertTrue(f.loop)
        var prev = -1.0
        for ((s, fix) in drive(figure8, speed = 15.0, toM = r.lengthM - 20)) {
            val p = f.onFix(fix)
            assertTrue(p.onRoute, "on route at $s")
            assertEquals(s, p.sM, 3.0, "progress at $s")
            assertTrue(p.sM >= prev - 1.0, "never goes backwards ($prev → ${p.sM})")
            prev = p.sM
        }
    }

    @Test fun `out and back on the same road keeps each pass`() {
        val r = route(outAndBack)
        val f = RouteFollower(r)
        for ((s, fix) in drive(outAndBack, speed = 20.0)) {
            val p = f.onFix(fix)
            assertEquals(s, p.sM, 10.0, "progress at $s") // the 10 m resample cuts the 30 m turning loop a little
        }
    }

    @Test fun `acquiring on a shared road picks the pass going the car's way`() {
        val r = route(outAndBack)
        val total = r.lengthM
        // start mid-way down the return leg, heading south
        val fixes = drive(outAndBack, fromM = total - 500.0, toM = total - 400.0)
        val f = RouteFollower(r)
        val p = f.onFix(fixes[0].second)
        assertTrue(p.sM > total / 2, "on the return pass, got ${p.sM} of $total")
        assertEquals(fixes[0].first, p.sM, 10.0)
        // and heading north: the outbound pass
        val g = RouteFollower(r).onFix(drive(outAndBack, fromM = 500.0, toM = 520.0)[0].second)
        assertEquals(500.0, g.sM, 3.0)
    }

    @Test fun `GPS noise stays on route with small error`() {
        val r = route(figure8)
        val f = RouteFollower(r)
        var worst = 0.0
        for ((s, fix) in drive(figure8, speed = 20.0, noise = 8.0, seed = 7, toM = r.lengthM - 30)) {
            val p = f.onFix(fix)
            assertFalse(p.offRoute)
            worst = maxOf(worst, abs(p.sM - s))
        }
        assertTrue(worst < 25.0, "worst error $worst m") // 8 m sigma noise along the road is error in progress too
    }

    @Test fun `off route after 5 s, regained automatically`() {
        val r = route(straight)
        val f = RouteFollower(r)
        // on the road to 400 m, 150 m off it from 400 to 700 m (15 s), back on after
        val fixes = drive(straight, toM = 1200.0, offset = { s -> if (s in 400.0..700.0) 150.0 else 0.0 })
        val states = fixes.map { (s, fix) -> s to f.onFix(fix) }
        val firstOff = states.first { !it.second.onRoute }.first
        assertEquals(400.0, firstOff, 1.0)
        // not yet "Off route" inside 5 s of leaving
        assertTrue(states.filter { it.first in 400.0..480.0 }.none { it.second.offRoute })
        assertTrue(states.filter { it.first in 520.0..680.0 }.all { it.second.offRoute })
        // back on
        val back = states.filter { it.first >= 720.0 }
        assertTrue(back.all { it.second.onRoute && !it.second.offRoute })
        back.forEach { (s, p) -> assertEquals(s, p.sM, 3.0) }
        // the threshold: 25 m + accuracy (4 m) → 29 m
        val g = RouteFollower(r)
        assertTrue(g.onFix(drive(straight, toM = 10.0, offset = { 25.0 })[0].second).onRoute)
        assertFalse(RouteFollower(r).onFix(drive(straight, toM = 10.0, offset = { 35.0 })[0].second).onRoute)
    }

    @Test fun `the threshold grows with GPS accuracy up to 60 m`() {
        val r = route(straight)
        val fix = drive(straight, toM = 10.0, offset = { 55.0 })[0].second
        assertTrue(RouteFollower(r).onFix(fix.copy(accuracyM = 40.0)).onRoute)
        assertFalse(RouteFollower(r).onFix(fix.copy(accuracyM = 20.0)).onRoute)
        assertFalse(RouteFollower(r).onFix(drive(straight, toM = 10.0, offset = { 65.0 })[0].second.copy(accuracyM = 100.0)).onRoute)
    }

    @Test fun `loop progress wraps to 0 at the finish and corners continue past it`() {
        val corners = ""","corners":[{"n":1,"distM":300,"startM":250,"endM":350,"dir":"R","grade":4},{"n":2,"distM":2500,"startM":2450,"endM":2550,"dir":"R","grade":5}]"""
        val r = route(circle, corners)
        val f = RouteFollower(r)
        assertTrue(f.loop)
        val lap = r.lengthM
        // one and a half laps
        val laps = circle + circle.drop(1)
        var wrapped = false
        var prev = 0.0
        for ((s, fix) in drive(laps, speed = 25.0, toM = lap * 1.5)) {
            val p = f.onFix(fix)
            assertTrue(p.onRoute)
            val expect = s % lap
            val err = abs(p.sM - expect).let { minOf(it, lap - it) }
            assertTrue(err < 3.0, "at $s: ${p.sM} vs $expect")
            if (p.sM < prev - lap / 2) wrapped = true
            prev = p.sM
            if (s % lap in (lap - 400)..(lap - 100)) {
                // after corner 2: the next is corner 1 of the next lap
                val n = p.next.first()
                assertEquals(1, n.corner.n)
                assertEquals(lap - p.sM + 250.0, n.distanceToM, 1.0)
            }
        }
        assertTrue(wrapped)
    }

    @Test fun `corners ahead stop at the end of a point to point route`() {
        val r = route(straight, ""","corners":[{"n":1,"distM":500,"startM":450,"endM":550,"dir":"L","grade":1}]""")
        val f = RouteFollower(r, loop = false)
        assertEquals(1, f.cornersAhead(100.0, 3).size)
        assertEquals(0.0, f.cornersAhead(480.0, 3).single().distanceToM) // inside the corner: "now"
        assertTrue(f.cornersAhead(600.0, 3).isEmpty())
    }

    @Test fun `a road turn needs another road, not another spelling`() {
        assertEquals(sameRoadKey("Southwest Red Prairie Road"), sameRoadKey("Red Prairie Rd"))
        assertEquals(sameRoadKey("West Willamina Creek Road"), sameRoadKey("SW Willamina Creek Rd."))
        assertTrue(sameRoadKey("Harmony Road") != sameRoadKey("Red Prairie Road"))
        assertEquals("west", sameRoadKey("West")) // a lone word is the name
        val xy = resample(listOf(0.0 to 0.0, 0.0 to 500.0, 500.0 to 500.0))
        val r = Route.parse(routeJson(xy, ""","roadNames":[[0,"SW Rock Creek Rd"],[50,"Rock Creek Road"]],
            "corners":[{"n":1,"distM":500,"startM":470,"endM":530,"dir":"R","grade":3}]"""))!!
        assertNull(r.corners.single().onto)
    }

    @Test fun `locates timing points on the route`() {
        val r = route(straight)
        val (s, d) = r.locate(Geo0.lat(800.0), Geo0.lon(12.0))
        assertEquals(800.0, s, 1.0)
        assertEquals(12.0, d, 0.5)
    }
}
