package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.core.Core
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** Distances via :core, with a local haversine while :core's geo isn't available. */
object Geo {
    @Volatile private var coreWorks: Boolean? = null

    fun distanceM(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        if (coreWorks != false) {
            try {
                return Core.distanceM(lat1, lon1, lat2, lon2).also { coreWorks = true }
            } catch (_: Throwable) {
                coreWorks = false
            }
        }
        return haversine(lat1, lon1, lat2, lon2)
    }

    fun haversine(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val r = 6_371_008.8
        val p1 = Math.toRadians(lat1)
        val p2 = Math.toRadians(lat2)
        val dp = p2 - p1
        val dl = Math.toRadians(lon2 - lon1)
        val a = sin(dp / 2) * sin(dp / 2) + cos(p1) * cos(p2) * sin(dl / 2) * sin(dl / 2)
        return 2 * r * asin(sqrt(a.coerceIn(0.0, 1.0)))
    }
}
