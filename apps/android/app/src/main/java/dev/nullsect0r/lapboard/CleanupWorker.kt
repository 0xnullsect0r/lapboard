package dev.nullsect0r.lapboard

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import dev.nullsect0r.lapboard.data.Repo
import java.util.concurrent.TimeUnit

/**
 * Daily: delete local sessions the server has confirmed and that are older than Settings →
 * Storage's limit (CleanupRules). It asks the server first; offline or unpaired, nothing is deleted.
 */
class CleanupWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val repo = Repo.get(applicationContext)
        if (repo.prefs.cleanupDays <= 0 || !repo.prefs.paired) return Result.success()
        repo.rescan()
        // Fresh server state first; refreshServer() then runs the cleanup (Repo.housekeeping).
        val err = repo.refreshServer()
        if (err != null) Log.i(TAG, "cleanup skipped: $err")
        return Result.success()
    }

    companion object {
        private const val TAG = "LapboardCleanup"
        private const val NAME = "cleanup"

        fun schedule(context: Context) {
            val wm = WorkManager.getInstance(context)
            if (Prefs(context).cleanupDays <= 0) {
                wm.cancelUniqueWork(NAME)
                return
            }
            val req = PeriodicWorkRequestBuilder<CleanupWorker>(1, TimeUnit.DAYS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            wm.enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, req)
        }
    }
}
