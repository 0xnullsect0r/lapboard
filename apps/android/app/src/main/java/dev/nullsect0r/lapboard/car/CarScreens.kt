package dev.nullsect0r.lapboard.car

import androidx.car.app.CarContext
import androidx.car.app.Screen
import androidx.car.app.ScreenManager
import androidx.car.app.model.Action
import androidx.car.app.model.ActionStrip
import androidx.car.app.model.CarColor
import androidx.car.app.model.MessageTemplate
import androidx.car.app.model.Template
import androidx.car.app.navigation.model.MessageInfo
import androidx.car.app.navigation.model.NavigationTemplate
import androidx.car.app.navigation.NavigationManager
import androidx.car.app.navigation.NavigationManagerCallback
import dev.nullsect0r.lapboard.nav.TripNavigator
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CropFree
import androidx.compose.material.icons.outlined.MyLocation
import androidx.compose.material.icons.outlined.Remove
import androidx.compose.runtime.mutableStateOf
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.lifecycleScope
import dev.nullsect0r.blindspot.car.auto.CarManeuvers
import dev.nullsect0r.blindspot.car.auto.CarMapSurface
import dev.nullsect0r.lapboard.BuildConfig
import dev.nullsect0r.lapboard.Prefs
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch

/** Settings → Android Auto is off: say so, and move on by itself when it is turned on. */
class OffScreen(car: CarContext) : Screen(car) {
    init {
        lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onCreate(owner: LifecycleOwner) {
                lifecycleScope.launch {
                    Prefs(carContext).changes().collectLatest {
                        val sm = carContext.getCarService(ScreenManager::class.java)
                        if (Prefs(carContext).aaEnabled && sm.top === this@OffScreen) sm.push(CarMainScreen(carContext))
                    }
                }
            }
        })
    }

    override fun onGetTemplate(): Template =
        MessageTemplate.Builder("Turn on Android Auto in Lapboard's settings on the phone (Settings → Android Auto).")
            .setTitle("Lapboard")
            .setHeaderAction(Action.APP_ICON)
            .build()
}

/**
 * The main car screen: Lapboard's map on the car's surface and a template that follows what the phone
 * is doing (idle, a recording on a track, a Navigate trip). Reads [CarModel]; writes nothing.
 */
class CarMainScreen(car: CarContext) : Screen(car) {
    private val model = CarModel(car)
    private val scene = mutableStateOf(CarScene())
    private val surface = CarMapSurface(car, "main", prefix = "lapboard", tag = "LapboardCar", debug = BuildConfig.DEBUG) { visible, input ->
        CarMap(scene.value, visible, input)
    }

    init {
        marker = MAIN_MARKER
        lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onCreate(owner: LifecycleOwner) {
                surface.register()
                if (BuildConfig.DEBUG) dev.nullsect0r.blindspot.car.auto.GestureReplay.attach(carContext, surface, lifecycle, "dev.nullsect0r.lapboard.DEBUG_GESTURE")
                navManager.setNavigationManagerCallback(object : NavigationManagerCallback {
                    // another navigation app started: hand the car's navigation over (the phone's trip carries on)
                    override fun onStopNavigation() { navigating = false; yielded = true; model.yieldNavigation() }
                    // the host's test-drive mode (NF-7): the next trip Go starts on the car is driven by a simulated
                    // car along its route (nothing recorded); the idle card says so
                    override fun onAutoDriveEnabled() {
                        CarTripStart.testDrive = true
                        CarDestination.say(CarDestination.Note("Test drive is on", "Search a destination (or say \"navigate to …\") and tap Go: a simulated car drives the route."))
                    }
                })
                model.start(lifecycleScope)
                lifecycleScope.launch { model.scene.collect { scene.value = it } }
                // a new template only when what it says changes (the host limits template updates)
                lifecycleScope.launch { model.content.drop(1).collect { invalidate() } }
                // the corner's distance moves every fix: only the car's trip, at most once a second
                lifecycleScope.launch {
                    model.corner.collect { c ->
                        if (c != null && navigating && model.content.value.view == CarView.TRACK) runCatching { navManager.updateTrip(cornerTrip(c)) }
                        kotlinx.coroutines.delay(1000)
                    }
                }
                lifecycleScope.launch {
                    Prefs(carContext).changes().collect { if (!Prefs(carContext).aaEnabled) finish() }
                }
            }

            // another app on the car screen during a trip: turn notifications on the car (NF-3)
            private var notify: kotlinx.coroutines.Job? = null
            override fun onStart(owner: LifecycleOwner) { notify?.cancel(); notify = null; CarNotify.cancel(carContext) }
            override fun onStop(owner: LifecycleOwner) {
                notify?.cancel()
                notify = lifecycleScope.launch {
                    while (true) {
                        if (model.content.value.view == CarView.NAVIGATE && !yielded) CarNotify.update(carContext, TripNavigator.state.value, model.metric)
                        else CarNotify.cancel(carContext)
                        kotlinx.coroutines.delay(2000)
                    }
                }
            }

            override fun onDestroy(owner: LifecycleOwner) {
                notify?.cancel(); CarNotify.cancel(carContext)
                if (navigating) runCatching { navManager.navigationEnded() }
                runCatching { navManager.clearNavigationManagerCallback() }
                CarTripStart.testDrive = false  // test-drive mode belongs to this car session
                model.stop()
                surface.release()
            }
        })
    }

    private val navManager = car.getCarService(NavigationManager::class.java)
    private var navigating = false
    /**
     * Another navigation app took over (NF-5): no navigationStarted again (corner calls included) until a new
     * Navigate trip shows (the model hides the yielded one) or the recording ends.
     */
    private var yielded = false

    /** NavigationManager follows the car screen: started while it shows a trip, the trip on every update. */
    private fun syncNavigation(c: CarContent) {
        // Navigate's trip, or on a track with a planned route the next corner (NF-1, the car's own displays)
        val corner = model.corner.value.takeIf { c.view == CarView.TRACK }
        if (c.view == CarView.NAVIGATE || c.view == CarView.IDLE) yielded = false
        val want = !yielded && (c.view == CarView.NAVIGATE || corner != null)
        if (want && !navigating) { runCatching { navManager.navigationStarted() }.onSuccess { navigating = true } }
        if (!want && navigating) { runCatching { navManager.navigationEnded() }; navigating = false }
        if (!navigating) return
        runCatching {
            navManager.updateTrip(if (corner != null) cornerTrip(corner) else CarNav.trip(TripNavigator.state.value, model.metric))
        }
    }

    private fun cornerTrip(c: CornerCall): androidx.car.app.navigation.model.Trip {
        val st = dev.nullsect0r.blindspot.core.avoid.Step(CarTrack.words(c.corner), "turn", CarTrack.modifier(c.corner), c.corner.onto, null, c.distM, 0.0, 0)
        val speed = (model.speedMps).coerceAtLeast(5.0)
        return androidx.car.app.navigation.model.Trip.Builder()
            .addStep(dev.nullsect0r.blindspot.car.auto.CarNavInfo.step(st, CarTrack.words(c.corner)), dev.nullsect0r.blindspot.car.auto.CarNavInfo.estimate(c.distM, c.distM / speed, model.metric))
            .build()
    }

    /** The Track view: the map with the pane of times (fixed titles; only the values change). */
    private fun trackTemplate(c: CarContent, card: TrackCard): Template {
        val limit = runCatching {
            carContext.getCarService(androidx.car.app.constraints.ConstraintManager::class.java)
                .getContentLimit(androidx.car.app.constraints.ConstraintManager.CONTENT_LIMIT_TYPE_PANE)
        }.getOrDefault(4)
        val pane = androidx.car.app.model.Pane.Builder()
        val rows = card.rows.take(limit.coerceAtLeast(1))
        if (rows.isEmpty()) pane.addRow(androidx.car.app.model.Row.Builder().setTitle(card.title).build())
        for (r in rows) pane.addRow(androidx.car.app.model.Row.Builder().setTitle(r.title).addText(CarText.spans(r)).build())
        val content = androidx.car.app.model.PaneTemplate.Builder(pane.build())
            .setHeader(androidx.car.app.model.Header.Builder().setTitle("${card.title} · ${c.title}").setStartHeaderAction(Action.APP_ICON).build())
            .build()
        return androidx.car.app.navigation.model.MapWithContentTemplate.Builder()
            .setContentTemplate(content)
            .setMapController(androidx.car.app.navigation.model.MapController.Builder().setMapActionStrip(mapActions()).build())
            .build()
    }

    override fun onGetTemplate(): Template {
        val c = model.content.value
        syncNavigation(c)
        c.track?.let { if (c.view == CarView.TRACK) return trackTemplate(c, it) }
        val b = NavigationTemplate.Builder()
        if (c.view == CarView.NAVIGATE) {
            val s = TripNavigator.state.value
            b.setNavigationInfo(CarNav.navigationInfo(s, model.metric))
            CarNav.estimate(s, model.metric)?.let { b.setDestinationTravelEstimate(it) }
        } else b.setNavigationInfo(MessageInfo.Builder(c.title).apply { c.text?.let { setText(it) } }.build())
        return b
            .setActionStrip(actionStrip(c))
            .setMapActionStrip(mapActions())
            .setBackgroundColor(CarColor.createCustom(0xFF0B1220.toInt(), 0xFF0B1220.toInt()))
            .build()
    }

    /**
     * The app's own actions: Search (a destination for a trip from the car) while no trip runs, End
     * during a trip (ends guidance, and the recording when the car started it: CarTripStart).
     */
    private fun actionStrip(c: CarContent): ActionStrip {
        val b = ActionStrip.Builder().addAction(Action.APP_ICON)
        if (c.view == CarView.NAVIGATE) b.addAction(Action.Builder().setTitle("End trip").setOnClickListener { CarTripStart.end(carContext); invalidate() }.build())
        else if (!CarTripStart.recording()) b.addAction(Action.Builder().setTitle("Search").setOnClickListener { screenManager.push(CarSearchInputScreen(carContext)) }.build())
        return b.build()
    }

    /** Recenter (follow / whole track), zoom in, zoom out: allowed while driving. */
    private fun mapActions(): ActionStrip {
        fun icon(v: androidx.compose.ui.graphics.vector.ImageVector) = CarManeuvers.icon(v)
        return ActionStrip.Builder()
            .addAction(Action.Builder().setIcon(icon(if (model.canOverview) Icons.Outlined.CropFree else Icons.Outlined.MyLocation))
                .setOnClickListener { surface.input.release(); model.recenter() }.build())
            .addAction(Action.Builder().setIcon(icon(Icons.Outlined.Add)).setOnClickListener { model.zoom(+1) }.build())
            .addAction(Action.Builder().setIcon(icon(Icons.Outlined.Remove)).setOnClickListener { model.zoom(-1) }.build())
            .addAction(Action.PAN)
            .build()
    }
}
