package dev.nullsect0r.lapboard.ui.setup

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.MediaRecorder
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.nullsect0r.lapboard.data.def
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.data.VideoBudget
import dev.nullsect0r.lapboard.data.toCore
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.RecordingConfig
import dev.nullsect0r.lapboard.recorder.RecordingState
import dev.nullsect0r.lapboard.recorder.VideoConfig
import dev.nullsect0r.lapboard.recorder.VideoResolution
import dev.nullsect0r.lapboard.ui.AppEvents
import dev.nullsect0r.lapboard.ui.RecorderAccess
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbSwitch
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.Readout
import dev.nullsect0r.lapboard.ui.theme.ScreenHeader
import dev.nullsect0r.lapboard.ui.theme.Section
import dev.nullsect0r.lapboard.ui.theme.Segmented
import dev.nullsect0r.lapboard.ui.theme.SurfaceShape
import dev.nullsect0r.lapboard.ui.theme.TextAction
import dev.nullsect0r.lapboard.ui.theme.ToggleRow
import dev.nullsect0r.lapboard.ui.theme.color
import dev.nullsect0r.lapboard.ui.theme.gutter
import androidx.compose.ui.draw.rotate
import dev.nullsect0r.lapboard.ui.tracks.TrackInfo
import dev.nullsect0r.lapboard.ui.tracks.TrackInfos
import dev.nullsect0r.lapboard.ui.tracks.TrackPickerSheet

/** Modes in picker order with the reason a mode is off in this release (null = available). */
val MODES: List<Triple<RecordMode, String, String?>> = listOf(
    Triple(RecordMode.CIRCUIT, "Circuit", null),
    Triple(RecordMode.SEGMENT, "Point to point", null),
    Triple(RecordMode.DRAG, "Drag", null),
    Triple(RecordMode.TRAIL, "Trail", null),
    Triple(RecordMode.RAW, "Raw", null),
)

/**
 * The Record tab's modes in swipe order (docs/spec/navigate.md "Home"): Circuit, then point to
 * point, Drag and Navigate one swipe each, then Trail and Raw. Navigate records as Raw (same
 * files, same upload) with the trip drawn on top, so it isn't a [RecordMode] of its own.
 */
enum class HomeMode(val label: String, val record: RecordMode) {
    CIRCUIT("Circuit", RecordMode.CIRCUIT),
    SEGMENT("Point to point", RecordMode.SEGMENT),
    DRAG("Drag", RecordMode.DRAG),
    NAVIGATE("Navigate", RecordMode.RAW),
    TRAIL("Trail", RecordMode.TRAIL),
    RAW("Raw", RecordMode.RAW);

    companion object {
        fun of(mode: RecordMode, navigate: Boolean): HomeMode =
            if (navigate) NAVIGATE else entries.first { it.record == mode && it != NAVIGATE }
    }
}

/** The Record tab's last mode, for the app's lifetime (see SetupScreen: survives rotation). */
object RecordTabMemory {
    @Volatile var home: HomeMode? = null
    /** Bumped when Android Auto's navigate intent filled in the Navigate plan ([home] is then NAVIGATE). */
    val carRequests = kotlinx.coroutines.flow.MutableStateFlow(0)
}

/** One line under the mode picker: what the mode times. */
fun modeHint(mode: HomeMode): String =
    if (mode == HomeMode.NAVIGATE) "A one-off trip from here to a destination, with turn-by-turn on a street map. Video, GPS and sensors record as in Raw."
    else modeHint(mode.record)

fun modeHint(mode: RecordMode): String = when (mode) {
    RecordMode.CIRCUIT -> "Laps at the start/finish line, with splits and a live delta."
    RecordMode.SEGMENT -> "Runs from a start to a finish. With no start point, a run starts when you pull away from a stop."
    RecordMode.DRAG -> "Stop for a second, then launch: 60 ft to 1/4 mile times, trap speeds, 0-60."
    RecordMode.TRAIL -> "Pitch and roll from the phone's mount, speed, altitude and climb. Keep still for 2 s at the start."
    RecordMode.RAW -> "GPS, sensors and video with no timing."
}

@Composable
fun SetupScreen(onStart: () -> Unit, onNewTrack: () -> Unit, onOpenTracks: () -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val prefs = repo.prefs
    val controller = remember { RecorderAccess.controller(ctx) }
    val recState by (controller?.state ?: remember { kotlinx.coroutines.flow.MutableStateFlow(RecordingState()) }).collectAsState()

    // The app shell lays the screens out differently in landscape, so rememberSaveable state
    // doesn't survive a rotation: the chosen mode is also kept for the app's lifetime.
    var mode by rememberSaveable { mutableStateOf(RecordTabMemory.home?.record ?: runCatching { RecordMode.valueOf(prefs.defaultMode) }.getOrDefault(RecordMode.CIRCUIT).let { m -> if (MODES.first { it.first == m }.third != null) RecordMode.CIRCUIT else m }) }
    var modeNote by remember { mutableStateOf<String?>(null) }
    var navigate by rememberSaveable { mutableStateOf(RecordTabMemory.home == HomeMode.NAVIGATE) }
    val plan = dev.nullsect0r.lapboard.nav.TripPlans.current
    // a destination from the car (Android Auto connected and on): show it on the Navigate page
    val carRequest by RecordTabMemory.carRequests.collectAsState()
    LaunchedEffect(carRequest) {
        if (carRequest > 0 && RecordTabMemory.home == HomeMode.NAVIGATE) { mode = HomeMode.NAVIGATE.record; navigate = true; modeNote = null }
    }
    val home = HomeMode.of(mode, navigate)
    var auto by rememberSaveable { mutableStateOf(prefs.autoDetectTrack) }
    var chosen by rememberSaveable { mutableStateOf(prefs.selectedTrack) }
    var picker by remember { mutableStateOf(false) }
    var videoOn by rememberSaveable { mutableStateOf(prefs.videoOn) }
    var is4k by rememberSaveable { mutableStateOf(prefs.video4k) }
    var fps by rememberSaveable { mutableIntStateOf(prefs.videoFps) }
    var stab by rememberSaveable { mutableStateOf(prefs.stabilization) }
    var audio by rememberSaveable { mutableStateOf(prefs.audio) }
    var tick by remember { mutableIntStateOf(0) }
    var armed by rememberSaveable { mutableStateOf(false) } // auto start (AutoStartArm.kt)
    // Livestream (docs/spec/live.md): the same prefs as Settings, written straight through.
    val prefTick by remember { prefs.changes() }.collectAsState(0)
    val live = remember(prefTick) { LiveSetup(prefs.liveTelemetry, prefs.liveVideo, prefs.liveQuality, prefs.liveMic) }
    val paired = remember(prefTick) { prefs.paired }

    val tracks by repo.tracks().collectAsState(emptyList())
    val sessions by repo.sessions().collectAsState(emptyList())
    val can4k = remember { supports4k(ctx) }

    val perms = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { tick++ }
    LifecycleResumeEffect(Unit) {
        tick++
        onPauseOrDispose { }
    }
    val readiness = remember(tick, recState.gps) { sample(ctx, repo, controller != null, recState) }
    val locationOk = readiness.location
    DisposableEffect(controller, locationOk) {
        if (locationOk) controller?.watchGps(true)
        onDispose { controller?.watchGps(false) }
    }
    // Refresh battery / storage / heat every few seconds while visible.
    LaunchedEffect(Unit) {
        while (true) {
            kotlinx.coroutines.delay(5000)
            tick++
        }
    }

    val here = recState.gps.lastFix?.let { it.lat to it.lon } ?: remember(tick) { repo.lastLocation()?.let { it.latitude to it.longitude } }
    val infos = remember(tracks, sessions, here) { TrackInfos.build(tracks, sessions, here?.first, here?.second) }
    val trackMode = when (mode) { RecordMode.CIRCUIT -> dev.nullsect0r.lapboard.core.TrackMode.CIRCUIT; RecordMode.SEGMENT -> dev.nullsect0r.lapboard.core.TrackMode.SEGMENT; else -> null }
    val nearest = remember(infos, trackMode) { TrackInfos.nearest(infos, mode = trackMode) }
    val picked: TrackInfo? = if (auto) nearest else infos.firstOrNull { it.track.localId == chosen }
    val timed = mode == RecordMode.CIRCUIT || mode == RecordMode.SEGMENT
    val tapAtLine = timed && picked != null && !picked.hasDefinition

    // The track's best previous lap (map line, delta, sector colours), loaded in the background.
    val refTrack = if (timed && picked != null && picked.hasDefinition) picked.track else null
    val reference by produceState<dev.nullsect0r.lapboard.recorder.TrackReference?>(null, refTrack?.localId, refTrack?.definition, sessions.size) {
        value = refTrack?.let { repo.trackReference(it) }
    }
    // The track's planned route (nav view, turn calls), cached by the tracks sync.
    val routeTrack = if (timed && picked != null) picked.track else null
    val route by produceState<dev.nullsect0r.lapboard.core.Route?>(null, routeTrack?.localId, routeTrack?.serverId) {
        value = routeTrack?.let { repo.trackRoute(it) }
    }

    val liveCam = paired && live.needsCamera
    val liveMic = paired && live.needsMic
    val rows = ReadinessRules.rows(readiness, videoOn, audio, liveCam, liveMic)
    val blocker = ReadinessRules.blocker(readiness, videoOn, audio, liveCam, liveMic)

    fun request(c: Check) {
        val p = when (c) {
            Check.LOCATION, Check.GPS -> arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            Check.CAMERA -> arrayOf(Manifest.permission.CAMERA)
            Check.MIC -> arrayOf(Manifest.permission.RECORD_AUDIO)
            Check.NOTIFICATIONS -> if (Build.VERSION.SDK_INT >= 33) arrayOf(Manifest.permission.POST_NOTIFICATIONS) else emptyArray()
            Check.STORAGE -> {
                ctx.startActivity(Intent(Settings.ACTION_INTERNAL_STORAGE_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                emptyArray()
            }
            else -> emptyArray()
        }
        if (p.isNotEmpty()) perms.launch(p)
    }

    fun config(): RecordingConfig? {
        if (controller == null || blocker != null) return null
        val track = if (timed) picked?.track else null
        return RecordingConfig(
            mode = mode,
            track = track?.toCore(),
            video = VideoConfig(videoOn, if (is4k && can4k) VideoResolution.P2160 else VideoResolution.P1080, fps, stab, audio),
            tapAtLine = tapAtLine,
            referenceLapS = picked?.bestLapS,
            reference = if (track != null && !tapAtLine) reference else null,
            route = if (track != null) route else null,
        )
    }

    fun start() {
        val cfg = config() ?: return
        prefs.videoOn = videoOn
        if (navigate) {
            val dest = plan.dest ?: return
            if (!plan.ready(here)) return
            controller!!.start(cfg)
            dev.nullsect0r.lapboard.nav.TripNavigator.begin(ctx, controller, plan.start, dest, plan.planned, plan.routeError)
            dev.nullsect0r.lapboard.nav.TripPlans.used()
        } else controller!!.start(cfg)
        onStart()
    }

    // Auto start: the button arms; the watcher starts recording at 10 mph.
    val autoStart = prefs.autoStart && dev.nullsect0r.lapboard.recorder.AutoStartDetector.applies(mode)
    LaunchedEffect(autoStart) { if (!autoStart) armed = false }
    AutoStartWatcher(controller, armed) { config() != null && run { armed = false; start(); true } }

    // Volume-up starts through the recorder; follow it to the recording screen.
    AppEvents.setupConfig = { if (navigate) null else config() }
    DisposableEffect(Unit) { onDispose { AppEvents.setupConfig = { null } } }
    LaunchedEffect(recState.phase) {
        if (recState.phase == dev.nullsect0r.lapboard.recorder.RecordingPhase.STARTING || recState.phase == dev.nullsect0r.lapboard.recorder.RecordingPhase.RECORDING) onStart()
    }

    val landscape = LocalConfiguration.current.screenWidthDp > LocalConfiguration.current.screenHeightDp
    val modeName = home.label
    val available = MODES.filter { it.third == null }

    fun pick(h: HomeMode) { mode = h.record; navigate = h == HomeMode.NAVIGATE; modeNote = null; RecordTabMemory.home = h }
    val homeModes = HomeMode.entries.filter { h -> h == HomeMode.NAVIGATE || available.any { it.first == h.record } }

    val modeSection: @Composable () -> Unit = {
        Section("Mode") {
            // six options in a mono face: share the width by label length so "Navigate" stays whole and "Point to point" takes two lines
            Segmented(homeModes.map { it.label to it }, home, { pick(it) }, Modifier.fillMaxWidth(), compact = true, equalWidth = true, wrap = true,
                weights = homeModes.map { when (it) { HomeMode.NAVIGATE, HomeMode.SEGMENT -> 1.15f; HomeMode.CIRCUIT -> 1.05f; HomeMode.TRAIL -> 0.85f; HomeMode.DRAG -> 0.75f; HomeMode.RAW -> 0.7f } })
            Spacer(Modifier.height(10.dp))
            ModePager(homeModes, home, { pick(it) }) { h -> if (h == home) modeNote ?: modeHint(h) else modeHint(h) }
        }
    }

    val trackSection: @Composable () -> Unit = {
        if (navigate) dev.nullsect0r.lapboard.nav.NavigateSetup(plan, here, prefs.units)
        else if (timed) TrackSection(picked, auto, nearest == null && auto, tapAtLine, prefs.units,
            otherKind = if (nearest == null && auto) TrackInfos.nearest(infos)?.takeIf { it.track.def() != null }?.let { it.track.name to (it.track.def()!!.mode == dev.nullsect0r.lapboard.core.TrackMode.SEGMENT) } else null,
            onSwitch = { seg -> pick(if (seg) HomeMode.SEGMENT else HomeMode.CIRCUIT) }, onAuto = { auto = it }, onChange = { picker = true }, onOpenTracks = onOpenTracks)
        else Section("Track", note = "Not needed") {
            Text(
                when (mode) {
                    RecordMode.DRAG -> "Drag timing needs no track: each run starts from a stop and is measured by distance. Any straight, legal place to launch works."
                    RecordMode.TRAIL -> "Trail logs your path with no lap timing. Mount the phone, then keep the vehicle still for 2 s after Start so the level can be captured."
                    else -> "Raw logs GPS, sensors and video with no lap timing. Pick a track later in the session to time it."
                },
                color = Lb.c.muted, style = LbType.body,
            )
        }
    }

    val videoSection: @Composable () -> Unit = {
        VideoSection(
            controller = controller, cameraAllowed = readiness.camera, videoOn = videoOn, is4k = is4k && can4k, can4k = can4k, fps = fps, stab = stab, audio = audio,
            freeBytes = readiness.freeBytes,
            onVideo = { videoOn = it; prefs.videoOn = it }, on4k = { is4k = it }, onFps = { fps = it }, onStab = { stab = it }, onAudio = { audio = it },
            onAllowCamera = { request(Check.CAMERA) },
        )
    }

    val checklist: @Composable () -> Unit = {
        val failing = rows.count { it.required && !it.ok }
        Section("Ready to record", note = if (failing == 0) "All set" else "$failing to fix", noteColor = if (failing == 0) Lb.c.ok else Lb.c.slow) {
            Divider(color = Lb.c.lineStrong)
            rows.forEachIndexed { i, r ->
                if (i > 0) Divider()
                CheckRowView(r) { request(r.check) }
            }
        }
    }

    val livePanel: @Composable () -> Unit = {
        LivestreamPanel(
            live = live, paired = paired, note = live.note(paired, videoOn, fps),
            onOn = { prefs.liveTelemetry = it }, onVideo = { prefs.liveVideo = it },
            onChoice = { prefs.liveQuality = it }, onMic = { prefs.liveMic = it },
        )
    }

    val startButton: @Composable () -> Unit = {
        Column {
            livePanel()
            Spacer(Modifier.height(10.dp))
            // A plain lambda, not ::start: a bound reference kept a stale copy from
            // before tracks loaded and started recordings with no track (integration fix).
            if (armed) ArmedBar(prefs.units, recState.gps.lastFix?.speedMps?.takeIf { recState.gps.hasFix }) { armed = false }
            else if (autoStart) PrimaryButton(blocker ?: "Arm: start at ${autoStartSpeedText(prefs.units)}", { armed = true }, Modifier.fillMaxWidth(), enabled = blocker == null, height = 56.dp, large = true, icon = if (blocker == null) LbIcons.Record else null)
            else if (navigate) {
                val why = blocker ?: when {
                    plan.dest == null -> "Choose a destination"
                    plan.routing -> "Finding a route…"
                    !plan.ready(here) -> "Waiting for GPS"
                    else -> null
                }
                PrimaryButton(why ?: "Go: record and navigate", { start() }, Modifier.fillMaxWidth(), enabled = why == null, height = 56.dp, large = true, icon = if (why == null) LbIcons.Record else null)
            }
            else PrimaryButton(blocker ?: "Start ${modeName.lowercase()}", { start() }, Modifier.fillMaxWidth(), enabled = blocker == null, height = 56.dp, large = true, icon = if (blocker == null) LbIcons.Record else null)
            val hint = when {
                controller == null -> "The recorder isn't in this build yet (${RecorderAccess.error ?: "not available"})."
                navigate && prefs.volumeKeys -> "Volume up stops recording. Starting a trip needs Go."
                prefs.volumeKeys -> "Volume up also starts and stops recording."
                else -> null
            }
            if (hint != null) Text(hint, color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(top = 8.dp))
        }
    }

    val gap = 28.dp
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("Record", modeName + if (timed && picked != null) " · ${picked.track.name}" else "")
        if (!landscape) {
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(top = 4.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(gap)) {
                modeSection()
                trackSection()
                videoSection()
                checklist()
            }
            Divider()
            Box(Modifier.background(Lb.c.bg).padding(horizontal = gutter(), vertical = 12.dp)) { startButton() }
        } else {
            Row(Modifier.weight(1f)) {
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(top = 4.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(gap)) {
                    modeSection()
                    trackSection()
                    checklist()
                }
                Column(Modifier.weight(1f).padding(bottom = 12.dp)) {
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(top = 4.dp)) { videoSection() }
                    Box(Modifier.padding(horizontal = gutter()).padding(top = 8.dp)) { startButton() }
                }
            }
        }
    }

    if (picker) {
        TrackPickerSheet(
            infos = infos, units = prefs.units, selected = picked?.track?.localId,
            onPick = { t ->
                auto = false
                chosen = t?.localId ?: -1
                prefs.selectedTrack = chosen
                // picking a point-to-point track in Circuit (or a circuit in Point to point) switches the mode to fit it
                when (t?.def()?.mode) {
                    dev.nullsect0r.lapboard.core.TrackMode.SEGMENT -> if (mode == RecordMode.CIRCUIT) pick(HomeMode.SEGMENT)
                    dev.nullsect0r.lapboard.core.TrackMode.CIRCUIT -> if (mode == RecordMode.SEGMENT) pick(HomeMode.CIRCUIT)
                    null -> Unit
                }
                picker = false
            },
            onNewHere = { picker = false; onNewTrack() },
            onDismiss = { picker = false },
        )
    }
}

@Composable
private fun TrackSection(
    picked: TrackInfo?,
    auto: Boolean,
    noneNearby: Boolean,
    tapAtLine: Boolean,
    units: dev.nullsect0r.lapboard.data.Units,
    /** The nearest track of the other kind (name, is point to point) when none of this kind is near. */
    otherKind: Pair<String, Boolean>? = null,
    onSwitch: (Boolean) -> Unit = {},
    onAuto: (Boolean) -> Unit,
    onChange: () -> Unit,
    onOpenTracks: () -> Unit,
) {
    Section("Track", trailing = {
        Text("Nearest", color = Lb.c.muted, style = LbType.bodySmall)
        Spacer(Modifier.width(8.dp))
        LbSwitch(auto, onAuto)
    }) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 64.dp).clip(ControlShape).background(Lb.c.panel).border(1.dp, Lb.c.line, ControlShape)
                .clickable(onClickLabel = "Change track", onClick = onChange).padding(start = 14.dp, end = 10.dp, top = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    picked?.track?.name ?: if (noneNearby && otherKind != null) (if (otherKind.second) "No circuit within 2 km" else "No point-to-point track within 2 km") else if (noneNearby) "No track within 2 km" else "No track",
                    // two lines: a long name's end (a direction like "northbound") must stay visible
                    color = Lb.c.fg, style = LbType.title, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
                Text(
                    when {
                        picked != null -> (if (auto) "Nearest · " else "") + (picked.sectors?.let { if (it == 1) "1 sector" else "$it sectors" } ?: "No timing points")
                        noneNearby && otherKind != null -> "${otherKind.first} is ${if (otherKind.second) "point to point" else "a circuit"}: switch below."
                        noneNearby -> "Logging only. Make a track here or pick one."
                        else -> "Logging only, no lap timing."
                    },
                    color = Lb.c.muted, style = LbType.bodySmall,
                )
            }
            Text("Change", color = Lb.c.accentBright, style = LbType.control)
            Icon(LbIcons.ChevronRight, null, tint = Lb.c.accentBright, modifier = Modifier.size(18.dp))
        }
        if (picked == null && otherKind != null) {
            Spacer(Modifier.height(10.dp))
            GhostButton(if (otherKind.second) "Switch to Point to point" else "Switch to Circuit", { onSwitch(otherKind.second) }, Modifier.fillMaxWidth())
        }
        if (picked?.distanceM != null || picked?.bestLapS != null) {
            Spacer(Modifier.height(16.dp))
            Row(Modifier.fillMaxWidth()) {
                if (picked.distanceM != null) Readout(if (picked.track.def()?.start != null) "To the start" else "To the start/finish", Fmt.distance(picked.distanceM, units), Modifier.weight(1f), size = 26)
                if (picked.bestLapS != null) Readout("Your best", Fmt.lap(picked.bestLapS), Modifier.weight(1f), valueColor = Lb.c.pb, size = 26)
            }
        }
        if (tapAtLine) {
            Spacer(Modifier.height(16.dp))
            Note(
                "This track has no timing points. Set them in Tracks, or tap Mark start/finish on the recording screen as you cross the line on your first lap.",
                Tone.SLOW, icon = LbIcons.Info,
            ) { TextAction("Open Tracks", onOpenTracks, Modifier.padding(top = 2.dp)) }
        }
    }
}

@Composable
private fun VideoSection(
    controller: dev.nullsect0r.lapboard.recorder.RecorderController?,
    cameraAllowed: Boolean,
    videoOn: Boolean,
    is4k: Boolean,
    can4k: Boolean,
    fps: Int,
    stab: Boolean,
    audio: Boolean,
    freeBytes: Long,
    onVideo: (Boolean) -> Unit,
    on4k: (Boolean) -> Unit,
    onFps: (Int) -> Unit,
    onStab: (Boolean) -> Unit,
    onAudio: (Boolean) -> Unit,
    onAllowCamera: () -> Unit,
) {
    Section("Video", trailing = { LbSwitch(videoOn, onVideo) }) {
        Box(
            Modifier.fillMaxWidth().then(if (videoOn) Modifier.aspectRatio(16f / 9f) else Modifier.height(64.dp))
                .clip(SurfaceShape).background(Lb.c.panel2).border(1.dp, Lb.c.line, SurfaceShape),
            contentAlignment = Alignment.Center,
        ) {
            when {
                !videoOn -> PreviewNote(LbIcons.VideoOff, "Video off: GPS and sensors only")
                !cameraAllowed -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    PreviewNote(LbIcons.VideoOff, "Camera permission needed for the preview")
                    TextAction("Allow camera", onAllowCamera)
                }
                controller == null -> PreviewNote(LbIcons.VideoOff, "Camera preview needs the recorder")
                else -> CameraPreview(controller)
            }
        }
        if (videoOn) {
            Spacer(Modifier.height(8.dp))
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Resolution", color = Lb.c.fg, style = LbType.bodyStrong)
                    if (!can4k) Text("4K isn't available on this camera", color = Lb.c.muted, style = LbType.bodySmall)
                }
                Segmented(listOf("1080p" to false, "4K" to true), is4k, on4k, enabled = { !it || can4k }, compact = true)
            }
            Divider()
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Frame rate", color = Lb.c.fg, style = LbType.bodyStrong, modifier = Modifier.weight(1f))
                Segmented(listOf("30 fps" to 30, "60 fps" to 60), fps, onFps, compact = true)
            }
            Divider()
            ToggleRow("Stabilization", stab, onStab)
            Divider()
            ToggleRow("Audio", audio, onAudio)
            Divider()
        }
        Spacer(Modifier.height(8.dp))
        Text(VideoBudget.summary(videoOn, is4k, fps, audio, freeBytes), color = Lb.c.muted, style = LbType.bodySmall)
    }
}

@Composable
private fun PreviewNote(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(16.dp)) {
        Icon(icon, null, tint = Lb.c.dim, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(10.dp))
        Text(text, color = Lb.c.muted, style = LbType.bodySmall)
    }
}

@Composable
private fun CameraPreview(controller: dev.nullsect0r.lapboard.recorder.RecorderController) {
    val owner = LocalLifecycleOwner.current
    val ctx = LocalContext.current
    val view = remember { PreviewView(ctx).apply { scaleType = PreviewView.ScaleType.FILL_CENTER } }
    DisposableEffect(owner) {
        runCatching { controller.bindPreview(owner, view.surfaceProvider) }
        onDispose { runCatching { controller.unbindPreview() } }
    }
    AndroidView({ view }, Modifier.fillMaxSize())
}

@Composable
private fun CheckRowView(r: CheckRow, onFix: () -> Unit) {
    val col = r.tone.color()
    val fixable = !r.ok && r.fix != null
    Row(
        Modifier.fillMaxWidth().heightIn(min = if (r.fix != null) 48.dp else 40.dp).then(if (fixable) Modifier.clickable(onClick = onFix) else Modifier).padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Shape as well as colour: dot = fine, diamond = must fix, ring = heads-up.
        Box(Modifier.width(20.dp), contentAlignment = Alignment.CenterStart) {
            when {
                r.ok -> Box(Modifier.size(8.dp).background(col, CircleShape))
                r.required -> Box(Modifier.size(8.dp).rotate(45f).background(col, RoundedCornerShape(1.dp)))
                else -> Box(Modifier.size(9.dp).border(1.5.dp, col, CircleShape))
            }
        }
        Text(r.text, color = if (r.ok) Lb.c.fg else if (r.required) col else Lb.c.fg, style = LbType.body, modifier = Modifier.weight(1f))
        if (r.fix != null && (!r.ok || r.check == Check.STORAGE)) {
            Spacer(Modifier.width(8.dp))
            TextAction(r.fix, onFix)
        } else if (!r.required && !r.ok) {
            Text("Heads-up", color = Lb.c.slow, style = LbType.label.copy(fontSize = 13.sp))
        }
    }
}

/* ---------------------------------------------------------------- sampling */

private fun granted(ctx: Context, p: String) = ContextCompat.checkSelfPermission(ctx, p) == PackageManager.PERMISSION_GRANTED

private fun sample(ctx: Context, repo: Repo, recorder: Boolean, st: RecordingState): Readiness {
    val battery = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val level = battery?.let { b ->
        val l = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val s = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
        if (l >= 0 && s > 0) l * 100 / s else 100
    } ?: 100
    val plugged = (battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0
    val thermal = runCatching { ctx.getSystemService(PowerManager::class.java).currentThermalStatus }.getOrDefault(0)
    return Readiness(
        recorderAvailable = recorder,
        location = granted(ctx, Manifest.permission.ACCESS_FINE_LOCATION),
        gpsFix = st.gps.hasFix,
        gpsAccuracyM = st.gps.accuracyM,
        gpsRateHz = st.gps.rateHz,
        camera = granted(ctx, Manifest.permission.CAMERA),
        mic = granted(ctx, Manifest.permission.RECORD_AUDIO),
        notifications = Build.VERSION.SDK_INT < 33 || granted(ctx, Manifest.permission.POST_NOTIFICATIONS),
        freeBytes = repo.freeBytes(),
        batteryPct = level,
        charging = plugged,
        thermal = thermal,
    )
}

/** Whether the back camera can record 2160p (checked without opening it). */
private fun supports4k(ctx: Context): Boolean = runCatching {
    val cm = ctx.getSystemService(CameraManager::class.java)
    cm.cameraIdList.any { id ->
        val ch = cm.getCameraCharacteristics(id)
        ch.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK &&
            (ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)?.getOutputSizes(MediaRecorder::class.java)?.any { it.width >= 3840 && it.height >= 2160 } ?: false)
    }
}.getOrDefault(false)


/**
 * Livestream on the Record tab, pinned just above Start (docs/spec/live.md): the main switch, and
 * under it while on, Live video with its quality picker and Live mic.
 */
@Composable
internal fun LivestreamPanel(
    live: LiveSetup,
    paired: Boolean,
    note: String?,
    onOn: (Boolean) -> Unit,
    onVideo: (Boolean) -> Unit,
    onChoice: (dev.nullsect0r.lapboard.core.live.LiveChoice) -> Unit,
    onMic: (Boolean) -> Unit,
) {
    val on = live.on && paired
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 44.dp).then(if (paired) Modifier.clickable { onOn(!live.on) } else Modifier),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(8.dp).clip(CircleShape).background(if (on) Lb.c.crit else Lb.c.dim))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text("Livestream", color = if (paired) Lb.c.fg else Lb.c.dim, style = LbType.bodyStrong)
                Text(if (paired) "On your website's Live page" else "Pair first", color = Lb.c.muted, style = LbType.bodySmall,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            LbSwitch(on, if (paired) onOn else null, enabled = paired)
        }
        if (on) {
            Column(Modifier.fillMaxWidth().padding(start = 18.dp)) {
                SubSwitch("Live video", live.video, onVideo)
                if (live.video) {
                    Segmented(LiveSetup.CHOICES, live.choice, onChoice, Modifier.fillMaxWidth().padding(bottom = 4.dp), compact = true, equalWidth = true, wrap = true)
                }
                SubSwitch("Live mic", live.mic, onMic)
            }
        }
        if (note != null && paired) Text(
            note, style = LbType.bodySmall, modifier = Modifier.padding(top = 2.dp),
            color = if (note == LiveSetup.LIMITED_30) Lb.c.slow else Lb.c.muted,
        )
    }
}

@Composable
private fun SubSwitch(title: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable { onChange(!checked) },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(10.dp).height(1.dp).background(Lb.c.lineStrong))
        Spacer(Modifier.width(10.dp))
        Text(title, color = Lb.c.fg, style = LbType.body, modifier = Modifier.weight(1f))
        LbSwitch(checked, onChange)
    }
}


/**
 * The mode as a swipeable card (docs/spec/navigate.md "Home"): swipe to the next mode (Circuit →
 * Point to point → Drag → Navigate → …), dots underneath. Kept in step with the buttons above.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun ModePager(modes: List<HomeMode>, current: HomeMode, onPick: (HomeMode) -> Unit, hint: (HomeMode) -> String) {
    val pager = androidx.compose.foundation.pager.rememberPagerState(modes.indexOf(current).coerceAtLeast(0)) { modes.size }
    // buttons → pager
    LaunchedEffect(current) {
        val i = modes.indexOf(current)
        if (i >= 0 && i != pager.currentPage) pager.animateScrollToPage(i)
    }
    // pager → mode, once a swipe settles
    LaunchedEffect(pager.settledPage) {
        modes.getOrNull(pager.settledPage)?.let { if (it != current) onPick(it) }
    }
    Column(Modifier.fillMaxWidth()) {
        androidx.compose.foundation.pager.HorizontalPager(
            pager, Modifier.fillMaxWidth().clip(SurfaceShape).background(Lb.c.panel).border(1.dp, Lb.c.line, SurfaceShape),
            pageSpacing = 8.dp,
        ) { i ->
            val m = modes[i]
            Column(Modifier.fillMaxWidth().heightIn(min = 92.dp).padding(horizontal = 16.dp, vertical = 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(m.label, color = Lb.c.fg, style = LbType.title, modifier = Modifier.weight(1f))
                    if (i < modes.lastIndex) Text("Swipe for ${modes[i + 1].label.lowercase()}", color = Lb.c.dim, style = LbType.bodySmall)
                    if (i < modes.lastIndex) Icon(LbIcons.ChevronRight, null, tint = Lb.c.dim, modifier = Modifier.size(16.dp))
                }
                Spacer(Modifier.height(4.dp))
                Text(hint(m), color = Lb.c.muted, style = LbType.bodySmall)
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.Center) {
            modes.forEachIndexed { i, _ ->
                val on = i == pager.currentPage
                Box(Modifier.padding(horizontal = 3.dp).size(width = if (on) 16.dp else 6.dp, height = 6.dp).clip(CircleShape)
                    .background(if (on) Lb.c.accent else Lb.c.lineStrong))
            }
        }
    }
}
