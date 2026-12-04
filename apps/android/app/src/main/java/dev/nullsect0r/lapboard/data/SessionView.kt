package dev.nullsect0r.lapboard.data

import org.json.JSONArray
import org.json.JSONObject

/**
 * GET /api/device/sessions/:id/view (docs/spec/server-api.md, "Session view"): everything the
 * website's session page shows. Speeds m/s, distances metres, times seconds, dates unix seconds.
 */
data class SessionView(
    val version: Int,
    val meta: Meta,
    /** the website's unit setting: "imperial" | "metric" */
    val units: String,
    val timezone: String,
    val best: Double?,
    val pb: Pb?,
    val theoretical: Double?,
    val layoutTheoretical: Double?,
    val sectorCount: Int,
    val laps: List<Lap>,
    val map: MapData,
    val speedMap: SpeedMap?,
    val compare: Compare?,
    val drag: Drag?,
    val trail: Trail?,
    val files: List<FileItem>,
    val video: Video,
    val cars: List<Named>,
    val tracks: List<Named>,
) {
    data class Meta(
        val id: String, val title: String, val notes: String, val trackId: Long?, val track: String?, val carId: Long?, val car: String?,
        val layoutLabel: String?, val startedAt: Long?, val createdAt: Long, val durationS: Double?, val distanceM: Double?, val vmaxMps: Double?,
        val status: String, val statusNote: String, val videoStatus: String, val mode: String, val source: String,
        val timed: Boolean, val segment: Boolean, val lapWord: String,
    ) {
        val whenS get() = startedAt ?: createdAt
    }

    data class Pb(val sessionId: String, val lap: Int, val timeS: Double, val startedAt: Long?, val thisSession: Boolean)
    data class Sector(val sector: Int, val timeS: Double, val complete: Boolean, val color: String)
    data class Lap(val num: Int, val timeS: Double?, val startT: Double, val endT: Double?, val vmaxMps: Double?, val sectors: List<Sector>)
    data class Zone(val lat: Double, val lon: Double, val radius: Double, val heading: Double?)
    data class Trace(val t: DoubleArray, val lat: DoubleArray, val lon: DoubleArray, val v: DoubleArray, val d: DoubleArray, val altFt: DoubleArray?, val roll: DoubleArray?)
    data class MapData(val trace: Trace?, val finish: Pair<Double, Double>?, val splits: List<Pair<Double, Double>>, val zones: List<Zone>)

    data class Brake(val start: Double, val end: Double, val dist: Double, val time: Double, val peakG: Double)
    data class CornerRun(
        val from: Double, val to: Double, val turnIn: Double, val turnOut: Double, val entry: Double, val entryAt: Double,
        val brake: Brake?, val min: Double, val minAt: Double, val exit: Double, val time: Double,
    )
    data class Corner(
        val n: Int, val left: Boolean, val angle: Int, val from: Double, val turnIn: Double, val apex: Double, val turnOut: Double, val to: Double,
        val lat: Double, val lon: Double, val outE: Double, val outN: Double, val grade: Int?,
    )
    data class SpeedMap(
        val initial: String, val bestKey: String, val source: String, val spacing: Double,
        val corners: List<Corner>, val runs: Map<String, List<CornerRun?>>, val lines: List<ReplayLine>,
    )
    data class Series(val num: Int, val time: Double?, val d: DoubleArray, val t: DoubleArray, val v: DoubleArray, val label: String)
    data class Compare(val laps: List<Series>, val reference: Series?)
    data class DragSplit(val timeS: Double, val speedMps: Double)
    data class DragRun(val run: Int, val t0S: Double, val splits: Map<String, DragSplit>, val speedSplits: Map<String, Double>, val vmaxMps: Double, val distanceM: Double)
    data class Drag(val runs: List<DragRun>, val best: Int?, val series: List<Triple<Int, DoubleArray, DoubleArray>>)
    data class Trail(
        val maxPitchDeg: Double?, val minPitchDeg: Double?, val maxRollDeg: Double?, val minRollDeg: Double?, val climbM: Double?, val descentM: Double?,
        val elevD: DoubleArray?, val elevAltFt: DoubleArray?,
    )
    data class FileItem(val kind: String, val name: String, val size: Long, val received: Long, val complete: Boolean, val url: String)
    data class Job(val kind: String, val status: String, val progress: Double, val error: String)
    data class Video(val status: String, val url: String?, val hasRaw: Boolean, val jobs: List<Job>)
    data class Named(val id: Long, val name: String)

    val imperial get() = units != "metric"
    val timedLaps get() = laps.filter { it.num >= 1 && it.timeS != null }

    /** Replay lines for sessions without a speed map (drag, trail, raw): the whole trace as one line. */
    fun traceLine(): ReplayLine? {
        val tr = map.trace ?: return null
        if (tr.t.size < 2) return null
        val t0 = tr.t[0]
        return ReplayLine(
            "all", 0, "Session", null, t0, DoubleArray(tr.t.size) { tr.t[it] - t0 }, DoubleArray(tr.d.size) { tr.d[it] - tr.d[0] },
            tr.lat, tr.lon, tr.v, roll = tr.roll, altM = tr.altFt?.let { a -> DoubleArray(a.size) { a[it] * 0.3048 } },
        )
    }

    companion object {
        fun parse(text: String): SessionView = parse(JSONObject(text))

        fun parse(o: JSONObject): SessionView {
            val s = o.getJSONObject("session")
            val settings = o.optJSONObject("settings") ?: JSONObject()
            val map = o.optJSONObject("map") ?: JSONObject()
            return SessionView(
                version = o.optInt("version", 1),
                meta = Meta(
                    id = s.getString("id"), title = s.optString("title"), notes = s.optString("notes"),
                    trackId = s.longOrNull("trackId"), track = s.strOrNull("track"), carId = s.longOrNull("carId"), car = s.strOrNull("car"),
                    layoutLabel = s.strOrNull("layoutLabel"), startedAt = s.longOrNull("startedAt"), createdAt = s.optLong("createdAt"),
                    durationS = s.dblOrNull("durationS"), distanceM = s.dblOrNull("distanceM"), vmaxMps = s.dblOrNull("vmaxMps"),
                    status = s.optString("status", "ready"), statusNote = s.optString("statusNote"), videoStatus = s.optString("videoStatus", "none"),
                    mode = s.optString("mode", "circuit"), source = s.optString("source"), timed = s.optBoolean("timed", true),
                    segment = s.optBoolean("segment", false), lapWord = s.optString("lapWord", "Lap"),
                ),
                units = settings.optString("units", "imperial"),
                timezone = settings.optString("timezone", "UTC"),
                best = o.dblOrNull("best"),
                pb = o.optJSONObject("pb")?.let { Pb(it.getString("sessionId"), it.optInt("lap"), it.optDouble("timeS"), it.longOrNull("startedAt"), it.optBoolean("thisSession")) },
                theoretical = o.dblOrNull("theoretical"),
                layoutTheoretical = o.dblOrNull("layoutTheoretical"),
                sectorCount = o.optInt("sectorCount", 0),
                laps = o.optJSONArray("laps").objects().map { l ->
                    Lap(
                        l.getInt("num"), l.dblOrNull("timeS"), l.optDouble("startT", 0.0), l.dblOrNull("endT"), l.dblOrNull("vmaxMps"),
                        l.optJSONArray("sectors").objects().map { q -> Sector(q.getInt("sector"), q.getDouble("timeS"), q.optBoolean("complete", true), q.optString("color", "grey")) },
                    )
                },
                map = MapData(
                    trace = map.optJSONObject("trace")?.let { t ->
                        Trace(t.doubles("t"), t.doubles("lat"), t.doubles("lon"), t.doubles("v"), t.doubles("d"), t.doublesOrNull("altFt"), t.doublesOrNull("roll"))
                    },
                    finish = map.optJSONArray("finish")?.let { it.getDouble(0) to it.getDouble(1) },
                    splits = map.optJSONArray("splits").arrays().map { it.getDouble(0) to it.getDouble(1) },
                    zones = map.optJSONArray("zones").objects().map { Zone(it.getDouble("lat"), it.getDouble("lon"), it.optDouble("radius", 20.0), it.dblOrNull("heading")) },
                ),
                speedMap = o.optJSONObject("speedMap")?.let { parseSpeedMap(it) },
                compare = o.optJSONObject("compare")?.let { c ->
                    Compare(c.optJSONArray("laps").objects().map { series(it, null) }, c.optJSONObject("reference")?.let { series(it, it.optString("label", "PB")) })
                },
                drag = o.optJSONObject("drag")?.let { d ->
                    Drag(
                        d.optJSONArray("runs").objects().map { r ->
                            val sp = r.optJSONObject("splits") ?: JSONObject()
                            val ss = r.optJSONObject("speedSplits") ?: JSONObject()
                            DragRun(
                                r.getInt("run"), r.optDouble("t0S", 0.0),
                                sp.keys().asSequence().associateWith { k -> sp.getJSONObject(k).let { DragSplit(it.getDouble("timeS"), it.optDouble("speedMps", 0.0)) } },
                                ss.keys().asSequence().associateWith { ss.getDouble(it) }, r.optDouble("vmaxMps", 0.0), r.optDouble("distanceM", 0.0),
                            )
                        },
                        d.longOrNull("best")?.toInt(),
                        d.optJSONArray("series").objects().map { Triple(it.getInt("run"), it.doubles("d"), it.doubles("v")) },
                    )
                },
                trail = o.optJSONObject("trail")?.let { t ->
                    val sum = t.optJSONObject("summary")
                    val el = t.optJSONObject("elevation")
                    Trail(
                        sum?.dblOrNull("maxPitchDeg"), sum?.dblOrNull("minPitchDeg"), sum?.dblOrNull("maxRollDeg"), sum?.dblOrNull("minRollDeg"),
                        sum?.dblOrNull("climbM"), sum?.dblOrNull("descentM"), el?.doubles("d"), el?.doubles("altFt"),
                    )
                },
                files = o.optJSONArray("files").objects().map { FileItem(it.getString("kind"), it.optString("name"), it.optLong("size"), it.optLong("received"), it.optBoolean("complete"), it.optString("url")) },
                video = (o.optJSONObject("video") ?: JSONObject()).let { v ->
                    Video(v.optString("status", "none"), v.strOrNull("url"), v.optBoolean("hasRaw"), v.optJSONArray("jobs").objects().map { Job(it.optString("kind"), it.optString("status"), it.optDouble("progress", 0.0), it.optString("error")) })
                },
                cars = o.optJSONArray("cars").objects().map { Named(it.getLong("id"), it.getString("name")) },
                tracks = o.optJSONArray("tracks").objects().map { Named(it.getLong("id"), it.getString("name")) },
            )
        }

        private fun series(o: JSONObject, label: String?) =
            Series(o.optInt("num"), o.dblOrNull("time"), o.doubles("d"), o.doubles("t"), o.doubles("v"), label ?: "Lap ${o.optInt("num")}")

        private fun parseSpeedMap(o: JSONObject): SpeedMap {
            val runsObj = o.optJSONObject("runs") ?: JSONObject()
            val runs = runsObj.keys().asSequence().associateWith { k ->
                val arr = runsObj.getJSONArray(k)
                (0 until arr.length()).map { i -> if (arr.isNull(i)) null else arr.getJSONObject(i).let(::run) }
            }
            return SpeedMap(
                initial = o.optString("initial"), bestKey = o.optString("bestKey"), source = o.optString("source", "lap"), spacing = o.optDouble("spacing", 0.0),
                corners = o.optJSONArray("corners").objects().map { c ->
                    val out = c.optJSONArray("out")
                    Corner(
                        c.getInt("n"), c.optString("dir") == "left", c.optInt("angle"), c.getDouble("from"), c.getDouble("turnIn"), c.getDouble("apex"),
                        c.getDouble("turnOut"), c.getDouble("to"), c.getDouble("lat"), c.getDouble("lon"), out?.optDouble(0, 0.0) ?: 0.0, out?.optDouble(1, 0.0) ?: 0.0,
                        c.longOrNull("grade")?.toInt(),
                    )
                },
                runs = runs,
                lines = o.optJSONArray("lines").objects().map { l ->
                    ReplayLine(
                        key = l.getString("key"), num = l.optInt("num"), label = l.optString("label"), time = l.dblOrNull("time"), startT = l.dblOrNull("startT"),
                        t = l.doubles("t"), d = l.doubles("d"), lat = l.doubles("lat"), lon = l.doubles("lon"), v = l.doubles("v"),
                        a = l.doublesOrNull("a"), roll = l.doublesOrNull("roll"), altM = l.doublesOrNull("altFt")?.let { a -> DoubleArray(a.size) { a[it] * 0.3048 } },
                    )
                },
            )
        }

        private fun run(o: JSONObject) = CornerRun(
            o.getDouble("from"), o.getDouble("to"), o.getDouble("turnIn"), o.getDouble("turnOut"), o.getDouble("entry"), o.optDouble("entryAt", 0.0),
            o.optJSONObject("brake")?.let { Brake(it.getDouble("start"), it.getDouble("end"), it.getDouble("dist"), it.getDouble("time"), it.optDouble("peakG", 0.0)) },
            o.getDouble("min"), o.getDouble("minAt"), o.getDouble("exit"), o.getDouble("time"),
        )
    }
}

/* ---------------------------------------------------------------- org.json helpers */

internal fun JSONObject.strOrNull(k: String): String? = if (!has(k) || isNull(k)) null else optString(k)
internal fun JSONObject.dblOrNull(k: String): Double? = if (!has(k) || isNull(k)) null else optDouble(k).takeUnless { it.isNaN() }
internal fun JSONObject.longOrNull(k: String): Long? = if (!has(k) || isNull(k)) null else optDouble(k).takeUnless { it.isNaN() }?.toLong()
internal fun JSONObject.doubles(k: String): DoubleArray = doublesOrNull(k) ?: DoubleArray(0)
internal fun JSONObject.doublesOrNull(k: String): DoubleArray? {
    val a = optJSONArray(k) ?: return null
    return DoubleArray(a.length()) { a.optDouble(it, 0.0) }
}
internal fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }
internal fun JSONArray?.arrays(): List<JSONArray> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONArray(it) }
