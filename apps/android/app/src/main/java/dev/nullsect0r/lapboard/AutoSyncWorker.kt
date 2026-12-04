package dev.nullsect0r.lapboard

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Every 30 minutes (on Wi-Fi, and charging if chosen): look in TrackAddict's
 * folder through Shizuku and upload any finished recording the server
 * doesn't have yet.
 */
class AutoSyncWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val prefs = Prefs(applicationContext)
        if (!prefs.autoSync || !prefs.paired || ShizukuBridge.state() != ShizukuBridge.State.READY) return Result.success()
        return try {
            val server = Api(prefs.server, prefs.token).sessions()
            val now = System.currentTimeMillis()
            for (r in Recordings.fromTrackAddict()) {
                if (r.csv == null) continue
                if (now - r.newest < 3 * 60_000) continue // still recording or just stopped
                val s = server[r.id]
                val blocked = prefs.videoBlocked(r.id) != null
                if (isComplete(r, s, prefs.includeVideo, blocked)) continue
                val video = dev.nullsect0r.lapboard.core.UploadRules.sendVideo(r.video != null, prefs.includeVideo, s?.videoRemoved == true, blocked)
                UploadWorker.enqueue(applicationContext, r, video, prefs.wifiOnly, prefs.chargingOnly)
            }
            Result.success()
        } catch (e: Exception) {
            Result.retry()
        }
    }

    companion object {
        /**
         * Nothing left to send (docs/spec/accounts.md): a video the server rendered, removed by
         * retention, or refused for space ([videoBlocked]) counts as done.
         */
        fun isComplete(r: Recording, s: ServerSession?, includeVideo: Boolean, videoBlocked: Boolean = false): Boolean =
            dev.nullsect0r.lapboard.core.SyncRules.complete(s?.remote(), r.video != null, includeVideo, videoBlocked)

        fun schedule(context: Context) {
            val p = Prefs(context)
            val wm = WorkManager.getInstance(context)
            if (!p.autoSync) {
                wm.cancelUniqueWork("autosync")
                return
            }
            val req = PeriodicWorkRequestBuilder<AutoSyncWorker>(30, TimeUnit.MINUTES)
                .setConstraints(
                    Constraints.Builder()
                        .setRequiredNetworkType(if (p.wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                        .setRequiresCharging(p.chargingOnly)
                        .build(),
                )
                .build()
            wm.enqueueUniquePeriodicWork("autosync", ExistingPeriodicWorkPolicy.UPDATE, req)
        }
    }
}
