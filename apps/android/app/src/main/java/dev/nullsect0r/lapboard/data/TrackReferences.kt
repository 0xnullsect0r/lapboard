package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.SessionAnalysis
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.recorder.LinePoint
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.TrackReference
import org.json.JSONObject
import java.io.File

/**
 * The best previous lap on a track for the recording screen (docs/spec/recording-screen.md):
 * from the phone's own sessions when it has a timed lap there (local sessions take priority),
 * else from the server's track line cached by the tracks sync. Sector history for the colours is
 * the server's (which has every uploaded session) plus local sessions the server hasn't got yet.
 */
object TrackReferences {
    /** At most this many local sessions are read (newest first): enough history, bounded start-up cost. */
    private const val MAX_LOCAL = 12

    fun cacheFile(dir: File, serverId: Long) = File(dir, "$serverId.json")

    /** Loads the reference for [track] (blocking: call off the main thread). Null = a new track. */
    fun load(track: TrackEntity, sessions: List<SessionEntity>, cacheDir: File): TrackReference? {
        val def = track.def() ?: return null
        val server = track.serverId?.let { id -> cacheFile(cacheDir, id).takeIf { it.isFile } }
            ?.let { runCatching { fromServerJson(JSONObject(it.readText()), def) }.getOrNull() }
        val mine = sessions.filter { s ->
            (s.trackId != null && s.trackId == track.serverId) || (s.trackName != null && s.trackName.equals(track.name, true))
        }.filter { it.csvName != null && (it.mode == RecordMode.CIRCUIT.name) }
            .sortedByDescending { it.startedAt }.take(MAX_LOCAL)
        val local = fromSessions(mine, def)
        val history = HashMap<Int, MutableList<Double>>()
        server?.sectorHistory?.forEach { (k, v) -> history.getOrPut(k) { mutableListOf() } += v }
        val localHistory = if (server == null) local?.sectorHistory else local?.notOnServer
        localHistory?.forEach { (k, v) -> history.getOrPut(k) { mutableListOf() } += v }
        val best = local?.ref ?: server ?: return null
        return best.copy(sectorHistory = history)
    }

    private class Local(val ref: TrackReference?, val sectorHistory: Map<Int, List<Double>>, val notOnServer: Map<Int, List<Double>>)

    /** The fastest timed lap across [sessions] (timed with [def]), and every complete sector time. */
    private fun fromSessions(sessions: List<SessionEntity>, def: TrackDefinition): Local? {
        var best: Triple<List<Fix>, SessionAnalysis, Int>? = null
        var bestS = Double.MAX_VALUE
        val hist = HashMap<Int, MutableList<Double>>()
        val fresh = HashMap<Int, MutableList<Double>>()
        for (s in sessions) {
            val d = runCatching { SessionData.load(File(s.dir, s.csvName!!), def, RecordMode.CIRCUIT) }.getOrNull() ?: continue
            val a = d.analysis ?: continue
            for (sec in a.sectors) if (sec.complete && sec.lap >= 1) {
                hist.getOrPut(sec.sector) { mutableListOf() } += sec.timeS
                if (s.serverStatus == null) fresh.getOrPut(sec.sector) { mutableListOf() } += sec.timeS
            }
            for (l in a.laps) {
                val t = l.timeS ?: continue
                if (l.num >= 1 && t < bestS) { bestS = t; best = Triple(d.fixes, a, l.num) }
            }
        }
        if (hist.isEmpty() && best == null) return null
        val ref = best?.let { (fixes, a, lap) -> lapReference(fixes, a, lap, def.sectorCount) }
        return Local(ref, hist, fresh)
    }

    /** Line + profile of one analysed lap. Analysis times count from the first fix; fix tNanos are CSV time. */
    internal fun lapReference(fixes: List<Fix>, a: SessionAnalysis, lapNum: Int, sectorCount: Int): TrackReference? {
        val lap = a.laps.firstOrNull { it.num == lapNum } ?: return null
        val time = lap.timeS ?: return null
        val t0 = fixes.minOf { it.tNanos }
        val start = t0 + (lap.startS * 1e9).toLong()
        val end = start + (time * 1e9).toLong()
        val secs = a.sectors.filter { it.lap == lapNum }.sortedBy { it.startS }
        val inLap = fixes.filter { it.tNanos in start..end }
        if (inLap.size < 2) return null
        fun sectorAt(tn: Long): Int {
            val s = (tn - t0) / 1e9
            return secs.lastOrNull { it.startS <= s }?.sector ?: 1
        }
        val line = decimate(inLap).map { LinePoint(it.lat, it.lon, sectorAt(it.tNanos)) }
        // split times only when every sector of the lap is there and complete
        val splits = if (secs.size == sectorCount && secs.all { it.complete }) secs.drop(1).map { t0 + (it.startS * 1e9).toLong() } else emptyList()
        val profile = Core.referenceFrom(fixes, start, end, splits)
        return TrackReference(line, profile, emptyMap(), "phone", time)
    }

    /** Drops fixes closer than 5 m to the previous kept one (always keeping the last). */
    internal fun decimate(fixes: List<Fix>): List<Fix> {
        val out = ArrayList<Fix>()
        for (f in fixes) {
            val p = out.lastOrNull()
            if (p == null || Geo.distanceM(p.lat, p.lon, f.lat, f.lon) >= 5.0) out += f
        }
        if (fixes.isNotEmpty() && out.last() !== fixes.last()) out += fixes.last()
        return out
    }

    /** The server's `GET /api/device/tracks/:id/line` (docs/spec/server-api.md); null without a line. */
    fun fromServerJson(o: JSONObject, def: TrackDefinition?): TrackReference? {
        val pts = o.optJSONArray("points") ?: return null
        val n = pts.length()
        if (n < 2) return null
        val ts = o.optJSONArray("t")
        val lat = DoubleArray(n); val lon = DoubleArray(n); val sec = IntArray(n)
        for (i in 0 until n) {
            val p = pts.getJSONArray(i)
            lat[i] = p.getDouble(0); lon[i] = p.getDouble(1); sec[i] = p.optInt(2, 1)
        }
        val line = List(n) { LinePoint(lat[it], lon[it], sec[it]) }
        val profile = if (ts != null && ts.length() == n) {
            Core.referenceFromLine(lat, lon, DoubleArray(n) { ts.getDouble(it) }, sec, def?.sectorCount ?: (sec.maxOrNull() ?: 1))
        } else null
        val hist = HashMap<Int, List<Double>>()
        o.optJSONObject("sectorHistory")?.let { h ->
            for (k in h.keys()) {
                val a = h.optJSONArray(k) ?: continue
                k.toIntOrNull()?.let { s -> hist[s] = List(a.length()) { a.getDouble(it) } }
            }
        }
        val lapS = if (o.isNull("lapTimeS")) null else o.optDouble("lapTimeS").takeUnless { it.isNaN() }
        return TrackReference(line, profile, hist, "server", lapS ?: profile?.lapTimeS)
    }
}
