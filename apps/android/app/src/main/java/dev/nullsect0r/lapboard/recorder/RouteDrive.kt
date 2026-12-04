package dev.nullsect0r.lapboard.recorder

import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.Route
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * A synthetic drive (Settings → Demo drive, and RecorderDebugActivity in debug builds) along a planned route: a speed profile from the route's curvature
 * (lateral grip [aLat], capped at [vMaxMps], accelerating at 2 m/s² and braking at 4 m/s²), sampled
 * as 1 Hz fixes. [offFromM]..[offToM] (metres driven) leaves the road sideways by [offM] for the
 * off-route state. Fix times are seconds of the drive (the replay source delivers them in real time).
 */
internal object RouteDrive {
    private const val STEP = 5.0

    fun fixes(
        r: Route, startM: Double, distanceM: Double, vMaxMps: Double = 24.0, aLat: Double = 3.2,
        offFromM: Double = -1.0, offToM: Double = -1.0, offM: Double = 150.0,
    ): List<Pair<Double, Fix>> {
        val loop = r.closed
        val n = (distanceM / STEP).toInt() + 1
        fun sAt(d: Double): Double { val s = startM + d; return if (loop) ((s % r.lengthM) + r.lengthM) % r.lengthM else s.coerceIn(0.0, r.lengthM) }
        // corner speed limit from the heading change over ±15 m
        val v = DoubleArray(n) { i ->
            val s = sAt(i * STEP)
            val a = r.headingAt(s - 15, 3.0); val b = r.headingAt(s + 15, 3.0)
            val dth = Math.toRadians(abs(((b - a + 540) % 360) - 180))
            val radius = if (dth < 1e-3) 1e6 else 30.0 / dth
            min(vMaxMps, sqrt(aLat * radius)).coerceAtLeast(6.0)
        }
        for (i in 1 until n) v[i] = min(v[i], sqrt(v[i - 1] * v[i - 1] + 2 * 2.0 * STEP))
        for (i in n - 2 downTo 0) v[i] = min(v[i], sqrt(v[i + 1] * v[i + 1] + 2 * 4.0 * STEP))
        val kx = cos(Math.toRadians(r.lat0)) * 111_320.0
        val out = ArrayList<Pair<Double, Fix>>()
        var t = 0.0; var nextT = 0.0; var d = 0.0
        var i = 0
        while (i < n - 1) {
            if (t >= nextT) {
                val s = sAt(d)
                var (x, y) = r.pointAt(s)
                val hd = r.headingAt(s, 6.0)
                if (d in offFromM..offToM) {
                    // ease off the road over 100 m and back
                    val k = min(1.0, min(d - offFromM, offToM - d) / 100.0)
                    val h = Math.toRadians(hd)
                    x += cos(h) * offM * k; y -= sin(h) * offM * k
                }
                val lat = r.lat0 + y / 111_320.0
                val lon = r.lon0 + x / kx
                val speed = v[i]
                out += t to Fix(0L, lat, lon, 80.0 + 20 * sin(d / 900.0), speed, hd, 4.0, 0L)
                nextT += 1.0
            }
            val dt = STEP / ((v[i] + v[i + 1]) / 2)
            t += dt; d += STEP; i++
        }
        return out
    }
}
