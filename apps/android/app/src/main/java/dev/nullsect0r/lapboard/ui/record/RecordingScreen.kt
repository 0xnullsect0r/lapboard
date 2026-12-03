package dev.nullsect0r.lapboard.ui.record

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.PowerManager
import android.os.SystemClock
import android.view.Surface
import androidx.camera.view.PreviewView
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.RecorderController
import dev.nullsect0r.lapboard.recorder.RecordingPhase
import dev.nullsect0r.lapboard.recorder.RecordingState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.LocalTime
import java.util.Locale
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min

/** Channels a dashboard box can show (Settings → Dashboard picks three). */
enum class DashChannel { SPEED, LAP_TIME, LAST_LAP, BEST_LAP, PREDICTED, SECTOR, HEADING, ALTITUDE, ACCURACY, CLOCK, DISTANCE }

private val C = RecorderColors
private const val MINUS = "−"

/**
 * The in-car screen: full-screen landscape, kept on, values updated in place (no tickers).
 * [onStopped] gets the saved session id once the recorder has closed the files; if recording
 * failed before anything was saved, the error is shown and Back calls it with "".
 */
@Composable
fun RecordingScreen(
    controller: RecorderController,
    onStopped: (sessionId: String) -> Unit,
    metric: Boolean = false,
    boxes: List<DashChannel>? = null,
) {
    val st by controller.state.collectAsState()
    FullScreenLandscape()

    var now by remember { mutableLongStateOf(SystemClock.elapsedRealtimeNanos()) }
    LaunchedEffect(Unit) { while (true) { now = SystemClock.elapsedRealtimeNanos(); delay(100) } }

    LaunchedEffect(st.phase, st.sessionId) {
        if (st.phase == RecordingPhase.STOPPED) st.sessionId?.let(onStopped)
    }

    // Driven line for the maps; points closer than 4 m are dropped.
    val trace = remember { mutableStateListOf<Fix>() }
    LaunchedEffect(st.gps.lastFix) {
        val f = st.gps.lastFix ?: return@LaunchedEffect
        if (st.phase != RecordingPhase.RECORDING) return@LaunchedEffect
        val last = trace.lastOrNull()
        if (last == null || approxDist(last, f) > 4.0) {
            trace += f
            if (trace.size > 6000) trace.removeRange(0, 1000)
        }
    }

    val mode = st.config?.mode ?: RecordMode.RAW
    val dash = boxes ?: if (mode == RecordMode.RAW) listOf(DashChannel.SPEED, DashChannel.LAP_TIME, DashChannel.CLOCK)
    else listOf(DashChannel.SPEED, DashChannel.LAP_TIME, DashChannel.LAST_LAP)
    val videoFailed = st.warnings.any { it.startsWith("Video stopped") || it.startsWith("No video") || it.startsWith("Video didn't") }
    val showCamera = st.config?.video?.enabled == true && !videoFailed

    Box(Modifier.fillMaxSize().background(C.bg)) {
        Column(Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 6.dp)) {
            StatusStrip(st)
            Spacer(Modifier.height(6.dp))
            Row(Modifier.fillMaxWidth().weight(1f), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                // Readouts stacked on hairlines, no boxes: the numbers are the interface.
                Column(Modifier.fillMaxWidth(0.30f).fillMaxHeight()) {
                    val cells: List<@Composable (Modifier) -> Unit> = when (mode) {
                        RecordMode.DRAG -> listOf(
                            { m -> DashBox(DashChannel.SPEED, st, now, metric, m) },
                            { m -> DragTimerBox(st, now, m) },
                            { m ->
                                val dist = st.drag?.state?.takeIf { it.phase == dev.nullsect0r.lapboard.core.DragPhase.RUNNING }?.distanceM
                                ReadoutBox("Distance", dist?.let { "%.0f".format(Locale.ROOT, if (metric) it else it * 3.28084) } ?: "—",
                                    if (metric) "m" else "ft", if (dist == null) C.dim else C.fg, 56.sp, m)
                            },
                        )
                        RecordMode.TRAIL -> listOf(
                            { m -> DashBox(DashChannel.SPEED, st, now, metric, m) },
                            { m -> DashBox(DashChannel.ALTITUDE, st, now, metric, m) },
                            { m ->
                                val s = st.trail?.state?.summary
                                val k = if (metric) 1.0 else 3.28084
                                ReadoutBox("Climb", s?.let { "%.0f".format(Locale.ROOT, it.climbM * k) } ?: "—", if (metric) "m" else "ft",
                                    if (s == null) C.dim else C.fg, 56.sp, m)
                            },
                        )
                        else -> dash.take(3).map { ch -> { m: Modifier -> DashBox(ch, st, now, metric, m) } }
                    }
                    cells.forEachIndexed { i, cell ->
                        if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(C.line))
                        cell(Modifier.weight(1f).fillMaxWidth())
                    }
                }
                Box(Modifier.weight(1f).fillMaxHeight().padding(bottom = 6.dp).clip(RoundedCornerShape(8.dp)).background(C.panel)) {
                    if (mode == RecordMode.DRAG || mode == RecordMode.TRAIL) {
                        // the timing panel fills the pane; the camera (if on) is a thumbnail
                        val stop: @Composable (Modifier) -> Unit = { m ->
                            HoldToStop(
                                enabled = st.phase == RecordingPhase.RECORDING || st.phase == RecordingPhase.STARTING,
                                stopping = st.phase == RecordingPhase.STOPPING || st.phase == RecordingPhase.STOPPED,
                                onStop = controller::stop,
                                modifier = m,
                            )
                        }
                        if (mode == RecordMode.DRAG) {
                            DragPanel(st, now, metric, Modifier.fillMaxSize()) {
                                // the camera (if on) is a thumbnail above the stop button
                                if (showCamera) Box(Modifier.padding(bottom = 8.dp).size(width = 128.dp, height = 72.dp)
                                    .clip(RoundedCornerShape(6.dp))) { CameraPreview(controller) }
                                stop(Modifier.padding(bottom = 2.dp))
                            }
                        } else {
                            TrailPanel(st, Modifier.fillMaxSize().padding(bottom = 84.dp))
                            if (showCamera) Box(Modifier.align(Alignment.BottomEnd).padding(12.dp).size(width = 128.dp, height = 72.dp)
                                .clip(RoundedCornerShape(6.dp))) { CameraPreview(controller) }
                            stop(Modifier.align(Alignment.BottomStart).padding(16.dp))
                        }
                    } else {
                    if (showCamera) CameraPreview(controller)
                    else TraceMap(trace, st.config?.track?.definition,
                        // Clear of the delta panel (top) and the stop button (bottom-left).
                        Modifier.fillMaxSize().padding(start = 28.dp, end = 28.dp,
                            top = if (st.config?.mode == RecordMode.RAW) 24.dp else 112.dp, bottom = 96.dp), big = true)
                    if (showCamera) LevelIndicator()
                    PaneOverlays(st, now, trace, showCamera, controller)
                    }
                }
            }
        }
        if (st.phase == RecordingPhase.FAILED) FailedOverlay(st.error ?: "Recording failed") { onStopped(st.sessionId ?: "") }
    }
}

// ------------------------------------------------------------------ pane

@Composable
private fun BoxScope.PaneOverlays(st: RecordingState, now: Long, trace: List<Fix>, showCamera: Boolean, controller: RecorderController) {
    val timed = st.config?.mode == RecordMode.CIRCUIT || st.config?.mode == RecordMode.SEGMENT
    val needsLine = st.config?.tapAtLine == true && st.markedFinish == null
    Column(Modifier.align(Alignment.TopCenter).padding(top = 10.dp).fillMaxWidth(0.78f),
        horizontalAlignment = Alignment.CenterHorizontally) {
        if (timed && !needsLine) DeltaPanel(st)
        SectorToast(st, now)
    }

    if (showCamera) {
        Box(Modifier.align(Alignment.BottomEnd).padding(12.dp).size(120.dp).clip(RoundedCornerShape(8.dp))
            .background(C.bg.copy(alpha = 0.85f))) {
            TraceMap(trace, st.config?.track?.definition, Modifier.fillMaxSize().padding(10.dp), big = false)
        }
    }
    LapBanner(st, now, Modifier.align(Alignment.Center).offset(y = 24.dp))
    HoldToStop(
        enabled = st.phase == RecordingPhase.RECORDING || st.phase == RecordingPhase.STARTING,
        stopping = st.phase == RecordingPhase.STOPPING || st.phase == RecordingPhase.STOPPED,
        onStop = controller::stop,
        modifier = Modifier.align(Alignment.BottomStart).padding(16.dp),
    )
    if (needsLine && st.phase == RecordingPhase.RECORDING) {
        MarkButton(enabled = st.gps.hasFix, onClick = controller::markStartFinish,
            modifier = Modifier.align(Alignment.Center).offset(y = (-24).dp))
    }
}

@Composable
private fun DeltaPanel(st: RecordingState) {
    val d = st.live.deltaS?.takeIf { abs(it) >= 0.005 }
    val col = when { st.live.deltaS == null -> C.dim; d == null -> C.fg; d < 0 -> C.ok; else -> C.crit }
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(C.bg.copy(alpha = 0.88f))
        .padding(horizontal = 14.dp, vertical = 8.dp)) {
        DeltaBar(d, Modifier.fillMaxWidth().height(12.dp))
        Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.Bottom) {
            Text(if (d == null) "±0.00" else signed(d), style = RecorderType.timing, fontSize = 36.sp, color = col, maxLines = 1)
            Spacer(Modifier.weight(1f))
            Text("Predicted", style = RecorderType.label, color = C.muted, modifier = Modifier.padding(bottom = 8.dp, end = 10.dp))
            Text(st.live.predictedLapS?.let { lapTenths(it) } ?: "—", style = RecorderType.timing, fontSize = 36.sp,
                color = if (st.live.predictedLapS == null) C.dim else C.fg, maxLines = 1)
        }
    }
}

/** Centre = 0. Ahead grows green to the left, behind grows red to the right; ±2 s fills a side. */
@Composable
private fun DeltaBar(d: Double?, modifier: Modifier) {
    Canvas(modifier) {
        val mid = size.width / 2
        drawRoundRect(C.panel2, cornerRadius = androidx.compose.ui.geometry.CornerRadius(2.dp.toPx()))
        if (d != null) {
            val frac = (abs(d) / 2.0).coerceAtMost(1.0).toFloat()
            val w = mid * frac
            if (d < 0) drawRect(C.ok, Offset(mid - w, 0f), Size(w, size.height))
            else drawRect(C.crit, Offset(mid, 0f), Size(w, size.height))
        }
        drawRect(C.fg, Offset(mid - 1.5f, -2f), Size(3f, size.height + 4f))
    }
}

private data class SplitShown(val lap: Int, val sector: Int, val time: Double, val color: Color, val complete: Boolean, val word: String)

/** "S3 2:26.3" for 3 s after each split; colour against this session's best for that sector. */
@Composable
private fun SectorToast(st: RecordingState, now: Long) {
    // One-sector tracks: the "split" is the lap itself, and the lap banner already says it.
    if (st.config?.track?.definition?.splits.isNullOrEmpty()) return
    val shown = remember(st.recentEvents) { latestSplit(st.recentEvents, now) }
    val s = shown?.second ?: return
    if (now - shown.first > 3_000_000_000L) return
    Row(Modifier.padding(top = 8.dp).graphicsLayer { alpha = if (s.complete) 1f else 0.6f }
        .clip(RoundedCornerShape(4.dp)).background(s.color).padding(horizontal = 18.dp, vertical = 2.dp)
        .semantics { contentDescription = "Sector ${s.sector} ${sectorTime(s.time)}, ${s.word}" },
        verticalAlignment = Alignment.CenterVertically) {
        Text("S${s.sector}", style = RecorderType.timing, fontSize = 26.sp, color = C.bg)
        Spacer(Modifier.width(14.dp))
        Text(sectorTime(s.time), style = RecorderType.timing, fontSize = 34.sp, color = C.bg)
        Spacer(Modifier.width(12.dp))
        Text(s.word, style = RecorderType.label, fontSize = 15.sp, color = C.bg)
    }
}

private fun latestSplit(events: List<Pair<Long, TimingEvent>>, now: Long): Pair<Long, SplitShown>? {
    val best = HashMap<Int, Double>()
    var out: Pair<Long, SplitShown>? = null
    for ((t, e) in events) {
        if (e !is TimingEvent.SectorCompleted) continue
        val prev = best[e.sector]
        val (color, word) = when {
            !e.complete -> C.slow to "missed split"
            prev == null -> C.ok to "first"
            e.timeS < prev -> C.pb to "best"
            e.timeS <= prev * 1.02 -> C.ok to "usual"
            else -> C.slow to "slower"
        }
        if (e.complete && (prev == null || e.timeS < prev)) best[e.sector] = e.timeS
        out = t to SplitShown(e.lap, e.sector, e.timeS, color, e.complete, word)
    }
    return out
}

@Composable
private fun LapBanner(st: RecordingState, now: Long, modifier: Modifier) {
    val ev = st.recentEvents.lastOrNull { it.second is TimingEvent.LapCompleted || it.second is TimingEvent.RunFinished } ?: return
    if (now - ev.first > 4_000_000_000L) return
    // a segment run reads like a lap: "Run 2 · 45.123", purple when it's the best so far
    val (num, time, sessionBest, noun) = when (val e = ev.second) {
        is TimingEvent.LapCompleted -> Quad(e.lap, e.timeS, e.isSessionBest, "lap")
        is TimingEvent.RunFinished -> Quad(e.run, e.timeS, st.live.bestLapS.let { it == null || e.timeS <= it + 0.0005 }, "run")
        else -> return
    }
    val ref = st.config?.referenceLapS
    val personalBest = sessionBest && (ref == null || time < ref)
    val bg = if (personalBest) C.pb else C.bg
    val ink = if (personalBest) C.bg else C.fg
    Column(modifier.clip(RoundedCornerShape(8.dp)).background(bg)
        .then(if (personalBest) Modifier else Modifier.border(1.dp, C.lineStrong, RoundedCornerShape(8.dp)))
        .padding(horizontal = 28.dp, vertical = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(if (personalBest) "Personal best · $noun $num" else "${noun.replaceFirstChar { it.uppercase() }} $num", style = RecorderType.label, fontSize = 17.sp, color = if (personalBest) ink else C.muted)
        Text(lapMillis(time), style = RecorderType.timing, fontSize = 56.sp, color = ink, maxLines = 1)
        if (!personalBest) {
            val best = st.live.bestLapS
            if (best != null && best < time) Row(verticalAlignment = Alignment.Bottom) {
                Text("+${"%.3f".format(Locale.ROOT, time - best)}", style = RecorderType.timing, fontSize = 30.sp, color = C.slow)
                Text(" to your best", style = RecorderType.label, fontSize = 17.sp, color = C.muted, modifier = Modifier.padding(bottom = 5.dp))
            }
        }
    }
}

@Composable
private fun MarkButton(enabled: Boolean, onClick: () -> Unit, modifier: Modifier) {
    val haptic = LocalHapticFeedback.current
    Box(modifier.clip(RoundedCornerShape(8.dp)).background(if (enabled) C.accent else C.panel2)
        .then(if (enabled) Modifier else Modifier.border(1.dp, C.lineStrong, RoundedCornerShape(8.dp)))
        .heightIn(min = 88.dp).widthIn(min = 360.dp)
        .semantics { contentDescription = "Mark start/finish line here" }
        .pointerInput(enabled) { detectTapGestures { if (enabled) { haptic.performHapticFeedback(HapticFeedbackType.LongPress); onClick() } } },
        contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(horizontal = 28.dp)) {
            Text("Mark start/finish", style = RecorderType.label.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold), fontSize = 30.sp, color = if (enabled) C.accentInk else C.muted)
            Text(if (enabled) "Tap as you cross the line" else "Waiting for GPS", style = RecorderType.label, fontSize = 16.sp,
                color = if (enabled) C.accentInk else C.muted)
        }
    }
}

/** Press and hold 1 s; the ring fills, then the recording stops. A bump can't end a session. */
@Composable
private fun HoldToStop(enabled: Boolean, stopping: Boolean, onStop: () -> Unit, modifier: Modifier) {
    val progress = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    Row(modifier.clip(RoundedCornerShape(40.dp)).background(C.bg.copy(alpha = 0.88f)).padding(end = 20.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(64.dp).semantics { contentDescription = "Hold to stop recording" }
            .pointerInput(enabled) {
                detectTapGestures(onPress = {
                    if (!enabled) return@detectTapGestures
                    val job = scope.launch {
                        progress.snapTo(0f)
                        progress.animateTo(1f, tween(1000, easing = LinearEasing))
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        onStop()
                    }
                    tryAwaitRelease()
                    if (progress.value < 1f) { job.cancel(); scope.launch { progress.animateTo(0f, tween(150)) } }
                })
            }, contentAlignment = Alignment.Center) {
            Canvas(Modifier.fillMaxSize()) {
                val sw = 5.dp.toPx()
                drawCircle(C.crit.copy(alpha = 0.35f), radius = size.minDimension / 2 - sw / 2, style = Stroke(sw))
                drawArc(C.crit, -90f, 360f * progress.value, false, topLeft = Offset(sw / 2, sw / 2),
                    size = Size(size.width - sw, size.height - sw), style = Stroke(sw, cap = StrokeCap.Round))
                val sq = size.minDimension * 0.30f
                drawRoundRect(C.crit, Offset(center.x - sq / 2, center.y - sq / 2), Size(sq, sq),
                    androidx.compose.ui.geometry.CornerRadius(4.dp.toPx()))
            }
        }
        Spacer(Modifier.width(10.dp))
        Text(if (stopping) "Saving…" else "Hold to stop", style = RecorderType.label, fontSize = 17.sp,
            color = if (stopping) C.accent else C.fg)
    }
}

// ------------------------------------------------------------------ dashboard boxes

@Composable
private fun DashBox(ch: DashChannel, st: RecordingState, now: Long, metric: Boolean, modifier: Modifier) {
    val live = st.live
    val fix = st.gps.lastFix
    var label: String
    var value: String
    var unit: String? = null
    var color = C.fg
    var size = 56.sp
    var extra: (@Composable () -> Unit)? = null
    when (ch) {
        DashChannel.SPEED -> {
            label = "Speed"; unit = if (metric) "km/h" else "mph"; size = 80.sp
            value = fix?.let { "%.0f".format(Locale.ROOT, it.speedMps * if (metric) 3.6 else 2.2369363) } ?: "–"
            if (!st.gps.hasFix) color = C.dim
        }
        DashChannel.LAP_TIME -> {
            val mode = st.config?.mode
            val segment = mode == RecordMode.SEGMENT
            if (mode != RecordMode.CIRCUIT && !segment) {
                label = "Time"; value = lapTenths(st.elapsedS)
            } else if (segment && live.lapElapsedS == null) {
                val def = st.config?.track?.definition
                label = when {
                    def == null -> "No finish set"
                    def.start == null || def.mode == dev.nullsect0r.lapboard.core.TrackMode.CIRCUIT -> "Run ${live.lap + 1}: stop, then pull away"
                    else -> "Run ${live.lap + 1}: cross the start"
                }
                value = "—"; color = C.dim
            } else if (live.lap == 0 || live.lapElapsedS == null) {
                label = "Out lap"; value = "—"; color = C.dim
            } else {
                label = if (segment) "Run ${live.lap}" else "Lap ${live.lap}"
                val since = fix?.let { ((now - it.tNanos) / 1e9).coerceIn(0.0, 2.0) } ?: 0.0
                value = lapTenths(live.lapElapsedS!! + since)
            }
            size = 64.sp
        }
        DashChannel.LAST_LAP -> {
            label = if (st.config?.mode == RecordMode.SEGMENT) "Last run" else "Last lap"; size = 54.sp
            val last = live.lastLapS
            value = last?.let { lapMillis(it) } ?: "—"
            if (last == null) color = C.dim
            val best = live.bestLapS
            if (last != null && best != null) extra = {
                val isBest = abs(last - best) < 0.0005
                if (isBest) Text("Best", style = RecorderType.label, fontSize = 17.sp, color = C.pb, maxLines = 1)
                else Text("+%.2f".format(Locale.ROOT, last - best), style = RecorderType.timing, fontSize = 28.sp, color = C.slow, maxLines = 1)
            }
        }
        DashChannel.BEST_LAP -> {
            label = if (st.config?.mode == RecordMode.SEGMENT) "Best run" else "Best lap"; size = 48.sp
            value = live.bestLapS?.let { lapMillis(it) } ?: "—"
            color = if (live.bestLapS == null) C.dim else C.pb
        }
        DashChannel.PREDICTED -> {
            label = "Predicted"; size = 52.sp
            value = live.predictedLapS?.let { lapTenths(it) } ?: "—"
            if (live.predictedLapS == null) color = C.dim
        }
        DashChannel.SECTOR -> {
            label = "Sector"; size = 56.sp
            value = if (live.sector == 0) "–" else "S${live.sector}"
        }
        DashChannel.HEADING -> {
            label = "Heading"; unit = "°"; value = fix?.headingDeg?.let { "%.0f".format(Locale.ROOT, it) } ?: "–"
        }
        DashChannel.ALTITUDE -> {
            label = "Altitude"; unit = if (metric) "m" else "ft"
            value = fix?.altM?.let { "%.0f".format(Locale.ROOT, if (metric) it else it * 3.28084) } ?: "–"
        }
        DashChannel.ACCURACY -> {
            label = "GPS accuracy"; unit = "m"
            value = st.gps.accuracyM?.let { "%.0f".format(Locale.ROOT, it) } ?: "–"
            color = gpsColor(st)
        }
        DashChannel.CLOCK -> {
            label = "Clock"; size = 56.sp
            val t = LocalTime.now(); value = "%d:%02d".format(Locale.ROOT, t.hour, t.minute)
        }
        DashChannel.DISTANCE -> {
            label = "Lap distance"; unit = if (metric) "km" else "mi"
            value = "%.2f".format(Locale.ROOT, live.lapDistanceM / if (metric) 1000.0 else 1609.344)
        }
    }
    Column(modifier.padding(top = 8.dp, bottom = 4.dp), verticalArrangement = Arrangement.SpaceBetween) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(label, style = RecorderType.label, color = C.muted, maxLines = 1)
            if (extra != null) { Spacer(Modifier.weight(1f)); extra() }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            FitText(value, RecorderType.timing, size, color, Modifier.weight(1f, fill = false))
            if (unit != null) Text(unit, style = RecorderType.label, fontSize = 17.sp, color = C.muted,
                modifier = Modifier.padding(start = 6.dp, bottom = 12.dp))
        }
    }
}

/** One line that shrinks (never wraps or clips) when a long value meets a narrow box. */
@Composable
private fun FitText(text: String, style: TextStyle, size: TextUnit, color: Color, modifier: Modifier = Modifier) {
    var scale by remember(size, text.length) { mutableFloatStateOf(1f) }
    Text(text, style = style, fontSize = size * scale, color = color, maxLines = 1, softWrap = false,
        overflow = TextOverflow.Clip, modifier = modifier,
        onTextLayout = { if (it.hasVisualOverflow && scale > 0.5f) scale *= 0.92f })
}

// ------------------------------------------------------------------ status strip

@Composable
private fun StatusStrip(st: RecordingState) {
    Row(Modifier.fillMaxWidth().height(30.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(18.dp)) {
        val recording = st.phase == RecordingPhase.RECORDING
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(11.dp).clip(CircleShape).background(if (recording) C.crit else C.dim))
            Spacer(Modifier.width(7.dp))
            Text(when (st.phase) {
                RecordingPhase.STARTING -> "Starting"
                RecordingPhase.STOPPING -> "Saving"
                RecordingPhase.FAILED -> "Failed"
                else -> "Rec"
            }, style = RecorderType.label.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold), fontSize = 15.sp, color = if (recording) C.crit else C.muted)
            Spacer(Modifier.width(8.dp))
            Text(clock(st.elapsedS), style = RecorderType.timing, fontSize = 20.sp, color = C.fg)
        }
        StripItem("GPS", st.gps.let { g ->
            when {
                !g.hasFix -> "No fix"
                g.accuracyM != null -> "±%.0f m".format(Locale.ROOT, g.accuracyM) + (g.rateHz?.let { " · %.0f Hz".format(Locale.ROOT, it) } ?: "")
                else -> "Fix"
            }
        }, gpsColor(st))
        st.storageFreeBytes?.let { b ->
            val gb = b / 1e9
            StripItem("Free", if (gb >= 10) "%.0f GB".format(Locale.ROOT, gb) else "%.1f GB".format(Locale.ROOT, gb),
                when { gb < 2 -> C.crit; gb < 5 -> C.slow; else -> C.fg })
        }
        if (st.thermalStatus >= PowerManager.THERMAL_STATUS_MODERATE) {
            val severe = st.thermalStatus >= PowerManager.THERMAL_STATUS_SEVERE
            StripItem("Phone", if (severe) "Hot" else "Warm", if (severe) C.crit else C.slow)
        }
        Spacer(Modifier.weight(1f))
        val note = st.warnings.lastOrNull()
        if (note != null) Text(note, style = RecorderType.label, fontSize = 14.sp, color = C.slow,
            maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 360.dp))
        else Text(listOfNotNull(st.config?.track?.name, modeName(st.config?.mode)).joinToString(" · "),
            style = RecorderType.label, fontSize = 14.sp, color = C.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun StripItem(label: String, value: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = RecorderType.label, fontSize = 14.sp, color = C.muted)
        Spacer(Modifier.width(6.dp))
        Text(value, style = RecorderType.timing.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold), fontSize = 17.sp, color = color, maxLines = 1)
    }
}

// ------------------------------------------------------------------ camera, map, level

@Composable
private fun CameraPreview(controller: RecorderController) {
    val owner = LocalLifecycleOwner.current
    val ctx = LocalContext.current
    val view = remember { PreviewView(ctx).apply { scaleType = PreviewView.ScaleType.FILL_CENTER } }
    AndroidView({ view }, Modifier.fillMaxSize())
    DisposableEffect(owner) {
        controller.bindPreview(owner, view.surfaceProvider)
        onDispose { controller.unbindPreview() }
    }
}

/** Driven line in cyan, you as a dot, start/finish as a checkered square, splits as numbered circles. */
@Composable
private fun TraceMap(trace: List<Fix>, def: TrackDefinition?, modifier: Modifier, big: Boolean) {
    val measurer = rememberTextMeasurer()
    val numStyle = RecorderType.timing.copy(fontSize = 13.sp, color = C.fg)
    Box(modifier) {
        if (trace.size < 2 && big) {
            Text("Waiting for the first few metres of driving to draw the map", style = RecorderType.label,
                fontSize = 15.sp, color = C.muted, modifier = Modifier.align(Alignment.Center))
        }
        Canvas(Modifier.fillMaxSize()) {
            if (trace.isEmpty()) return@Canvas
            val lat0 = trace.last().lat
            val kx = cos(Math.toRadians(lat0))
            val pts = buildList {
                trace.forEach { add(it.lon * kx to it.lat) }
                def?.finish?.let { add(it.lon * kx to it.lat) }
                def?.splits?.forEach { add(it.lon * kx to it.lat) }
            }
            var minX = pts.minOf { it.first }; var maxX = pts.maxOf { it.first }
            var minY = pts.minOf { it.second }; var maxY = pts.maxOf { it.second }
            val minSpan = 0.0015 // ~150 m: don't zoom into GPS noise when parked
            if (maxX - minX < minSpan) { val c = (maxX + minX) / 2; minX = c - minSpan / 2; maxX = c + minSpan / 2 }
            if (maxY - minY < minSpan) { val c = (maxY + minY) / 2; minY = c - minSpan / 2; maxY = c + minSpan / 2 }
            val sc = min(size.width / (maxX - minX), size.height / (maxY - minY))
            val ox = (size.width - (maxX - minX) * sc) / 2; val oy = (size.height - (maxY - minY) * sc) / 2
            fun p(lat: Double, lon: Double) = Offset((ox + (lon * kx - minX) * sc).toFloat(), (oy + (maxY - lat) * sc).toFloat())
            val path = Path()
            trace.forEachIndexed { i, f -> val o = p(f.lat, f.lon); if (i == 0) path.moveTo(o.x, o.y) else path.lineTo(o.x, o.y) }
            val w = if (big) 4.dp.toPx() else 2.5.dp.toPx()
            drawPath(path, C.accent.copy(alpha = 0.9f), style = Stroke(w, cap = StrokeCap.Round, join = StrokeJoin.Round))
            def?.splits?.forEachIndexed { i, s ->
                val o = p(s.lat, s.lon)
                val r = if (big) 11.dp.toPx() else 4.dp.toPx()
                drawCircle(C.bg, radius = r, center = o)
                drawCircle(C.fg, radius = r, center = o, style = Stroke(1.5.dp.toPx()))
                if (big) {
                    val t = measurer.measure("${i + 1}", numStyle)
                    drawText(t, topLeft = Offset(o.x - t.size.width / 2f, o.y - t.size.height / 2f))
                }
            }
            def?.finish?.let { fp ->
                val o = p(fp.lat, fp.lon)
                val cell = if (big) 5.dp.toPx() else 3.dp.toPx()
                for (r in 0..1) for (c in 0..1) drawRect(if ((r + c) % 2 == 0) C.fg else C.bg,
                    Offset(o.x - cell + c * cell, o.y - cell + r * cell), Size(cell, cell))
            }
            val me = p(trace.last().lat, trace.last().lon)
            drawCircle(C.bg, radius = (if (big) 9.dp else 6.dp).toPx(), center = me)
            drawCircle(C.fg, radius = (if (big) 6.dp else 4.dp).toPx(), center = me)
        }
    }
}

/** Thin horizon line: stays level with the world, turns cyan when the mount is within 1.5°. */
@Composable
private fun BoxScope.LevelIndicator() {
    val ctx = LocalContext.current
    val view = LocalView.current
    var roll by remember { mutableStateOf<Float?>(null) }
    DisposableEffect(Unit) {
        val sm = ctx.getSystemService(SensorManager::class.java)
        val sensor = sm.getDefaultSensor(Sensor.TYPE_GRAVITY) ?: sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        val l = object : SensorEventListener {
            var gx = 0f; var gy = 0f
            override fun onSensorChanged(e: SensorEvent) {
                gx += (e.values[0] - gx) * 0.15f; gy += (e.values[1] - gy) * 0.15f
                val rot = view.display?.rotation ?: Surface.ROTATION_90
                val r = if (rot == Surface.ROTATION_270) atan2(-gy, -gx) else atan2(gy, gx)
                roll = Math.toDegrees(r.toDouble()).toFloat()
            }
            override fun onAccuracyChanged(s: Sensor?, a: Int) {}
        }
        if (sensor != null) sm.registerListener(l, sensor, SensorManager.SENSOR_DELAY_UI)
        onDispose { sm.unregisterListener(l) }
    }
    // Over 30° the phone isn't in a landscape mount (or is lying flat): a horizon means nothing.
    val r = roll?.takeIf { abs(it) <= 30f } ?: return
    val level = abs(r) < 1.5f
    Box(Modifier.align(Alignment.Center).fillMaxWidth(0.34f).height(2.dp).rotate(-r)
        .background((if (level) C.accent else C.fg).copy(alpha = 0.55f)))
    Text("%s%.1f°".format(Locale.ROOT, if (r < 0) MINUS else "+", abs(r)), style = RecorderType.label,
        color = (if (level) C.accent else C.fg).copy(alpha = 0.7f),
        modifier = Modifier.align(Alignment.Center).offset(y = 14.dp))
}

@Composable
private fun FailedOverlay(msg: String, onBack: () -> Unit) {
    Box(Modifier.fillMaxSize().background(C.bg.copy(alpha = 0.92f)), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.widthIn(max = 520.dp)) {
            Text("Recording stopped", style = RecorderType.label.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold), fontSize = 30.sp, color = C.crit)
            Spacer(Modifier.height(8.dp))
            Text(msg, style = RecorderType.label.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Normal), fontSize = 18.sp, color = C.fg)
            Spacer(Modifier.height(20.dp))
            Box(Modifier.clip(RoundedCornerShape(6.dp)).background(C.panel).border(1.dp, C.lineStrong, RoundedCornerShape(6.dp))
                .pointerInput(Unit) { detectTapGestures { onBack() } }.heightIn(min = 48.dp).padding(horizontal = 28.dp, vertical = 14.dp)) {
                Text("Back", style = RecorderType.label, fontSize = 16.sp, color = C.fg)
            }
        }
    }
}

// ------------------------------------------------------------------ window

@Composable
private fun FullScreenLandscape() {
    val view = LocalView.current
    val activity = LocalContext.current.findActivity()
    DisposableEffect(activity) {
        val a = activity ?: return@DisposableEffect onDispose {}
        val oldOrientation = a.requestedOrientation
        a.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        view.keepScreenOn = true
        val ctl = WindowCompat.getInsetsController(a.window, view)
        ctl.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        ctl.hide(WindowInsetsCompat.Type.systemBars())
        onDispose {
            view.keepScreenOn = false
            ctl.show(WindowInsetsCompat.Type.systemBars())
            a.requestedOrientation = oldOrientation
        }
    }
}

private fun Context.findActivity(): Activity? {
    var c: Context? = this
    while (c is ContextWrapper) { if (c is Activity) return c; c = c.baseContext }
    return null
}

// ------------------------------------------------------------------ formatting

private fun gpsColor(st: RecordingState): Color {
    val a = st.gps.accuracyM
    return when { !st.gps.hasFix || a == null -> C.crit; a <= 10 -> C.ok; a <= 25 -> C.slow; else -> C.crit }
}

private fun modeName(m: RecordMode?) = when (m) {
    RecordMode.CIRCUIT -> "Circuit"; RecordMode.SEGMENT -> "Point to point"; RecordMode.DRAG -> "Drag"
    RecordMode.TRAIL -> "Trail"; RecordMode.RAW -> "Raw"; null -> null
}

private data class Quad(val num: Int, val time: Double, val best: Boolean, val noun: String)

private fun signed(d: Double) = (if (d < 0) MINUS else "+") + "%.2f".format(Locale.ROOT, abs(d))

internal fun lapTenths(s: Double): String {
    val t = max(0.0, s); val tenths = (t * 10).toLong()
    val m = tenths / 600; val sec = (tenths / 10) % 60; val d = tenths % 10
    return if (m >= 60) "%d:%02d:%02d.%d".format(Locale.ROOT, m / 60, m % 60, sec, d) else "%d:%02d.%d".format(Locale.ROOT, m, sec, d)
}

internal fun lapMillis(s: Double): String {
    val ms = Math.round(max(0.0, s) * 1000)
    return "%d:%02d.%03d".format(Locale.ROOT, ms / 60000, (ms / 1000) % 60, ms % 1000)
}

private fun sectorTime(s: Double): String = if (s >= 60) lapTenths(s) else "%.1f".format(Locale.ROOT, s)

private fun clock(s: Double): String {
    val t = s.toLong().coerceAtLeast(0)
    return if (t >= 3600) "%d:%02d:%02d".format(Locale.ROOT, t / 3600, (t / 60) % 60, t % 60) else "%d:%02d".format(Locale.ROOT, t / 60, t % 60)
}

private fun approxDist(a: Fix, b: Fix): Double {
    val dy = (a.lat - b.lat) * 111_320.0
    val dx = (a.lon - b.lon) * 111_320.0 * cos(Math.toRadians(a.lat))
    return kotlin.math.sqrt(dx * dx + dy * dy)
}

