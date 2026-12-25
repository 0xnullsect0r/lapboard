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
data class CarContent(val view: CarView, val title: String, val text: String? = null, val key: String = "", val track: TrackCard? = null)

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
    private val _corner = MutableStateFlow<CornerCall?>(null)
    /** The next corner on a track with a planned route (for the car's own next-turn displays). */
    val corner: StateFlow<CornerCall?> = _corner

    private fun trackOptions() = TrackOptions(prefs.aaSectorColours, prefs.aaCornerNumbers, prefs.aaDelta, prefs.aaLast, prefs.aaBest, prefs.aaSectors)

    /** Another navigation app took over the car's navigation (NF-5): no directions until the next trip. */
    private val yielded = MutableStateFlow<Long?>(null)
    val metric: Boolean get() = prefs.units == dev.nullsect0r.lapboard.data.Units.KMH
    @Volatile var speedMps = 0.0; private set

    /** The car asked Lapboard to stop navigating (another app started): hide this trip's directions. */
    fun yieldNavigation() { yielded.value = TripNavigator.state.value.let { it.dest?.hashCode()?.toLong() ?: 0L } }

    @OptIn(ExperimentalCoroutinesApi::class)
    fun start(scope: CoroutineScope) {
        overview.value = !prefs.aaTrackFollow
        val rec = Recorder.current.flatMapLatest { it?.state ?: flowOf(RecordingState()) }
        scope.launch {
            combine(rec, TripNavigator.state, idleFix, combine(zoomSteps, recenters, overview, prefs.changes()) { z, r, o, _ -> Triple(z, r, o) }, combine(yielded, CarDestination.note, CarDay.day, CarPreview.route) { y, n, d, pv -> Extra(y, n, d, pv) }) { st, trip, idle, ui, yn ->
                Inputs(st, trip, idle, ui.first, ui.second, ui.third, yn.yielded, yn.note, yn.day, yn.preview)
            }.collect { update(it) }
        }
    }

    private data class Inputs(
        val st: RecordingState, val trip: TripNavigator.State, val idle: MapCar?,
        val zoom: Int, val recenter: Int, val overview: Boolean, val yielded: Long?,
        val note: CarDestination.Note? = null,
        val day: Boolean = false,
        val preview: CarPreview.Route? = null,
    )
    private data class Extra(val yielded: Long?, val note: CarDestination.Note?, val day: Boolean, val preview: CarPreview.Route?)

    private fun recording(st: RecordingState) = st.phase == RecordingPhase.STARTING || st.phase == RecordingPhase.RECORDING

    private fun update(i: Inputs) {
        val st = i.st
        val live = recording(st)
        // a location of our own only while the recorder isn't giving fixes
        if (live) stopLocation() else startLocation()
        val fix = st.gps.lastFix?.takeIf { live }
        val car = fix?.let { MapCar(it.lat, it.lon, it.headingDeg, it.speedMps) } ?: i.idle
        speedMps = car?.speedMps ?: 0.0
        CarDestination.near = car?.let { it.lat to it.lon }
        if (live) CarDestination.clear()
        val mode = st.config?.mode
        canOverview = false
        val trip = i.trip
        val navOn = live && trip.active && prefs.aaNavigate && i.yielded != (trip.dest?.hashCode()?.toLong() ?: 0L)
        if (i.yielded != null && !trip.active) yielded.value = null
        if (!trip.active || !live) CarTripStart.forget()
        val trackOn = live && !navOn && CarTrack.applies(st)
        val opts = trackOptions()
        val card = if (trackOn) CarTrack.card(st, opts) else null
        _content.value = when {
            !live -> i.note?.let { CarContent(CarView.IDLE, it.title, it.text) } ?: CarContent(CarView.IDLE, "Not recording", "Start a recording on the phone.")
            navOn -> CarContent(CarView.NAVIGATE, trip.dest?.name ?: "Navigate", key = CarNav.key(trip, metric))
            card != null -> CarContent(CarView.TRACK, st.config?.track?.name ?: "Track", key = card.title + card.rows.joinToString("|") { it.text }, track = card)
            else -> CarContent(CarView.OTHER, "Recording", modeName(mode))
        }
        _corner.value = card?.corner
        _scene.value = when {
            navOn -> navScene(trip, car, i)
            trackOn -> {
                canOverview = true
                val pieces = CarTrack.pieces(st, opts)
                val marks = CarTrack.marks(st, opts)
                CarScene(car = car, follow = !i.overview, fit = CarTrack.fit(pieces, marks), track = pieces, marks = marks, zoomSteps = i.zoom, recenter = i.recenter)
            }
            // a route preview from the car (navigate intent → route options), before any trip
            !live && i.preview != null -> i.preview.let { pv ->
                CarScene(car = car, follow = false, fit = pv.line.lat.indices.map { pv.line.lat[it] to pv.line.lon[it] }, ahead = pv.line,
                    cameras = pv.cameras, dest = pv.dest, zoomSteps = i.zoom, recenter = i.recenter)
            }
            else -> CarScene(car = car, follow = true, zoomSteps = i.zoom, recenter = i.recenter)
        }.copy(day = i.day)
    }

    /** Navigate: the route ahead in blue and driven in slate, cameras still ahead, the destination; follow the car. */
    private fun navScene(trip: TripNavigator.State, car: MapCar?, i: Inputs): CarScene {
        val r = trip.route
        val p = trip.progress
        val lines = when {
            r == null -> dev.nullsect0r.lapboard.nav.GeoLine.EMPTY to dev.nullsect0r.lapboard.nav.GeoLine.EMPTY
            p == null -> dev.nullsect0r.lapboard.nav.GeoLine.EMPTY to dev.nullsect0r.lapboard.nav.GeoLine(r.lat, r.lon)
            else -> dev.nullsect0r.lapboard.ui.record.splitLine(r.lat, r.lon, r.cumM, p.sM)
        }
        val along = p?.sM ?: 0.0
        return CarScene(
            car = car, follow = true, ahead = lines.second, behind = lines.first,
            cameras = trip.planned?.hits?.filter { it.alongM > along - 30 }?.map { it.camera.lat to it.camera.lon } ?: emptyList(),
            dest = trip.dest?.let { it.lat to it.lon }, zoomSteps = i.zoom, recenter = i.recenter,
        )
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
