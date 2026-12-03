package dev.nullsect0r.lapboard.data

/** What the video overlay shows at one moment (CSV time = video time). */
data class OverlayFrame(
    val speedMps: Double?,
    val lap: Int?,
    val lapElapsedS: Double?,
    val deltaS: Double?,
    val lat: Double?,
    val lon: Double?,
)

/** Precomputed lookups so the overlay can update every frame without allocating. */
class OverlayModel(private val data: SessionData) {
    private val cum = DoubleArray(data.fixes.size).also { c ->
        for (i in 1 until c.size) {
            val a = data.fixes[i - 1]
            val b = data.fixes[i]
            c[i] = c[i - 1] + Geo.distanceM(a.lat, a.lon, b.lat, b.lon)
        }
    }
    val best: LapTrace? = data.bestLap?.let { data.trace(it) }

    fun at(s: Double): OverlayFrame {
        if (data.fixes.isEmpty()) return OverlayFrame(null, null, null, null, null, null)
        val i = data.indexAt(s)
        val j = (i + 1).coerceAtMost(data.fixes.lastIndex)
        val t0 = data.t[i]
        val t1 = data.t[j]
        val f = if (t1 > t0) ((s - t0) / (t1 - t0)).coerceIn(0.0, 1.0) else 0.0
        val a = data.fixes[i]
        val b = data.fixes[j]
        val lap = data.lapAt(s)
        val timed = lap != null && lap.num > 0
        val elapsed = if (timed) s - lap!!.startS else null
        val delta = if (timed && best != null && elapsed != null) {
            val dist = cum[i] + (cum[j] - cum[i]) * f - cum[data.indexAt(lap!!.startS)]
            if (dist in 0.0..best.length) elapsed - best.timeAt(dist) else null
        } else null
        return OverlayFrame(
            speedMps = a.speedMps + (b.speedMps - a.speedMps) * f,
            lap = lap?.num,
            lapElapsedS = elapsed,
            deltaS = delta,
            lat = a.lat + (b.lat - a.lat) * f,
            lon = a.lon + (b.lon - a.lon) * f,
        )
    }
}
