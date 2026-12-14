package dev.nullsect0r.lapboard

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import dev.nullsect0r.blindspot.NavkitHost
import dev.nullsect0r.lapboard.nav.NavEngine

class LapboardApp : Application(), NavkitHost {
    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL_UPLOADS, "Uploads", NotificationManager.IMPORTANCE_LOW))
        AutoSyncWorker.schedule(this)
        CleanupWorker.schedule(this)
        // Blindspot's engine for Navigate: nothing is built until Navigate or the regions screen asks.
        NavEngine.init(this)
    }

    // Region pack downloads and camera refreshes (Blindspot's navkit workers).
    override val navkitPacks get() = NavEngine.packs
    override val navkitHttp get() = NavEngine.http
    override val navkitPackServer get() = NavEngine.packServer(Prefs(this))
    override val navkitNotificationIcon get() = R.drawable.ic_stat_lapboard
    override fun onPacksChanged() = NavEngine.onPacksChanged()
    override suspend fun onCameraDeltasFetched(changed: Boolean) = NavEngine.onDeltas(changed)

    companion object {
        const val CHANNEL_UPLOADS = "uploads"
    }
}
