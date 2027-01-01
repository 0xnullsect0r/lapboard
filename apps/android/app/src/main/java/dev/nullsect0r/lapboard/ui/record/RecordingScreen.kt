package dev.nullsect0r.lapboard.ui.record

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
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
import androidx.compose.foundation.clickable
import androidx.compose.material3.Icon
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.BoxWithConstraints
import dev.nullsect0r.lapboard.core.Route
import dev.nullsect0r.lapboard.core.RouteFollower
import dev.nullsect0r.lapboard.core.RouteProgress
import dev.nullsect0r.lapboard.recorder.DrivenPoint
import dev.nullsect0r.lapboard.recorder.TurnPhrases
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import dev.nullsect0r.lapboard.ui.common.WindowMode
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.nullsect0r.lapboard.core.DragPhase
import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.data.DragFmt
import dev.nullsect0r.lapboard.recorder.LinePoint
import dev.nullsect0r.lapboard.recorder.LiveSender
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
import kotlin.math.max
import kotlin.math.sqrt

private val C = RecorderColors
private const val MINUS = "−"

/**
 * The in-car screen (docs/spec/recording-screen.md, docs/spec/navigation.md): full-screen
 * landscape, kept on, always dark. An optional top bar of three timing cells; under it one or two
 * panes side by side (Nav, Overview, Cluster, Camera, Gauges, and Drag's / Trail's own panel),
 * split by a draggable divider; optional side readouts over the left pane, the hold-to-stop button
 * and a small status strip. Swiping a pane cycles its view; a long-press opens the layout sheet.
 * [onStopped] gets the saved session id once the recorder has closed the files; if recording
 * failed before anything was saved, the error is shown and Back calls it with "".
 */
@Composable
fun RecordingScreen(
    controller: RecorderController,
    onStopped: (sessionId: String) -> Unit,
    metric: Boolean = false,
    layout: RecLayout = RecLayout(),
    onLayout: (RecLayout) -> Unit = {},
    /** Opens with the layout sheet showing (screenshots, tests). */
    sheetOpen: Boolean = false,
) {
    val st by controller.state.collectAsState()
    FullScreenLandscape()

    var now by remember { mutableLongStateOf(SystemClock.elapsedRealtimeNanos()) }
    LaunchedEffect(Unit) { while (true) { now = SystemClock.elapsedRealtimeNanos(); delay(100) } }

    LaunchedEffect(st.phase, st.sessionId) {
        if (st.phase == RecordingPhase.STOPPED) st.sessionId?.let(onStopped)
    }

    var lay by remember { mutableStateOf(layout) }
    fun setLayout(l: RecLayout) { if (l != lay) { lay = l; onLayout(l) } }
    var sheet by remember { mutableStateOf(sheetOpen) }
    var shareOpen by remember { mutableStateOf(false) }

    val mode = st.config?.mode ?: RecordMode.RAW
    // Navigate (docs/spec/navigate.md): a Raw recording with the trip pane as its mode panel
    val trip by dev.nullsect0r.lapboard.nav.TripNavigator.state.collectAsState()
    val tripOn = trip.active && mode == RecordMode.RAW
    val modePanel = mode == RecordMode.DRAG || mode == RecordMode.TRAIL || tripOn
    // Drag and Trail open on their panel | Nav, Navigate on the trip | Camera (video on) or the trip alone;
    // the others on the saved panes. A pane's swipe is saved in the layout (except with a mode panel).
    var panes by remember(modePanel, tripOn) {
        mutableStateOf(if (tripOn) (if (st.config?.video?.enabled == true) listOf(RecView.MODE, RecView.CAMERA) else listOf(RecView.MODE))
            else RecLayout.openingPanes(lay, modePanel))
    }
    var firstPanes by remember { mutableStateOf(true) }
    LaunchedEffect(lay.panes) { if (firstPanes) firstPanes = false else panes = lay.panes }
    var split by remember { mutableFloatStateOf(lay.split) }
    LaunchedEffect(lay.split) { split = lay.split }
    var flash by remember { mutableStateOf<Pair<Int, Long>?>(null) } // pane index, when its view changed

    fun swipe(i: Int, dir: Int) {
        val views = RecLayout.swipeViews(modePanel, panes.getOrNull(1 - i))
        val next = panes.toMutableList().also { it[i] = RecLayout.cycle(it[i], dir, views) }
        panes = next
        flash = i to SystemClock.elapsedRealtimeNanos()
        if (!modePanel) setLayout(lay.edited { copy(panes = next) })
    }

    val nav = rememberNavData(st, lay)
    // Not on track yet / Out lap / Off track (navigation.md "Track status")
    var everOn by remember { mutableStateOf(false) }
    LaunchedEffect(nav.progress) { nav.progress?.let { if (it.onRoute && !it.offRoute && !it.searching) everOn = true } }
    val status = TrackStatus.of(nav.route != null, nav.progress, everOn, st.config?.mode, st.live.lapElapsedS != null)
    val longPress = Modifier.pointerInput(Unit) { detectTapGestures(onLongPress = { sheet = true }) }
    val stopping = st.phase == RecordingPhase.STOPPING || st.phase == RecordingPhase.STOPPED
    val canStop = st.phase == RecordingPhase.RECORDING || st.phase == RecordingPhase.STARTING
    val stopButton: @Composable (Modifier) -> Unit = { m -> HoldToStop(canStop, stopping, controller::stop, m) }
    val dragHoldsStop = mode == RecordMode.DRAG && RecView.MODE in panes
    val showTop = lay.topBar && RecView.CLUSTER !in panes

    Box(Modifier.fillMaxSize().background(NavColors.bg)) {
        Column(Modifier.fillMaxSize()) {
            if (showTop) {
                TopBar(st, now, metric, lay, longPress)
                GlowLine(Modifier.fillMaxWidth().height(1.dp))
            }
            BoxWithConstraints(Modifier.fillMaxWidth().weight(1f)) {
                val total = maxWidth
                val two = panes.size == 2
                val leftW = if (two) total * split else total
                Row(Modifier.fillMaxSize()) {
                    panes.forEachIndexed { i, v ->
                        if (i == 1) Box(Modifier.width(1.dp).fillMaxHeight().background(NavColors.panelEdge))
                        val w = if (!two) total else if (i == 0) leftW else total - leftW - 1.dp
                        Box(Modifier.width(w).fillMaxHeight().clipToBounds().then(longPress).then(swipeModifier(v, i, ::swipe))) {
                            Pane(v, st, now, metric, lay, controller, nav, status,
                                insetStart = if (i == 0) 88.dp else 0.dp,
                                insetEnd = if (i == panes.lastIndex) 300.dp else 0.dp,
                                sideOver = i == 0 && lay.side.isNotEmpty() && v in SIDE_VIEWS,
                                stop = if (dragHoldsStop && v == RecView.MODE) stopButton else null)
                            val f = flash
                            if (f != null && f.first == i && now - f.second < 1_200_000_000L) {
                                Pill(v.label, NavColors.text, Modifier.align(Alignment.Center))
                            }
                        }
                    }
                }
                if (two) DividerHandle(leftW, total, onDrag = { split = it }, onDone = { setLayout(lay.edited { copy(split = split) }) })
                if (lay.side.isNotEmpty() && panes.first() in SIDE_VIEWS) {
                    SideReadouts(st, now, metric, lay.side, Modifier.align(Alignment.TopStart).padding(start = 12.dp, top = 12.dp))
                }
                // top right, clear of the turn banner in the middle of a nav pane
                LapBanner(st, now, Modifier.align(Alignment.TopEnd).padding(top = 12.dp, end = 12.dp))
                if (!dragHoldsStop) stopButton(Modifier.align(Alignment.BottomStart).padding(start = 12.dp, bottom = 12.dp))
                StatusStrip(st, now, Modifier.align(Alignment.BottomEnd).padding(end = 12.dp, bottom = 12.dp))
                if (st.liveOn) {
                    // share the live drive (docs/spec/accounts.md "Sharing"); the account must be verified to go live
                    val unverified by dev.nullsect0r.lapboard.Api.unverified.collectAsState()
                    Column(Modifier.align(Alignment.BottomEnd).padding(end = 12.dp, bottom = 52.dp), horizontalAlignment = Alignment.End) {
                        if (unverified) Text(
                            dev.nullsect0r.lapboard.core.ServerErrors.UNVERIFIED, style = RecorderType.label, fontSize = 13.sp, color = C.slow,
                            modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(C.bg.copy(alpha = 0.86f)).padding(horizontal = 10.dp, vertical = 6.dp).widthIn(max = 320.dp),
                        )
                        Spacer(Modifier.height(6.dp))
                        Row(
                            Modifier.clip(RoundedCornerShape(6.dp)).background(C.bg.copy(alpha = 0.86f)).clickable(onClickLabel = "Share the live drive") { shareOpen = true }
                                .heightIn(min = 40.dp).padding(horizontal = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(dev.nullsect0r.lapboard.ui.theme.LbIcons.Share, null, tint = C.fg, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Share live", style = RecorderType.label.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold), fontSize = 13.sp, color = C.fg)
                        }
                    }
                }
                val needsLine = st.config?.tapAtLine == true && st.markedFinish == null
                if (needsLine && st.phase == RecordingPhase.RECORDING) {
                    MarkButton(enabled = st.gps.hasFix, onClick = controller::markStartFinish,
                        modifier = Modifier.align(Alignment.Center).offset(y = (-24).dp))
                }
            }
        }
        if (sheet) RecSheet(lay, ::setLayout) { sheet = false }
        if (shareOpen) dev.nullsect0r.lapboard.ui.share.ShareSheet("Your drive", dev.nullsect0r.lapboard.ui.share.liveShares(st.sessionId)) { shareOpen = false }
        if (st.phase == RecordingPhase.FAILED) FailedOverlay(st.error ?: "Recording failed") { onStopped(st.sessionId ?: "") }
    }
}

/** Views the side readouts are drawn over (the left pane's). */
private val SIDE_VIEWS = setOf(RecView.NAV, RecView.OVERVIEW, RecView.CAMERA)

/** A horizontal swipe on a pane cycles its view: left = next, right = previous. */
private fun swipeModifier(v: RecView, i: Int, onSwipe: (Int, Int) -> Unit): Modifier = Modifier.pointerInput(v, i) {
    var dx = 0f
    detectHorizontalDragGestures(
        onDragStart = { dx = 0f },
        onDragEnd = { if (abs(dx) > 70.dp.toPx()) onSwipe(i, if (dx < 0) 1 else -1) },
        onDragCancel = { dx = 0f },
    ) { change, d -> dx += d; change.consume() }
}

/** The divider between two panes: drag it to change the split (0.3–0.7 of the width); saved when let go. */
@Composable
private fun BoxScope.DividerHandle(leftW: androidx.compose.ui.unit.Dp, total: androidx.compose.ui.unit.Dp, onDrag: (Float) -> Unit, onDone: () -> Unit) {
    var x by remember { mutableFloatStateOf(0f) }
    val density = androidx.compose.ui.platform.LocalDensity.current
    Box(Modifier.align(Alignment.TopStart).offset(x = leftW - 14.dp).width(28.dp).fillMaxHeight()
        .semantics { contentDescription = "Pane divider, drag to resize" }
        .pointerInput(total) {
            detectHorizontalDragGestures(
                onDragStart = { x = with(density) { leftW.toPx() } },
                onDragEnd = onDone,
            ) { change, d ->
                change.consume()
                x += d
                onDrag((x / with(density) { total.toPx() }).coerceIn(0.3f, 0.7f))
            }
        }) {
        Box(Modifier.align(Alignment.Center).width(4.dp).height(44.dp).clip(RoundedCornerShape(2.dp)).background(NavColors.panelEdge))
    }
}

/** A thin line glowing blue in the middle, BMW style. */
@Composable
internal fun GlowLine(modifier: Modifier) {
    Box(modifier.background(androidx.compose.ui.graphics.Brush.horizontalGradient(
        listOf(NavColors.frame.copy(alpha = 0.08f), NavColors.frame.copy(alpha = 0.7f), NavColors.frame.copy(alpha = 0.08f)))))
}

/** What the nav, overview and cluster views draw from: the route (or the best-lap line), progress on it, sectors. */
internal class NavData(
    val route: Route?,
    val planned: Boolean,
    val progress: RouteProgress?,
    val sectors: RouteSectors?,
    val overviewLine: List<LinePoint>?,
    val driven: List<DrivenPoint>,
)

@Composable
private fun rememberNavData(st: RecordingState, lay: RecLayout): NavData {
    val driven = remember(st.drivenCount) { st.driven?.snapshot().orEmpty() }
    val mode = st.config?.mode
    val timedMode = mode == RecordMode.CIRCUIT || mode == RecordMode.SEGMENT
    // A new track: once the first lap (or run) is timed, its own line becomes the reference.
    val firstLapDone = timedMode && st.live.lastLapS != null
    val ownLine = remember(firstLapDone) {
        if (!firstLapDone) null
        else st.driven?.snapshot().orEmpty().filter { it.lap == 1 }.map { LinePoint(it.lat, it.lon, it.sector.coerceAtLeast(1)) }.takeIf { it.size >= 2 }
    }
    val refLine = if (timedMode) st.config?.reference?.line?.takeIf { it.size >= 2 } ?: ownLine else null
    val planned = st.config?.route
    val def = st.config?.track?.definition
    val lineRoute = remember(refLine) { if (planned == null) RouteSectors.lineRoute(refLine) else null }
    val route = planned ?: lineRoute
    val sectors = remember(route, def) { route?.let { RouteSectors(it, def) } }
    // without a planned route the recorder doesn't follow; follow the best-lap line here
    val follower = remember(lineRoute) { lineRoute?.let { RouteFollower(it) } }
    val fix = st.gps.lastFix
    val localProgress = remember(fix, follower) { if (follower != null && fix != null) runCatching { follower.onFix(fix) }.getOrNull() else null }
    val progress = if (planned != null) st.route else localProgress
    val overview = remember(sectors, planned) { if (planned != null) sectors?.line() else null } ?: refLine
    return NavData(route, planned != null, progress, sectors, overview, driven)
}

@Composable
private fun Pane(
    v: RecView, st: RecordingState, now: Long, metric: Boolean, lay: RecLayout, controller: RecorderController, nav: NavData, status: TrackStatus,
    insetStart: androidx.compose.ui.unit.Dp, insetEnd: androidx.compose.ui.unit.Dp, sideOver: Boolean, stop: (@Composable (Modifier) -> Unit)?,
) {
    val units = if (metric) dev.nullsect0r.lapboard.data.Units.KMH else dev.nullsect0r.lapboard.data.Units.MPH
    val opts = NavOptions(lay.navLookaheadS, lay.navTilt, lay.cornerNumbers, lay.turnBanner, lay.sectorColours)
    val timing = st.live.lapElapsedS != null
    when (v) {
        RecView.NAV -> if (lay.navStreets) TrackStreetNav(nav, st, status, opts, units, insetStart, insetEnd, sideOver)
            else NavView(nav.route, nav.planned, nav.progress, nav.sectors, nav.driven, st.gps.lastFix, st.sectors, timing, opts, units,
                Modifier.fillMaxSize(), bottomInsetStart = insetStart, bottomInsetEnd = insetEnd, bannerEnd = sideOver, status = status)
        RecView.OVERVIEW -> OverviewPage(st, now, lay, nav, sideOver)
        RecView.CLUSTER -> {
            val left = lay.clusterLeft.map { cellFor(it, st, now, metric) }
            val right = lay.clusterRight.map { cellFor(it, st, now, metric) }
            val road = nav.progress?.takeIf { nav.planned && it.onRoute }?.roadName?.let { TurnPhrases.displayRoad(it) } ?: ""
            ClusterView(left, right, road, Modifier.fillMaxSize(), bottomInsetStart = insetStart, bottomInsetEnd = insetEnd) { m ->
                NavView(nav.route, nav.planned, nav.progress, nav.sectors, nav.driven, st.gps.lastFix, st.sectors, timing, opts, units, m,
                    showRoadName = false, background = false, status = status)
            }
        }
        RecView.CAMERA -> CameraPage(st, controller)
        RecView.GAUGES -> GaugesPage(st, now, metric)
        RecView.MODE -> when (st.config?.mode) {
            RecordMode.DRAG -> DragPanel(st, now, metric, Modifier.fillMaxSize()) { stop?.invoke(Modifier.padding(bottom = 40.dp)) } // clear of the status strip
            RecordMode.TRAIL -> TrailPanel(st, Modifier.fillMaxSize().padding(bottom = 84.dp))
            else -> if (dev.nullsect0r.lapboard.nav.TripNavigator.state.collectAsState().value.active) TripPane(st, controller, metric, insetStart)
                else GaugesPage(st, now, metric)
        }
    }
}

// ------------------------------------------------------------------ cells

/** What a cell shows: a sentence-case label, the value (timing numerals), its colour, an optional unit. */
internal data class Cell(val label: String, val value: String, val color: Color, val unit: String? = null)

/** Seconds since the last fix (0..2), so running clocks move between 1 Hz fixes. */
private fun sinceFix(st: RecordingState, now: Long) = st.gps.lastFix?.let { ((now - it.tNanos) / 1e9).coerceIn(0.0, 2.0) } ?: 0.0

private fun deltaColor(d: Double?) = when { d == null -> C.dim; abs(d) < 0.005 -> C.fg; d < 0 -> C.ok; else -> C.crit }

/** A channel's current value. */
internal fun cellFor(ch: RecChannel, st: RecordingState, now: Long, metric: Boolean): Cell {
    val live = st.live
    val fix = st.gps.lastFix
    val segment = st.config?.mode == RecordMode.SEGMENT
    val timing = live.lapElapsedS != null
    return when (ch) {
        RecChannel.SECTOR_DELTA -> {
            val held = st.sectors.last?.takeIf { now - it.atNanos in 0..3_000_000_000L }
            when {
                held != null -> Cell("S${held.sector}", held.deltaS?.let { signed(it) } ?: sectorTime(held.timeS), toneColor(held.tone))
                timing && live.sector > 0 -> Cell("S${live.sector}", live.sectorDeltaS?.let { signed(it) } ?: "—", deltaColor(live.sectorDeltaS))
                else -> Cell("Sector", "—", C.dim)
            }
        }
        RecChannel.PREDICTED -> Cell(if (segment) "Predicted run" else "Predicted", live.predictedLapS?.let { lapTenths(it) } ?: "—",
            if (live.predictedLapS == null) C.dim else deltaColor(live.deltaS))
        RecChannel.LAP_CLOCK -> when {
            timing -> Cell(if (segment) "Run ${live.lap}" else "Lap ${live.lap}", lapTenths(live.lapElapsedS!! + sinceFix(st, now)), C.fg)
            // same word as the car: a point-to-point run is armed until the start gate
            segment -> {
                val start = st.config?.track?.definition?.start
                val d = if (start != null && fix != null) dev.nullsect0r.lapboard.data.Geo.distanceM(fix.lat, fix.lon, start.lat, start.lon) else null
                Cell("To start", d?.let { dev.nullsect0r.lapboard.data.Fmt.distance(it, if (metric) dev.nullsect0r.lapboard.data.Units.KMH else dev.nullsect0r.lapboard.data.Units.MPH) } ?: "—", C.dim)
            }
            st.config?.mode == RecordMode.CIRCUIT -> Cell("Out lap", "—", C.dim)
            else -> Cell("Time", lapTenths(st.elapsedS), C.fg)
        }
        RecChannel.LAP_DELTA -> Cell("Lap delta", live.deltaS?.let { signed(it) } ?: "—", deltaColor(live.deltaS))
        RecChannel.SPEED -> Cell("Speed", fix?.let { speedText(it.speedMps, metric) } ?: "—", if (st.gps.hasFix) C.fg else C.dim, if (metric) "km/h" else "mph")
        RecChannel.LAST_LAP -> Cell(if (segment) "Last run" else "Last lap", live.lastLapS?.let { lapMillis(it) } ?: "—",
            if (live.lastLapS == null) C.dim else if (live.bestLapS != null && abs(live.lastLapS!! - live.bestLapS!!) < 0.0005) C.pb else C.fg)
        RecChannel.BEST_LAP -> Cell(if (segment) "Best run" else "Best lap", live.bestLapS?.let { lapMillis(it) } ?: "—", if (live.bestLapS == null) C.dim else C.pb)
        RecChannel.LEAN -> Cell("Lean", st.attitude?.rollDeg?.let { lean(it) } ?: "—", if (st.attitude?.rollDeg == null) C.dim else C.fg)
        RecChannel.PITCH -> Cell("Pitch", st.attitude?.pitchDeg?.let { angle(it) } ?: "—", if (st.attitude?.pitchDeg == null) C.dim else C.fg)
        RecChannel.GFORCE -> Cell("G-force", st.gForce?.let { (a, b) -> "%.2f".format(Locale.ROOT, sqrt((a * a + b * b).toDouble())) } ?: "—",
            if (st.gForce == null) C.dim else C.fg, "g")
        RecChannel.ALTITUDE -> Cell("Altitude", fix?.altM?.let { "%.0f".format(Locale.ROOT, if (metric) it else it * 3.28084) } ?: "—",
            if (fix?.altM == null) C.dim else C.fg, if (metric) "m" else "ft")
        RecChannel.ACCURACY -> Cell("GPS accuracy", st.gps.accuracyM?.let { "±%.0f".format(Locale.ROOT, it) } ?: "—", gpsColor(st), "m")
        RecChannel.DISTANCE -> Cell("Distance", "%.2f".format(Locale.ROOT, st.distanceM / if (metric) 1000.0 else 1609.344), C.fg, if (metric) "km" else "mi")
        RecChannel.CLOCK -> { val t = LocalTime.now(); Cell("Clock", "%d:%02d".format(Locale.ROOT, t.hour, t.minute), C.fg) }
    }
}

/** The top bar's three cells: the layout's channels in Circuit and Segment, each mode's own numbers otherwise. */
internal fun topCells(st: RecordingState, now: Long, metric: Boolean, lay: RecLayout): List<Cell> {
    val speed = cellFor(RecChannel.SPEED, st, now, metric)
    return when (st.config?.mode) {
        RecordMode.DRAG -> {
            val d = st.drag?.state
            val elapsed = dragElapsed(st, now)
            val timer = when {
                elapsed != null -> Cell("Run ${d!!.run}", lapTenths(elapsed), C.fg)
                d?.phase == DragPhase.STAGED && st.gps.hasFix -> Cell("Staged", "Ready", C.ok)
                else -> {
                    val q = d?.lastRun?.let { it.splits["quarter"] ?: it.splits["eighth"] }
                    if (q != null) Cell(if (d.lastRun!!.splits.containsKey("quarter")) "Last 1/4 mile" else "Last 1/8 mile", DragFmt.time(q.timeS), C.fg)
                    else Cell("Launch timer", "—", C.dim)
                }
            }
            val dist = d?.takeIf { it.phase == DragPhase.RUNNING }?.distanceM
            listOf(speed, timer, Cell("Distance", dist?.let { "%.0f".format(Locale.ROOT, if (metric) it else it * 3.28084) } ?: "—",
                if (dist == null) C.dim else C.fg, if (metric) "m" else "ft"))
        }
        RecordMode.TRAIL -> {
            val s = st.trail?.state?.summary
            val k = if (metric) 1.0 else 3.28084
            listOf(speed, cellFor(RecChannel.ALTITUDE, st, now, metric),
                Cell("Climb", s?.let { "%.0f".format(Locale.ROOT, it.climbM * k) } ?: "—", if (s == null) C.dim else C.fg, if (metric) "m" else "ft"))
        }
        RecordMode.RAW, null -> listOf(speed, Cell("Time", clock(st.elapsedS), C.fg), cellFor(RecChannel.DISTANCE, st, now, metric))
        else -> lay.top.map { cellFor(it, st, now, metric) }
    }
}

@Composable
private fun TopBar(st: RecordingState, now: Long, metric: Boolean, lay: RecLayout, longPress: Modifier) {
    val cells = topCells(st, now, metric, lay)
    Row(Modifier.fillMaxWidth().height(88.dp).background(NavColors.bg).then(longPress).semantics { contentDescription = cells.joinToString(", ") { "${it.label} ${it.value}" } },
        verticalAlignment = Alignment.CenterVertically) {
        cells.forEachIndexed { i, c ->
            if (i > 0) Box(Modifier.width(1.dp).fillMaxHeight().padding(vertical = 16.dp).background(NavColors.panelEdge))
            Row(Modifier.weight(1f).fillMaxHeight().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Center) {
                Text(c.label, style = RecorderType.label, fontSize = 19.sp, color = NavColors.label, maxLines = 1, modifier = Modifier.padding(end = 12.dp, top = 6.dp))
                FitText(c.value, RecorderType.timing, 60.sp, if (c.color == C.fg) NavColors.text else c.color, Modifier.weight(1f, fill = false))
                if (c.unit != null) Text(c.unit, style = RecorderType.label, fontSize = 16.sp, color = NavColors.label, modifier = Modifier.padding(start = 6.dp, top = 14.dp))
            }
        }
    }
}

/** Boxes over the left edge of the map and camera views. */
@Composable
private fun SideReadouts(st: RecordingState, now: Long, metric: Boolean, channels: List<RecChannel>, modifier: Modifier) {
    Column(modifier.widthIn(min = 132.dp, max = 190.dp).clip(RoundedCornerShape(8.dp)).background(NavColors.panel.copy(alpha = 0.86f))
        .border(1.dp, NavColors.panelEdge.copy(alpha = 0.7f), RoundedCornerShape(8.dp))
        .padding(horizontal = 14.dp, vertical = 6.dp)) {
        channels.forEachIndexed { i, ch ->
            if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(NavColors.panelEdge))
            val c = cellFor(ch, st, now, metric)
            Column(Modifier.padding(vertical = 4.dp)) {
                Text(c.label, style = RecorderType.label, fontSize = 14.sp, color = NavColors.label, maxLines = 1)
                Row(verticalAlignment = Alignment.Bottom) {
                    FitText(c.value, RecorderType.timing, 40.sp, if (c.color == C.fg) NavColors.text else c.color, Modifier.weight(1f, fill = false))
                    if (c.unit != null) Text(c.unit, style = RecorderType.label, fontSize = 14.sp, color = NavColors.label, modifier = Modifier.padding(start = 4.dp, bottom = 7.dp))
                }
            }
        }
    }
}

// ------------------------------------------------------------------ pages

/** The whole route (or best-lap line) fitted to the pane: the v0.6 map view, now drawing the planned route when there is one. */
@Composable
private fun OverviewPage(st: RecordingState, now: Long, lay: RecLayout, nav: NavData, sideOver: Boolean) {
    var heading by remember { mutableStateOf<Double?>(null) }
    val fix = st.gps.lastFix
    if (fix != null && fix.speedMps > 2.0 && fix.headingDeg != null) heading = fix.headingDeg
    val car = fix?.let { Triple(it.lat, it.lon, heading) }
    TrackMap(
        line = nav.overviewLine, driven = nav.driven, def = st.config?.track?.definition, board = st.sectors,
        timing = st.live.lapElapsedS != null, liveSector = st.live.sector, car = car,
        headingUp = lay.headingUp, colours = lay.sectorColours, nowNanos = now,
        modifier = Modifier.fillMaxSize().padding(start = if (sideOver) 150.dp else 12.dp, end = 12.dp, top = 8.dp, bottom = 44.dp),
    )
}

@Composable
private fun CameraPage(st: RecordingState, controller: RecorderController) {
    val videoFailed = st.warnings.any { it.startsWith("Video stopped") || it.startsWith("No video") || it.startsWith("Video didn't") }
    val on = st.config?.video?.enabled == true && !videoFailed
    Box(Modifier.fillMaxSize().clipToBounds()) {
        if (on) {
            CameraPreview(controller)
            LevelIndicator()
        } else {
            Text(if (videoFailed) "The camera stopped. Data logging carries on." else "Video is off for this recording.",
                style = RecorderType.label, fontSize = 18.sp, color = C.muted, modifier = Modifier.align(Alignment.Center))
        }
    }
}

/** Big speed on the left, a grid of readouts on the right. */
@Composable
private fun GaugesPage(st: RecordingState, now: Long, metric: Boolean) {
    val timed = st.config?.mode == RecordMode.CIRCUIT || st.config?.mode == RecordMode.SEGMENT
    val grid = if (timed) listOf(RecChannel.LAP_CLOCK, RecChannel.LAST_LAP, RecChannel.BEST_LAP, RecChannel.LEAN, RecChannel.PITCH, RecChannel.GFORCE)
    else listOf(RecChannel.LAP_CLOCK, RecChannel.DISTANCE, RecChannel.ALTITUDE, RecChannel.LEAN, RecChannel.PITCH, RecChannel.GFORCE)
    Row(Modifier.fillMaxSize().padding(start = 24.dp, end = 24.dp, top = 8.dp, bottom = 84.dp)) {
        val sp = cellFor(RecChannel.SPEED, st, now, metric)
        Column(Modifier.weight(0.9f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
            Text("Speed", style = RecorderType.label, fontSize = 19.sp, color = C.muted)
            Row(verticalAlignment = Alignment.Bottom) {
                FitText(sp.value, RecorderType.timing, 150.sp, sp.color, Modifier.weight(1f, fill = false))
                Text(sp.unit ?: "", style = RecorderType.label, fontSize = 22.sp, color = C.muted, modifier = Modifier.padding(start = 8.dp, bottom = 26.dp))
            }
        }
        Box(Modifier.width(1.dp).fillMaxHeight().background(C.line))
        Column(Modifier.weight(1.1f).fillMaxHeight().padding(start = 20.dp)) {
            grid.chunked(2).forEachIndexed { r, row ->
                if (r > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(C.line))
                Row(Modifier.fillMaxWidth().weight(1f)) {
                    row.forEach { ch ->
                        val c = cellFor(ch, st, now, metric)
                        Column(Modifier.weight(1f).fillMaxHeight().padding(end = 12.dp), verticalArrangement = Arrangement.Center) {
                            Text(c.label, style = RecorderType.label, fontSize = 15.sp, color = C.muted, maxLines = 1)
                            Row(verticalAlignment = Alignment.Bottom) {
                                FitText(c.value, RecorderType.timing, 44.sp, c.color, Modifier.weight(1f, fill = false))
                                if (c.unit != null) Text(c.unit, style = RecorderType.label, fontSize = 15.sp, color = C.muted, modifier = Modifier.padding(start = 4.dp, bottom = 8.dp))
                            }
                        }
                    }
                }
            }
        }
    }
}

// ------------------------------------------------------------------ status strip

@Composable
private fun StatusStrip(st: RecordingState, now: Long, modifier: Modifier) {
    Row(modifier.clip(RoundedCornerShape(6.dp)).background(C.bg.copy(alpha = 0.86f)).padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        val recording = st.phase == RecordingPhase.RECORDING
        val note = st.warnings.lastOrNull()
        if (note != null) Text(note, style = RecorderType.label, fontSize = 13.sp, color = C.slow,
            maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 260.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(9.dp).clip(CircleShape).background(if (recording) C.crit else C.dim))
            Spacer(Modifier.width(6.dp))
            Text(when (st.phase) {
                RecordingPhase.STARTING -> "Starting"
                RecordingPhase.STOPPING -> "Saving"
                RecordingPhase.FAILED -> "Failed"
                else -> "Rec"
            }, style = RecorderType.label.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold), fontSize = 13.sp, color = if (recording) C.crit else C.muted)
            Spacer(Modifier.width(6.dp))
            Text(clock(st.elapsedS), style = RecorderType.timing, fontSize = 16.sp, color = C.fg)
        }
        StripItem("GPS", st.gps.let { g ->
            when {
                !g.hasFix -> "No fix"
                g.accuracyM != null -> "±%.0f m".format(Locale.ROOT, g.accuracyM)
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
        if (st.liveOn) {
            // green while the website took a batch in the last 5 s
            val ok = LiveSender.indicatorOk(st.liveOkAtNanos, now)
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.semantics(mergeDescendants = true) {
                contentDescription = if (ok) "Live telemetry sending" else "Live telemetry not reaching the website"
            }) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(if (ok) C.ok else C.dim))
                Spacer(Modifier.width(5.dp))
                Text("Live", style = RecorderType.label.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold), fontSize = 13.sp,
                    color = if (ok) C.ok else C.muted)
                // the live video step while it's getting through ("Live · 720p30")
                val media = st.liveMedia
                if (media != null && LiveSender.indicatorOk(st.liveMediaOkAtNanos, now)) {
                    Text(" · ${if (media == "audio") "mic" else media}", style = RecorderType.label, fontSize = 13.sp, color = C.muted)
                }
            }
        }
    }
}

// ------------------------------------------------------------------ overlays (lap banner, mark, stop)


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

/**
 * A compact round stop button (64 dp): press and hold 1 s, the ring fills, then the recording
 * stops, so a bump can't end a session. "Hold" shows beside it only while it's pressed;
 * "Saving…" once stopping.
 */
@Composable
private fun HoldToStop(enabled: Boolean, stopping: Boolean, onStop: () -> Unit, modifier: Modifier) {
    val progress = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    var pressed by remember { mutableStateOf(false) }
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(64.dp).clip(CircleShape).background(NavColors.bg.copy(alpha = 0.88f))
            .semantics { contentDescription = "Hold to stop recording" }
            .pointerInput(enabled) {
                detectTapGestures(onPress = {
                    if (!enabled) return@detectTapGestures
                    pressed = true
                    val job = scope.launch {
                        progress.snapTo(0f)
                        progress.animateTo(1f, tween(1000, easing = LinearEasing))
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        onStop()
                    }
                    tryAwaitRelease()
                    pressed = false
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
        if (pressed || stopping) {
            Spacer(Modifier.width(8.dp))
            Text(if (stopping) "Saving…" else "Hold", style = RecorderType.label, fontSize = 17.sp,
                color = if (stopping) C.accentBright else C.fg,
                modifier = Modifier.clip(RoundedCornerShape(50)).background(NavColors.bg.copy(alpha = 0.88f)).padding(horizontal = 12.dp, vertical = 6.dp))
        }
    }
}

/** One line that shrinks (never wraps or clips) when a long value meets a narrow box. A lone dash (no value yet) is drawn at half size: full size it reads as a bar. */
@Composable
internal fun FitText(text: String, style: TextStyle, size: TextUnit, color: Color, modifier: Modifier = Modifier) {
    var scale by remember(size, text.length) { mutableFloatStateOf(1f) }
    Text(text, style = style, fontSize = size * scale * (if (text == "—") 0.5f else 1f), color = color, maxLines = 1, softWrap = false,
        overflow = TextOverflow.Clip, modifier = modifier,
        onTextLayout = { if (it.hasVisualOverflow && scale > 0.5f) scale *= 0.92f })
}

@Composable
private fun StripItem(label: String, value: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = RecorderType.label, fontSize = 13.sp, color = C.muted)
        Spacer(Modifier.width(6.dp))
        Text(value, style = RecorderType.timing.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold), fontSize = 16.sp, color = color, maxLines = 1)
    }
}

@Composable
private fun CameraPreview(controller: RecorderController) {
    val owner = LocalLifecycleOwner.current
    val ctx = LocalContext.current
    // TextureView (COMPATIBLE): a SurfaceView ignores Compose clipping and, scaled to fill, drew over the top bar.
    val view = remember { PreviewView(ctx).apply { scaleType = PreviewView.ScaleType.FILL_CENTER; implementationMode = PreviewView.ImplementationMode.COMPATIBLE } }
    AndroidView({ view }, Modifier.fillMaxSize())
    DisposableEffect(owner) {
        controller.bindPreview(owner, view.surfaceProvider)
        onDispose { controller.unbindPreview() }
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
        color = (if (level) C.accentBright else C.fg).copy(alpha = 0.7f),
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
        // use the whole screen, the camera hole's edge too (the map and nav fill it); landscape on
        // phones only, large screens keep their orientation (WindowMode)
        val oldCutout = a.window.attributes.layoutInDisplayCutoutMode
        a.window.attributes = a.window.attributes.apply { layoutInDisplayCutoutMode = WindowMode.cutoutAlways }
        val oldOrientation = with(WindowMode) { a.requestLandscapeOnPhone() }
        view.keepScreenOn = true
        val ctl = WindowCompat.getInsetsController(a.window, view)
        ctl.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        ctl.hide(WindowInsetsCompat.Type.systemBars())
        onDispose {
            view.keepScreenOn = false
            ctl.show(WindowInsetsCompat.Type.systemBars())
            a.requestedOrientation = oldOrientation
            a.window.attributes = a.window.attributes.apply { layoutInDisplayCutoutMode = oldCutout }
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

/** Lean as a side and an angle: "R 12°" (right side down), "L 8°", "0°". */
internal fun lean(rollDeg: Double): String = when {
    rollDeg >= 0.5 -> "R %.0f°".format(Locale.ROOT, rollDeg)
    rollDeg <= -0.5 -> "L %.0f°".format(Locale.ROOT, -rollDeg)
    else -> "0°"
}
