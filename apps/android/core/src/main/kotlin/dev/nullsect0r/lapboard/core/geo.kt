package dev.nullsect0r.lapboard.core

import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/** Mean Earth radius (IUGG), metres. */
internal const val EARTH_RADIUS_M = 6_371_008.8

/** Metres per degree of latitude used for timing-point distances (same constant as the worker). */
internal const val M_PER_DEG = 111_320.0

/** Great-circle distance in metres. */
internal fun haversine(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
    val p1 = Math.toRadians(lat1)
    val p2 = Math.toRadians(lat2)
    val dp = p2 - p1
    val dl = Math.toRadians(lon2 - lon1)
    val a = sin(dp / 2).let { it * it } + cos(p1) * cos(p2) * sin(dl / 2).let { it * it }
    return 2 * EARTH_RADIUS_M * asin(min(1.0, sqrt(a)))
}

/** Initial bearing from point 1 to point 2, degrees in [0, 360), 0 = north. */
internal fun bearingDeg(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
    val p1 = Math.toRadians(lat1)
    val p2 = Math.toRadians(lat2)
    val dl = Math.toRadians(lon2 - lon1)
    val y = sin(dl) * cos(p2)
    val x = cos(p1) * sin(p2) - sin(p1) * cos(p2) * cos(dl)
    return normDeg(Math.toDegrees(atan2(y, x)))
}

/** Absolute difference between two headings, degrees in [0, 180]. */
internal fun headingDiff(a: Double, b: Double): Double = abs(((a - b + 180.0) % 360.0 + 360.0) % 360.0 - 180.0)

internal fun normDeg(d: Double): Double = ((d % 360.0) + 360.0) % 360.0

/** Interpolates between two headings along the shorter arc. */
internal fun lerpHeading(a: Double, b: Double, u: Double): Double {
    val d = ((b - a + 540.0) % 360.0) - 180.0
    return normDeg(a + d * u)
}

/**
 * Equirectangular projection around (lat0, lon0) into metres (x east, y north). Accurate to well
 * under a metre over the few hundred metres timing math needs; uses the worker's metres-per-degree
 * so radius checks agree with it.
 */
internal class LocalProjection(val lat0: Double, val lon0: Double) {
    private val kx = cos(Math.toRadians(lat0)) * M_PER_DEG

    fun x(lon: Double): Double = (lon - lon0) * kx
    fun y(lat: Double): Double = (lat - lat0) * M_PER_DEG
    fun dist(lat: Double, lon: Double): Double {
        val x = x(lon)
        val y = y(lat)
        return sqrt(x * x + y * y)
    }
}
