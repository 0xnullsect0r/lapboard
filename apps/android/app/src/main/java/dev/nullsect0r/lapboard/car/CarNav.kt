package dev.nullsect0r.lapboard.car

import androidx.car.app.navigation.model.Destination
import androidx.car.app.navigation.model.MessageInfo
import androidx.car.app.navigation.model.NavigationTemplate
import androidx.car.app.navigation.model.RoutingInfo
import androidx.car.app.navigation.model.Trip
import dev.nullsect0r.blindspot.car.auto.CarNavInfo
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.nav.TripNavigator
import dev.nullsect0r.blindspot.core.avoid.Step as EngineStep

/**
 * Navigate's trip in the car's terms (PLAN-ANDROID-AUTO.md phase 5): the turn card with lanes and the
 * arrival estimate on the main screen, and the trip for NavigationManager (the car's own next-turn
 * displays). Built from [TripNavigator.State] only.
 */
object CarNav {
    /** What changes the car's card; a template is asked for only when this changes. */
    fun key(s: TripNavigator.State, metric: Boolean): String {
        val p = s.progress
        return listOf(
            s.phase, s.routing, s.rerouting, s.error != null, s.planned?.engine?.steps?.size, p?.stepIndex,
            p?.let { Fmt.distance(it.toStepM, units(metric)) }, p?.let { (it.remainingS / 60).toInt() }, p?.offRoute,
            s.beeline?.let { Fmt.distance(it.distanceM, units(metric)) + it.compass }, s.alert?.camera?.id,
        ).joinToString("|")
    }

    private fun units(metric: Boolean) = if (metric) Units.KMH else Units.MPH

    /** The maneuver at [i] (Lapboard's next-maneuver index) and the words for it. */
    private fun maneuver(steps: List<EngineStep>, i: Int): Pair<EngineStep, String?>? {
        val st = steps.getOrNull(i) ?: return null
        // Valhalla puts the banner for a maneuver on the step that leads to it
        return st to (steps.getOrNull(i - 1)?.banner ?: st.instruction.ifBlank { null })
    }

    fun navigationInfo(s: TripNavigator.State, metric: Boolean): NavigationTemplate.NavigationInfo {
        val dest = s.dest?.name ?: "your destination"
        val p = s.progress
        val pl = s.planned
        if (s.phase == TripNavigator.Phase.ARRIVED) return MessageInfo.Builder("Arrived").setText(dest).build()
        if (pl == null || p == null || p.stepIndex < 0) {
            val b = s.beeline
            val title = when {
                s.routing -> "Finding a route…"
                b != null -> "${Fmt.distance(b.distanceM, units(metric))} ${b.compass}"
                else -> "Navigating to $dest"
            }
            return MessageInfo.Builder(title).setText(if (b != null) "Straight line to $dest" else dest).build()
        }
        if (s.rerouting) return RoutingInfo.Builder().setLoading(true).build()
        val (st, words) = maneuver(pl.engine.steps, p.stepIndex) ?: return MessageInfo.Builder("Navigating to $dest").build()
        val b = RoutingInfo.Builder().setCurrentStep(CarNavInfo.step(st, words), CarNavInfo.distance(p.toStepM, metric))
        maneuver(pl.engine.steps, p.stepIndex + 1)?.takeIf { it.first.type != "arrive" || p.toStepM < 1500 }?.let { (n, w) ->
            b.setNextStep(CarNavInfo.step(n, w))
        }
        return b.build()
    }

    /** The coming maneuver in words ("Turn left onto Baker Street"), or null without a route. */
    fun nextTurn(s: TripNavigator.State): String? {
        val p = s.progress ?: return null
        val pl = s.planned ?: return null
        if (s.phase == TripNavigator.Phase.ARRIVED || p.stepIndex < 0) return null
        val (st, w) = maneuver(pl.engine.steps, p.stepIndex) ?: return null
        return w ?: st.instruction.ifBlank { null }
    }

    fun estimate(s: TripNavigator.State, metric: Boolean) = s.progress?.let { CarNavInfo.estimate(it.remainingM, it.remainingS, metric) }

    /** For NavigationManager.updateTrip: the next maneuver and the destination with their estimates. */
    fun trip(s: TripNavigator.State, metric: Boolean): Trip {
        val b = Trip.Builder().setLoading(s.routing)
        val p = s.progress; val pl = s.planned
        if (!s.routing && p != null && pl != null) {
            maneuver(pl.engine.steps, p.stepIndex)?.let { (st, w) ->
                val toStepS = if (p.remainingM > 1) p.toStepM / p.remainingM * p.remainingS else 0.0
                b.addStep(CarNavInfo.step(st, w), CarNavInfo.estimate(p.toStepM, toStepS, metric))
            }
            b.addDestination(Destination.Builder().setName(s.dest?.name ?: "Destination").build(), CarNavInfo.estimate(p.remainingM, p.remainingS, metric))
            p.roadName.takeIf { it.isNotBlank() }?.let { b.setCurrentRoad(it) }
        }
        return b.build()
    }

}
