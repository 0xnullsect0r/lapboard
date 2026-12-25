package dev.nullsect0r.lapboard.recorder

import android.content.Context
import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.Route
import dev.nullsect0r.lapboard.core.Track
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.data.TrackJson
import dev.nullsect0r.lapboard.ui.record.RouteSectors
import org.json.JSONObject

/**
 * Settings → About → "Demo drive (simulated)" (docs/spec/play.md): the recording screen driven by
 * a synthetic car on "Demo Circuit", a made-up course (assets/demo, from store/tools/demo_circuit.py),
 * so anyone without a car (Play reviewers, the curious) sees live timing, nav and the cluster.
 *
 * Nothing is kept: no camera, no foreground service, no live stream, no upload, and the session's
 * files go to the cache and are deleted when it stops (RecorderImpl checks [RecordingConfig.demo]).
 */
object DemoDrive {
    const val TRACK_NAME = "Demo Circuit"
    /** Laps of driving before the car stops (well over 20 minutes). */
    private const val LAPS = 10
    const val NOTE = "Demo drive: a simulated car on a made-up circuit. Nothing is recorded or uploaded."

    private class Data(val route: Route, val def: TrackDefinition)

    @Volatile private var data: Data? = null

    private fun load(ctx: Context): Data = data ?: run {
        val route = Route.parse(ctx.assets.open("demo/demo.route.json").bufferedReader().readText())
            ?: error("demo route missing")
        val track = JSONObject(ctx.assets.open("demo/demo.track.json").bufferedReader().readText())
        val def = TrackJson.parse(track.getJSONObject("definition")) ?: error("demo track missing")
        Data(route, def).also { data = it }
    }

    /** The recording to start: circuit mode, data only, a reference lap so deltas and sector colours show. */
    fun config(ctx: Context): RecordingConfig {
        val d = load(ctx)
        val ref = synthReference(d.route, d.def, 1.0)
        return RecordingConfig(
            mode = RecordMode.CIRCUIT,
            track = Track(null, TRACK_NAME, d.def),
            video = VideoConfig(enabled = false, resolution = VideoResolution.P1080, fps = 30, audio = false, stabilization = false),
            route = d.route,
            reference = ref,
            referenceLapS = ref?.lapTimeS,
            demo = true,
        )
    }

    /** Fixes of a simulated car driving [r] once from its start (Android Auto's test drive of a planned trip). */
    internal fun along(r: Route): LocationSource = ReplayLocationSource({ RouteDrive.fixes(r, 0.0, r.lengthM) }, 1.0)

    /** Fixes of the simulated car, delivered in real time, starting a little before the line. */
    internal fun source(ctx: Context): LocationSource {
        val d = load(ctx)
        return ReplayLocationSource({ RouteDrive.fixes(d.route, -150.0, d.route.lengthM * LAPS) }, 1.0)
    }

    /**
     * A reference lap: the synthetic drive over one lap from the start/finish, 0.2 % slower, times
     * divided by [speedX] (a replay at ×10 laps 10× faster); a sector history around it so the
     * purple / green / yellow colours vary.
     */
    internal fun synthReference(route: Route, def: TrackDefinition, speedX: Double): TrackReference? {
        val secs = RouteSectors(route, def)
        val lap = RouteDrive.fixes(route, secs.lapStartM, route.lengthM - 5, vMaxMps = 24.0)
        if (lap.size < 10) return null
        val lat = DoubleArray(lap.size) { lap[it].second.lat }
        val lon = DoubleArray(lap.size) { lap[it].second.lon }
        val t = DoubleArray(lap.size) { lap[it].first * 1.002 / speedX }
        val sec = IntArray(lap.size) { k -> secs.sectorAt(route.locate(lat[k], lon[k]).first) }
        val prof = Core.referenceFromLine(lat, lon, t, sec, def.sectorCount)
        val hist = HashMap<Int, List<Double>>()
        for (k in 1..def.sectorCount) {
            val idx = sec.indices.filter { sec[it] == k }
            if (idx.size < 2) continue
            val st = t[idx.first()]
            val en = if (idx.last() + 1 < t.size) t[idx.last() + 1] else t.last()
            val ref = en - st
            val f = when (k % 3) { 0 -> listOf(1.0, 1.03, 1.06); 1 -> listOf(0.97, 0.99, 1.04); else -> listOf(0.95, 0.96, 0.965) }
            hist[k] = f.map { ref * it }
        }
        val line = List(lap.size) { LinePoint(lat[it], lon[it], sec[it]) }
        return TrackReference(line, prof, hist, "phone", t.last())
    }
}
