package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

/** Track definitions in the server's JSON shape (docs/spec/server-api.md). */
object TrackJson {
    fun point(o: JSONObject?): TimingPoint? {
        if (o == null) return null
        return TimingPoint(
            lat = o.getDouble("lat"),
            lon = o.getDouble("lon"),
            radiusM = o.optDouble("radius", 20.0).takeUnless { it.isNaN() } ?: 20.0,
            headingDeg = if (o.isNull("heading") || !o.has("heading")) null else o.getDouble("heading"),
        )
    }

    fun point(p: TimingPoint): JSONObject = JSONObject()
        .put("lat", p.lat)
        .put("lon", p.lon)
        .put("radius", p.radiusM.roundToInt())
        .put("heading", p.headingDeg?.let { ((it.roundToInt() % 360) + 360) % 360 } ?: JSONObject.NULL)

    fun parse(json: String?): TrackDefinition? {
        if (json.isNullOrBlank() || json == "null") return null
        return runCatching { parse(JSONObject(json)) }.getOrNull()
    }

    fun parse(o: JSONObject): TrackDefinition? {
        val finish = point(o.optJSONObject("finish")) ?: return null
        val splits = o.optJSONArray("splits")?.let { a -> (0 until a.length()).mapNotNull { point(a.optJSONObject(it)) } } ?: emptyList()
        return TrackDefinition(
            mode = if (o.optString("mode") == "segment") TrackMode.SEGMENT else TrackMode.CIRCUIT,
            start = point(o.optJSONObject("start")),
            finish = finish,
            splits = splits,
            version = o.optInt("version", 1),
        )
    }

    fun toJson(d: TrackDefinition, updatedAt: Long = System.currentTimeMillis() / 1000): JSONObject = JSONObject()
        .put("mode", if (d.mode == TrackMode.SEGMENT) "segment" else "circuit")
        .put("start", d.start?.let { point(it) } ?: JSONObject.NULL)
        .put("finish", point(d.finish))
        .put("splits", JSONArray(d.splits.map { point(it) }))
        .put("version", d.version)
        .put("updatedAt", updatedAt)

    fun encode(d: TrackDefinition?): String? = d?.let { toJson(it).toString() }

    /** The server's validation rules, checked before saving so errors show inline. */
    fun validate(d: TrackDefinition, distance: (TimingPoint, TimingPoint) -> Double): String? {
        val pts: List<Pair<String, TimingPoint>> = buildList {
            if (d.mode == TrackMode.SEGMENT) {
                val st = d.start ?: return "Point to point needs a start point."
                add("Start" to st)
            }
            add((if (d.mode == TrackMode.SEGMENT) "Finish" else "Start/finish") to d.finish)
            d.splits.forEachIndexed { i, p -> add("Split ${i + 1}" to p) }
        }
        if (d.splits.size > 30) return "At most 30 splits."
        for ((name, p) in pts) {
            if (p.lat !in -90.0..90.0 || p.lon !in -180.0..180.0) return "$name is off the map."
            if (p.radiusM !in 5.0..200.0) return "$name: radius must be 5 to 200 m."
        }
        for (i in pts.indices) for (j in i + 1 until pts.size) {
            if (distance(pts[i].second, pts[j].second) < 10.0) return "${pts[i].first} and ${pts[j].first} are less than 10 m apart."
        }
        return null
    }
}
