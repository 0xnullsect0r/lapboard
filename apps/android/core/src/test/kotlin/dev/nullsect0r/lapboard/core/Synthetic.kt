package dev.nullsect0r.lapboard.core

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * A car driving clockwise round a circle of [radiusM] (1 km across by default) at constant
 * speed. Angles are degrees clockwise from north of the centre; heading = angle + 90.
 */
class Circle(
    val lat0: Double = 45.0,
    val lon0: Double = -123.0,
    val radiusM: Double = 500.0,
    val speedMps: Double = 25.0,
) {
    val lapS: Double get() = 2 * PI * radiusM / speedMps

    /** Position at [angleDeg], [offsetM] further out from the centre. */
    fun at(angleDeg: Double, offsetM: Double = 0.0): Pair<Double, Double> {
        val a = Math.toRadians(angleDeg)
        val r = radiusM + offsetM
        val lat = lat0 + r * cos(a) / M_PER_DEG
        val lon = lon0 + r * sin(a) / (M_PER_DEG * cos(Math.toRadians(lat0)))
        return lat to lon
    }

    fun point(angleDeg: Double, radiusM: Double = 20.0, headingDeg: Double? = null, offsetM: Double = 0.0): TimingPoint {
        val (lat, lon) = at(angleDeg, offsetM)
        return TimingPoint(lat, lon, radiusM, headingDeg)
    }

    /** Fixes at [hz] from [startDeg] for [durationS]; utc starts at [utc0Millis]. */
    fun fixes(startDeg: Double, durationS: Double, hz: Double = 1.0, utc0Millis: Long = 1_796_267_797_000L, t0Nanos: Long = 5_000_000_000L): List<Fix> {
        val n = (durationS * hz).toInt()
        return (0..n).map { i ->
            val t = i / hz
            val ang = startDeg + Math.toDegrees(speedMps * t / radiusM)
            val (lat, lon) = at(ang)
            Fix(
                tNanos = t0Nanos + (t * 1e9).toLong(),
                lat = lat, lon = lon, altM = 100.0 + 5 * sin(Math.toRadians(ang)),
                speedMps = speedMps, headingDeg = normDeg(ang + 90.0), accuracyM = 3.0,
                utcMillis = utc0Millis + (t * 1000).toLong(),
            )
        }
    }
}
