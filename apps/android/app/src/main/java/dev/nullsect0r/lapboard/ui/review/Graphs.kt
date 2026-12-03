package dev.nullsect0r.lapboard.ui.review

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Comparison
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.LapView
import dev.nullsect0r.lapboard.data.SessionData
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.FiraSans
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Section
import dev.nullsect0r.lapboard.ui.theme.gutter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max

/** Colour of lap B wherever two laps are drawn (A is the accent). A neutral, so A stays the signal. */
@Composable
fun lapBColor(): Color = if (Lb.c.isDark) Color(0xFFC3CAD2) else Color(0xFF4A535E)

@Composable
fun GraphsTab(data: SessionData, a: LapView?, b: LapView?, units: Units, onA: (Int) -> Unit, onB: (Int?) -> Unit) {
    val timed = data.laps.filter { it.timeS != null }
    if (timed.isEmpty()) {
        EmptyState("Graphs compare timed laps. This session has none yet: pick a track with timing points (⋮ → Change track).", Modifier.padding(20.dp))
        return
    }
    val cmp = remember(a, b, data) { a?.let { Comparison.of(data.trace(it), b?.let { data.trace(it) }) } }
    var cursor by remember(cmp) { mutableStateOf<Int?>(null) }
    val factor = if (units == Units.MPH) 2.2369363 else 3.6
    val c = Lb.c
    Column(Modifier.verticalScroll(rememberScrollState()).padding(top = 16.dp, bottom = 24.dp)) {
        Section("Compare laps", note = "Speed and time, by distance") {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                LapPicker("A", timed, a?.num, c.accent, Modifier.weight(1f)) { onA(it!!) }
                LapPicker("B", timed, b?.num, lapBColor(), Modifier.weight(1f), allowNone = true) { onB(it) }
            }
            if (cmp == null) return@Section
            Spacer(Modifier.height(14.dp))
            val final = cmp.delta?.lastOrNull()
            if (final != null) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Text("Over the lap, B ${if (final <= 0) "gains" else "loses"} ", color = c.muted, style = LbType.body)
                    Text(Fmt.delta(final) + " s", color = if (final <= 0) c.ok else c.crit, style = LbType.timing(18.sp))
                }
            } else {
                Text("Pick a lap B to see where time is gained and lost.", color = c.muted, style = LbType.body)
            }
            Spacer(Modifier.height(6.dp))
            val i = cursor
            val unit = Fmt.speedUnit(units)
            Text(
                if (i == null) "Touch or drag on the chart to read values at a distance."
                else buildString {
                    append(Fmt.distance(cmp.distM[i], units))
                    append(" · A ${Fmt.speed(cmp.speedA[i], units)} $unit")
                    cmp.speedB?.let { append(" · B ${Fmt.speed(it[i], units)} $unit") }
                    cmp.delta?.let { append(" · Δ ${Fmt.delta(it[i])} s") }
                },
                color = if (i == null) c.dim else c.fg, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(12.dp))
            CompareChart(
                cmp, factor, units, cursor = i, onCursor = { cursor = it },
                desc = "Lap comparison by distance: speed of lap ${a?.num}" + (b?.let { " and lap ${it.num}" } ?: "") +
                    (final?.let { ". Over the lap B ${if (it <= 0) "gains" else "loses"} ${Fmt.lap(abs(it))} seconds." } ?: "."),
            )
        }
    }
}

/** "A  Lap 4 · 1:25.408 ▾": a bordered button with a coloured line swatch that opens the lap list. */
@Composable
fun LapPicker(label: String, laps: List<LapView>, selected: Int?, color: Color, modifier: Modifier = Modifier, allowNone: Boolean = false, onPick: (Int?) -> Unit) {
    val c = Lb.c
    var open by remember { mutableStateOf(false) }
    val cur = laps.firstOrNull { it.num == selected }
    Column(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(width = 16.dp, height = 3.dp).background(color, RoundedCornerShape(2.dp)))
            Spacer(Modifier.width(6.dp))
            Text("Lap $label", color = c.fg, style = LbType.label.copy(fontSize = 13.sp))
        }
        Spacer(Modifier.height(6.dp))
        Box {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(ControlShape).background(c.panel).border(1.dp, c.lineStrong, ControlShape)
                    .clickable(onClickLabel = "Choose lap $label") { open = true }.padding(start = 12.dp, end = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (cur != null) {
                    Text("Lap ${cur.num}", color = c.fg, style = LbType.body, maxLines = 1)
                    Spacer(Modifier.width(8.dp))
                    Text(Fmt.lap(cur.timeS), color = if (cur.isBest) c.pb else c.muted, style = LbType.timing(16.sp), modifier = Modifier.weight(1f), maxLines = 1)
                } else Text("None", color = c.muted, style = LbType.body, modifier = Modifier.weight(1f))
                Icon(LbIcons.ChevronDown, null, tint = c.muted, modifier = Modifier.size(18.dp))
            }
            DropdownMenu(open, { open = false }, containerColor = c.panel) {
                if (allowNone) DropdownMenuItem({ Text("None", style = LbType.body, color = c.muted) }, { open = false; onPick(null) })
                laps.forEach { l ->
                    DropdownMenuItem(
                        {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Lap ${l.num}", style = LbType.body, color = if (l.num == selected) c.accent else c.fg, modifier = Modifier.widthIn(min = 64.dp))
                                Text(Fmt.lap(l.timeS), style = LbType.timing(16.sp), color = if (l.isBest) c.pb else c.fg)
                            }
                        },
                        { open = false; onPick(l.num) },
                    )
                }
            }
        }
    }
}

/** Nice round axis ticks between [lo] and [hi]. */
internal fun niceTicks(lo: Double, hi: Double, count: Int, steps: List<Double>): List<Double> {
    val span = (hi - lo).coerceAtLeast(1e-9)
    val raw = span / count.coerceAtLeast(1)
    val mag = Math.pow(10.0, floor(Math.log10(raw)))
    val step = steps.map { it * mag }.firstOrNull { it >= raw } ?: (steps.last() * mag)
    val out = ArrayList<Double>()
    var v = ceil(lo / step) * step
    while (v <= hi + step * 1e-6) {
        out += v
        v += step
    }
    return out
}

/**
 * Speed traces (A accent, B neutral) over the running delta (B − A, below the line = B
 * ahead, filled green; above = B behind, filled red), against distance with units.
 * Width is measured so text stays at real sizes; tap or drag moves the cursor.
 */
@Composable
private fun CompareChart(cmp: Comparison, factor: Double, units: Units, cursor: Int?, onCursor: (Int?) -> Unit, desc: String) {
    val c = Lb.c
    val bCol = lapBColor()
    val measurer = rememberTextMeasurer()
    val axis = TextStyle(color = c.muted, fontSize = 11.sp, fontFamily = FiraSans)
    val axisNum = LbType.timing(12.sp).copy(color = c.muted, fontWeight = androidx.compose.ui.text.font.FontWeight.Normal)
    val density = LocalDensity.current
    val xs = cmp.distM
    val maxX = xs.lastOrNull()?.coerceAtLeast(1.0) ?: 1.0
    val vA = DoubleArray(cmp.speedA.size) { cmp.speedA[it] * factor }
    val vB = cmp.speedB?.let { s -> DoubleArray(s.size) { s[it] * factor } }
    // Auto-range like a data logger: from just under the slowest point to just over the fastest.
    val rawMin = minOf(vA.minOrNull() ?: 0.0, vB?.minOrNull() ?: Double.MAX_VALUE)
    val rawMax = max(vA.maxOrNull() ?: 1.0, vB?.maxOrNull() ?: 0.0)
    val vStep = niceTicks(0.0, (rawMax - rawMin).coerceAtLeast(10.0), 4, listOf(1.0, 2.0, 2.5, 5.0, 10.0)).let { if (it.size > 1) it[1] - it[0] else 10.0 }
    val vMin = (floor(rawMin / vStep) * vStep).coerceAtLeast(0.0)
    val vMax = ceil(rawMax / vStep) * vStep + if (rawMax % vStep == 0.0) vStep else 0.0
    val delta = cmp.delta
    val dAbs = max(0.5, delta?.maxOfOrNull { abs(it) } ?: 0.5)
    val unit = Fmt.speedUnit(units)
    val dist = if (units == Units.MPH) 1609.344 to "mi" else 1000.0 to "km"

    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val narrow = maxWidth < 480.dp
        val h1 = if (narrow) 190.dp else 230.dp
        val gap = 34.dp
        val h2 = if (delta != null) (if (narrow) 110.dp else 130.dp) else 0.dp
        val total = h1 + (if (delta != null) gap + h2 else 0.dp) + 24.dp
        val padL = 40.dp
        fun idxAt(px: Float, w: Float): Int {
            val l = with(density) { padL.toPx() }
            val d = ((px - l) / (w - l)).coerceIn(0f, 1f) * maxX
            var lo = 0
            var hi = xs.size - 1
            while (hi - lo > 1) {
                val m = (lo + hi) / 2
                if (xs[m] <= d) lo = m else hi = m
            }
            return if (abs(xs[hi] - d) < abs(xs[lo] - d)) hi else lo
        }
        Canvas(
            Modifier.fillMaxWidth().height(total)
                .semantics { contentDescription = desc }
                .pointerInput(xs) { detectTapGestures { onCursor(idxAt(it.x, size.width.toFloat())) } }
                .pointerInput(xs) { detectDragGestures { ch, _ -> onCursor(idxAt(ch.position.x, size.width.toFloat())) } },
        ) {
            val l = padL.toPx()
            val r = size.width - 4.dp.toPx()
            val top1 = 18.dp.toPx()
            val bot1 = h1.toPx()
            fun x(d: Double) = (l + d / maxX * (r - l)).toFloat()
            fun yv(v: Double) = (bot1 - (v - vMin) / (vMax - vMin) * (bot1 - top1)).toFloat()
            fun label(t: String, at: Offset, style: TextStyle, alignEnd: Boolean = false, centre: Boolean = false) {
                val m = measurer.measure(t, style)
                val dx = when {
                    alignEnd -> -m.size.width.toFloat()
                    centre -> -m.size.width / 2f
                    else -> 0f
                }
                drawText(m, topLeft = Offset(at.x + dx, at.y - m.size.height / 2f))
            }

            // speed panel
            label("Speed, $unit", Offset(l, 6.dp.toPx()), axis)
            niceTicks(vMin, vMax, 4, listOf(1.0, 2.0, 2.5, 5.0, 10.0)).forEach { v ->
                drawLine(c.line, Offset(l, yv(v)), Offset(r, yv(v)), 1f)
                label(v.toInt().toString(), Offset(l - 6.dp.toPx(), yv(v)), axisNum, alignEnd = true)
            }
            drawLine(c.lineStrong, Offset(l, bot1), Offset(r, bot1), 1f)
            fun trace(vals: DoubleArray, col: Color, w: Float) {
                val p = Path()
                vals.forEachIndexed { k, v -> if (k == 0) p.moveTo(x(xs[k]), yv(v)) else p.lineTo(x(xs[k]), yv(v)) }
                drawPath(p, col, style = Stroke(w, join = StrokeJoin.Round))
            }
            vB?.let { trace(it, bCol, 1.4.dp.toPx()) }
            trace(vA, c.accent, 1.8.dp.toPx())

            var axisTop = bot1
            if (delta != null) {
                val top2 = bot1 + gap.toPx()
                val bot2 = top2 + h2.toPx()
                val mid = (top2 + bot2) / 2
                fun yd(v: Double) = (mid - v / dAbs * (h2.toPx() / 2 - 6.dp.toPx())).toFloat()
                label("Delta B − A, s · below the line = B ahead", Offset(l, top2 - 12.dp.toPx()), axis)
                val line = Path()
                xs.forEachIndexed { k, d -> if (k == 0) line.moveTo(x(d), yd(delta[k])) else line.lineTo(x(d), yd(delta[k])) }
                val area = Path().apply {
                    addPath(line)
                    lineTo(x(xs.last()), yd(0.0))
                    lineTo(x(xs.first()), yd(0.0))
                    close()
                }
                clipRect(top = top2, bottom = yd(0.0)) { drawPath(area, c.crit.copy(alpha = 0.18f)) }
                clipRect(top = yd(0.0), bottom = bot2) { drawPath(area, c.ok.copy(alpha = 0.18f)) }
                drawLine(c.lineStrong, Offset(l, yd(0.0)), Offset(r, yd(0.0)), 1f)
                drawPath(line, c.fg, style = Stroke(1.4.dp.toPx(), join = StrokeJoin.Round))
                label("+" + String.format(Locale.ROOT, "%.1f", dAbs), Offset(l - 6.dp.toPx(), yd(dAbs)), axisNum.copy(color = c.crit), alignEnd = true)
                label("0", Offset(l - 6.dp.toPx(), yd(0.0)), axisNum, alignEnd = true)
                label("−" + String.format(Locale.ROOT, "%.1f", dAbs), Offset(l - 6.dp.toPx(), yd(-dAbs)), axisNum.copy(color = c.ok), alignEnd = true)
                axisTop = bot2
            }

            // distance axis
            val ticks = niceTicks(0.0, maxX / dist.first, if (narrow) 4 else 7, listOf(1.0, 2.0, 2.5, 5.0, 10.0))
            ticks.forEach { t ->
                val px = x(t * dist.first)
                drawLine(c.lineStrong, Offset(px, axisTop), Offset(px, axisTop + 4.dp.toPx()), 1f)
                val txt = if (t == 0.0) "0 ${dist.second}" else String.format(Locale.ROOT, if (t < 1 && t * 10 % 1.0 != 0.0) "%.2f" else if (t % 1.0 == 0.0) "%.0f" else "%.1f", t)
                label(txt, Offset(px, axisTop + 14.dp.toPx()), axisNum, centre = t != 0.0)
            }
            cursor?.let { k ->
                drawLine(c.fg.copy(alpha = 0.5f), Offset(x(xs[k]), top1), Offset(x(xs[k]), axisTop), 1.dp.toPx())
                drawCircle(c.accent, 3.5.dp.toPx(), Offset(x(xs[k]), yv(vA[k])))
            }
        }
    }
}
