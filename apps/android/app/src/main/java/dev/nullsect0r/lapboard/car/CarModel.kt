package dev.nullsect0r.lapboard.car

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import dev.nullsect0r.blindspot.nav.LocationSource
import dev.nullsect0r.lapboard.Prefs
import dev.nullsect0r.lapboard.nav.MapCar
import dev.nullsect0r.lapboard.nav.TripNavigator
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.Recorder
import dev.nullsect0r.lapboard.recorder.RecordingPhase
import dev.nullsect0r.lapboard.recorder.RecordingState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch

/** What the car screen is showing. */
enum class CarView { IDLE, TRACK, NAVIGATE, OTHER }

/** The template's words; a change here (and only here) asks the car for a new template. */
data class CarContent(val view: CarView, val title: String, val text: String? = null)

/**
 * Everything the car screen shows, from the phone's state. It only reads: the recorder through
 * [Recorder.current] (never creating it), the Navigate trip through [TripNavigator.state], and while
 * nothing is recording a location listener of its own for the map (separate from the recorder's).
 */
class CarModel(private val ctx: Context) {
    private val prefs = Prefs(ctx)
    private val _content = MutableStateFlow(CarContent(CarView.IDLE, "Not recording", "Start a recording on the phone."))
    val content: StateFlow<CarContent> = _content
    private val _scene = MutableStateFlow(CarScene())
    val scene: StateFlow<CarScene> = _scene
    private val idleFix = MutableStateFlow<MapCar?>(null)
    private val zoomSteps = MutableStateFlow(0)
    private val recenters = MutableStateFlow(0)
    private val overview = MutableStateFlow(true)
    private var location: LocationSource? = null

    /** The Track view can switch between the whole track and following the car. */
    var canOverview = false; private set

    @OptIn(ExperimentalCoroutinesApi::class)
    fun start(scope: CoroutineScope) {
        overview.value = !prefs.aaTrackFollow
        val rec = Recorder.current.flatMapLatest { it?.state ?: flowOf(RecordingState()) }
        scope.launch {
            combine(rec, TripNavigator.state, idleFix, combine(zoomSteps, recenters, overview) { z, r, o -> Triple(z, r, o) }) { st, trip, idle, ui ->
                Inputs(st, trip, idle, ui.first, ui.second, ui.third)
            }.collect { update(it) }
        }
    }

    private data class Inputs(
        val st: RecordingState, val trip: TripNavigator.State, val idle: MapCar?,
        val zoom: Int, val recenter: Int, val overview: Boolean,
    )

    private fun recording(st: RecordingState) = st.phase == RecordingPhase.STARTING || st.phase == RecordingPhase.RECORDING

    private fun update(i: Inputs) {
        val st = i.st
        val live = recording(st)
        // a location of our own only while the recorder isn't giving fixes
        if (live) stopLocation() else startLocation()
        val fix = st.gps.lastFix?.takeIf { live }
        val car = fix?.let { MapCar(it.lat, it.lon, it.headingDeg, it.speedMps) } ?: i.idle
        val mode = st.config?.mode
        canOverview = false
        _content.value = when {
            !live -> CarContent(CarView.IDLE, "Not recording", "Start a recording on the phone.")
            else -> CarContent(CarView.OTHER, "Recording", modeName(mode))
        }
        _scene.value = CarScene(car = car, follow = true, zoomSteps = i.zoom, recenter = i.recenter)
    }

    private fun modeName(m: RecordMode?) = when (m) {
        RecordMode.CIRCUIT -> "Circuit"
        RecordMode.SEGMENT -> "Point to point"
        RecordMode.DRAG -> "Drag"
        RecordMode.TRAIL -> "Trail"
        RecordMode.RAW, null -> "Raw"
    }

    fun zoom(by: Int) { zoomSteps.value = (zoomSteps.value + by).coerceIn(-6, 6) }

    /** Recenter: follow the car again (Track view: toggles the whole track / following). */
    fun recenter() {
        if (canOverview) overview.value = !overview.value
        zoomSteps.value = 0
        recenters.value++
    }

    private fun startLocation() {
        if (location != null) return
        if (ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return
        location = LocationSource(ctx).also { src ->
            src.lastKnown()?.let { idleFix.value = MapCar(it.pos.lat, it.pos.lon, it.bearingDeg, it.speedMps ?: 0.0) }
            src.start({ f -> idleFix.value = MapCar(f.pos.lat, f.pos.lon, f.bearingDeg, f.speedMps ?: 0.0) })
        }
    }

    private fun stopLocation() { location?.stop(); location = null }

    fun stop() = stopLocation()
}
