package dev.nullsect0r.lapboard.car

import android.content.Context
import androidx.car.app.CarContext
import androidx.car.app.CarToast
import androidx.car.app.Screen
import androidx.car.app.ScreenManager
import androidx.car.app.model.Action
import androidx.car.app.model.ActionStrip
import androidx.car.app.model.CarText
import androidx.car.app.model.Header
import androidx.car.app.model.ItemList
import androidx.car.app.model.ListTemplate
import androidx.car.app.model.MessageTemplate
import androidx.car.app.model.Row
import androidx.car.app.model.Template
import androidx.car.app.navigation.model.MapController
import androidx.car.app.navigation.model.MapWithContentTemplate
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.lifecycleScope
import dev.nullsect0r.blindspot.core.avoid.OptionKind
import dev.nullsect0r.lapboard.Prefs
import dev.nullsect0r.lapboard.core.Place
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.nav.GeoLine
import dev.nullsect0r.lapboard.nav.NavEngine
import dev.nullsect0r.lapboard.nav.PlannedRoute
import dev.nullsect0r.lapboard.nav.TripNavigator
import dev.nullsect0r.lapboard.nav.tripDuration
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.Recorder
import dev.nullsect0r.lapboard.recorder.RecordingConfig
import dev.nullsect0r.lapboard.recorder.RecordingPhase
import dev.nullsect0r.lapboard.recorder.VideoConfig
import dev.nullsect0r.lapboard.recorder.VideoResolution
import dev.nullsect0r.lapboard.ui.RecorderAccess
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/** The car's day/night mode (CarContext.isDarkMode), set by the session: the car map follows it. */
object CarDay {
    val day = MutableStateFlow(false)
    fun update(car: CarContext) { day.value = !car.isDarkMode }
}

/** A route the car is previewing (destination chosen on the car, trip not started): drawn on the car's map. */
object CarPreview {
    class Route(val line: GeoLine, val cameras: List<Pair<Double, Double>>, val dest: Pair<Double, Double>)
    val route = MutableStateFlow<Route?>(null)
}

/** The marker of the main car screen, so a started trip can pop back to it. */
const val MAIN_MARKER = "lapboard-main"

/**
 * Starting a Navigate trip from the car (Android Auto's navigation rules: "navigate to X" must lead to
 * results, a route and guidance on the car). It starts what Go on the phone starts, a Navigate
 * recording with guidance on top, but GPS and sensors only: the phone's camera can't be opened from
 * the background, and the video stays a phone decision. End trip on the car ends the guidance; every
 * recording is stopped on the phone (a test drive's simulated one ends with the trip).
 */
object CarTripStart {
    @Volatile var carStarted = false; private set
    /**
     * The host's test-drive mode is on (NF-7): the next trip started on the car is driven by a simulated
     * car. One trip per enable, and cleared when the car screen goes, so a later real drive is never a demo.
     */
    @Volatile var testDrive = false

    fun recording(): Boolean {
        val ph = Recorder.current.value?.state?.value?.phase
        return ph == RecordingPhase.STARTING || ph == RecordingPhase.RECORDING || ph == RecordingPhase.STOPPING
    }

    /** Starts the trip; null when it started, else why not (for a toast). */
    fun start(ctx: Context, dest: Place, route: PlannedRoute?, error: String?): String? {
        if (recording()) return "Lapboard is already recording. End it on the phone first."
        val c = RecorderAccess.controller(ctx.applicationContext) ?: return "Lapboard can't record right now. Open it on the phone."
        // test-drive mode: a demo recording (nothing kept) driven along the planned line. Without a usable
        // route it refuses rather than quietly recording real GPS after promising a simulated drive.
        val line = route?.trip?.takeIf { it.lat.size >= 2 && it.lat.size == it.lon.size }
        if (testDrive && line == null) return "Test drive needs a route. Try another destination."
        val sim = testDrive
        val cfg = RecordingConfig(
            mode = RecordMode.RAW,
            track = null,
            video = VideoConfig(enabled = false, resolution = VideoResolution.P1080, fps = 30, audio = false, stabilization = false),
            demo = sim,
            demoRoute = if (sim) dev.nullsect0r.lapboard.core.Route(line!!.lat, line.lon, emptyList(), emptyList(), emptyList(), "test-drive", 0L) else null,
        )
        c.start(cfg)
        if (sim) testDrive = false
        TripNavigator.begin(ctx.applicationContext, c, null, dest, route, error)
        carStarted = true
        return null
    }

    /**
     * "End trip" on the car: ends the guidance only. The recording keeps going and stops on the phone
     * (decision 2: stopping stays on the phone), except a test drive's simulated one, which nothing keeps.
     */
    fun end(ctx: Context) {
        TripNavigator.end(save = true)
        // a car test drive (demo along a planned route: only the car makes those) ends with its trip, even
        // if carStarted was already forgotten by a state update racing the start
        val cfg = Recorder.current.value?.state?.value?.config
        if (cfg?.demo == true && (carStarted || cfg.demoRoute != null)) RecorderAccess.controller(ctx.applicationContext)?.stop()
        carStarted = false
    }

    /** The phone ended the recording or the trip: forget that the car started it. */
    fun forget() { carStarted = false }
}

private fun units(ctx: Context) = Prefs(ctx).units

/** Search results for a spoken or typed place ("navigate to Powell's"): pick one for its route. */
class CarSearchScreen(car: CarContext, private val query: String) : Screen(car) {
    private var results: List<Place>? = null
    private var error: String? = null

    init {
        lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onCreate(owner: LifecycleOwner) {
                lifecycleScope.launch {
                    try {
                        results = NavEngine.searchPlaces(Prefs(carContext), query, CarDestination.near).take(listLimit())
                    } catch (e: Exception) {
                        error = e.message ?: "Search failed"
                    }
                    invalidate()
                }
            }
        })
    }

    private fun listLimit(): Int = runCatching {
        carContext.getCarService(androidx.car.app.constraints.ConstraintManager::class.java)
            .getContentLimit(androidx.car.app.constraints.ConstraintManager.CONTENT_LIMIT_TYPE_LIST)
    }.getOrDefault(6).coerceIn(1, 12)

    override fun onGetTemplate(): Template {
        val header = Header.Builder().setTitle(query).setStartHeaderAction(Action.BACK).build()
        val r = results
        if (error != null) return MessageTemplate.Builder(error!!).setHeader(header).build()
        if (r == null) return ListTemplate.Builder().setHeader(header).setLoading(true).build()
        if (r.isEmpty()) return MessageTemplate.Builder("Nothing found for $query.").setHeader(header).build()
        val list = ItemList.Builder()
        for (p in r) {
            val row = Row.Builder().setTitle(p.name).setOnClickListener { screenManager.push(CarRouteScreen(carContext, p)) }
            p.detail.takeIf { it.isNotBlank() }?.let { row.addText(it) }
            list.addItem(row.build())
        }
        return ListTemplate.Builder().setHeader(header).setSingleList(list.build()).build()
    }
}

/**
 * The route to [place] on the car: the options (Fastest / Fewest cameras / Balanced, with their
 * cameras and times) on a list, the chosen one on the map, and Start.
 */
class CarRouteScreen(car: CarContext, private val place: Place) : Screen(car) {
    private var planned: PlannedRoute? = null
    private var error: String? = null
    private var routing = true

    init {
        lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onCreate(owner: LifecycleOwner) = plan()
            override fun onDestroy(owner: LifecycleOwner) { CarPreview.route.value = null }
        })
    }

    private fun plan() {
        val from = CarDestination.near
        if (from == null) {
            routing = false; error = "Waiting for the car's position…"; invalidate()
            return
        }
        lifecycleScope.launch {
            try {
                val prefs = Prefs(carContext)
                planned = NavEngine.route(prefs, from, place.lat to place.lon, dev.nullsect0r.lapboard.nav.optionOf(prefs.navRouteOption))
                error = null
            } catch (e: Exception) {
                error = e.message ?: "No route"
            }
            routing = false
            show()
            invalidate()
        }
    }

    private fun show() {
        val p = planned ?: run { CarPreview.route.value = null; return }
        CarPreview.route.value = CarPreview.Route(GeoLine(p.trip.lat, p.trip.lon), p.hits.map { it.camera.lat to it.camera.lon }, place.lat to place.lon)
    }

    private fun label(k: OptionKind) = when (k) { OptionKind.FASTEST -> "Fastest"; OptionKind.FEWEST -> "Fewest cameras"; OptionKind.BALANCED -> "Balanced" }
    private fun cams(n: Int) = if (n == 1) "1 camera" else "$n cameras"

    private fun start() {
        val why = CarTripStart.start(carContext, place, planned, if (planned == null) error else null)
        if (why != null) {
            CarToast.makeText(carContext, why, CarToast.LENGTH_LONG).show()
            return
        }
        CarPreview.route.value = null
        CarDestination.clear()
        runCatching { screenManager.popTo(MAIN_MARKER) }
    }

    /** A route row: its duration as a DurationSpan first (Android Auto's route preview wants one), then the rest. */
    private fun routeRow(title: String, durationS: Double, detail: String): Row {
        val time = tripDuration(durationS)
        val sp = android.text.SpannableString("$time · $title")
        sp.setSpan(androidx.car.app.model.DurationSpan.create(durationS.toLong()), 0, time.length, android.text.Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        return Row.Builder().setTitle(sp).addText(detail).build()
    }

    override fun onGetTemplate(): Template {
        // "Go" says it records: a trip from the car is a GPS recording with guidance (CarTripStart)
        val go = Action.Builder().setTitle(if (CarTripStart.testDrive) "Go · test drive" else "Go · records GPS").setOnClickListener { start() }.build()
        val header = Header.Builder().setTitle(place.name).setStartHeaderAction(Action.BACK)
        val strip = MapController.Builder().setMapActionStrip(ActionStrip.Builder().addAction(Action.PAN).build()).build()
        if (routing) return androidx.car.app.navigation.model.RoutePreviewNavigationTemplate.Builder()
            .setLoading(true).setHeader(header.build()).setMapActionStrip(strip.mapActionStrip!!).build()
        val p = planned
        if (p == null) {
            // no route (no region, no network): Go still guides in a straight line, as on the phone
            val msg = (error ?: "No route").trimEnd('.') + ". Go guides in a straight line."
            return MapWithContentTemplate.Builder()
                .setContentTemplate(MessageTemplate.Builder(msg).setHeader(header.build()).addAction(go).build())
                .setMapController(strip).build()
        }
        val list = ItemList.Builder()
        val options = p.plan?.options.orEmpty()
        if (options.size > 1) {
            for (o in options) {
                val t = PlannedRoute.of(p.plan!!, o.kind).trip
                list.addItem(routeRow(label(o.kind), t.durationS, "${Fmt.distance(t.distanceM, units(carContext))} · ${cams(o.cameras)}"))
            }
            list.setSelectedIndex(options.indexOfFirst { it.kind == p.kind }.coerceAtLeast(0))
            list.setOnSelectedListener { i -> planned = p.with(options[i].kind); show(); invalidate() }
        } else {
            val t = p.trip
            val title = if (p.online) "Online route" else label(p.kind ?: OptionKind.FASTEST)
            list.addItem(routeRow(title, t.durationS, Fmt.distance(t.distanceM, units(carContext)) + if (p.online) " · no camera avoidance" else " · ${cams(p.cameras)}"))
            list.setSelectedIndex(0)
            list.setOnSelectedListener { }
        }
        return androidx.car.app.navigation.model.RoutePreviewNavigationTemplate.Builder()
            .setHeader(header.build())
            .setItemList(list.build())
            .setNavigateAction(go)
            .setMapActionStrip(strip.mapActionStrip!!)
            .build()
    }
}

/** Android Auto's search screen (dictation any time, the keyboard while parked) → results. */
class CarSearchInputScreen(car: CarContext) : Screen(car) {
    override fun onGetTemplate(): Template =
        androidx.car.app.model.SearchTemplate.Builder(object : androidx.car.app.model.SearchTemplate.SearchCallback {
            override fun onSearchSubmitted(searchText: String) {
                val q = searchText.trim()
                if (q.length >= 2) screenManager.push(CarSearchScreen(carContext, q))
            }
        }).setHeaderAction(Action.BACK).setSearchHint("Where to?").setShowKeyboardByDefault(false).build()
}
