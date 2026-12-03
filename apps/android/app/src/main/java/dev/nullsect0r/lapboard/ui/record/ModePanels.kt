package dev.nullsect0r.lapboard.ui.record

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.core.DragEvent
import dev.nullsect0r.lapboard.core.DragPhase
import dev.nullsect0r.lapboard.core.DragRun
import dev.nullsect0r.lapboard.data.DragFmt
import dev.nullsect0r.lapboard.recorder.RecordingState
import java.util.Locale
import kotlin.math.abs

// The in-car panels for Drag and Trail (docs/spec/modes.md). Same rules as the rest of the
// recording screen: always dark, bold upright condensed numerals, no boxes, no animation.

private val C = RecorderColors
private const val MINUS = "−"

/** "Ready: launch when you like" / "Stop for a second to stage" / "Run 2" and its colour. */
internal fun dragStatus(st: RecordingState): Pair<String, Color> {
    val d = st.drag?.state
    if (d == null || (!st.gps.hasFix && d.phase != DragPhase.RUNNING)) return (if (st.gps.hasFix) "Stop for a second to stage" else "Waiting for GPS") to C.muted
    return when (d.phase) {
        DragPhase.STAGED -> "Ready: launch when you like" to C.ok
        DragPhase.RUNNING -> "Run ${d.run}" to C.fg
        DragPhase.WAITING -> "Stop for a second to stage" to C.muted
    }
}

/** Seconds since launch at [now] (extrapolated from the last fix, like the lap timer). */
internal fun dragElapsed(st: RecordingState, now: Long): Double? {
    val d = st.drag?.state ?: return null
    if (d.phase != DragPhase.RUNNING) return null
    val e = d.elapsedS ?: return null
    val since = st.gps.lastFix?.let { ((now - it.tNanos) / 1e9).coerceIn(0.0, 1.0) } ?: 0.0
    return e + since
}

/**
 * Right-hand pane in Drag: the state line, then each split of the current run (or the last
 * one) as it's reached: time from launch and the trap speed, plus 0-60 and 0-100 km/h.
 */
@Composable
internal fun DragPanel(st: RecordingState, now: Long, metric: Boolean, modifier: Modifier = Modifier, stop: @Composable () -> Unit = {}) {
    val d = st.drag
    val run: DragRun? = d?.state?.current ?: d?.state?.lastRun
    val (status, statusColor) = dragStatus(st)
    val showingLast = d?.state?.current == null && run != null
    val discarded = d?.events?.lastOrNull()?.takeIf { it.second is DragEvent.RunDiscarded && now - it.first < 6_000_000_000L }
    Column(modifier.padding(horizontal = 24.dp, vertical = 14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (d?.state?.phase == DragPhase.STAGED) {
                Box(Modifier.size(14.dp).clip(CircleShape).background(C.ok))
                Spacer(Modifier.width(10.dp))
            }
            Text(status, style = RecorderType.label.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold), fontSize = 26.sp, color = statusColor, maxLines = 1)
            Spacer(Modifier.weight(1f))
            if (showingLast) Text("Last run · run ${run!!.run}", style = RecorderType.label, fontSize = 16.sp, color = C.muted)
        }
        if (discarded != null) {
            Text("Run ended before 60 ft: not counted", style = RecorderType.label, fontSize = 16.sp, color = C.slow,
                modifier = Modifier.padding(top = 4.dp))
        }
        Spacer(Modifier.height(10.dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(C.lineStrong))
        val bests = DragFmt.bests(d?.runs.orEmpty())
        val many = (d?.runs?.size ?: 0) > 1
        fun isBest(key: String, time: Double?) = many && time != null && bests[key]?.let { abs(it - time) < 0.0005 } == true
        Row(Modifier.fillMaxWidth().weight(1f)) {
            // distance splits: time from launch and trap speed
            Column(Modifier.weight(1.75f).fillMaxHeight().padding(end = 16.dp), verticalArrangement = Arrangement.SpaceEvenly) {
                DragFmt.distances.forEach { (key, label) ->
                    val s = run?.splits?.get(key)
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
                        Text(label, style = RecorderType.label, fontSize = 18.sp, color = if (s == null) C.dim else C.muted,
                            modifier = Modifier.width(96.dp).padding(bottom = 4.dp))
                        Text(DragFmt.time(s?.timeS), style = RecorderType.timing, fontSize = 34.sp,
                            color = when { s == null -> C.dim; isBest(key, s.timeS) -> C.pb; else -> C.fg }, maxLines = 1,
                            modifier = Modifier.weight(1f))
                        if (s != null) Text(speedText(s.speedMps, metric) + (if (metric) " km/h" else " mph"),
                            style = RecorderType.timing, fontSize = 26.sp, color = C.muted, maxLines = 1, textAlign = TextAlign.End)
                    }
                }
            }
            Box(Modifier.fillMaxHeight().width(1.dp).background(C.line))
            // speed splits, then the stop button
            Column(Modifier.weight(1f).fillMaxHeight().padding(start = 16.dp, top = 8.dp)) {
                listOf("0-60mph" to "0-60 mph", (if (metric) "0-100kmh" to "0-100 km/h" else "0-100mph" to "0-100 mph")).forEach { (key, label) ->
                    val t = run?.speedSplits?.get(key)
                    Text(label, style = RecorderType.label, fontSize = 18.sp, color = if (t == null) C.dim else C.muted)
                    Text(DragFmt.time(t), style = RecorderType.timing, fontSize = 34.sp,
                        color = when { t == null -> C.dim; isBest(key, t) -> C.pb; else -> C.fg }, maxLines = 1,
                        modifier = Modifier.padding(bottom = 6.dp))
                }
                Spacer(Modifier.weight(1f))
                stop()
            }
        }
    }
}

/** Left-column launch timer: running time, "Ready", or the last run's quarter / eighth. */
@Composable
internal fun DragTimerBox(st: RecordingState, now: Long, modifier: Modifier) {
    val d = st.drag?.state
    val elapsed = dragElapsed(st, now)
    val (label, value, color) = when {
        elapsed != null -> Triple("Run ${d!!.run}", lapTenths(elapsed), C.fg)
        d?.phase == DragPhase.STAGED && st.gps.hasFix -> Triple("Staged", "Ready", C.ok)
        else -> {
            val last = d?.lastRun
            val q = last?.splits?.get("quarter") ?: last?.splits?.get("eighth")
            if (q != null) Triple(if (last!!.splits.containsKey("quarter")) "Last 1/4 mile" else "Last 1/8 mile", DragFmt.time(q.timeS), C.fg)
            else Triple("Launch timer", "—", C.dim)
        }
    }
    ReadoutBox(label, value, null, color, 60.sp, modifier)
}

/** A label over a big number, with an optional unit; the recording screen's dashboard cell. */
@Composable
internal fun ReadoutBox(label: String, value: String, unit: String?, color: Color, size: androidx.compose.ui.unit.TextUnit, modifier: Modifier) {
    Column(modifier.padding(top = 8.dp, bottom = 4.dp), verticalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = RecorderType.label, color = C.muted, maxLines = 1)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            Text(value, style = RecorderType.timing, fontSize = size, color = color, maxLines = 1, softWrap = false)
            if (unit != null) Text(unit, style = RecorderType.label, fontSize = 17.sp, color = C.muted,
                modifier = Modifier.padding(start = 6.dp, bottom = 12.dp))
        }
    }
}

// ------------------------------------------------------------------ trail

/** Right-hand pane in Trail: pitch and roll gauges with a tilting horizon, and the extremes so far. */
@Composable
internal fun TrailPanel(st: RecordingState, modifier: Modifier = Modifier) {
    val t = st.trail?.state
    val captured = t?.levelCaptured == true
    Column(modifier.padding(horizontal = 20.dp, vertical = 12.dp)) {
        if (!captured) {
            Text("Keep still: capturing level (2 s)", style = RecorderType.label.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold),
                fontSize = 22.sp, color = C.slow)
            Spacer(Modifier.height(6.dp))
        }
        Row(Modifier.fillMaxWidth().weight(1f), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            Gauge("Pitch", t?.pitchDeg, side = true, up = "nose up", down = "nose down",
                max = t?.summary?.maxPitchDeg, min = t?.summary?.minPitchDeg, modifier = Modifier.weight(1f).fillMaxHeight())
            Gauge("Roll", t?.rollDeg, side = false, up = "right", down = "left",
                max = t?.summary?.maxRollDeg, min = t?.summary?.minRollDeg, modifier = Modifier.weight(1f).fillMaxHeight())
        }
    }
}

/**
 * One attitude gauge: a circle with a horizon line tilted by the angle and a vehicle marker
 * (side view for pitch, rear view for roll), the signed angle in big numerals, and the extremes.
 */
@Composable
private fun Gauge(title: String, deg: Double?, side: Boolean, up: String, down: String, max: Double?, min: Double?, modifier: Modifier) {
    val v = deg
    val big = v != null && abs(v) >= 25
    Column(modifier.semantics { contentDescription = "$title ${v?.let { "%.0f degrees".format(Locale.ROOT, it) } ?: "not ready"}" },
        horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            Text(title, style = RecorderType.label, fontSize = 18.sp, color = C.muted, modifier = Modifier.padding(bottom = 10.dp))
            Spacer(Modifier.weight(1f))
            Text(v?.let { angle(it) } ?: "—", style = RecorderType.timing, fontSize = 52.sp,
                color = when { v == null -> C.dim; big -> C.slow; else -> C.fg }, maxLines = 1)
        }
        Box(Modifier.weight(1f).aspectRatio(1f, matchHeightConstraintsFirst = true).padding(vertical = 4.dp)) {
            Canvas(Modifier.fillMaxSize()) {
                val r = size.minDimension / 2
                val c = center
                drawCircle(C.panel2, r, c)
                drawCircle(C.lineStrong, r, c, style = Stroke(1.5.dp.toPx()))
                // fixed level reference ticks
                drawLine(C.dim, Offset(c.x - r, c.y), Offset(c.x - r * 0.82f, c.y), 2.dp.toPx())
                drawLine(C.dim, Offset(c.x + r * 0.82f, c.y), Offset(c.x + r, c.y), 2.dp.toPx())
                val a = (v ?: 0.0).toFloat()
                // pitch: nose up tilts the vehicle up to the right (driving right); roll: right side down tilts clockwise
                val rot = if (side) -a else a
                rotate(rot, c) {
                    val col = if (v == null) C.dim else if (big) C.slow else C.accent
                    drawLine(col, Offset(c.x - r * 0.78f, c.y), Offset(c.x + r * 0.78f, c.y), 3.dp.toPx(), cap = StrokeCap.Round)
                    if (side) {
                        // side view: body and a cab towards the front (right)
                        val w = r * 0.9f; val h = r * 0.16f
                        drawRect(col.copy(alpha = 0.35f), Offset(c.x - w / 2, c.y - h * 2.2f), androidx.compose.ui.geometry.Size(w, h * 1.4f))
                        drawRect(col.copy(alpha = 0.35f), Offset(c.x + w * 0.02f, c.y - h * 3.5f), androidx.compose.ui.geometry.Size(w * 0.3f, h * 1.3f))
                        drawCircle(col, h * 0.6f, Offset(c.x - w * 0.32f, c.y - h * 0.6f))
                        drawCircle(col, h * 0.6f, Offset(c.x + w * 0.32f, c.y - h * 0.6f))
                    } else {
                        // rear view: body and two wheels
                        val w = r * 0.7f; val h = r * 0.2f
                        drawRect(col.copy(alpha = 0.35f), Offset(c.x - w / 2, c.y - h * 2.6f), androidx.compose.ui.geometry.Size(w, h * 2f))
                        drawRect(col, Offset(c.x - w / 2, c.y - h * 0.65f), androidx.compose.ui.geometry.Size(w * 0.18f, h * 0.65f))
                        drawRect(col, Offset(c.x + w / 2 - w * 0.18f, c.y - h * 0.65f), androidx.compose.ui.geometry.Size(w * 0.18f, h * 0.65f))
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth()) {
            Extreme("Max $up", max?.takeIf { it > 0 }, Modifier.weight(1f))
            Extreme("Max $down", min?.takeIf { it < 0 }, Modifier.weight(1f), alignEnd = true)
        }
    }
}

@Composable
private fun Extreme(label: String, deg: Double?, modifier: Modifier, alignEnd: Boolean = false) {
    Column(modifier, horizontalAlignment = if (alignEnd) Alignment.End else Alignment.Start) {
        Text(label, style = RecorderType.label, fontSize = 14.sp, color = C.muted, maxLines = 1)
        Text(deg?.let { "%.0f°".format(Locale.ROOT, abs(it)) } ?: "—", style = RecorderType.timing, fontSize = 26.sp,
            color = if (deg == null) C.dim else C.fg)
    }
}

internal fun angle(d: Double): String = (if (d < -0.5) MINUS else if (d > 0.5) "+" else "") + "%.0f°".format(Locale.ROOT, abs(d))

internal fun speedText(mps: Double, metric: Boolean) = "%.0f".format(Locale.ROOT, mps * if (metric) 3.6 else 2.2369363)
