package dev.nullsect0r.lapboard.ui.common

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Replay
import dev.nullsect0r.lapboard.data.ReplayFrame
import dev.nullsect0r.lapboard.data.Timeline
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbSwitch
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Segmented
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The replay position and playback settings, shared by the map, the chart, the readouts and the
 * Video tab. [t] is session seconds; reading it in a draw lambda redraws only that layer.
 */
@Stable
class ReplayState(t: Double) {
    var t by mutableDoubleStateOf(t)
    var playing by mutableStateOf(false)
    var speed by mutableIntStateOf(1)
    var follow by mutableStateOf(false)
    /** Set when the user moves the position (scrub, chart, tap): the video catches up on its tab. */
    var userMoves by mutableIntStateOf(0)

    fun seek(to: Double) {
        t = to
        userMoves++
    }
}

/** Plays the replay at [ReplayState.speed]× inside [range], one step per frame. */
@Composable
fun ReplayPlayback(state: ReplayState, range: Pair<Double, Double>) {
    val r by rememberUpdatedState(range)
    LaunchedEffect(state.playing, state.speed) {
        if (!state.playing) return@LaunchedEffect
        if (state.t >= r.second - 1e-3 || state.t < r.first) state.t = r.first
        var last = withFrameNanos { it }
        while (state.playing) {
            val now = withFrameNanos { it }
            val dt = min(0.1, (now - last) / 1e9)
            last = now
            val next = state.t + dt * state.speed
            if (next >= r.second) {
                state.t = r.second
                state.playing = false
            } else state.t = next
        }
    }
    // keep the position inside the range (zooming into a corner moves it there)
    LaunchedEffect(range) { if (state.t < range.first || state.t > range.second) state.t = range.first }
}

private fun fmtClock(s: Double): String {
    if (!s.isFinite()) return "—"
    val m = floor(s / 60).toInt()
    val r = s - m * 60
    return if (m > 0) String.format(Locale.ROOT, "%d:%04.1f", m, r) else String.format(Locale.ROOT, "%.1f", r)
}

/** Play / pause, the scrubber with lap ticks, and the clock. */
@Composable
fun ReplayBar(state: ReplayState, tl: Timeline, range: Pair<Double, Double>, modifier: Modifier = Modifier, scope: String? = null) {
    val c = Lb.c
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(48.dp).clip(ControlShape).background(c.accent)
                .clickable(onClickLabel = if (state.playing) "Pause" else "Play") { state.playing = !state.playing },
            contentAlignment = Alignment.Center,
        ) { Icon(if (state.playing) LbIcons.Pause else LbIcons.Play, if (state.playing) "Pause" else "Play", tint = c.accentInk, modifier = Modifier.size(20.dp)) }
        Spacer(Modifier.width(10.dp))
        Scrubber(state, tl, range, Modifier.weight(1f), scope)
        Spacer(Modifier.width(10.dp))
        ClockText(state, range)
    }
}

@Composable
private fun ClockText(state: ReplayState, range: Pair<Double, Double>) {
    val c = Lb.c
    Column(horizontalAlignment = Alignment.End) {
        Text(fmtClock(max(0.0, state.t - range.first)), color = c.fg, style = LbType.timing(16.sp), maxLines = 1)
        Text(fmtClock(range.second - range.first), color = c.muted, style = LbType.timing(12.sp), maxLines = 1)
    }
}

@Composable
private fun Scrubber(state: ReplayState, tl: Timeline, range: Pair<Double, Double>, modifier: Modifier, scope: String?) {
    val c = Lb.c
    val (r0, r1) = range
    val span = max(1e-6, r1 - r0)
    val measurer = rememberTextMeasurer()
    val tickStyle = LbType.label.copy(fontSize = 10.sp, color = c.muted)
    val ticks = remember(tl, r0, r1) { tl.ticks.filter { it.t > r0 + 1e-6 && it.t < r1 - 1e-6 } }
    val cur by rememberUpdatedState(range)
    Canvas(
        modifier.height(44.dp)
            .semantics {
                contentDescription = if (scope != null) "Replay position in $scope" else "Replay position"
                progressBarRangeInfo = ProgressBarRangeInfo(((state.t - r0) / span).toFloat().coerceIn(0f, 1f), 0f..1f)
                setProgress { v -> state.playing = false; state.seek(r0 + v * span); true }
            }
            .pointerInput(Unit) {
                detectTapGestures { o ->
                    state.playing = false
                    val (a, b) = cur
                    state.seek(a + (o.x / size.width).coerceIn(0f, 1f) * (b - a))
                }
            }
            .pointerInput(Unit) {
                detectHorizontalDragGestures(onDragStart = { state.playing = false }) { ch, _ ->
                    ch.consume()
                    val (a, b) = cur
                    state.seek(a + (ch.position.x / size.width).coerceIn(0f, 1f) * (b - a))
                }
            },
    ) {
        val y = size.height * 0.62f
        val h = 5.dp.toPx()
        drawRoundRect(c.lineStrong, Offset(0f, y - h / 2), Size(size.width, h), CornerRadius(h / 2))
        val f = ((state.t - r0) / span).toFloat().coerceIn(0f, 1f)
        drawRoundRect(c.accent, Offset(0f, y - h / 2), Size(size.width * f, h), CornerRadius(h / 2))
        for (k in ticks) {
            val x = ((k.t - r0) / span).toFloat() * size.width
            drawRect(c.muted, Offset(x - 1.dp.toPx(), y - 7.dp.toPx()), Size(2.dp.toPx(), 14.dp.toPx()))
            val label = k.label.replace(Regex("^(Lap|Run) "), "L")
            val m = measurer.measure(label, tickStyle)
            drawText(m, topLeft = Offset((x - m.size.width / 2f).coerceIn(0f, size.width - m.size.width), 0f))
        }
        val px = size.width * f
        drawCircle(c.bg, 10.dp.toPx(), Offset(px, y))
        drawCircle(c.accent, 8.dp.toPx(), Offset(px, y))
    }
}

/** Speed choices and Follow, under the bar. */
@Composable
fun ReplayOptions(state: ReplayState, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Segmented(Replay.SPEEDS.map { "$it×" to it }, state.speed, { state.speed = it }, compact = true)
        Spacer(Modifier.weight(1f))
        Text("Follow", color = Lb.c.muted, style = LbType.bodySmall)
        Spacer(Modifier.width(8.dp))
        LbSwitch(state.follow, { state.follow = it })
    }
}

/** The live numbers at the replay position. Recomposes per frame, so it stays small. */
@Composable
fun ReplayReadouts(state: ReplayState, frameAt: (Double) -> ReplayFrame?, units: Units, modifier: Modifier = Modifier, columns: Int = 4) {
    val f = frameAt(state.t) ?: return
    val c = Lb.c
    val cells = buildList {
        add(Triple("Speed", "${Fmt.speed(f.v, units)} ${Fmt.speedUnit(units)}", c.fg))
        add(Triple(if (f.key == "all") "Elapsed" else "${f.label} time", fmtClock(f.lapT), c.fg))
        add(Triple("Distance", Fmt.distance(f.d, units), c.fg))
        if (f.key != "all") add(
            Triple(
                "Gap to best", if (f.delta == null) "Best" else Fmt.delta(f.delta),
                when {
                    f.delta == null || abs(f.delta) < Replay.EVEN -> c.muted
                    f.delta < 0 -> c.ok
                    else -> c.crit
                },
            ),
        )
        f.g?.let { g -> add(Triple(if (g <= -0.1) "Braking" else if (g >= 0.1) "Accel" else "Coasting", String.format(Locale.ROOT, "%.2f g", abs(g)), c.fg)) }
        f.roll?.let { r -> add(Triple("Lean", "${abs(r).roundToInt()}°${if (r < -0.5) " L" else if (r > 0.5) " R" else ""}", c.fg)) }
        f.altM?.let { a -> add(Triple("Altitude", if (units == Units.MPH) "${(a * 3.28084).roundToInt()} ft" else "${a.roundToInt()} m", c.fg)) }
    }
    Column(modifier.fillMaxWidth()) {
        Divider()
        cells.chunked(columns).forEach { row ->
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                row.forEach { (label, value, col) ->
                    Column(Modifier.weight(1f)) {
                        LabelText(label)
                        Text(value, color = col, style = LbType.timing(19.sp), maxLines = 1, softWrap = false)
                    }
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
        Divider()
    }
}

enum class ChartMode { SPEED, ELEVATION }

/**
 * Speed (or elevation) against session time over the replay range. The curve is cached; the
 * cursor reads [ReplayState.t] in the draw phase only. Dragging sideways moves the marker.
 */
@Composable
fun ReplayChart(state: ReplayState, tl: Timeline, range: Pair<Double, Double>, units: Units, mode: ChartMode, modifier: Modifier = Modifier) {
    val c = Lb.c
    val (r0, r1) = range
    val span = max(1e-6, r1 - r0)
    val measurer = rememberTextMeasurer()
    val axis = TextStyle(color = c.muted, fontSize = 10.sp)
    val cur by rememberUpdatedState(range)
    val padL = 34.dp
    data class Pts(val xs: DoubleArray, val ys: DoubleArray, val breaks: Set<Int>, val lo: Double, val hi: Double)
    val pts = remember(tl, r0, r1, mode, units) {
        val xs = ArrayList<Double>()
        val ys = ArrayList<Double>()
        val breaks = HashSet<Int>()
        for (s in tl.segs) {
            val vals = if (mode == ChartMode.ELEVATION) s.line.altM else s.line.v
            if (vals == null) continue
            breaks += xs.size
            for (i in s.line.t.indices) {
                val t = s.start + s.line.t[i]
                if (t < r0 || t > r1) continue
                xs += t
                ys += if (mode == ChartMode.ELEVATION) (if (units == Units.MPH) vals[i] * 3.28084 else vals[i]) else vals[i] * if (units == Units.MPH) 2.2369363 else 3.6
            }
        }
        val lo0 = ys.minOrNull() ?: 0.0
        val hi0 = ys.maxOrNull() ?: 1.0
        val lo = if (mode == ChartMode.SPEED) max(0.0, floor(lo0 / 10) * 10) else floor(lo0 - 2)
        val hi = if (mode == ChartMode.SPEED) ceil((hi0 + 2) / 10) * 10 else ceil(hi0 + 2)
        Pts(xs.toDoubleArray(), ys.toDoubleArray(), breaks, lo, if (hi > lo) hi else lo + 1)
    }
    Box(
        modifier.fillMaxWidth().heightIn(min = 120.dp)
            .pointerInput(Unit) {
                detectTapGestures { o ->
                    val l = padL.toPx()
                    val (a, b) = cur
                    state.playing = false
                    state.seek(a + ((o.x - l) / (size.width - l)).coerceIn(0f, 1f) * (b - a))
                }
            }
            .pointerInput(Unit) {
                detectHorizontalDragGestures(onDragStart = { state.playing = false }) { ch, _ ->
                    ch.consume()
                    val l = padL.toPx()
                    val (a, b) = cur
                    state.seek(a + ((ch.position.x - l) / (size.width - l)).coerceIn(0f, 1f) * (b - a))
                }
            }
            .drawWithCache {
                val l = padL.toPx()
                val bot = size.height - 16.dp.toPx()
                val top = 6.dp.toPx()
                fun x(t: Double) = (l + (t - r0) / span * (size.width - l)).toFloat()
                fun y(v: Double) = (bot - (v - pts.lo) / (pts.hi - pts.lo) * (bot - top)).toFloat()
                val line = Path()
                val area = Path()
                var runStart = 0
                for (i in 0..pts.xs.size) {
                    if (i == pts.xs.size || (i > 0 && i in pts.breaks)) {
                        if (i - runStart > 1) {
                            for (j in runStart until i) if (j == runStart) line.moveTo(x(pts.xs[j]), y(pts.ys[j])) else line.lineTo(x(pts.xs[j]), y(pts.ys[j]))
                            area.moveTo(x(pts.xs[runStart]), bot)
                            for (j in runStart until i) area.lineTo(x(pts.xs[j]), y(pts.ys[j]))
                            area.lineTo(x(pts.xs[i - 1]), bot)
                            area.close()
                        }
                        runStart = i
                    }
                }
                val step = listOf(5.0, 10.0, 20.0, 25.0, 50.0, 100.0, 200.0, 500.0).firstOrNull { (pts.hi - pts.lo) / it <= 3.5 } ?: 1000.0
                val yTicks = generateSequence(ceil(pts.lo / step) * step) { it + step }.takeWhile { it <= pts.hi }.toList()
                val tStep = listOf(5.0, 10.0, 15.0, 30.0, 60.0, 120.0, 300.0, 600.0).firstOrNull { span / it <= 5 } ?: 1200.0
                val xTicks = generateSequence(0.0) { it + tStep }.takeWhile { it <= span }.toList()
                val lapTicks = tl.ticks.filter { it.t > r0 && it.t < r1 }
                onDrawBehind {
                    for (v in yTicks) {
                        drawLine(c.line, Offset(l, y(v)), Offset(size.width, y(v)))
                        val m = measurer.measure(v.roundToInt().toString(), axis)
                        drawText(m, topLeft = Offset(l - m.size.width - 5.dp.toPx(), y(v) - m.size.height / 2))
                    }
                    for (s in xTicks) {
                        val m = measurer.measure(fmtClock(s).removeSuffix(".0"), axis)
                        drawText(m, topLeft = Offset((x(r0 + s) - m.size.width / 2).coerceIn(l, size.width - m.size.width), bot + 2.dp.toPx()))
                    }
                    for (k in lapTicks) drawLine(c.lineStrong, Offset(x(k.t), top), Offset(x(k.t), bot), pathEffect = PathEffect.dashPathEffect(floatArrayOf(6f, 8f)))
                    drawPath(area, c.accentSoft)
                    drawPath(line, c.accent, style = Stroke(1.6.dp.toPx()))
                    // cursor: the only part that changes per frame
                    val t = state.t.coerceIn(r0, r1)
                    val cx = x(t)
                    drawLine(c.fg, Offset(cx, top), Offset(cx, bot), strokeWidth = 1.5.dp.toPx())
                    if (pts.xs.isNotEmpty()) {
                        val i = Replay.indexAt(pts.xs, t)
                        val v = Replay.lerp(pts.ys, i) ?: 0.0
                        drawCircle(c.bg, 5.5.dp.toPx(), Offset(cx, y(v)))
                        drawCircle(c.accent, 4.dp.toPx(), Offset(cx, y(v)))
                    }
                }
            },
    )
}

/** "Speed · mph" / "Elevation · ft" with the toggle (elevation only when the line has altitude). */
@Composable
fun ChartHeader(mode: ChartMode, onMode: (ChartMode) -> Unit, hasAlt: Boolean, units: Units, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(
            if (mode == ChartMode.SPEED) "Speed, ${Fmt.speedUnit(units)}" else "Elevation, ${if (units == Units.MPH) "ft" else "m"}",
            color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.weight(1f),
        )
        if (hasAlt) Segmented(listOf("Speed" to ChartMode.SPEED, "Elevation" to ChartMode.ELEVATION), mode, onMode, compact = true)
    }
}
