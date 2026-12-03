package dev.nullsect0r.lapboard

import android.app.Notification
import android.content.Context
import android.content.pm.ServiceInfo
import androidx.core.app.NotificationCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Uploads one recording with the resumable chunk protocol. Runs as a
 * foreground job with a progress notification; on a dropped connection it
 * is retried and continues from what the server already has.
 */
class UploadWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val prefs = Prefs(applicationContext)
        if (!prefs.paired) return@withContext Result.failure(workDataOf("error" to "not paired"))
        val base = inputData.getString(KEY_BASE)!!
        val arr = JSONArray(inputData.getString(KEY_FILES)!!)
        val files = (0 until arr.length()).map { arr.getJSONObject(it) }.map {
            RecFile(it.getString("name"), it.getLong("size"), 0, it.getString("source"), it.getString("ref"))
        }
        val api = Api(prefs.server, prefs.token)
        val total = files.sumOf { it.size }.coerceAtLeast(1)
        setForeground(foreground(base, 0, total))
        try {
            val st = api.start(base, files.map { it.name to it.size })
            var doneOther = 0L
            for ((kind, name, received) in st.files) {
                val f = files.first { it.name == name }
                var off = received
                while (off < f.size) {
                    Recordings.open(applicationContext, f).use { input ->
                        skipFully(input, off)
                        try {
                            while (off < f.size) {
                                val len = minOf(st.chunk.toLong(), f.size - off).toInt()
                                off = api.putChunk(st.session, kind, off, input, len)
                                setProgress(workDataOf(KEY_SENT to doneOther + off, KEY_TOTAL to total))
                                setForeground(foreground(base, doneOther + off, total))
                            }
                        } catch (m: Api.OffsetMismatch) {
                            off = m.received // reopen and continue from the server's position
                        }
                    }
                }
                doneOther += f.size
            }
            val url = api.complete(st.session)
            Result.success(workDataOf(KEY_URL to url, KEY_SESSION to st.session))
        } catch (e: ApiError) {
            if (e.code in 500..599 || e.code == 429) Result.retry() else Result.failure(workDataOf("error" to e.message))
        } catch (e: IOException) {
            if (runAttemptCount < 20) Result.retry() else Result.failure(workDataOf("error" to e.message))
        }
    }

    private fun skipFully(input: java.io.InputStream, n: Long) {
        var left = n
        val buf = ByteArray(256 * 1024)
        while (left > 0) {
            val s = input.skip(left)
            if (s > 0) {
                left -= s
                continue
            }
            val r = input.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
            if (r < 0) throw IOException("file shorter than expected")
            left -= r
        }
    }

    private fun foreground(base: String, sent: Long, total: Long): ForegroundInfo {
        val pct = (sent * 100 / total).toInt()
        val n: Notification = NotificationCompat.Builder(applicationContext, LapboardApp.CHANNEL_UPLOADS)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle("Uploading to Lapboard")
            .setContentText("${base.substringAfter(' ', base)} · $pct%")
            .setProgress(100, pct, false)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()
        return ForegroundInfo(base.hashCode(), n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    }

    companion object {
        const val KEY_BASE = "base"
        const val KEY_FILES = "files"
        const val KEY_SENT = "sent"
        const val KEY_TOTAL = "total"
        const val KEY_URL = "url"
        const val KEY_SESSION = "session"
        const val TAG = "upload"

        fun workName(r: Recording) = "upload:${r.id}"

        fun enqueue(context: Context, r: Recording, includeVideo: Boolean = Prefs(context).includeVideo, wifiOnly: Boolean = false) {
            val files = r.files.filter { includeVideo || !(it.name.endsWith(".mp4", true) || it.name.endsWith(".mov", true)) }
            val json = JSONArray(files.map { JSONObject().put("name", it.name).put("size", it.size).put("source", it.source).put("ref", it.ref) }).toString()
            val req = OneTimeWorkRequestBuilder<UploadWorker>()
                .setInputData(workDataOf(KEY_BASE to r.base, KEY_FILES to json))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .addTag(TAG)
                .addTag("id:${r.id}")
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(workName(r), ExistingWorkPolicy.KEEP, req)
        }
    }
}
