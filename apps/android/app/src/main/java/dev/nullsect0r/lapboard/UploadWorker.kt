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
import dev.nullsect0r.lapboard.core.ServerErrors
import dev.nullsect0r.lapboard.core.UploadAction
import dev.nullsect0r.lapboard.core.UploadRules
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
        val trackId = inputData.getLong(KEY_TRACK, -1L).takeIf { it >= 0 }
        val mode = inputData.getString(KEY_MODE)
        val arr = JSONArray(inputData.getString(KEY_FILES)!!)
        val filesIn = (0 until arr.length()).map { arr.getJSONObject(it) }.map {
            RecFile(it.getString("name"), it.getLong("size"), 0, it.getString("source"), it.getString("ref"))
        }
        val api = Api(prefs.server, prefs.token)
        val id = Recording(base, emptyList()).id
        var files = filesIn
        var total = files.sumOf { it.size }.coerceAtLeast(1)
        tryForeground(base, 0, total)
        try {
            // A 507 on the start means the server won't take the video (quota or disk, accounts.md):
            // keep it on the phone, stop retrying it, and send the telemetry without it.
            val st = try {
                api.start(base, files.map { it.name to it.size }, trackId, mode)
            } catch (e: ApiError) {
                val hasVideo = files.any { isVideo(it.name) }
                if (UploadRules.action(e.code, hasVideo, e.errorCode, e.jsonError) != UploadAction.DROP_VIDEO) throw e
                prefs.blockVideo(id, ServerErrors.storageText(e.jsonError))
                files = files.filter { !isVideo(it.name) }
                total = files.sumOf { it.size }.coerceAtLeast(1)
                api.start(base, files.map { it.name to it.size }, trackId, mode)
            }
            var doneOther = 0L
            // telemetry first, so a refused video can't hold it up
            for ((kind, name, received) in st.files.sortedBy { if (it.first == "video") 1 else 0 }) {
                val f = files.firstOrNull { it.name == name } ?: continue
                var off = received
                try {
                    while (off < f.size) {
                        Recordings.open(applicationContext, f).use { input ->
                            skipFully(input, off)
                            try {
                                while (off < f.size) {
                                    val len = minOf(st.chunk.toLong(), f.size - off).toInt()
                                    off = api.putChunk(st.session, kind, off, input, len)
                                    setProgress(workDataOf(KEY_SENT to doneOther + off, KEY_TOTAL to total))
                                    tryForeground(base, doneOther + off, total)
                                }
                            } catch (m: Api.OffsetMismatch) {
                                off = m.received // reopen and continue from the server's position
                            }
                        }
                    }
                } catch (e: ApiError) {
                    if (kind != "video" || UploadRules.action(e.code, true, e.errorCode, e.jsonError) != UploadAction.DROP_VIDEO) throw e
                    prefs.blockVideo(id, ServerErrors.storageText(e.jsonError))
                }
                doneOther += f.size
            }
            val url = api.complete(st.session)
            // Fold the server's new state into the index now; otherwise the chip falls back to the
            // last poll (taken mid-upload) and shows "Partly uploaded" with an Upload button.
            runCatching { dev.nullsect0r.lapboard.data.Repo.get(applicationContext).refreshServer() }
            Result.success(workDataOf(KEY_URL to url, KEY_SESSION to st.session, KEY_VIDEO_BLOCKED to prefs.videoBlocked(id)))
        } catch (e: ApiError) {
            // video 507s were handled above; a 507 here is the telemetry hitting a full server disk: retried
            when (UploadRules.action(e.code, videoInvolved = false, code = e.errorCode, message = e.jsonError)) {
                UploadAction.RETRY -> Result.retry()
                UploadAction.UNVERIFIED -> Result.failure(workDataOf("error" to ServerErrors.UNVERIFIED))
                else -> Result.failure(workDataOf("error" to if (e.code == 507) ServerErrors.storageText(e.jsonError) else e.message))
            }
        } catch (e: IOException) {
            if (runAttemptCount < 20) Result.retry() else Result.failure(workDataOf("error" to e.message))
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            // Anything else used to crash the job with no message, and the row just went back to
            // "Partly uploaded". The usual cause: a TrackAddict recording read through Shizuku
            // after Shizuku stopped (it does on every phone restart).
            val shizuku = files.any { it.source == "shizuku" } && ShizukuBridge.state() != ShizukuBridge.State.READY
            Result.failure(workDataOf("error" to (
                if (shizuku) "Shizuku isn't running. Start it in the Shizuku app, then tap Upload."
                else e.message ?: e.javaClass.simpleName
            )))
        }
    }

    /**
     * Android 15+ allows a dataSync foreground service about 6 hours per day; past that (a long
     * video on a slow link, retried for hours) starting it throws, which used to kill the job in
     * seconds every time Upload was tapped. Without the foreground notification the upload still
     * runs as ordinary background work (WorkManager stops it after ~10 minutes and the retry
     * resumes from the server's offset), so carry on instead of failing.
     */
    private var foregroundRefused = false
    private suspend fun tryForeground(base: String, sent: Long, total: Long) {
        if (foregroundRefused) return
        try {
            setForeground(foreground(base, sent, total))
        } catch (e: IllegalStateException) {
            foregroundRefused = true
            android.util.Log.w("UploadWorker", "foreground refused, uploading in the background", e)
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
        const val KEY_TRACK = "trackId"
        const val KEY_WIFI = "wifiOnly"
        const val KEY_MODE = "mode"
        /** Output: the server's text when it refused the video for space (the telemetry went). */
        const val KEY_VIDEO_BLOCKED = "videoBlocked"
        const val TAG = "upload"

        fun workName(r: Recording) = "upload:${r.id}"
        fun workName(id: String) = "upload:$id"

        /** A session recorded by Lapboard: its folder's .csv and (if wanted) .mp4. */
        fun enqueueSession(
            context: Context,
            s: dev.nullsect0r.lapboard.data.SessionEntity,
            prefs: Prefs = Prefs(context),
            replace: Boolean = false,
            wifiOnly: Boolean = prefs.wifiOnly,
        ) {
            val dir = java.io.File(s.dir)
            val files = listOfNotNull(s.csvName, s.videoName).map { java.io.File(dir, it) }.filter { it.isFile }
                .map { RecFile(it.name, it.length(), it.lastModified(), "file", it.absolutePath) }
            if (files.none { it.name.endsWith(".csv", true) }) return
            // the recorder's mode goes to the server (modes.md); imports and unknown values send none
            val mode = runCatching { dev.nullsect0r.lapboard.recorder.RecordMode.valueOf(s.mode) }.getOrNull()
                ?.takeIf { s.appVersion != null }?.let { it.name.lowercase(java.util.Locale.ROOT) }
            // never re-send a video the server removed by retention, or one it refused for space
            val video = UploadRules.sendVideo(s.videoName != null, prefs.includeVideo, s.serverVideoRemoved, prefs.videoBlocked(s.id) != null)
            enqueue(context, Recording(s.base, files), video, wifiOnly, prefs.chargingOnly, s.trackId, replace, mode)
        }

        fun isVideo(name: String) = name.endsWith(".mp4", true) || name.endsWith(".mov", true)

        fun enqueue(
            context: Context,
            r: Recording,
            includeVideo: Boolean = Prefs(context).includeVideo,
            wifiOnly: Boolean = false,
            chargingOnly: Boolean = false,
            trackId: Long? = null,
            replace: Boolean = false,
            mode: String? = null,
        ) {
            val files = r.files.filter { includeVideo || !(it.name.endsWith(".mp4", true) || it.name.endsWith(".mov", true)) }
            val json = JSONArray(files.map { JSONObject().put("name", it.name).put("size", it.size).put("source", it.source).put("ref", it.ref) }).toString()
            val req = OneTimeWorkRequestBuilder<UploadWorker>()
                .setInputData(workDataOf(KEY_BASE to r.base, KEY_FILES to json, KEY_TRACK to (trackId ?: -1L), KEY_WIFI to wifiOnly, KEY_MODE to mode))
                .setConstraints(
                    Constraints.Builder()
                        .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                        .setRequiresCharging(chargingOnly)
                        .build(),
                )
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .apply { if (!wifiOnly && !chargingOnly) setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST) }
                .addTag(TAG)
                .addTag("id:${r.id}")
                .addTag(if (wifiOnly) "wifi" else "any-network")
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(workName(r), if (replace) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP, req)
        }
    }
}
