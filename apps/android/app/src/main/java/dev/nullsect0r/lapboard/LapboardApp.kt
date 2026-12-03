package dev.nullsect0r.lapboard

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager

class LapboardApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL_UPLOADS, "Uploads", NotificationManager.IMPORTANCE_LOW))
        AutoSyncWorker.schedule(this)
        CleanupWorker.schedule(this)
    }

    companion object {
        const val CHANNEL_UPLOADS = "uploads"
    }
}
