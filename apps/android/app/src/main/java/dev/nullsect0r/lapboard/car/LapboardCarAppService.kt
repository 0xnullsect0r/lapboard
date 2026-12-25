package dev.nullsect0r.lapboard.car

import android.content.Intent
import androidx.car.app.CarAppService
import androidx.car.app.Screen
import androidx.car.app.Session
import androidx.car.app.SessionInfo
import androidx.car.app.validation.HostValidator
import dev.nullsect0r.lapboard.BuildConfig
import dev.nullsect0r.lapboard.Prefs

/**
 * Lapboard on Android Auto's main screen (PLAN-ANDROID-AUTO.md part 2). View-only: it reads the
 * recording and the Navigate trip and never starts, stops or changes a recording. With Settings →
 * Android Auto off (the default) it only says how to turn it on. No instrument cluster.
 */
class LapboardCarAppService : CarAppService() {
    override fun createHostValidator(): HostValidator =
        if (BuildConfig.DEBUG) HostValidator.ALLOW_ALL_HOSTS_VALIDATOR
        else HostValidator.Builder(applicationContext).addAllowedHosts(androidx.car.app.R.array.hosts_allowlist_sample).build()

    override fun onCreateSession(sessionInfo: SessionInfo): Session = LapboardCarSession()
}

class LapboardCarSession : Session() {
    override fun onCreateScreen(intent: Intent): Screen {
        CarLink.connected(true)
        CarDay.update(carContext)
        lifecycle.addObserver(object : androidx.lifecycle.DefaultLifecycleObserver {
            override fun onDestroy(owner: androidx.lifecycle.LifecycleOwner) = CarLink.connected(false)
        })
        val off = OffScreen(carContext)
        if (!Prefs(carContext).aaEnabled) return off
        val sm = carContext.getCarService(androidx.car.app.ScreenManager::class.java)
        // the "off" screen stays underneath, so turning the setting off later just pops back to it
        sm.push(off)
        val main = CarMainScreen(carContext)
        // a navigate intent that opened Lapboard: its answer goes on top of the main screen
        val dest = CarDestination.screenFor(carContext, intent) ?: return main
        sm.push(main)
        return dest
    }

    /** Voice ("navigate to … with Lapboard") and other apps' destinations while the car shows Lapboard. */
    override fun onNewIntent(intent: Intent) {
        if (!Prefs(carContext).aaEnabled) return
        val dest = CarDestination.screenFor(carContext, intent) ?: return
        val sm = carContext.getCarService(androidx.car.app.ScreenManager::class.java)
        runCatching { sm.popTo(MAIN_MARKER) }
        sm.push(dest)
    }

    /** Day/night switches the car map's style. */
    override fun onCarConfigurationChanged(newConfiguration: android.content.res.Configuration) = CarDay.update(carContext)
}

/** Whether a car is showing Lapboard right now (for "Phone while connected" options; none in v1). */
object CarLink {
    private val _on = kotlinx.coroutines.flow.MutableStateFlow(false)
    val on: kotlinx.coroutines.flow.StateFlow<Boolean> = _on
    internal fun connected(v: Boolean) { _on.value = v }
}
