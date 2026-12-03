package dev.nullsect0r.lapboard.core

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

// Planned routes and route following (docs/spec/navigation.md). A track's route is the road line
// it is meant to be driven on; the phone follows the car along it for the nav view, the next-turn
// banner and the spoken turn calls. Pure: no Android, unit-tested on the JVM.

/** A road near the route, drawn faintly for context. */
data class SideRoad(val name: String, val paved: Boolean, val lat: DoubleArray, val lon: DoubleArray)

/**
 * A corner of the route, numbered in driving order. [distM] is the apex, [startM]..[endM] the
 * corner, all metres along the route. [dir] "L" or "R"; [grade] 1 (hairpin) … 6 (flat). [onto] is
 * the road the route turns onto when the corner is an intersection turn (null = same road).
 */
data class RouteCorner(
    val n: Int,
    val distM: Double,
    val startM: Double,
    val endM: Double,
    val dir: String,
    val grade: Int,
    val apexLat: Double,
    val apexLon: Double,
    val onto: String? = null,
) {
    val left: Boolean get() = dir.equals("L", ignoreCase = true)
}

/** A planned route in the server's JSON shape (`GET /api/device/tracks/:id/route`). */
class Route(
    val lat: DoubleArray,
    val lon: DoubleArray,
    /** (fromIndex, name) sorted by index; "" = unnamed. */
    val roadNames: List<Pair<Int, String>>,
    val sideRoads: List<SideRoad>,
    val corners: List<RouteCorner>,
    val source: String,
    val updatedAt: Long,
) {
    val size: Int get() = lat.size
    /** Metres along the route at each point. */
    val cumM: DoubleArray
    val lengthM: Double
    /** Local metric projection (x east, y north) centred on the route. */
    val lat0: Double = lat.average()
    val lon0: Double = lon.average()
    private val kx = cos(Math.toRadians(lat0)) * M_PER_DEG
    val x: DoubleArray
    val y: DoubleArray

    init {
        require(lat.size == lon.size && lat.size >= 2) { "a route needs at least 2 points" }
        x = DoubleArray(size) { (lon[it] - lon0) * kx }
        y = DoubleArray(size) { (lat[it] - lat0) * M_PER_DEG }
        cumM = DoubleArray(size)
        for (i in 1 until size) cumM[i] = cumM[i - 1] + hypot(x[i] - x[i - 1], y[i] - y[i - 1])
        lengthM = cumM[size - 1]
    }

    fun xOf(lonDeg: Double) = (lonDeg - lon0) * kx
    fun yOf(latDeg: Double) = (latDeg - lat0) * M_PER_DEG

    /** First and last point within 60 m: the route closes on itself. */
    val closed: Boolean get() = hypot(x[0] - x[size - 1], y[0] - y[size - 1]) < 60.0

    /** Index of the segment (i → i+1) containing distance [s] (clamped). */
    fun segmentAt(s: Double): Int {
        if (s <= 0) return 0
        if (s >= lengthM) return size - 2
        var lo = 0; var hi = size - 1
        while (hi - lo > 1) { val m = (lo + hi) ushr 1; if (cumM[m] <= s) lo = m else hi = m }
        return lo.coerceIn(0, size - 2)
    }

    /** Point at distance [s] along the route, in local metres. */
    fun pointAt(s: Double): Pair<Double, Double> {
        val i = segmentAt(s)
        val segLen = cumM[i + 1] - cumM[i]
        val u = if (segLen > 1e-9) ((s - cumM[i]) / segLen).coerceIn(0.0, 1.0) else 0.0
        return (x[i] + (x[i + 1] - x[i]) * u) to (y[i] + (y[i + 1] - y[i]) * u)
    }

    /** Compass heading of the route at distance [s], degrees (0 = north), smoothed over ±[span] m. */
    fun headingAt(s: Double, span: Double = 15.0): Double {
        val (ax, ay) = pointAt(s - span)
        val (bx, by) = pointAt(s + span)
        return normDeg(Math.toDegrees(atan2(bx - ax, by - ay)))
    }

    fun segmentHeading(i: Int): Double = normDeg(Math.toDegrees(atan2(x[i + 1] - x[i], y[i + 1] - y[i])))

    /** Road name at point index [i] ("" = unnamed or unknown). */
    fun roadNameAtIndex(i: Int): String {
        var name = ""
        for ((from, n) in roadNames) { if (from <= i) name = n else break }
        return name
    }

    fun roadNameAt(s: Double): String = roadNameAtIndex(segmentAt(s))

    /**
     * Distance along the route of the point nearest to ([latDeg], [lonDeg]) and how far off it is.
     * Used to place timing points (start/finish, splits) on the route.
     */
    fun locate(latDeg: Double, lonDeg: Double): Pair<Double, Double> {
        val px = xOf(lonDeg); val py = yOf(latDeg)
        var best = Double.MAX_VALUE; var bestS = 0.0
        for (i in 0 until size - 1) {
            val (d, u) = projectOnSegment(px, py, i)
            if (d < best) { best = d; bestS = cumM[i] + u * (cumM[i + 1] - cumM[i]) }
        }
        return bestS to best
    }

    /** Distance from (px, py) to segment [i] and the fraction along it of the nearest point. */
    internal fun projectOnSegment(px: Double, py: Double, i: Int): Pair<Double, Double> {
        val ax = x[i]; val ay = y[i]; val dx = x[i + 1] - ax; val dy = y[i + 1] - ay
        val l2 = dx * dx + dy * dy
        val u = if (l2 < 1e-9) 0.0 else (((px - ax) * dx + (py - ay) * dy) / l2).coerceIn(0.0, 1.0)
        return hypot(px - (ax + dx * u), py - (ay + dy * u)) to u
    }

    companion object {
        /** Parses the route JSON (the object itself or `{ "route": … }`); null when there is no usable route. */
        fun parse(json: String?): Route? {
            if (json.isNullOrBlank()) return null
            return runCatching {
                var o = MiniJson.parse(json) as? Map<*, *> ?: return null
                if (o.containsKey("route") && !o.containsKey("points")) o = o["route"] as? Map<*, *> ?: return null
                fromMap(o)
            }.getOrNull()
        }

        private fun num(v: Any?): Double? = (v as? Number)?.toDouble()

        internal fun fromMap(o: Map<*, *>): Route? {
            val pts = (o["points"] as? List<*>)?.mapNotNull { p ->
                val a = p as? List<*> ?: return@mapNotNull null
                val la = num(a.getOrNull(0)); val lo = num(a.getOrNull(1))
                if (la == null || lo == null) null else la to lo
            } ?: return null
            if (pts.size < 2) return null
            val names = (o["roadNames"] as? List<*>)?.mapNotNull { e ->
                val a = e as? List<*> ?: return@mapNotNull null
                val i = num(a.getOrNull(0))?.toInt() ?: return@mapNotNull null
                i to ((a.getOrNull(1) as? String) ?: "")
            }?.sortedBy { it.first } ?: emptyList()
            val side = (o["sideRoads"] as? List<*>)?.mapNotNull { e ->
                val m = e as? Map<*, *> ?: return@mapNotNull null
                val p = (m["points"] as? List<*>)?.mapNotNull { q ->
                    val a = q as? List<*>
                    val la = num(a?.getOrNull(0)); val lo = num(a?.getOrNull(1))
                    if (la == null || lo == null) null else la to lo
                } ?: return@mapNotNull null
                if (p.size < 2) return@mapNotNull null
                SideRoad((m["name"] as? String) ?: "", (m["paved"] as? Boolean) ?: true,
                    DoubleArray(p.size) { p[it].first }, DoubleArray(p.size) { p[it].second })
            } ?: emptyList()
            val lat = DoubleArray(pts.size) { pts[it].first }
            val lon = DoubleArray(pts.size) { pts[it].second }
            val bare = Route(lat, lon, names, side, emptyList(), (o["source"] as? String) ?: "", num(o["updatedAt"])?.toLong() ?: 0L)
            val corners = (o["corners"] as? List<*>)?.mapIndexedNotNull { k, e ->
                val m = e as? Map<*, *> ?: return@mapIndexedNotNull null
                val d = num(m["distM"]) ?: return@mapIndexedNotNull null
                val apex = m["apex"] as? List<*>
                val (ax, ay) = bare.pointAt(d)
                val start = num(m["startM"]) ?: d
                val end = num(m["endM"]) ?: d
                val explicit = (m["onto"] as? String)?.takeIf { it.isNotBlank() }
                RouteCorner(
                    n = num(m["n"])?.toInt() ?: (k + 1),
                    distM = d, startM = min(start, d), endM = max(end, d),
                    dir = ((m["dir"] as? String) ?: "L").uppercase(),
                    grade = (num(m["grade"])?.toInt() ?: 4).coerceIn(1, 6),
                    apexLat = num(apex?.getOrNull(0)) ?: (ay / M_PER_DEG + bare.lat0),
                    apexLon = num(apex?.getOrNull(1)) ?: (bare.lon0 + ax / (cos(Math.toRadians(bare.lat0)) * M_PER_DEG)),
                    onto = explicit ?: bare.ontoRoad(start, end),
                )
            }?.sortedBy { it.distM } ?: emptyList()
            return Route(lat, lon, names, side, corners, bare.source, bare.updatedAt)
        }
    }

    /**
     * The road the route turns onto across a corner: the name after it when it is another road than
     * the one before ("Southwest Red Prairie Road" and "Red Prairie Rd" are the same road).
     */
    internal fun ontoRoad(startM: Double, endM: Double): String? {
        val before = roadNameAt(startM - 20)
        val after = roadNameAt(endM + 20)
        return after.takeIf { it.isNotBlank() && sameRoadKey(it) != sameRoadKey(before) }
    }
}

private fun hypot(a: Double, b: Double) = sqrt(a * a + b * b)

private val DIRECTIONS = setOf("n", "s", "e", "w", "ne", "nw", "se", "sw", "north", "south", "east", "west",
    "northeast", "northwest", "southeast", "southwest")
private val SUFFIX = mapOf("rd" to "road", "st" to "street", "ave" to "avenue", "hwy" to "highway", "ln" to "lane",
    "dr" to "drive", "blvd" to "boulevard", "ct" to "court", "pl" to "place", "pkwy" to "parkway")

/** A road name reduced for comparing: no leading compass direction, suffixes spelled out, lower case. */
internal fun sameRoadKey(name: String): String {
    val words = name.lowercase().replace(".", "").split(Regex("\\s+")).filter { it.isNotBlank() }
    val core = if (words.size > 1 && words[0] in DIRECTIONS) words.drop(1) else words
    return core.joinToString(" ") { SUFFIX[it] ?: it }
}

/** A corner ahead of the car: [distanceToM] to its start (0 once in it), until its apex is passed. */
data class CornerAhead(val corner: RouteCorner, val distanceToM: Double, val apexToM: Double)

/** Where the car is on the route after a fix. */
data class RouteProgress(
    /** Metres along the route (wraps to 0 at the finish on a loop). */
    val sM: Double,
    /** Distance from the route, metres. */
    val offRouteM: Double,
    /** Within the on-route threshold now. */
    val onRoute: Boolean,
    /** Away from the route for ≥ 5 s (or never found). */
    val offRoute: Boolean,
    val roadName: String,
    /** The next corners from [sM], nearest first (up to 3). */
    val next: List<CornerAhead>,
    val fraction: Double,
    val remainingM: Double,
    /** Compass heading of the route at [sM]. */
    val routeHeadingDeg: Double,
    /** True until the route has been found once. */
    val searching: Boolean = false,
)

/**
 * Follows a car along a [Route] (docs/spec/navigation.md "Route following").
 *
 * Each fix is projected onto the route segments near the last progress (window −100 m … +400 m),
 * so a loop that crosses itself or a road driven twice (out and back) never jumps to the other
 * pass. At the start, and when the window no longer holds the car, the whole route is searched,
 * preferring segments whose direction is within 60° of the GPS heading. On route = within
 * 25 m + GPS accuracy (capped 60 m). Off route for 5 s or more → [RouteProgress.offRoute], cleared
 * as soon as the route is regained. On a loop ([loop], default: the route closes on itself)
 * progress wraps to 0 at the finish.
 */
class RouteFollower(val route: Route, val loop: Boolean = route.closed) {
    private var s: Double? = null
    private var lastT: Long = 0L
    private var offSince: Long? = null
    private var lastSpeed = 0.0
    private var everFound = false

    val sM: Double? get() = s

    fun reset() { s = null; offSince = null; everFound = false }

    fun onFix(f: Fix): RouteProgress {
        val px = route.xOf(f.lon); val py = route.yOf(f.lat)
        val thr = min(MAX_THRESHOLD_M, BASE_THRESHOLD_M + (f.accuracyM ?: 15.0))
        val heading = f.headingDeg?.takeIf { f.speedMps >= HEADING_MIN_SPEED }
        val prev = s
        var found: Pair<Double, Double>? = null // (s, distance)
        if (prev != null) {
            val dt = if (lastT > 0) ((f.tNanos - lastT) / 1e9).coerceIn(0.0, 5.0) else 1.0
            val expected = prev + max(f.speedMps, lastSpeed) * dt
            found = windowSearch(px, py, prev - BACK_M, prev + AHEAD_M + f.speedMps * dt, expected, heading)
            if (found != null && found.second > thr) {
                // the car has left this stretch: look over the whole route (a shortcut, a GPS jump)
                val g = globalSearch(px, py, heading, thr)
                found = if (g != null && g.second <= thr) g else found
            }
        } else {
            found = globalSearch(px, py, heading, thr)
        }
        lastT = f.tNanos
        lastSpeed = f.speedMps
        val dist = found?.second ?: Double.MAX_VALUE
        val on = dist <= thr
        if (on) {
            s = found!!.first
            everFound = true
            offSince = null
        } else {
            if (offSince == null) offSince = f.tNanos
            // keep the last progress (the view holds the route there); re-search the whole route next time
            if (!everFound) s = null
        }
        val off = !on && (!everFound || (f.tNanos - (offSince ?: f.tNanos)) >= OFF_ROUTE_NANOS)
        if (off && everFound && s != null) {
            // lost: hold the drawing where the car left, and search the whole route from now on
            lostAt = s
            s = null
        }
        return progress(s ?: lostAt ?: 0.0, if (found == null) Double.NaN else dist, on, off, !everFound)
    }

    /** Where the car was when the route was lost (progress is held there for drawing). */
    private var lostAt: Double? = null

    private fun progress(sm: Double, dist: Double, on: Boolean, off: Boolean, searching: Boolean): RouteProgress {
        if (on) lostAt = null
        val l = route.lengthM
        return RouteProgress(
            sM = sm,
            offRouteM = dist,
            onRoute = on,
            offRoute = off,
            roadName = route.roadNameAt(sm),
            next = cornersAhead(sm, 3),
            fraction = if (l > 0) (sm / l).coerceIn(0.0, 1.0) else 0.0,
            remainingM = (l - sm).coerceAtLeast(0.0),
            routeHeadingDeg = route.headingAt(sm),
            searching = searching,
        )
    }

    /** The next [n] corners whose apex is still ahead of [sm]; on a loop they continue past the finish. */
    fun cornersAhead(sm: Double, n: Int): List<CornerAhead> {
        val cs = route.corners
        if (cs.isEmpty()) return emptyList()
        val out = ArrayList<CornerAhead>(n)
        for (c in cs) {
            if (c.distM > sm) out += CornerAhead(c, (c.startM - sm).coerceAtLeast(0.0), c.distM - sm)
            if (out.size >= n) return out
        }
        if (loop) for (c in cs) {
            val shift = route.lengthM - sm
            if (out.size >= n) break
            out += CornerAhead(c, (c.startM + shift).coerceAtLeast(0.0), c.distM + shift)
        }
        return out
    }

    /** Best match on segments overlapping [from, to] (wrapping on a loop). */
    private fun windowSearch(px: Double, py: Double, from: Double, to: Double, expected: Double, heading: Double?): Pair<Double, Double>? {
        val l = route.lengthM
        val ranges = if (!loop) listOf(from.coerceAtLeast(0.0) to to.coerceAtMost(l))
        else when {
            to - from >= l -> listOf(0.0 to l)
            from < 0 -> listOf(0.0 to to, (l + from) to l)
            to > l -> listOf(from to l, 0.0 to (to - l))
            else -> listOf(from to to)
        }
        var best: Pair<Double, Double>? = null
        var bestScore = Double.MAX_VALUE
        for ((a, b) in ranges) {
            if (b < a) continue
            val i0 = route.segmentAt(a); val i1 = route.segmentAt(b)
            for (i in i0..i1) {
                val (d, u) = route.projectOnSegment(px, py, i)
                val sm = route.cumM[i] + u * (route.cumM[i + 1] - route.cumM[i])
                // distance off the road first; then stay near where the car should be, going the right way
                var ds = abs(sm - expected)
                if (loop) ds = min(ds, l - ds)
                var score = d + ds * 0.05
                if (heading != null && headingDiff(heading, route.segmentHeading(i)) > 100.0) score += WRONG_WAY_PENALTY_M
                if (score < bestScore) { bestScore = score; best = sm to d }
            }
        }
        return best
    }

    /** Whole-route search, nearest segment going the way the car is heading (within 60°) first. */
    private fun globalSearch(px: Double, py: Double, heading: Double?, thr: Double): Pair<Double, Double>? {
        var bestAligned: Pair<Double, Double>? = null
        var bestAny: Pair<Double, Double>? = null
        for (i in 0 until route.size - 1) {
            val (d, u) = route.projectOnSegment(px, py, i)
            val sm = route.cumM[i] + u * (route.cumM[i + 1] - route.cumM[i])
            if (bestAny == null || d < bestAny.second) bestAny = sm to d
            if (heading != null && d <= thr && headingDiff(heading, route.segmentHeading(i)) <= 60.0) {
                if (bestAligned == null || d < bestAligned.second) bestAligned = sm to d
            }
        }
        return bestAligned ?: bestAny
    }

    companion object {
        const val BACK_M = 100.0
        const val AHEAD_M = 400.0
        const val BASE_THRESHOLD_M = 25.0
        const val MAX_THRESHOLD_M = 60.0
        const val OFF_ROUTE_NANOS = 5_000_000_000L
        const val HEADING_MIN_SPEED = 3.0
        private const val WRONG_WAY_PENALTY_M = 30.0
    }
}

/** A small JSON reader (objects → Map, arrays → List, numbers → Double), so :core needs no library. */
internal object MiniJson {
    fun parse(s: String): Any? {
        val p = P(s)
        val v = p.value()
        p.ws()
        require(p.i == s.length) { "trailing characters at ${p.i}" }
        return v
    }

    private class P(val s: String) {
        var i = 0
        fun ws() { while (i < s.length && s[i].isWhitespace()) i++ }
        fun value(): Any? {
            ws()
            require(i < s.length) { "unexpected end" }
            return when (val c = s[i]) {
                '{' -> obj()
                '[' -> arr()
                '"' -> str()
                't' -> lit("true", true)
                'f' -> lit("false", false)
                'n' -> lit("null", null)
                else -> if (c == '-' || c.isDigit()) num() else throw IllegalArgumentException("unexpected '$c' at $i")
            }
        }
        fun lit(w: String, v: Any?): Any? { require(s.startsWith(w, i)) { "bad literal at $i" }; i += w.length; return v }
        fun num(): Double {
            val st = i
            while (i < s.length && (s[i].isDigit() || s[i] in "+-.eE")) i++
            return s.substring(st, i).toDouble()
        }
        fun str(): String {
            i++ // "
            val sb = StringBuilder()
            while (true) {
                require(i < s.length) { "unterminated string" }
                val c = s[i++]
                when (c) {
                    '"' -> return sb.toString()
                    '\\' -> {
                        when (val e = s[i++]) {
                            'n' -> sb.append('\n'); 't' -> sb.append('\t'); 'r' -> sb.append('\r')
                            'b' -> sb.append('\b'); 'f' -> sb.append('\u000c')
                            'u' -> { sb.append(s.substring(i, i + 4).toInt(16).toChar()); i += 4 }
                            else -> sb.append(e)
                        }
                    }
                    else -> sb.append(c)
                }
            }
        }
        fun arr(): List<Any?> {
            i++
            val out = ArrayList<Any?>()
            ws()
            if (s[i] == ']') { i++; return out }
            while (true) {
                out += value(); ws()
                when (s[i++]) { ',' -> continue; ']' -> return out; else -> throw IllegalArgumentException("bad array at $i") }
            }
        }
        fun obj(): Map<String, Any?> {
            i++
            val out = LinkedHashMap<String, Any?>()
            ws()
            if (s[i] == '}') { i++; return out }
            while (true) {
                ws(); val k = str(); ws()
                require(s[i++] == ':') { "expected : at $i" }
                out[k] = value(); ws()
                when (s[i++]) { ',' -> continue; '}' -> return out; else -> throw IllegalArgumentException("bad object at $i") }
            }
        }
    }
}
