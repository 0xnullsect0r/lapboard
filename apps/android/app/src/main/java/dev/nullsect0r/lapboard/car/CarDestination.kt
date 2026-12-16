package dev.nullsect0r.lapboard.car

import android.content.Context
import android.content.Intent
import androidx.car.app.CarContext
import dev.nullsect0r.blindspot.car.auto.CarIntents
import dev.nullsect0r.lapboard.Prefs
import dev.nullsect0r.lapboard.core.Place
import dev.nullsect0r.lapboard.nav.NavEngine
import dev.nullsect0r.lapboard.nav.TripPlans
import dev.nullsect0r.lapboard.ui.setup.HomeMode
import dev.nullsect0r.lapboard.ui.setup.RecordTabMemory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import java.util.Locale

/**
 * Android Auto's navigate intent (NF-6: "Hey Google, navigate to … with Lapboard", or another app's
 * destination). The car is view-only (decision 2), so it never starts a trip: the destination goes into
 * the phone's Navigate plan (the Record tab switches to Navigate with it filled in) and the car says to
 * tap Go on the phone.
 */
object CarDestination {
    /** What the car says about it: null, "Finding …", the destination set, or why not. */
    data class Note(val title: String, val text: String)

    private val _note = MutableStateFlow<Note?>(null)
    val note: StateFlow<Note?> = _note

    /** Where the car is (the car model keeps it), so a spoken place is searched nearby. */
    @Volatile var near: Pair<Double, Double>? = null

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    fun clear() { _note.value = null }

    fun handle(ctx: Context, intent: Intent?) {
        if (intent?.action != CarContext.ACTION_NAVIGATE) return
        val target = CarIntents.parse(intent.dataString) ?: return
        when (target) {
            is CarIntents.At -> set(Place(target.label ?: coords(target.pos.lat, target.pos.lon), "", target.pos.lat, target.pos.lon))
            is CarIntents.Find -> {
                _note.value = Note("Finding ${target.query}…", "Lapboard is searching for it.")
                scope.launch {
                    val found = runCatching { NavEngine.searchPlaces(Prefs(ctx), target.query, near) }.getOrNull()?.firstOrNull()
                    if (found != null) set(found)
                    else _note.value = Note("Nothing found for ${target.query}", "Search on the phone's Record tab (Navigate).")
                }
            }
        }
    }

    /** Fill in the phone's plan; the phone plans the route itself as soon as it has a destination. */
    private fun set(p: Place) {
        val plan = TripPlans.current
        plan.dest = p
        plan.query = ""; plan.results = emptyList(); plan.searched = false; plan.pickingStart = false
        plan.planned = null; plan.routeError = null; plan.routeTry++
        RecordTabMemory.home = HomeMode.NAVIGATE
        RecordTabMemory.carRequests.value++
        _note.value = Note(p.name, "Destination set on the phone. Tap Go there to record and navigate.")
    }

    private fun coords(lat: Double, lon: Double) = "%.5f, %.5f".format(Locale.ROOT, lat, lon)
}
