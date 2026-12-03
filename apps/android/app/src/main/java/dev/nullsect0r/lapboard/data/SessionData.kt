package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.SessionAnalysis
import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import java.io.File
import java.io.Reader

data class SectorView(val sector: Int, val timeS: Double, val complete: Boolean, val tone: Tone)

/** One lap for the review screens. Times are CSV seconds (0 = first video frame). */
data class LapView(
    val num: Int,
    val startS: Double,
    val endS: Double?,
    val timeS: Double?,
    val tone: Tone,
    val isBest: Boolean,
    val sectors: List<SectorView>,
)

/** A lap's samples against distance from its start, for the map, graphs and delta. */
class LapTrace(val distM: DoubleArray, val timeS: DoubleArray, val speedMps: DoubleArray, val lat: DoubleArray, val lon: DoubleArray) {
    val size get() = distM.size
    val length get() = distM.lastOrNull() ?: 0.0

    /** Lap time at a distance (linear). */
    fun timeAt(d: Double): Double = interp(distM, timeS, d)
    fun speedAt(d: Double): Double = interp(distM, speedMps, d)

    companion object {
        fun interp(xs: DoubleArray, ys: DoubleArray, x: Double): Double {
            if (xs.isEmpty()) return Double.NaN
            if (x <= xs[0]) return ys[0]
            if (x >= xs.last()) return ys.last()
            var lo = 0
            var hi = xs.size - 1
            while (hi - lo > 1) {
                val mid = (lo + hi) ushr 1
                if (xs[mid] <= x) lo = mid else hi = mid
            }
            val span = xs[hi] - xs[lo]
            return if (span <= 0) ys[lo] else ys[lo] + (ys[hi] - ys[lo]) * (x - xs[lo]) / span
        }
    }
}

/** Everything Session review needs, from a session's CSV and a track definition. */
class SessionData(
    val fixes: List<Fix>,
    val definition: TrackDefinition?,
    val analysis: SessionAnalysis?,
    val laps: List<LapView>,
    /** Why analysis failed, if it did (shown, never hidden). */
    val error: String?,
) {
    /** Seconds (CSV time) of each fix. */
    val t: DoubleArray = DoubleArray(fixes.size) { fixes[it].tNanos / 1e9 }
    val timedLaps get() = laps.filter { it.timeS != null }
    val bestLap get() = laps.filter { it.timeS != null }.minByOrNull { it.timeS!! }

    /** Sum of the best complete time in each sector (needs every sector at least once). */
    val theoreticalS: Double? get() {
        val n = definition?.sectorCount ?: return null
        val best = (1..n).map { s -> laps.flatMap { it.sectors }.filter { it.sector == s && it.complete }.minOfOrNull { it.timeS } }
        return if (best.any { it == null }) null else best.sumOf { it!! }
    }

    val topSpeedMps: Double get() = analysis?.vmaxMps ?: fixes.maxOfOrNull { it.speedMps } ?: 0.0
    val distanceM: Double get() = analysis?.distanceM ?: 0.0

    fun trace(lap: LapView?): LapTrace = trace(lap?.startS ?: t.firstOrNull() ?: 0.0, lap?.endS ?: t.lastOrNull() ?: 0.0)

    fun trace(fromS: Double, toS: Double): LapTrace {
        val idx = t.indices.filter { t[it] in fromS..toS }
        val d = DoubleArray(idx.size)
        for (k in 1 until idx.size) {
            val a = fixes[idx[k - 1]]
            val b = fixes[idx[k]]
            d[k] = d[k - 1] + Geo.distanceM(a.lat, a.lon, b.lat, b.lon)
        }
        return LapTrace(
            d,
            DoubleArray(idx.size) { t[idx[it]] - fromS },
            DoubleArray(idx.size) { fixes[idx[it]].speedMps },
            DoubleArray(idx.size) { fixes[idx[it]].lat },
            DoubleArray(idx.size) { fixes[idx[it]].lon },
        )
    }

    /** Index of the fix at or just before CSV time [s]. */
    fun indexAt(s: Double): Int {
        if (t.isEmpty()) return -1
        var lo = 0
        var hi = t.size - 1
        if (s <= t[0]) return 0
        if (s >= t[hi]) return hi
        while (hi - lo > 1) {
            val mid = (lo + hi) ushr 1
            if (t[mid] <= s) lo = mid else hi = mid
        }
        return lo
    }

    fun lapAt(s: Double): LapView? = laps.lastOrNull { s >= it.startS && (it.endS == null || s < it.endS) }

    companion object {
        private val POINT = Regex("""#\s*(End Point|Start Point|Split Point (\d+)):\s*([-\d.]+),\s*([-\d.]+)(?:\s*@\s*([-\d.]+)\s*deg)?""")

        /** TrackAddict's timing points from a CSV header (radius 20 m: the header has none). */
        fun headerDefinition(r: Reader): TrackDefinition? {
            var start: TimingPoint? = null
            var finish: TimingPoint? = null
            val splits = sortedMapOf<Int, TimingPoint>()
            r.buffered().useLines { lines ->
                for (line in lines) {
                    if (!line.startsWith("#")) break
                    val m = POINT.find(line) ?: continue
                    val heading = m.groupValues[5].toDoubleOrNull()?.takeIf { it >= 0 }
                    val p = TimingPoint(m.groupValues[3].toDouble(), m.groupValues[4].toDouble(), 20.0, heading)
                    when (m.groupValues[1]) {
                        "End Point" -> finish = p
                        "Start Point" -> start = p
                        else -> splits[m.groupValues[2].toInt()] = p
                    }
                }
            }
            val f = finish ?: return null
            return TrackDefinition(if (start != null) TrackMode.SEGMENT else TrackMode.CIRCUIT, start, f, splits.values.toList())
        }

        fun load(csv: File, definition: TrackDefinition?): SessionData {
            val def = definition ?: runCatching { csv.reader().use { headerDefinition(it) } }.getOrNull()
            val fixes = try {
                csv.reader().use { Core.readFixes(it) }
            } catch (e: Throwable) {
                return SessionData(emptyList(), def, null, emptyList(), "Couldn't read the CSV: ${e.message ?: e.javaClass.simpleName}")
            }
            return fromFixes(fixes, def)
        }

        fun fromFixes(fixes: List<Fix>, def: TrackDefinition?): SessionData {
            if (fixes.size < 2) return SessionData(fixes, def, null, emptyList(), if (fixes.isEmpty()) "No GPS fixes in this recording." else null)
            val analysis = try {
                Core.analyze(fixes, def)
            } catch (e: Throwable) {
                return SessionData(fixes, def, null, emptyList(), "Lap timing isn't available: ${e.message ?: e.javaClass.simpleName}")
            }
            return SessionData(fixes, def, analysis, lapViews(analysis, fixes.minOf { it.tNanos } / 1e9), null)
        }

        /** Analysis times count from the first fix; shift them to CSV time and colour them. */
        fun lapViews(a: SessionAnalysis, t0: Double): List<LapView> {
            val timed = a.laps.mapNotNull { it.timeS }
            val bestLap = timed.minOrNull()
            val medianLap = SectorColors.median(timed)
            val bySector = a.sectors.filter { it.complete }.groupBy { it.sector }
            val bestSector = bySector.mapValues { (_, v) -> v.minOf { it.timeS } }
            val medianSector = bySector.mapValues { (_, v) -> SectorColors.median(v.map { it.timeS }) }
            return a.laps.map { l ->
                LapView(
                    num = l.num,
                    startS = t0 + l.startS,
                    endS = l.endS?.let { t0 + it },
                    timeS = l.timeS,
                    tone = if (l.timeS == null) Tone.MUTED else SectorColors.tone(l.timeS, bestLap, medianLap),
                    isBest = l.timeS != null && l.timeS == bestLap,
                    sectors = a.sectors.filter { it.lap == l.num }.map { s ->
                        SectorView(s.sector, s.timeS, s.complete, SectorColors.tone(s.timeS, bestSector[s.sector], medianSector[s.sector], s.complete))
                    },
                )
            }
        }
    }
}
