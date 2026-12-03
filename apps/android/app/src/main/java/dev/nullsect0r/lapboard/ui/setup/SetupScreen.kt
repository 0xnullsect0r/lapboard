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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.VideocamOff
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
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
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbSwitch
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Panel
import dev.nullsect0r.lapboard.ui.theme.Pill
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.ScreenHeader
import dev.nullsect0r.lapboard.ui.theme.color
import dev.nullsect0r.lapboard.ui.theme.dashedBorder
import dev.nullsect0r.lapboard.ui.tracks.TrackInfo
import dev.nullsect0r.lapboard.ui.tracks.TrackInfos
import dev.nullsect0r.lapboard.ui.tracks.TrackPickerSheet

/** Modes in picker order with the reason a mode is off in this release (null = available). */
val MODES: List<Triple<RecordMode, String, String?>> = listOf(
    Triple(RecordMode.CIRCUIT, "Circuit", null),
    Triple(RecordMode.SEGMENT, "Point to point", "Coming in a later update"),
    Triple(RecordMode.DRAG, "Drag", "Coming in a later update"),
    Triple(RecordMode.TRAIL, "Trail", "Coming in a later update"),
    Triple(RecordMode.RAW, "Raw", null),
)

@Composable
fun SetupScreen(onStart: () -> Unit, onNewTrack: () -> Unit, onOpenTracks: () -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val prefs = repo.prefs
    val controller = remember { RecorderAccess.controller(ctx) }
    val recState by (controller?.state ?: remember { kotlinx.coroutines.flow.MutableStateFlow(RecordingState()) }).collectAsState()

    var mode by rememberSaveable { mutableStateOf(runCatching { RecordMode.valueOf(prefs.defaultMode) }.getOrDefault(RecordMode.CIRCUIT).let { m -> if (MODES.first { it.first == m }.third != null) RecordMode.CIRCUIT else m }) }
    var modeNote by remember { mutableStateOf<String?>(null) }
    var auto by rememberSaveable { mutableStateOf(prefs.autoDetectTrack) }
    var chosen by rememberSaveable { mutableStateOf(prefs.selectedTrack) }
    var picker by remember { mutableStateOf(false) }
    var videoOn by rememberSaveable { mutableStateOf(prefs.videoOn) }
    var is4k by rememberSaveable { mutableStateOf(prefs.video4k) }
    var fps by rememberSaveable { mutableIntStateOf(prefs.videoFps) }
    var stab by rememberSaveable { mutableStateOf(prefs.stabilization) }
    var audio by rememberSaveable { mutableStateOf(prefs.audio) }
    var tick by remember { mutableIntStateOf(0) }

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
    val nearest = remember(infos) { TrackInfos.nearest(infos) }
    val picked: TrackInfo? = if (auto) nearest else infos.firstOrNull { it.track.localId == chosen }
    val timed = mode == RecordMode.CIRCUIT || mode == RecordMode.SEGMENT
    val tapAtLine = timed && picked != null && !picked.hasDefinition

    val rows = ReadinessRules.rows(readiness, videoOn, audio)
    val blocker = ReadinessRules.blocker(readiness, videoOn, audio)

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
        )
    }

    fun start() {
        val cfg = config() ?: return
        prefs.videoOn = videoOn
        controller!!.start(cfg)
        onStart()
    }

    // Volume-up starts through the recorder; follow it to the recording screen.
    AppEvents.setupConfig = { config() }
    DisposableEffect(Unit) { onDispose { AppEvents.setupConfig = { null } } }
    LaunchedEffect(recState.phase) {
        if (recState.phase == dev.nullsect0r.lapboard.recorder.RecordingPhase.STARTING || recState.phase == dev.nullsect0r.lapboard.recorder.RecordingPhase.RECORDING) onStart()
    }

    val landscape = LocalConfiguration.current.screenWidthDp > LocalConfiguration.current.screenHeightDp
    val modeName = MODES.first { it.first == mode }.second

    val modeCard: @Composable () -> Unit = {
        Column {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                MODES.forEach { (m, label, reason) ->
                    Pill(label, mode == m, {
                        if (reason == null) {
                            mode = m
                            modeNote = null
                        } else modeNote = "$label: ${reason.lowercase()}."
                    }, enabled = reason == null, sub = if (reason != null) "Later" else null)
                }
            }
            if (modeNote != null) {
                Text(modeNote!!, color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
            }
        }
    }

    val trackCard: @Composable () -> Unit = {
        if (timed) TrackCard(picked, auto, nearest == null && auto, tapAtLine, prefs.units, onAuto = { auto = it }, onChange = { picker = true }, onOpenTracks = onOpenTracks)
        else Panel(tag = "Track", note = "Raw") {
            Text("Raw logs GPS, sensors and video with no lap timing. Pick a track later in Session review to time it.", color = Lb.c.muted, style = LbType.body)
        }
    }

    val videoCard: @Composable () -> Unit = {
        VideoCard(
            controller = controller, cameraAllowed = readiness.camera, videoOn = videoOn, is4k = is4k && can4k, can4k = can4k, fps = fps, stab = stab, audio = audio,
            freeBytes = readiness.freeBytes,
            onVideo = { videoOn = it; prefs.videoOn = it }, on4k = { is4k = it }, onFps = { fps = it }, onStab = { stab = it }, onAudio = { audio = it },
            onAllowCamera = { request(Check.CAMERA) },
        )
    }

    val checklist: @Composable () -> Unit = {
        val failing = rows.count { it.required && !it.ok }
        Panel(tag = "Ready to record", note = if (failing == 0) "All set" else "$failing to fix", noteColor = if (failing == 0) Lb.c.ok else Lb.c.slow, bodyPadding = 0.dp) {
            rows.forEach { r -> CheckRowView(r) { request(r.check) } }
            Spacer(Modifier.height(6.dp))
        }
    }

    val startButton: @Composable () -> Unit = {
        Column {
            PrimaryButton(blocker ?: "Start ${modeName.lowercase()}", { start() }, Modifier.fillMaxWidth(), enabled = blocker == null, height = 64.dp, textSize = 24)
            val hint = when {
                controller == null -> "The recorder isn't in this build yet (${RecorderAccess.error ?: "not available"})."
                prefs.volumeKeys -> "Volume up also starts and stops recording."
                else -> null
            }
            if (hint != null) Text(hint, color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(top = 8.dp, start = 4.dp))
        }
    }

    Column(Modifier.fillMaxSize()) {
        ScreenHeader("Record", modeName + if (timed && picked != null) " · ${picked.track.name}" else "")
        if (!landscape) {
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                modeCard()
                Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    trackCard()
                    videoCard()
                    checklist()
                }
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(Lb.c.line))
            Box(Modifier.background(Lb.c.bg).padding(horizontal = 16.dp, vertical = 12.dp)) { startButton() }
        } else {
            Row(Modifier.weight(1f).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    modeCard()
                    trackCard()
                    checklist()
                }
                Column(Modifier.weight(1f).padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) { videoCard() }
                    startButton()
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
                picker = false
            },
            onNewHere = { picker = false; onNewTrack() },
            onDismiss = { picker = false },
        )
    }
}

@Composable
private fun TrackCard(
    picked: TrackInfo?,
    auto: Boolean,
    noneNearby: Boolean,
    tapAtLine: Boolean,
    units: dev.nullsect0r.lapboard.data.Units,
    onAuto: (Boolean) -> Unit,
    onChange: () -> Unit,
    onOpenTracks: () -> Unit,
) {
    Panel(tag = "Track", headerEnd = {
        Pill("Auto", auto, { onAuto(!auto) })
    }) {
        Row(Modifier.fillMaxWidth().clickable(onClick = onChange).padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                if (auto) LabelText(if (picked != null) "Auto · nearest" else "Auto", color = Lb.c.accent)
                Text(
                    picked?.track?.name ?: if (noneNearby) "No track within 2 km" else "No track",
                    color = Lb.c.fg, style = LbType.heading(26.sp), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Text(
                    when {
                        picked != null -> TrackInfos.describe(picked)
                        noneNearby -> "Logging only. Make a track here or pick one."
                        else -> "Logging only, no lap timing."
                    },
                    color = Lb.c.muted, style = LbType.bodySmall,
                )
            }
            Icon(Icons.Outlined.ChevronRight, "Change track", tint = Lb.c.muted)
        }
        if (picked?.distanceM != null) {
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(Fmt.distance(picked.distanceM, units), color = Lb.c.fg, style = LbType.timing(28.sp))
                Spacer(Modifier.width(8.dp))
                Text("from the start/finish", color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(bottom = 4.dp))
                Spacer(Modifier.weight(1f))
                if (picked.bestLapS != null) {
                    Column(horizontalAlignment = Alignment.End) {
                        LabelText("Best")
                        Text(Fmt.lap(picked.bestLapS), color = Lb.c.pb, style = LbType.timing(28.sp))
                    }
                }
            }
        }
        if (tapAtLine) {
            Spacer(Modifier.height(12.dp))
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(Lb.c.slow.copy(alpha = 0.10f)).border(1.dp, Lb.c.slow.copy(alpha = 0.5f), RoundedCornerShape(10.dp)).padding(12.dp),
            ) {
                Icon(Icons.Outlined.Info, null, tint = Lb.c.slow, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(10.dp))
                Column {
                    Text("This track has no timing points. Set them in Tracks, or tap at the line during your first lap.", color = Lb.c.fg, style = LbType.bodySmall)
                    Text("TAP-AT-LINE ON: a big MARK START/FINISH button shows until you tap it.", color = Lb.c.slow, style = LbType.label, modifier = Modifier.padding(top = 4.dp))
                    Text("Open Tracks", color = Lb.c.accent, style = LbType.labelBold, modifier = Modifier.padding(top = 6.dp).clickable(onClick = onOpenTracks))
                }
            }
        }
        Spacer(Modifier.height(6.dp))
        Text("CHANGE", color = Lb.c.accent, style = LbType.labelBold, modifier = Modifier.clickable(onClick = onChange).padding(vertical = 8.dp))
    }
}

@Composable
private fun VideoCard(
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
    Panel(tag = "Video", headerEnd = { LbSwitch(videoOn, onVideo) }) {
        Box(Modifier.fillMaxWidth().then(if (videoOn) Modifier.aspectRatio(16f / 9f) else Modifier.height(72.dp)).clip(RoundedCornerShape(10.dp)).background(Lb.c.panel2), contentAlignment = Alignment.Center) {
            when {
                !videoOn -> PreviewNote(Icons.Outlined.VideocamOff, "Video off: GPS and sensors only")
                !cameraAllowed -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    PreviewNote(Icons.Outlined.VideocamOff, "Camera permission needed for the preview")
                    Text("ALLOW CAMERA", color = Lb.c.accent, style = LbType.labelBold, modifier = Modifier.clickable(onClick = onAllowCamera).padding(12.dp))
                }
                controller == null -> PreviewNote(Icons.Outlined.VideocamOff, "Camera preview needs the recorder")
                else -> CameraPreview(controller)
            }
            Box(Modifier.matchParentSize().dashedBorder(Lb.c.line, 10.dp))
        }
        if (videoOn) {
        Spacer(Modifier.height(12.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            LabelText("Res", Modifier.width(44.dp))
            Pill("1080p", !is4k, { on4k(false) }, enabled = videoOn)
            Spacer(Modifier.width(8.dp))
            Pill("4K", is4k, { if (can4k) on4k(true) }, enabled = videoOn && can4k, sub = if (!can4k) "Not on this camera" else null)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            LabelText("FPS", Modifier.width(44.dp))
            Pill("30", fps == 30, { onFps(30) }, enabled = videoOn)
            Spacer(Modifier.width(8.dp))
            Pill("60", fps == 60, { onFps(60) }, enabled = videoOn)
        }
        MiniToggle("Stabilization", stab, onStab, videoOn)
        MiniToggle("Audio", audio, onAudio, videoOn)
        }
        Spacer(Modifier.height(6.dp))
        Text(VideoBudget.summary(videoOn, is4k, fps, audio, freeBytes), color = Lb.c.muted, style = LbType.bodySmall)
    }
}

@Composable
private fun MiniToggle(label: String, value: Boolean, on: (Boolean) -> Unit, enabled: Boolean) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(enabled = enabled) { on(!value) }, verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = if (enabled) Lb.c.fg else Lb.c.dim, style = LbType.bodyStrong, modifier = Modifier.weight(1f))
        LbSwitch(value, on, enabled)
    }
}

@Composable
private fun PreviewNote(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(16.dp)) {
        Icon(icon, null, tint = Lb.c.dim, modifier = Modifier.size(28.dp))
        Spacer(Modifier.height(6.dp))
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
        Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(enabled = fixable || (r.fix != null), onClick = onFix).padding(horizontal = 18.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(10.dp).background(col, if (r.ok) CircleShape else RoundedCornerShape(2.dp)))
        Spacer(Modifier.width(14.dp))
        Text(r.text, color = if (r.ok) Lb.c.fg else col, style = LbType.body, modifier = Modifier.weight(1f))
        if (r.fix != null && !r.ok) {
            Spacer(Modifier.width(8.dp))
            Text(r.fix.uppercase(), color = Lb.c.accent, style = LbType.labelBold.copy(fontSize = 13.sp))
        } else if (!r.required && !r.ok) {
            LabelText("Warning", color = Lb.c.slow)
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

