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
                if (isComplete(r, server[r.id], prefs.includeVideo)) continue
                UploadWorker.enqueue(applicationContext, r, prefs.includeVideo, prefs.wifiOnly, prefs.chargingOnly)
            }
            Result.success()
        } catch (e: Exception) {
            Result.retry()
        }
    }

    companion object {
        fun isComplete(r: Recording, s: ServerSession?, includeVideo: Boolean): Boolean {
            if (s == null) return false
            val csv = s.files["csv"] ?: return false
            if (csv.second < csv.first) return false
            if (includeVideo && r.video != null) {
                val v = s.files["video"]
                // A video that was rendered and then dropped on the server counts as done.
                if (s.videoStatus != "ready" && (v == null || v.second < v.first)) return false
            }
            return s.status != "uploading"
        }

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
