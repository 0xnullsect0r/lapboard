package dev.nullsect0r.lapboard.ui.record

import dev.nullsect0r.lapboard.core.Route
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import dev.nullsect0r.lapboard.recorder.LinePoint

/** A timing point placed on the route: metres along it, and whether it's the start/finish line. */
internal data class RouteTick(val sM: Double, val finish: Boolean)

/**
 * The track's timing points on its planned route (docs/spec/navigation.md): where each sector
 * starts, for the sector colours on the nav and overview views. Pure.
 */
internal class RouteSectors(val route: Route, def: TrackDefinition?) {
    /** Start of each sector, metres along the route; [starts][k] is sector k+1. Empty without a definition. */
    val starts: List<Double>
    val ticks: List<RouteTick>
    /** Where a lap (or run) starts on the route. */
    val lapStartM: Double
    private val loop: Boolean = def?.mode != TrackMode.SEGMENT && route.closed

    init {
        if (def == null) {
            starts = emptyList(); ticks = emptyList(); lapStartM = 0.0
        } else {
            fun on(p: dev.nullsect0r.lapboard.core.TimingPoint) = route.locate(p.lat, p.lon).takeIf { it.second <= MAX_OFF_M }?.first
            val finish = on(def.finish)
            val start = if (def.mode == TrackMode.SEGMENT) def.start?.let { on(it) } else finish
            val origin = start ?: 0.0
            val l = route.lengthM
            fun rel(s: Double) = if (loop) ((s - origin) % l + l) % l else s - origin
            val splits = def.splits.mapNotNull { on(it) }.sortedBy { rel(it) }
            lapStartM = origin
            starts = listOf(origin) + splits
            ticks = buildList {
                if (finish != null) add(RouteTick(finish, true))
                if (def.mode == TrackMode.SEGMENT) def.start?.let { on(it) }?.let { add(RouteTick(it, true)) }
                splits.forEach { add(RouteTick(it, false)) }
            }
        }
    }

    /** Distance from the lap start to [s] (wrapping on a loop). */
    fun fromLapStart(s: Double): Double {
        val l = route.lengthM
        return if (loop) ((s - lapStartM) % l + l) % l else s - lapStartM
    }

    /** The sector (1-based) at [s]; 1 before the start of a point-to-point route. */
    fun sectorAt(s: Double): Int {
        if (starts.isEmpty()) return 1
        val r = fromLapStart(s)
        if (r < 0) return 1
        var k = 1
        for (i in 1 until starts.size) if (fromLapStart(starts[i]) <= r) k = i + 1
        return k
    }

    /** The route as a sector-split line, for the overview (the map view's drawing). */
    fun line(): List<LinePoint> = List(route.size) { i -> LinePoint(route.lat[i], route.lon[i], sectorAt(route.cumM[i])) }

    companion object {
        /** A timing point further than this from the route isn't on it (another road, a bad point). */
        const val MAX_OFF_M = 80.0

        /** A best-lap line as a bare route (no corners, names or side roads), for the nav view without a planned route. */
        fun lineRoute(line: List<LinePoint>?): Route? {
            if (line == null || line.size < 2) return null
            return runCatching {
                Route(DoubleArray(line.size) { line[it].lat }, DoubleArray(line.size) { line[it].lon }, emptyList(), emptyList(), emptyList(), "lap", 0L)
            }.getOrNull()
        }
    }
}
