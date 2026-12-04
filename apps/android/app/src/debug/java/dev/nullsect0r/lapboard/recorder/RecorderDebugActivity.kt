package dev.nullsect0r.lapboard.recorder

import android.content.Intent
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.core.Track
import dev.nullsect0r.lapboard.ui.record.RecorderColors
import dev.nullsect0r.lapboard.ui.record.RecordingScreen
import java.io.File
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch

/**
 * DEBUG ONLY test harness for the recorder (never in release builds). Examples:
 *
 *   adb shell am start -n dev.nullsect0r.lapboard/.recorder.RecorderDebugActivity \
 *     --es replay drive.csv --ef speed 10 --es mode raw --ez video true
 *   ... --es mode circuit --ez track_from_replay true --ef replay_start 60
 *   ... --es mode circuit --ez tap_at_line true
 *   ... --es mode segment --ez track_from_replay true   (a circuit header becomes start-on-movement runs)
 *   ... --es mode drag    /  --es mode trail
 *   adb shell am start -n ... --ez stop true      (stop the running recording)
 *   ... --es mode circuit --ez track_from_replay true --es track "Willamina Loop" --ez reference_local true --ef ref_scale 0.1
 *       (the track's best previous lap from the phone's own sessions named like the track, times
 *        scaled to the replay speed, so deltas look like a real-time drive)
 *   ... --es res 4k   (ask for 4K: heat testing with `adb shell cmd thermalservice override-status 3`)
 *   ... --es replay drive.csv --ef speed 20 --ez autostart false --ez hold true
 *       (only install the replay as the GPS, then record through the normal Record screen;
 *        the replay holds at its first fix until that recording starts)
 *
 * Planned routes without a server (docs/spec/navigation.md):
 *   ... --es mode circuit --es route_file willamina.route.json --es track_file willamina.track.json \
 *       --ez route_drive true --ef speed 4 --ef drive_start_m -300 --ef drive_m 30000 --ez synth_ref true
 *       (a synthetic drive along the route: speed from its curvature, up to --ef drive_vmax m/s;
 *        --ef off_from_m / --ef off_to_m leave the road for the off-route state; synth_ref adds a
 *        reference lap a little slower than the drive, with sector history, so deltas and colours show;
 *        --ez sim_time true stamps fixes with drive time, so laps time as if driven at ×1)
 *   layout for screenshots: --es preset CLUSTER | --es panes NAV,OVERVIEW --ef split 0.55 --ez tilt false
 *       --ez top_bar false --ei lookahead 12 --ez sheet true --ez metric true --ez banner false
 *
 * `replay` is a file name in the app's `files/replay/` (push to /data/local/tmp, then
 * `adb shell run-as dev.nullsect0r.lapboard cp /data/local/tmp/x.csv files/replay/`), or absolute. Without
 * it the real GPS is used.
 */
class RecorderDebugActivity : ComponentActivity() {
    private var config: RecordingConfig? = null
    private var stopped by mutableStateOf<String?>(null)
    private var sheetOpen = false

    private fun resolve(name: String): File = File(name).takeIf { it.isAbsolute }
        ?: File(filesDir, "replay/$name").takeIf { it.canRead() }
        ?: File(getExternalFilesDir(null), "replay/$name")

    /** Screenshot layouts from the intent, saved as the recording screen's layout. */
    private fun applyLayout(i: Intent) {
        val prefs = dev.nullsect0r.lapboard.Prefs(this)
        if (i.hasExtra("metric")) prefs.units = if (i.getBooleanExtra("metric", false)) dev.nullsect0r.lapboard.data.Units.KMH else dev.nullsect0r.lapboard.data.Units.MPH
        var l = prefs.recLayout
        i.getStringExtra("preset")?.let { n -> runCatching { dev.nullsect0r.lapboard.ui.record.RecPreset.valueOf(n) }.getOrNull()?.let { l = l.withPreset(it) } }
        i.getStringExtra("panes")?.let { p -> l = l.edited { copy(panes = p.split(',').map { dev.nullsect0r.lapboard.ui.record.RecView.valueOf(it) }) } }
        if (i.hasExtra("split")) l = l.edited { copy(split = i.getFloatExtra("split", 0.5f)) }
        if (i.hasExtra("tilt")) l = l.edited { copy(navTilt = i.getBooleanExtra("tilt", true)) }
        if (i.hasExtra("top_bar")) l = l.edited { copy(topBar = i.getBooleanExtra("top_bar", true)) }
        if (i.hasExtra("lookahead")) l = l.edited { copy(navLookaheadS = i.getIntExtra("lookahead", 12)) }
        if (i.hasExtra("banner")) l = l.edited { copy(turnBanner = i.getBooleanExtra("banner", true)) }
        if (i.hasExtra("heading_up")) l = l.edited { copy(headingUp = i.getBooleanExtra("heading_up", false)) }
        i.getStringExtra("side")?.let { sd -> l = l.edited { copy(side = sd.split(',').filter { it.isNotBlank() }.map { dev.nullsect0r.lapboard.ui.record.RecChannel.valueOf(it) }) } }
        prefs.recLayout = l
        sheetOpen = i.getBooleanExtra("sheet", false)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            androidx.activity.SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            androidx.activity.SystemBarStyle.dark(android.graphics.Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        val controller = Recorder.controller(this)
        handle(intent, controller)
        // route progress in the log (screenshot scripts wait on it): "LapboardRoute s=1234 on=true"
        run {
            lifecycleScope.launch {
                var last = -1L
                controller.state.collect { st ->
                    val p = st.route ?: return@collect
                    val t = st.gps.lastFix?.tNanos ?: return@collect
                    if (t != last) { last = t; android.util.Log.i("LapboardRoute", "s=%.0f on=%b off=%b lap=%d".format(java.util.Locale.ROOT, p.sM, p.onRoute, p.offRoute, st.live.lap)) }
                }
            }
        }
        setContent {
            val id = stopped
            dev.nullsect0r.lapboard.ui.theme.LapboardTheme {
                val prefs = remember { dev.nullsect0r.lapboard.Prefs(this) }
                if (id == null) RecordingScreen(controller, onStopped = { stopped = it }, metric = prefs.units == dev.nullsect0r.lapboard.data.Units.KMH,
                    layout = prefs.recLayout, onLayout = { prefs.recLayout = it }, sheetOpen = sheetOpen)
                else Summary(id)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent, Recorder.controller(this))
    }

    private fun handle(i: Intent, controller: RecorderController) {
        if (i.getBooleanExtra("stop", false)) { controller.stop(); return }
        applyLayout(i)
        // --es seed dec1.csv --es seed_id Log-20261201-195733 --es track "Willamina Loop":
        // copies a log from files/replay/ in as a finished circuit session (a "previous session").
        i.getStringExtra("seed")?.let { name ->
            val id = i.getStringExtra("seed_id") ?: "Log-20000101-000000"
            val dir = SessionStore.dir(this, id).apply { mkdirs() }
            val base = "$id ${i.getStringExtra("track") ?: "Replay Loop"}"
            File(filesDir, "replay/$name").copyTo(File(dir, "$base.csv"), overwrite = true)
            SessionStore.writeMeta(dir, SessionMeta(id, base, System.currentTimeMillis() - 86_400_000L, 0.0, RecordMode.CIRCUIT, null,
                i.getStringExtra("track"), 0, null, false, false, emptyList(), "debug seed"), mapOf("recording" to false, "csvFile" to "$base.csv"))
            android.util.Log.i("LapboardDebug", "seeded $dir")
            return
        }
        val replay = i.getStringExtra("replay")
        var def: dev.nullsect0r.lapboard.core.TrackDefinition? = null
        // a planned route and a track definition from files (the device API's shapes), no server
        val route = i.getStringExtra("route_file")?.let { dev.nullsect0r.lapboard.core.Route.parse(resolve(it).readText()) }
        var fileTrackName: String? = null
        i.getStringExtra("track_file")?.let { name ->
            val o = org.json.JSONObject(resolve(name).readText())
            fileTrackName = o.optString("name").takeIf { it.isNotBlank() }
            def = dev.nullsect0r.lapboard.data.TrackJson.parse(o.optJSONObject("definition") ?: o)
        }
        val speedX = i.getFloatExtra("speed", 1f).toDouble()
        var driveFixes: List<Pair<Double, dev.nullsect0r.lapboard.core.Fix>>? = null
        if (route != null && i.getBooleanExtra("route_drive", false)) {
            val start = i.getFloatExtra("drive_start_m", 0f).toDouble()
            val fixes = RouteDrive.fixes(route, start, i.getFloatExtra("drive_m", route.lengthM.toFloat()).toDouble(),
                vMaxMps = i.getFloatExtra("drive_vmax", 24f).toDouble(),
                offFromM = i.getFloatExtra("off_from_m", -1f).toDouble(), offToM = i.getFloatExtra("off_to_m", -1f).toDouble())
            driveFixes = fixes
            LocationSourceOverride.factory = { ReplayLocationSource({ fixes }, speedX, i.getBooleanExtra("hold", false), i.getBooleanExtra("sim_time", false)) }
        } else if (replay != null) {
            val f = File(replay).takeIf { it.isAbsolute }
                ?: File(filesDir, "replay/$replay").takeIf { it.canRead() }
                ?: File(getExternalFilesDir(null), "replay/$replay")
            val speed = i.getFloatExtra("speed", 1f).toDouble()
            val start = i.getFloatExtra("replay_start", 0f).toDouble()
            val hold = i.getBooleanExtra("hold", false)
            LocationSourceOverride.factory = { ReplayLocationSource(f, speed, start, hold) }
            if (i.getBooleanExtra("track_from_replay", false)) def = ReplayCsv.definition(f)
        } else LocationSourceOverride.factory = null

        val mode = when (i.getStringExtra("mode")) {
            "circuit" -> RecordMode.CIRCUIT; "segment" -> RecordMode.SEGMENT; "drag" -> RecordMode.DRAG
            "trail" -> RecordMode.TRAIL; else -> RecordMode.RAW
        }
        val tap = i.getBooleanExtra("tap_at_line", false)
        // --el track_id N: the server's track id (the website's live map then draws its timing points)
        val trackId = i.getLongExtra("track_id", -1L).takeIf { it > 0 }
        val track = if (mode == RecordMode.CIRCUIT || mode == RecordMode.SEGMENT) Track(trackId, i.getStringExtra("track") ?: fileTrackName ?: "Replay Loop", if (tap) null else def) else null
        val cfg = RecordingConfig(
            mode = mode, track = track,
            video = VideoConfig(
                enabled = i.getBooleanExtra("video", true),
                resolution = if (i.getStringExtra("res") == "4k") VideoResolution.P2160 else VideoResolution.P1080,
                fps = i.getIntExtra("fps", 30),
                audio = i.getBooleanExtra("audio", false),
                stabilization = i.getBooleanExtra("stabilization", true),
            ),
            tapAtLine = tap,
            route = route,
            reference = if (i.getBooleanExtra("synth_ref", false) && route != null && def != null && mode == RecordMode.CIRCUIT)
                synthReference(route, def!!, if (i.getBooleanExtra("sim_time", false)) 1.0 else speedX) else null,
        ).let { it.copy(referenceLapS = it.reference?.lapTimeS) }
        config = cfg
        stopped = null
        val autostart = i.getBooleanExtra("autostart", true)
        if (i.getBooleanExtra("reference_local", false) && track?.definition != null) {
            val scale = i.getFloatExtra("ref_scale", 1f).toDouble()
            Thread {
                val repo = dev.nullsect0r.lapboard.data.Repo.get(this)
                val ref = kotlinx.coroutines.runBlocking {
                    repo.rescan()
                    val entity = dev.nullsect0r.lapboard.data.TrackEntity(serverId = null, name = track.name,
                        definition = dev.nullsect0r.lapboard.data.TrackJson.encode(track.definition), version = 1, isDefault = false, dirty = false, updatedAt = 0)
                    repo.trackReference(entity)
                }?.let { scaled(it, scale) }
                android.util.Log.i("LapboardDebug", "reference: ${ref?.source} lap ${ref?.lapTimeS} line ${ref?.line?.size} splits ${ref?.lap?.splitDistancesM?.toList()} history ${ref?.sectorHistory}")
                val withRef = cfg.copy(reference = ref, referenceLapS = ref?.lapTimeS)
                config = withRef
                runOnUiThread { if (autostart) controller.start(withRef) }
            }.start()
            return
        }
        if (autostart) controller.start(cfg)
    }

    /**
     * A reference lap for screenshots: the synthetic drive over one lap from the start/finish, 0.2 %
     * slower, times divided by the replay speed; sector history around it so the colours vary.
     */
    private fun synthReference(route: dev.nullsect0r.lapboard.core.Route, def: dev.nullsect0r.lapboard.core.TrackDefinition, speedX: Double): TrackReference? {
        val secs = dev.nullsect0r.lapboard.ui.record.RouteSectors(route, def)
        val lap = RouteDrive.fixes(route, secs.lapStartM, route.lengthM - 5, vMaxMps = 24.0)
        if (lap.size < 10) return null
        val lat = DoubleArray(lap.size) { lap[it].second.lat }
        val lon = DoubleArray(lap.size) { lap[it].second.lon }
        val t = DoubleArray(lap.size) { lap[it].first * 1.002 / speedX }
        val sec = IntArray(lap.size) { k -> secs.sectorAt(route.locate(lat[k], lon[k]).first) }
        val prof = dev.nullsect0r.lapboard.core.Core.referenceFromLine(lat, lon, t, sec, def.sectorCount)
        // each sector's reference time, and an invented history around it: some sectors easy to beat, some not
        val hist = HashMap<Int, List<Double>>()
        for (k in 1..def.sectorCount) {
            val idx = sec.indices.filter { sec[it] == k }
            if (idx.size < 2) continue
            val st = t[idx.first()]; val en = if (idx.last() + 1 < t.size) t[idx.last() + 1] else t.last()
            val ref = en - st
            val f = when (k % 3) { 0 -> listOf(1.0, 1.03, 1.06); 1 -> listOf(0.97, 0.99, 1.04); else -> listOf(0.95, 0.96, 0.965) }
            hist[k] = f.map { ref * it }
        }
        val line = List(lap.size) { LinePoint(lat[it], lon[it], sec[it]) }
        return TrackReference(line, prof, hist, "phone", t.last())
    }

    /** Reference times × [k] (a replay at ×10 times laps 10× faster). */
    private fun scaled(r: TrackReference, k: Double): TrackReference = if (k == 1.0) r else r.copy(
        lap = r.lap?.let { l -> dev.nullsect0r.lapboard.core.ReferenceLapData(l.distancesM, DoubleArray(l.timesS.size) { l.timesS[it] * k }, l.splitDistancesM) },
        sectorHistory = r.sectorHistory.mapValues { (_, v) -> v.map { it * k } },
        lapTimeS = r.lapTimeS?.let { it * k },
    )

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean =
        RecorderKeys.onKeyDown(this, keyCode, event) { config } || super.onKeyDown(keyCode, event)

    @androidx.compose.runtime.Composable
    private fun Summary(id: String) {
        val meta = runCatching { SessionStore.readMeta(File(SessionStore.dir(this, id), SessionStore.META_FILE)) }.getOrNull()
        Column(Modifier.fillMaxSize().background(RecorderColors.bg).padding(24.dp)) {
            Text("Saved $id", color = RecorderColors.fg, fontSize = 22.sp)
            Text(meta?.toString() ?: "(no session.json)", color = RecorderColors.muted, fontSize = 14.sp)
        }
    }
}
