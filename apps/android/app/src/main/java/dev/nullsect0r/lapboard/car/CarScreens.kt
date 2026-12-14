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
        lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onCreate(owner: LifecycleOwner) {
                surface.register()
                if (BuildConfig.DEBUG) dev.nullsect0r.blindspot.car.auto.GestureReplay.attach(carContext, surface, lifecycle, "dev.nullsect0r.lapboard.DEBUG_GESTURE")
                model.start(lifecycleScope)
                lifecycleScope.launch { model.scene.collect { scene.value = it } }
                // a new template only when what it says changes (the host limits template updates)
                lifecycleScope.launch { model.content.drop(1).collect { invalidate() } }
                lifecycleScope.launch {
                    Prefs(carContext).changes().collect { if (!Prefs(carContext).aaEnabled) finish() }
                }
            }

            override fun onDestroy(owner: LifecycleOwner) {
                model.stop()
                surface.release()
            }
        })
    }

    override fun onGetTemplate(): Template {
        val c = model.content.value
        return NavigationTemplate.Builder()
            .setNavigationInfo(MessageInfo.Builder(c.title).apply { c.text?.let { setText(it) } }.build())
            .setActionStrip(ActionStrip.Builder().addAction(Action.APP_ICON).build())
            .setMapActionStrip(mapActions())
            .setBackgroundColor(CarColor.createCustom(0xFF0B1220.toInt(), 0xFF0B1220.toInt()))
            .build()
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
