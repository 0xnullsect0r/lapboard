package dev.nullsect0r.lapboard.recorder

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import dev.nullsect0r.lapboard.core.AttitudeFilter
import dev.nullsect0r.lapboard.core.AttitudeState
import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.Fix
import kotlin.math.exp
import kotlin.math.sqrt

/**
 * Accelerometer and barometer at SENSOR_DELAY_GAME (~50 Hz), turned into what the CSV wants:
 * acceleration in g in the car's frame (X lateral, + = right; Y longitudinal, + = forward;
 * Z vertical, + = up; gravity removed), smoothed over ~0.25 s, and pressure in PSI with the
 * standard-atmosphere pressure altitude.
 *
 * The car frame assumes the usual mount: phone in landscape, back camera looking through the
 * windscreen. "Down" is learned from the first two seconds of samples and then follows slowly
 * (30 s time constant), so a tilted mount still reads 0 g at rest.
 *
 * Also fuses accelerometer + gyroscope into roll / pitch for every mode ([attitude]; the :core
 * complementary filter, docs/spec/recording-screen.md). Feed it GPS fixes with [onFix].
 */
internal class SensorHub(context: Context) : SensorEventListener {
    private val sm = context.getSystemService(SensorManager::class.java)

    private val grav = FloatArray(3)
    private var gravSamples = 0
    private var gravT = 0L
    private val smooth = FloatArray(3)
    private var smoothT = 0L
    @Volatile private var hasAccel = false

    @Volatile var pressureHpa: Float? = null; private set

    /**
     * Every accelerometer sample, on the sensor handler's thread: time (elapsedRealtimeNanos), the
     * raw reading (device axes, m/s², gravity included) and the unsmoothed linear acceleration in
     * the car frame (lateral, longitudinal, vertical; m/s², gravity removed). For drag and trail.
     */
    var onSample: ((Long, Float, Float, Float, Float, Float, Float) -> Unit)? = null

    @Volatile private var att: AttitudeFilter = Core.attitudeFilter()

    /** Starts a session: a fresh attitude filter (the level is captured again) and the sensors. */
    fun start(handler: Handler) {
        att = Core.attitudeFilter()
        sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME, handler) }
        sm.getDefaultSensor(Sensor.TYPE_GYROSCOPE)?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME, handler) }
        sm.getDefaultSensor(Sensor.TYPE_PRESSURE)?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME, handler) }
    }

    fun stop() = sm.unregisterListener(this)

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    override fun onSensorChanged(e: SensorEvent) {
        when (e.sensor.type) {
            Sensor.TYPE_PRESSURE -> pressureHpa = e.values[0]
            Sensor.TYPE_ACCELEROMETER -> {
                att.onAccel(e.timestamp, e.values[0], e.values[1], e.values[2])
                onAccel(e.timestamp, e.values[0], e.values[1], e.values[2])
            }
            Sensor.TYPE_GYROSCOPE -> att.onGyro(e.timestamp, e.values[0], e.values[1], e.values[2])
        }
    }

    private fun onAccel(t: Long, ax: Float, ay: Float, az: Float) {
        // Gravity: plain mean for the first 2 s, then a slow low-pass.
        if (gravSamples < 100) {
            gravSamples++
            grav[0] += (ax - grav[0]) / gravSamples; grav[1] += (ay - grav[1]) / gravSamples; grav[2] += (az - grav[2]) / gravSamples
        } else {
            val k = 1f - exp(-((t - gravT).coerceIn(0, 200_000_000) / 1e9 / 30.0)).toFloat()
            grav[0] += (ax - grav[0]) * k; grav[1] += (ay - grav[1]) * k; grav[2] += (az - grav[2]) * k
        }
        gravT = t
        val gn = sqrt(grav[0] * grav[0] + grav[1] * grav[1] + grav[2] * grav[2]).takeIf { it > 1f } ?: return
        val up = floatArrayOf(grav[0] / gn, grav[1] / gn, grav[2] / gn)
        // Forward = out of the back camera = device −Z, flattened onto the horizontal plane.
        val fz = -1f
        val dotUp = fz * up[2]
        var fwd = floatArrayOf(-dotUp * up[0], -dotUp * up[1], fz - dotUp * up[2])
        var fl = sqrt(fwd[0] * fwd[0] + fwd[1] * fwd[1] + fwd[2] * fwd[2])
        if (fl < 0.2f) { // phone lying flat: use device +Y (top edge) as forward instead
            val d = up[1]
            fwd = floatArrayOf(-d * up[0], 1f - d * up[1], -d * up[2])
            fl = sqrt(fwd[0] * fwd[0] + fwd[1] * fwd[1] + fwd[2] * fwd[2])
        }
        fwd = floatArrayOf(fwd[0] / fl, fwd[1] / fl, fwd[2] / fl)
        val right = floatArrayOf( // fwd × up
            fwd[1] * up[2] - fwd[2] * up[1],
            fwd[2] * up[0] - fwd[0] * up[2],
            fwd[0] * up[1] - fwd[1] * up[0],
        )
        val lx = ax - grav[0]; val ly = ay - grav[1]; val lz = az - grav[2]
        val g = SensorManager.GRAVITY_EARTH
        val lat = (lx * right[0] + ly * right[1] + lz * right[2]) / g
        val lon = (lx * fwd[0] + ly * fwd[1] + lz * fwd[2]) / g
        val vert = (lx * up[0] + ly * up[1] + lz * up[2]) / g
        val k = if (smoothT == 0L) 1f else 1f - exp(-((t - smoothT).coerceIn(0, 200_000_000) / 1e9 / 0.25)).toFloat()
        smoothT = t
        smooth[0] += (lat - smooth[0]) * k; smooth[1] += (lon - smooth[1]) * k; smooth[2] += (vert - smooth[2]) * k
        onSample?.invoke(t, ax, ay, az, lat * g, lon * g, vert * g)
        hasAccel = true
    }

    /** GPS fixes (same thread as the sensors) gate the attitude filter. */
    fun onFix(fix: Fix) = att.onFix(fix)

    /** Fused roll / pitch (null angles until the level is captured: 2 s after the first sample). */
    fun attitude(): AttitudeState = att.state

    /** Smoothed (lateral, longitudinal, vertical) in g, or null before the first sample. */
    fun accelG(): Triple<Float, Float, Float>? = if (hasAccel) Triple(smooth[0], smooth[1], smooth[2]) else null

    /** TrackAddict's "Brake (calculated)": decelerating harder than 0.15 g. */
    fun braking(): Boolean = hasAccel && smooth[1] < -BRAKE_G

    fun pressurePsi(): Float? = pressureHpa?.let { it * 0.0145037738f }
    fun pressureAltFt(): Float? = pressureHpa?.let { SensorManager.getAltitude(SensorManager.PRESSURE_STANDARD_ATMOSPHERE, it) * 3.28084f }

    companion object { const val BRAKE_G = 0.15f }
}
