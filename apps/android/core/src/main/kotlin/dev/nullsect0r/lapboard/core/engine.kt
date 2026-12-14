package dev.nullsect0r.lapboard.core

import dev.nullsect0r.blindspot.core.avoid.Route
import dev.nullsect0r.blindspot.core.avoid.Step
import dev.nullsect0r.blindspot.core.avoid.Voice
import dev.nullsect0r.blindspot.core.geo.Geo
import dev.nullsect0r.blindspot.core.geo.LatLon
import dev.nullsect0r.blindspot.core.nav.NavProgress

// Navigate on Blindspot's engine (PLAN-ANDROID-AUTO.md part 1). Routes come from Blindspot's planner
// (on-device Valhalla, camera avoidance) or, where no region pack covers the trip, from the online OSRM
// fallback; guidance always runs on Blindspot's Navigator. Lapboard's screens keep drawing TripRoute /
// TripStep / TripProgress, so this file only translates between the two. Both speak OSRM's maneuver
// vocabulary (type + modifier), so a step maps one to one.

object EngineRoutes {
    /** Blindspot's route as the line and maneuvers Lapboard's screens draw. */
    fun toTrip(r: Route): TripRoute {
        val lat = DoubleArray(r.points.size) { r.points[it].lat }
        val lon = DoubleArray(r.points.size) { r.points[it].lon }
        val bare = TripRoute(lat, lon, emptyList(), r.distanceM, r.durationS)
        val steps = r.steps.map { s ->
            val i = s.shapeIndex.coerceIn(0, (lat.size - 1).coerceAtLeast(0))
            TripStep(
                type = s.type, modifier = s.modifier.orEmpty(), name = s.name.orEmpty(),
                startM = if (lat.isEmpty()) 0.0 else bare.cumM[i], lengthM = s.distanceM, durationS = s.durationS,
                lat = lat.getOrElse(i) { 0.0 }, lon = lon.getOrElse(i) { 0.0 }, exit = s.exit, ref = s.ref.orEmpty(),
            )
        }
        return TripRoute(lat, lon, steps, r.distanceM, r.durationS)
    }

    /**
     * An online (OSRM) trip as a route Blindspot's Navigator can follow. Public OSRM servers send no voice
     * prompts, so each step gets Lapboard's own ([TripPhrases]): early (≤ 400 m out, when the step is long
     * enough), close (100 m) and at the turn (20 m). The arrival's "now" is said by the trip itself.
     */
    fun toEngine(t: TripRoute, metric: Boolean): Route {
        val pts = List(t.size) { LatLon(t.lat[it], t.lon[it]) }
        val steps = t.steps.mapIndexed { i, s ->
            val next = t.steps.getOrNull(i + 1)
            val len = next?.let { it.startM - s.startM } ?: s.lengthM
            Step(
                instruction = TripPhrases.action(s) + TripPhrases.onto(s).takeIf { it.isNotEmpty() }?.let { " onto $it" }.orEmpty(),
                type = s.type, modifier = s.modifier.ifBlank { null }, name = s.name.ifBlank { null }, ref = s.ref.ifBlank { null },
                distanceM = s.lengthM, durationS = s.durationS, shapeIndex = shapeIndexAt(t, s.startM), exit = s.exit,
                voice = next?.let { prompts(it, len, metric) } ?: emptyList(),
            )
        }
        return Route(pts, t.durationS, t.distanceM, steps)
    }

    /** Spoken prompts for the maneuver [m] that ends a step [lenM] long. */
    fun prompts(m: TripStep, lenM: Double, metric: Boolean): List<Voice> {
        val out = ArrayList<Voice>()
        if (lenM > 250) {
            val early = minOf(400.0, lenM - 50)
            out += Voice(early, TripPhrases.spoken(m, early, metric))
        }
        if (lenM > 140) out += Voice(100.0, TripPhrases.spoken(m, 100.0, metric))
        if (m.type != "arrive") out += Voice(20.0, TripPhrases.spoken(m, 20.0, metric))
        return out
    }

    private fun shapeIndexAt(t: TripRoute, m: Double): Int {
        if (t.size == 0) return 0
        var lo = 0; var hi = t.size - 1
        while (lo < hi) { val mid = (lo + hi) / 2; if (t.cumM[mid] + 0.5 < m) lo = mid + 1 else hi = mid }
        return lo
    }

    /**
     * Blindspot's progress in Lapboard's terms. The Navigator reports the step being driven, whose end is the
     * next maneuver; Lapboard's [TripProgress.stepIndex] points at that maneuver.
     */
    fun progress(p: NavProgress, t: TripRoute, fix: LatLon): TripProgress {
        val last = t.steps.lastIndex
        return TripProgress(
            sM = p.alongM.coerceIn(0.0, t.lengthM.coerceAtLeast(0.0)),
            offRouteM = Geo.distance(fix, p.snapped),
            offRoute = p.offRoute,
            stepIndex = if (last < 0) -1 else (p.stepIndex + 1).coerceAtMost(last),
            toStepM = p.toManeuverM,
            remainingM = p.remainingM,
            remainingS = p.remainingS,
            roadName = t.steps.getOrNull(p.stepIndex)?.let { it.name.ifBlank { it.ref } }.orEmpty(),
            arrived = p.arrived,
        )
    }

    /** Arrival radius for a trip with no route (straight-line guidance). */
    const val ARRIVE_M = 30.0
}
