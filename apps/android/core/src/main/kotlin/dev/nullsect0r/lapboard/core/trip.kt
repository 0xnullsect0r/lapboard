package dev.nullsect0r.lapboard.core

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

// Navigate mode (docs/spec/navigate.md): a one-off A → B trip on top of a normal recording.
// Pure logic only (no Android, no network): polyline decoding, the routing and geocoding
// response parsers, and the follower that turns fixes into guidance (current maneuver, distance
// to it, remaining distance / time, off-route and arrival).

/** A place from the geocoder or a tap on the map. */
data class Place(val name: String, val detail: String, val lat: Double, val lon: Double)

/**
 * One maneuver of a trip, at [startM] metres along the trip line. [type] / [modifier] are OSRM's
 * (`turn` + `left`, `roundabout` + exit, `arrive`, …); [name] is the road taken after it.
 */
data class TripStep(
    val type: String,
    val modifier: String,
    val name: String,
    val startM: Double,
    val lengthM: Double,
    val durationS: Double,
    val lat: Double,
    val lon: Double,
    val exit: Int? = null,
    val ref: String = "",
)

/** A routed trip: the line, its maneuvers, and the router's totals. */
class TripRoute(
    val lat: DoubleArray,
    val lon: DoubleArray,
    val steps: List<TripStep>,
    val distanceM: Double,
    val durationS: Double,
) {
    val size: Int get() = lat.size
    private val lat0 = lat.average()
    private val lon0 = lon.average()
    private val kx = cos(Math.toRadians(lat0)) * M_PER_DEG
    val x = DoubleArray(size) { (lon[it] - lon0) * kx }
    val y = DoubleArray(size) { (lat[it] - lat0) * M_PER_DEG }
    /** Metres along the line at each point. */
    val cumM = DoubleArray(size).also { c -> for (i in 1 until size) c[i] = c[i - 1] + hyp(x[i] - x[i - 1], y[i] - y[i - 1]) }
    val lengthM: Double get() = if (size == 0) 0.0 else cumM[size - 1]

    fun xOf(lonDeg: Double) = (lonDeg - lon0) * kx
    fun yOf(latDeg: Double) = (latDeg - lat0) * M_PER_DEG

    /** Distance from the line and metres along it of the nearest point within segments [from, to). */
    fun project(px: Double, py: Double, from: Int = 0, to: Int = size - 1, near: Double = Double.NaN): Pair<Double, Double> {
        var best = Double.MAX_VALUE
        var bestScore = Double.MAX_VALUE
        var bestS = 0.0
        for (i in max(0, from) until min(size - 1, to)) {
            val ax = x[i]; val ay = y[i]; val dx = x[i + 1] - ax; val dy = y[i + 1] - ay
            val l2 = dx * dx + dy * dy
            val u = if (l2 < 1e-9) 0.0 else (((px - ax) * dx + (py - ay) * dy) / l2).coerceIn(0.0, 1.0)
            val d = hyp(px - (ax + dx * u), py - (ay + dy * u))
            val s = cumM[i] + sqrt(l2) * u
            // near a known position, going backwards costs a little: a road driven twice keeps the pass being driven
            val score = if (near.isNaN()) d else d + 0.5 * max(0.0, near - s - 10.0)
            if (score < bestScore) { bestScore = score; best = d; bestS = s }
        }
        return best to bestS
    }

    /** Index of the segment holding [s] metres. */
    fun segmentAt(s: Double): Int {
        if (size < 2) return 0
        var lo = 0; var hi = size - 1
        if (s <= 0) return 0
        if (s >= cumM[hi]) return hi - 1
        while (hi - lo > 1) { val m = (lo + hi) ushr 1; if (cumM[m] <= s) lo = m else hi = m }
        return lo
    }

    /** Duration left from [s], from the router's per-step durations (the part of the current step pro rata). */
    fun durationFrom(s: Double): Double {
        if (steps.isEmpty()) return if (distanceM > 0) durationS * ((lengthM - s) / lengthM).coerceIn(0.0, 1.0) else 0.0
        var t = 0.0
        for (st in steps) {
            val end = st.startM + st.lengthM
            if (end <= s) continue
            t += if (st.startM >= s) st.durationS else if (st.lengthM > 0) st.durationS * (end - s) / st.lengthM else 0.0
        }
        return t
    }

    val destination: Pair<Double, Double>? get() = if (size == 0) null else lat[size - 1] to lon[size - 1]

    companion object {
        fun empty() = TripRoute(DoubleArray(0), DoubleArray(0), emptyList(), 0.0, 0.0)
    }
}

/** Google's encoded polyline (precision 5 or 6 → 1e5 / 1e6). Returns lat and lon arrays. */
object Polyline {
    fun decode(s: String, precision: Int = 6): Pair<DoubleArray, DoubleArray> {
        val f = Math.pow(10.0, precision.toDouble())
        val la = ArrayList<Double>(); val lo = ArrayList<Double>()
        var i = 0; var lat = 0L; var lon = 0L
        fun next(): Long {
            var shift = 0; var result = 0L
            while (true) {
                require(i < s.length) { "truncated polyline" }
                val b = s[i++].code - 63
                result = result or ((b and 0x1f).toLong() shl shift)
                shift += 5
                if (b < 0x20) break
            }
            return if (result and 1L != 0L) (result shr 1).inv() else result shr 1
        }
        while (i < s.length) {
            lat += next(); lon += next()
            la += lat / f; lo += lon / f
        }
        return la.toDoubleArray() to lo.toDoubleArray()
    }

    fun encode(lat: DoubleArray, lon: DoubleArray, precision: Int = 6): String {
        val f = Math.pow(10.0, precision.toDouble())
        val sb = StringBuilder()
        var pLat = 0L; var pLon = 0L
        fun put(v: Long) {
            var n = if (v < 0) (v shl 1).inv() else v shl 1
            while (n >= 0x20) { sb.append(((0x20 or (n and 0x1f).toInt()) + 63).toChar()); n = n shr 5 }
            sb.append((n.toInt() + 63).toChar())
        }
        for (k in lat.indices) {
            val a = Math.round(lat[k] * f); val b = Math.round(lon[k] * f)
            put(a - pLat); put(b - pLon); pLat = a; pLon = b
        }
        return sb.toString()
    }
}

/** Parses an OSRM `/route/v1` response (`geometries=polyline6&steps=true&overview=full`). */
object OsrmParse {
    class RoutingError(message: String) : Exception(message)

    fun parse(json: String): TripRoute {
        val o = runCatching { MiniJson.parse(json) as Map<*, *> }.getOrElse { throw RoutingError("The routing server sent something unreadable") }
        val code = o["code"] as? String
        if (code != null && code != "Ok") throw RoutingError(when (code) {
            "NoRoute" -> "No road route between these places"
            "NoSegment" -> "One of the places is too far from a road"
            else -> (o["message"] as? String)?.takeIf { it.isNotBlank() } ?: "Routing failed ($code)"
        })
        val r = (o["routes"] as? List<*>)?.firstOrNull() as? Map<*, *> ?: throw RoutingError("No route found")
        val geom = r["geometry"] as? String ?: throw RoutingError("The route has no line")
        val (lat, lon) = Polyline.decode(geom, 6)
        if (lat.size < 2) throw RoutingError("The route is too short")
        val steps = ArrayList<TripStep>()
        var at = 0.0
        for (leg in (r["legs"] as? List<*>).orEmpty()) {
            for (sAny in ((leg as? Map<*, *>)?.get("steps") as? List<*>).orEmpty()) {
                val s = sAny as? Map<*, *> ?: continue
                val m = s["maneuver"] as? Map<*, *> ?: continue
                val loc = m["location"] as? List<*>
                val len = (s["distance"] as? Number)?.toDouble() ?: 0.0
                steps += TripStep(
                    type = m["type"] as? String ?: "turn",
                    modifier = m["modifier"] as? String ?: "",
                    name = (s["name"] as? String).orEmpty(),
                    startM = at,
                    lengthM = len,
                    durationS = (s["duration"] as? Number)?.toDouble() ?: 0.0,
                    lat = (loc?.getOrNull(1) as? Number)?.toDouble() ?: 0.0,
                    lon = (loc?.getOrNull(0) as? Number)?.toDouble() ?: 0.0,
                    exit = (m["exit"] as? Number)?.toInt(),
                    ref = (s["ref"] as? String).orEmpty(),
                )
                at += len
            }
        }
        val route = TripRoute(lat, lon, emptyList(), (r["distance"] as? Number)?.toDouble() ?: 0.0, (r["duration"] as? Number)?.toDouble() ?: 0.0)
        // the router's step distances and the decoded line differ a little: place each step on the line by its location
        var lastS = 0.0
        val placed = steps.map { st ->
            val (d, s) = route.project(route.xOf(st.lon), route.yOf(st.lat))
            val sOnLine = if (d < 30 && s >= lastS - 1) s else st.startM.coerceAtLeast(lastS)
            lastS = sOnLine
            st.copy(startM = sOnLine)
        }
        val fixed = placed.mapIndexed { i, st -> st.copy(lengthM = ((placed.getOrNull(i + 1)?.startM ?: route.lengthM) - st.startM).coerceAtLeast(0.0)) }
        return TripRoute(lat, lon, fixed, route.distanceM.takeIf { it > 0 } ?: route.lengthM, route.durationS)
    }
}

/** Parses Nominatim `/search?format=jsonv2` results (lat / lon arrive as strings). */
object NominatimParse {
    fun parse(json: String): List<Place> {
        val arr = runCatching { MiniJson.parse(json) as? List<*> }.getOrNull() ?: return emptyList()
        return arr.mapNotNull { e ->
            val m = e as? Map<*, *> ?: return@mapNotNull null
            val lat = num(m["lat"]) ?: return@mapNotNull null
            val lon = num(m["lon"]) ?: return@mapNotNull null
            val display = (m["display_name"] as? String).orEmpty()
            val name = (m["name"] as? String)?.takeIf { it.isNotBlank() } ?: display.substringBefore(',').trim()
            val detail = display.removePrefix(name).trimStart(',', ' ')
            Place(name.ifBlank { "%.5f, %.5f".format(java.util.Locale.ROOT, lat, lon) }, detail, lat, lon)
        }
    }

    private fun num(v: Any?): Double? = when (v) {
        is Number -> v.toDouble()
        is String -> v.toDoubleOrNull()
        else -> null
    }
}

/** Where the car is on a trip, and what to say about it. */
data class TripProgress(
    /** Metres along the trip line. */
    val sM: Double,
    /** Distance from the line, metres. */
    val offRouteM: Double,
    /** Away from the line (> [TripFollower.OFF_ROUTE_M]) for ≥ [TripFollower.OFF_ROUTE_NANOS]: reroute. */
    val offRoute: Boolean,
    /** Index into [TripRoute.steps] of the next maneuver (the arrival when nothing else is left). */
    val stepIndex: Int,
    /** Metres to that maneuver. */
    val toStepM: Double,
    val remainingM: Double,
    val remainingS: Double,
    /** Name of the road being driven (the step before [stepIndex]). */
    val roadName: String,
    val arrived: Boolean,
)

/**
 * Follows the car along a [TripRoute]. Each fix is projected near the last position (window
 * −[BACK_M] … +[AHEAD_M]) so a road driven twice can't jump to the other pass; the whole line is
 * searched at the start and whenever the window loses the car. The next maneuver only moves
 * forward: a step counts as done [PASS_M] after its point.
 */
class TripFollower(val route: TripRoute) {
    private var lastS = Double.NaN
    private var awaySince = 0L
    private var step = 1
    var arrived = false; private set

    fun onFix(lat: Double, lon: Double, tNanos: Long, accuracyM: Double? = null): TripProgress {
        val px = route.xOf(lon); val py = route.yOf(lat)
        var (d, s) = if (lastS.isNaN()) route.project(px, py) else {
            val from = route.segmentAt(lastS - BACK_M); val to = route.segmentAt(lastS + AHEAD_M) + 2
            route.project(px, py, from, to, lastS)
        }
        val threshold = (OFF_ROUTE_M + (accuracyM ?: 0.0).coerceAtMost(40.0))
        if (d > threshold && !lastS.isNaN()) {
            val (gd, gs) = route.project(px, py)
            if (gd < d - 5) { d = gd; s = gs }
        }
        val away = d > threshold
        if (!away) lastS = s
        if (away) { if (awaySince == 0L) awaySince = tNanos } else awaySince = 0L
        val offRoute = away && tNanos - awaySince >= OFF_ROUTE_NANOS
        val sNow = if (lastS.isNaN()) s else lastS
        val steps = route.steps
        if (steps.isNotEmpty()) {
            if (step >= steps.size) step = steps.size - 1
            while (step < steps.size - 1 && sNow > steps[step].startM + PASS_M) step++
        }
        val end = route.lengthM
        val dest = route.destination
        val toDest = dest?.let { haversine(lat, lon, it.first, it.second) } ?: Double.MAX_VALUE
        if (!arrived && (toDest < ARRIVE_M || (end - sNow < ARRIVE_M && !away))) arrived = true
        val target = steps.getOrNull(step)
        return TripProgress(
            sM = sNow,
            offRouteM = d,
            offRoute = offRoute,
            stepIndex = if (steps.isEmpty()) -1 else step,
            toStepM = ((target?.startM ?: end) - sNow).coerceAtLeast(0.0),
            remainingM = (end - sNow).coerceAtLeast(0.0),
            remainingS = route.durationFrom(sNow),
            roadName = steps.getOrNull(step - 1)?.name.orEmpty(),
            arrived = arrived,
        )
    }

    companion object {
        const val OFF_ROUTE_M = 50.0
        const val OFF_ROUTE_NANOS = 4_000_000_000L
        const val BACK_M = 100.0
        const val AHEAD_M = 600.0
        const val PASS_M = 12.0
        const val ARRIVE_M = 30.0
    }
}

/** Distance and compass bearing in a straight line: the fallback when there's no route. */
data class Beeline(val distanceM: Double, val bearingDeg: Double) {
    /** "NE" etc. */
    val compass: String get() = COMPASS[((bearingDeg % 360 + 360) % 360 / 45.0).roundToInt() % 8]

    companion object {
        private val COMPASS = listOf("N", "NE", "E", "SE", "S", "SW", "W", "NW")
        fun between(lat1: Double, lon1: Double, lat2: Double, lon2: Double) =
            Beeline(haversine(lat1, lon1, lat2, lon2), bearingDeg(lat1, lon1, lat2, lon2))
    }
}

/** Words for maneuvers: banner text and spoken prompts (OSRM types / modifiers). */
object TripPhrases {
    /** The banner's main line: "Turn left", "Take exit 2", "Arrive". */
    fun action(st: TripStep): String {
        val dir = dirWords(st.modifier)
        return when (st.type) {
            "depart" -> "Head ${st.modifier.ifBlank { "off" }}".let { if (st.modifier in listOf("left", "right")) "Head off, then ${st.modifier}" else "Start" }
            "arrive" -> when (st.modifier) { "left" -> "Arrive, on the left"; "right" -> "Arrive, on the right"; else -> "Arrive" }
            "roundabout", "rotary", "exit roundabout", "exit rotary" -> st.exit?.let { "Roundabout, ${ordinal(it)} exit" } ?: "Roundabout"
            "merge" -> "Merge" + if (dir.isNotEmpty()) " $dir" else ""
            "on ramp" -> "Take the ramp" + if (dir.isNotEmpty()) " $dir" else ""
            "off ramp" -> "Take the exit" + if (dir.isNotEmpty()) " $dir" else ""
            "fork" -> "Keep " + dir.ifEmpty { "straight" }
            "end of road" -> "Turn " + dir.ifEmpty { "at the end" }
            "continue", "new name" -> if (st.modifier == "straight" || st.modifier.isBlank()) "Continue" else "Keep $dir"
            "notification" -> "Continue"
            else -> when (st.modifier) {
                "uturn" -> "Make a U-turn"
                "straight", "" -> "Go straight"
                "slight left", "slight right" -> "Bear ${st.modifier.removePrefix("slight ")}"
                "sharp left", "sharp right" -> "Sharp ${st.modifier.removePrefix("sharp ")}"
                else -> "Turn $dir"
            }
        }
    }

    /** The road after the maneuver, or "" ("onto Main St"). */
    fun onto(st: TripStep): String = when {
        st.type == "arrive" -> ""
        st.name.isNotBlank() -> st.name
        st.ref.isNotBlank() -> st.ref
        else -> ""
    }

    /** "In 300 metres, turn left onto Main Street" / "Turn left now". */
    fun spoken(st: TripStep, distM: Double, metric: Boolean): String {
        val a = action(st)
        val road = onto(st).takeIf { it.isNotEmpty() }?.let { " onto $it" } ?: ""
        return if (distM < 40) "$a$road" else "In ${spokenDistance(distM, metric)}, ${a.replaceFirstChar { it.lowercase() }}$road"
    }

    fun spokenDistance(m: Double, metric: Boolean): String = if (metric) {
        if (m >= 950) "%.1f kilometres".format(java.util.Locale.ROOT, m / 1000).replace(".0 ", " ") else "${roundTo(m, if (m > 300) 100 else 50)} metres"
    } else {
        val ft = m * 3.28084
        val mi = m / 1609.344
        when {
            mi >= 0.9 -> "%.1f miles".format(java.util.Locale.ROOT, mi).replace(".0 ", " ").replace("1 miles", "1 mile")
            ft > 900 -> if (mi > 0.4) "half a mile" else "a quarter mile"
            else -> "${roundTo(ft, 100)} feet"
        }
    }

    private fun roundTo(v: Double, step: Int): Int = max(step, (v / step).roundToInt() * step)

    private fun dirWords(m: String): String = when (m) {
        "uturn" -> "back"
        "sharp left", "left", "slight left" -> "left"
        "sharp right", "right", "slight right" -> "right"
        "straight" -> "straight"
        else -> ""
    }

    fun ordinal(n: Int): String = when {
        n % 100 in 11..13 -> "${n}th"
        n % 10 == 1 -> "${n}st"
        n % 10 == 2 -> "${n}nd"
        n % 10 == 3 -> "${n}rd"
        else -> "${n}th"
    }
}

/**
 * When to speak a maneuver: once early (≈ 25 s out, at least 300 m, not beyond the step's own
 * length), once close (≈ 8 s out, at least 60 m), once at it (< 25 m). [spoken] holds the stages
 * already said for the step.
 */
object TripVoice {
    enum class Stage { EARLY, CLOSE, NOW }

    fun due(distM: Double, speedMps: Double, stepLenBeforeM: Double, spoken: Set<Stage>): Stage? {
        val v = speedMps.coerceAtLeast(5.0)
        val early = max(300.0, v * 25).coerceAtMost(max(stepLenBeforeM - 50, 0.0).coerceAtLeast(120.0))
        val close = max(60.0, v * 8)
        return when {
            distM < 25 && Stage.NOW !in spoken -> Stage.NOW
            distM in 25.0..close && Stage.CLOSE !in spoken && Stage.NOW !in spoken -> Stage.CLOSE
            distM in close..early && spoken.isEmpty() -> Stage.EARLY
            else -> null
        }
    }
}

/** The trip as saved with the session (sessions/<id>/trip.json; on the phone only). */
data class TripSummary(
    val startName: String,
    val startLat: Double,
    val startLon: Double,
    val destName: String,
    val destLat: Double,
    val destLon: Double,
    val routeDistanceM: Double,
    val routeDurationS: Double,
    val drivenDistanceM: Double,
    val drivenDurationS: Double,
    val arrived: Boolean,
    val reroutes: Int,
    val startedAtUtcMillis: Long,
    val polyline6: String,
) {
    fun toJson(): String {
        fun q(s: String) = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n") + "\""
        fun n(d: Double) = if (d.isFinite()) "%.6f".format(java.util.Locale.ROOT, d).trimEnd('0').trimEnd('.') else "null"
        return "{" + listOf(
            "\"start\":{\"name\":${q(startName)},\"lat\":${n(startLat)},\"lon\":${n(startLon)}}",
            "\"destination\":{\"name\":${q(destName)},\"lat\":${n(destLat)},\"lon\":${n(destLon)}}",
            "\"routeDistanceM\":${n(routeDistanceM)}", "\"routeDurationS\":${n(routeDurationS)}",
            "\"drivenDistanceM\":${n(drivenDistanceM)}", "\"drivenDurationS\":${n(drivenDurationS)}",
            "\"arrived\":$arrived", "\"reroutes\":$reroutes", "\"startedAt\":$startedAtUtcMillis",
            "\"route\":${q(polyline6)}",
        ).joinToString(",") + "}"
    }

    companion object {
        fun parse(json: String): TripSummary? = runCatching {
            val o = MiniJson.parse(json) as Map<*, *>
            val s = o["start"] as Map<*, *>; val d = o["destination"] as Map<*, *>
            fun num(v: Any?) = (v as? Number)?.toDouble() ?: Double.NaN
            TripSummary(
                s["name"] as? String ?: "", num(s["lat"]), num(s["lon"]),
                d["name"] as? String ?: "", num(d["lat"]), num(d["lon"]),
                num(o["routeDistanceM"]), num(o["routeDurationS"]), num(o["drivenDistanceM"]), num(o["drivenDurationS"]),
                o["arrived"] as? Boolean ?: false, (o["reroutes"] as? Number)?.toInt() ?: 0,
                (o["startedAt"] as? Number)?.toLong() ?: 0L, o["route"] as? String ?: "",
            )
        }.getOrNull()
    }
}

private fun hyp(a: Double, b: Double) = sqrt(a * a + b * b)
@Suppress("unused") private fun absMin(a: Double, b: Double) = if (abs(a) < abs(b)) a else b
