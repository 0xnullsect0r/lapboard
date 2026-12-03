package dev.nullsect0r.lapboard.recorder

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Looper
import dev.nullsect0r.lapboard.core.Fix

/** Where fixes come from: the GPS chip, or (debug builds) a replayed RaceRender CSV. */
internal interface LocationSource {
    /** Deliver fixes on [looper]'s thread until [stop]. */
    fun start(looper: Looper, onFix: (Fix) -> Unit)
    fun stop()
    val label: String
}

/** Debug builds install a replay source here (RecorderDebugActivity); release builds never do. */
internal object LocationSourceOverride {
    @Volatile var factory: ((Context) -> LocationSource)? = null
}

internal class GpsLocationSource(context: Context) : LocationSource {
    private val lm = context.getSystemService(LocationManager::class.java)
    private var listener: LocationListener? = null
    override val label = "GPS"

    @SuppressLint("MissingPermission")
    override fun start(looper: Looper, onFix: (Fix) -> Unit) {
        if (listener != null) return
        val l = object : LocationListener {
            override fun onLocationChanged(location: Location) = onFix(location.toFix())
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
            @Deprecated("Deprecated in Java")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        }
        listener = l
        // Fastest the chip offers (most report 1 Hz; some 5–10 Hz).
        runCatching { lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0L, 0f, l, looper) }
            .onFailure { listener = null; throw it }
    }

    override fun stop() {
        listener?.let { runCatching { lm.removeUpdates(it) } }
        listener = null
    }
}

internal fun Location.toFix() = Fix(
    tNanos = elapsedRealtimeNanos,
    lat = latitude,
    lon = longitude,
    altM = if (hasAltitude()) altitude else null,
    speedMps = if (hasSpeed()) speed.toDouble() else 0.0,
    headingDeg = if (hasBearing()) bearing.toDouble() else null,
    accuracyM = if (hasAccuracy()) accuracy.toDouble() else null,
    utcMillis = time,
)
