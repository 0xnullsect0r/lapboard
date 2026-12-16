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
        lifecycle.addObserver(object : androidx.lifecycle.DefaultLifecycleObserver {
            override fun onDestroy(owner: androidx.lifecycle.LifecycleOwner) = CarLink.connected(false)
        })
        val off = OffScreen(carContext)
        if (!Prefs(carContext).aaEnabled) return off
        CarDestination.handle(carContext, intent)
        // the "off" screen stays underneath, so turning the setting off later just pops back to it
        carContext.getCarService(androidx.car.app.ScreenManager::class.java).push(off)
        return CarMainScreen(carContext)
    }

    /** Voice ("navigate to … with Lapboard") and other apps' destinations while the car shows Lapboard. */
    override fun onNewIntent(intent: Intent) {
        if (!Prefs(carContext).aaEnabled) return
        CarDestination.handle(carContext, intent)
        val sm = carContext.getCarService(androidx.car.app.ScreenManager::class.java)
        // back to the main screen if something sits on top of it
        if (sm.top !is CarMainScreen && sm.stackSize > 1) runCatching { sm.popToRoot(); sm.push(CarMainScreen(carContext)) }
    }
}

/** Whether a car is showing Lapboard right now (for "Phone while connected" options; none in v1). */
object CarLink {
    private val _on = kotlinx.coroutines.flow.MutableStateFlow(false)
    val on: kotlinx.coroutines.flow.StateFlow<Boolean> = _on
    internal fun connected(v: Boolean) { _on.value = v }
}
