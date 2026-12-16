package dev.nullsect0r.lapboard.car

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import androidx.car.app.notification.CarAppExtender
import androidx.car.app.notification.CarPendingIntent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import dev.nullsect0r.lapboard.R
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.nav.TripNavigator

/**
 * Turn notifications on the car while another app fills the car screen during a Navigate trip (NF-3).
 * Only while the car shows something else: the car's own Lapboard screen already shows the turn. Quiet
 * on the phone (a low-importance channel); a heads-up on the car only when the maneuver changes.
 */
object CarNotify {
    private const val CHANNEL = "car_directions"
    private const val ID = 4711
    private var lastKey: String? = null

    fun update(ctx: Context, s: TripNavigator.State, metric: Boolean) {
        val p = s.progress
        val text = CarNav.nextTurn(s)
        if (!s.active || p == null || text == null) { cancel(ctx); return }
        if (ContextCompatPerm.denied(ctx)) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) == null)
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "Directions on the car", NotificationManager.IMPORTANCE_LOW))
        val dist = Fmt.distance(p.toStepM, if (metric) Units.KMH else Units.MPH)
        val changed = lastKey != text
        lastKey = text
        val open = CarPendingIntent.getCarApp(ctx, 0, android.content.Intent().setComponent(
            android.content.ComponentName(ctx, LapboardCarAppService::class.java)), 0)
        val n = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_lapboard)
            .setContentTitle(dist)
            .setContentText(text)
            .setOnlyAlertOnce(!changed)
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
            .extend(CarAppExtender.Builder()
                .setContentTitle(dist).setContentText(text).setSmallIcon(R.drawable.ic_stat_lapboard)
                .setImportance(if (changed) NotificationManagerCompat.IMPORTANCE_HIGH else NotificationManagerCompat.IMPORTANCE_LOW)
                .setContentIntent(open)
                .build())
            .build()
        runCatching { NotificationManagerCompat.from(ctx).notify(ID, n) }
    }

    fun cancel(ctx: Context) {
        lastKey = null
        NotificationManagerCompat.from(ctx).cancel(ID)
    }

    private object ContextCompatPerm {
        fun denied(ctx: Context) = android.os.Build.VERSION.SDK_INT >= 33 &&
            ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    }
}
