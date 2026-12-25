package dev.nullsect0r.lapboard.car

import android.content.Intent
import androidx.car.app.CarContext
import androidx.car.app.Screen
import dev.nullsect0r.blindspot.car.auto.CarIntents
import dev.nullsect0r.lapboard.core.Place
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.util.Locale

/**
 * Android Auto's navigate intent (NF-6: "Hey Google, navigate to … with Lapboard", or another app's
 * destination), answered on the car: a place with coordinates goes straight to its route
 * (CarRouteScreen: options, map, Start); a spoken name goes to search results first
 * (CarSearchScreen). Play's Android Auto review (2026-12-22) asked for exactly this: results, a route
 * and guidance for "navigate to X" on the car.
 */
object CarDestination {
    /** A note for the idle card (test-drive mode on). */
    data class Note(val title: String, val text: String)

    private val _note = MutableStateFlow<Note?>(null)
    val note: StateFlow<Note?> = _note

    /** Where the car is (the car model keeps it), so a spoken place is searched nearby and routes start here. */
    @Volatile var near: Pair<Double, Double>? = null

    fun clear() { _note.value = null }
    fun say(n: Note) { _note.value = n }

    /** What a navigate intent asks for: a place, a search, or nothing (not a navigate intent). */
    sealed interface Ask
    data class Go(val place: Place) : Ask
    data class Find(val query: String) : Ask

    fun ask(intent: Intent?): Ask? {
        if (intent?.action != CarContext.ACTION_NAVIGATE) return null
        return when (val t = CarIntents.parse(intent.dataString) ?: return null) {
            is CarIntents.At -> Go(Place(t.label ?: coords(t.pos.lat, t.pos.lon), "", t.pos.lat, t.pos.lon))
            is CarIntents.Find -> Find(t.query)
        }
    }

    /** The car screen that answers [intent], or null. */
    fun screenFor(car: CarContext, intent: Intent?): Screen? = when (val a = ask(intent)) {
        is Go -> CarRouteScreen(car, a.place)
        is Find -> CarSearchScreen(car, a.query)
        null -> null
    }

    private fun coords(lat: Double, lon: Double) = "%.5f, %.5f".format(Locale.ROOT, lat, lon)
}
