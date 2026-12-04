package dev.nullsect0r.lapboard.recorder

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import dev.nullsect0r.lapboard.R
import dev.nullsect0r.lapboard.core.LiveState
import java.util.Locale

/**
 * Keeps a recording alive with the screen off, the app in the background or a call coming in:
 * foreground service of type location (+ camera, + microphone when recording them), a partial
 * wake lock for the 20 Hz logger, and a sticky notification with elapsed time, the current lap
 * and a Stop action. The work itself lives in [RecorderEngine].
 */
class RecordingService : Service() {
    data class Types(val video: Boolean, val audio: Boolean)

    private var wake: PowerManager.WakeLock? = null
    private var startedAt = 0L
    private var lastText: String? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) {
            // Restarted after the process died: the recording can't resume. Mark it interrupted.
            runCatching { SessionStore.recoverInterrupted(this) }
            stopSelf()
            return START_NOT_STICKY
        }
        val engine = RecorderHolder.engine
        if (intent.action == ACTION_STOP) {
            engine?.stop()
            return START_STICKY
        }
        if (engine == null) { stopSelf(); return START_NOT_STICKY }

        ensureChannel(this)
        startedAt = System.currentTimeMillis()
        var type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
        if (Build.VERSION.SDK_INT >= 30) {
            if (intent.getBooleanExtra(EXTRA_VIDEO, false) && granted(Manifest.permission.CAMERA)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
            if (intent.getBooleanExtra(EXTRA_AUDIO, false) && granted(Manifest.permission.RECORD_AUDIO)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        }
        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, build("Starting…"), type)
        } catch (e: Exception) {
            Log.e(TAG, "startForeground", e)
            engine.onServiceFailed("Couldn't start recording in the background: ${e.message}")
            stopSelf()
            return START_NOT_STICKY
        }
        if (wake == null) {
            wake = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "lapboard:recording").apply { acquire(6 * 60 * 60 * 1000L) }
        }
        engine.service = this
        return START_STICKY
    }

    private fun granted(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    /** Called once a second by the engine (data thread). Only re-posts when the text changes. */
    internal fun update(elapsedS: Double, live: LiveState, mode: RecordMode) {
        val text = when {
            mode == RecordMode.RAW -> "Logging"
            live.lap == 0 -> "Out lap"
            else -> buildString {
                append("Lap ").append(live.lap)
                live.lastLapS?.let { append(" · last ").append(lapTime(it)) }
                live.bestLapS?.let { append(" · best ").append(lapTime(it)) }
            }
        }
        if (text == lastText) return
        lastText = text
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, build(text))
    }

    private fun build(text: String): Notification {
        val stop = PendingIntent.getService(this, 1, Intent(this, RecordingService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
            PendingIntent.getActivity(this, 2, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_lapboard)
            .setContentTitle("Recording")
            .setContentText(text)
            .setWhen(startedAt)
            .setUsesChronometer(true)
            .setShowWhen(true)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(open)
            .addAction(0, "Stop", stop)
            .build()
    }

    internal fun finish() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        wake?.let { if (it.isHeld) it.release() }
        wake = null
        RecorderHolder.engine?.let { if (it.service === this) it.service = null }
        stopSelf()
    }

    override fun onDestroy() {
        wake?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }

    companion object {
        private const val TAG = "LapboardRecService"
        const val CHANNEL = "recording"
        const val NOTIFICATION_ID = 4210
        const val ACTION_STOP = "dev.nullsect0r.lapboard.recorder.STOP"
        private const val EXTRA_VIDEO = "video"
        private const val EXTRA_AUDIO = "audio"

        internal fun startIntent(context: Context, t: Types) = Intent(context, RecordingService::class.java)
            .putExtra(EXTRA_VIDEO, t.video).putExtra(EXTRA_AUDIO, t.audio)

        fun ensureChannel(context: Context) {
            val nm = context.getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CHANNEL) == null) {
                nm.createNotificationChannel(NotificationChannel(CHANNEL, "Recording", NotificationManager.IMPORTANCE_LOW).apply {
                    description = "Shown while a drive is being recorded"
                    setShowBadge(false)
                })
            }
        }

        fun lapTime(s: Double): String {
            val ms = Math.round(s * 1000)
            val m = ms / 60000; val sec = (ms / 1000) % 60; val milli = ms % 1000
            return String.format(Locale.ROOT, "%d:%02d.%03d", m, sec, milli)
        }
    }
}
