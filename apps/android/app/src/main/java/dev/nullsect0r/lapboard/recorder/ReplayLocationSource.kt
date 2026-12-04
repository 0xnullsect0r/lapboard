package dev.nullsect0r.lapboard.recorder

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import java.io.File

/**
 * Replayed fixes: Settings → Demo drive (DemoDrive, a synthetic route drive) in every build, and
 * debug builds' RecorderDebugActivity. Feeds the fixes of a RaceRender CSV (a TrackAddict log pushed to the device) to the
 * recorder in real time, or [speed]× faster, starting [startS] seconds into the log. Fix times
 * are the moment of delivery, so at ×10 a 13:29 lap times as ~1:20.9.
 *
 * With [holdUntilRecording] it repeats the first fix once a second until a recording is running,
 * so the normal Record screen (which warms GPS up before Start) can be driven by a replay that
 * still begins at the log's start.
 */
internal class ReplayLocationSource(
    private val load: () -> List<Pair<Double, Fix>>,
    private val speed: Double,
    private val holdUntilRecording: Boolean = false,
    /** Stamp fixes with drive time (not delivery time), so laps time as if driven for real at any replay speed. */
    private val simTime: Boolean = false,
) : LocationSource {
    constructor(file: File, speed: Double, startS: Double, holdUntilRecording: Boolean = false) :
        this({ ReplayCsv.fixes(file).filter { it.first >= startS } }, speed, holdUntilRecording)

    override val label = "Replay ×${speed}"
    private var handler: Handler? = null
    private val fixes by lazy { load() }

    override fun start(looper: Looper, onFix: (Fix) -> Unit) {
        val h = Handler(looper)
        handler = h
        val list = fixes
        if (list.isEmpty()) return
        val t0 = list.first().first
        var up0 = SystemClock.uptimeMillis()
        val simBase = SystemClock.elapsedRealtimeNanos()
        var i = 0
        val recording = { RecorderHolder.engine?.state?.value?.phase == RecordingPhase.RECORDING }
        val step = object : Runnable {
            override fun run() {
                if (handler == null || i >= list.size) return
                val (_, f) = list[i]
                val tn = if (simTime) simBase + ((list[i].first - t0) * 1e9).toLong() else SystemClock.elapsedRealtimeNanos()
                onFix(f.copy(tNanos = tn, utcMillis = System.currentTimeMillis()))
                i++
                if (i < list.size) h.postAtTime(this, up0 + ((list[i].first - t0) / speed * 1000).toLong())
            }
        }
        if (!holdUntilRecording || recording()) { h.post(step); return }
        val hold = object : Runnable {
            override fun run() {
                if (handler == null) return
                if (recording()) {
                    up0 = SystemClock.uptimeMillis()
                    h.post(step)
                    return
                }
                onFix(list[0].second.copy(speedMps = 0.0, tNanos = SystemClock.elapsedRealtimeNanos(), utcMillis = System.currentTimeMillis()))
                h.postDelayed(this, 1000)
            }
        }
        h.post(hold)
    }

    override fun stop() {
        handler?.removeCallbacksAndMessages(null)
        handler = null
    }
}

internal object ReplayCsv {
    /** (log time s, fix) for every GPS_Update row. */
    fun fixes(file: File): List<Pair<Double, Fix>> {
        val out = ArrayList<Pair<Double, Fix>>()
        var idx: Map<String, Int>? = null
        file.bufferedReader().useLines { lines ->
            for (line in lines) {
                if (line.startsWith("#") || line.isBlank()) continue
                if (idx == null) { idx = line.split(',').mapIndexed { i, c -> c.trim('"', ' ') to i }.toMap(); continue }
                val m = idx!!
                val c = line.split(',')
                fun d(name: String) = m[name]?.let { c.getOrNull(it)?.toDoubleOrNull() }
                if (d("GPS_Update") != 1.0) continue
                val t = d("Time") ?: continue
                val lat = d("Latitude") ?: continue
                val lon = d("Longitude") ?: continue
                val mps = d("Speed (MPH)")?.let { it * 0.44704 } ?: d("Speed (KPH)")?.let { it / 3.6 } ?: 0.0
                out += t to Fix(0L, lat, lon, d("Altitude (m)"), mps, d("Heading"), d("Accuracy (m)"), 0L)
            }
        }
        return out
    }

    /** Timing points from the log's header (End Point / Split Point n), radius 20 m. */
    fun definition(file: File): TrackDefinition? {
        val re = Regex("""#\s*(End|Start|Split) Point\s*(\d*):\s*([-\d.]+),\s*([-\d.]+)""")
        var finish: TimingPoint? = null
        var start: TimingPoint? = null
        val splits = sortedMapOf<Int, TimingPoint>()
        file.bufferedReader().useLines { lines ->
            for (line in lines) {
                if (!line.startsWith("#")) break
                val m = re.find(line) ?: continue
                val p = TimingPoint(m.groupValues[3].toDouble(), m.groupValues[4].toDouble(), 20.0)
                when (m.groupValues[1]) {
                    "End" -> finish = p
                    "Start" -> start = p
                    else -> splits[m.groupValues[2].toIntOrNull() ?: (splits.size + 1)] = p
                }
            }
        }
        val f = finish ?: return null
        return TrackDefinition(if (start != null) TrackMode.SEGMENT else TrackMode.CIRCUIT, start, f, splits.values.toList())
    }
}
