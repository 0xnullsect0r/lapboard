package dev.nullsect0r.lapboard.ui.review

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Comparison
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.LapView
import dev.nullsect0r.lapboard.data.SessionData
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Panel
import dev.nullsect0r.lapboard.ui.theme.Pill
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max

/** Colour of lap B wherever two laps are drawn (A is the accent). */
@Composable
fun lapBColor(): Color = if (Lb.c.isDark) Color(0xFFE6EEF5) else Color(0xFF3A4652)

@Composable
fun GraphsTab(data: SessionData, a: LapView?, b: LapView?, units: Units, onA: (Int) -> Unit, onB: (Int?) -> Unit) {
    val timed = data.laps.filter { it.timeS != null }
    if (timed.isEmpty()) {
        EmptyState("Graphs compare timed laps. This session has none yet: pick a track with timing points (⋮ → Change track).", Modifier.padding(16.dp))
        return
    }
    val cmp = remember(a, b, data) { a?.let { Comparison.of(data.trace(it), b?.let { data.trace(it) }) } }
    var cursor by remember(cmp) { mutableStateOf<Int?>(null) }
    val factor = if (units == Units.MPH) 2.2369363 else 3.6
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        LapPicker("A", timed, a?.num, Lb.c.accent) { onA(it!!) }
        LapPicker("B", timed, b?.num, lapBColor(), allowNone = true) { onB(it) }
        if (cmp == null) return@Column
        val i = cursor
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Readout2("At", if (i != null) Fmt.distance(cmp.distM[i], units) else "—")
            Readout2("A", if (i != null) Fmt.speed(cmp.speedA[i], units) else Fmt.lap(a?.timeS), Lb.c.accent)
            if (cmp.speedB != null) Readout2("B", if (i != null) Fmt.speed(cmp.speedB[i], units) else Fmt.lap(b?.timeS), lapBColor())
            if (cmp.delta != null) {
                val d = if (i != null) cmp.delta[i] else cmp.delta.last()
                Readout2("Δ B−A", Fmt.delta(d), if (d > 0) Lb.c.crit else Lb.c.ok)
            }
        }
        Panel(tag = "Speed", note = Fmt.speedUnit(units), bodyPadding = 12.dp) {
            Chart(
                xs = cmp.distM, series = listOfNotNull(cmp.speedA.map { it * factor } to Lb.c.accent, cmp.speedB?.let { s -> s.map { it * factor } to lapBColor() }),
                cursor = i, onCursor = { cursor = it }, height = 200, zeroLine = false,
                desc = "Speed against distance for lap ${a?.num}" + (b?.let { " and lap ${it.num}" } ?: ""),
            )
        }
        if (cmp.delta != null) {
            Panel(tag = "Delta", note = "B vs A · + = B behind", bodyPadding = 12.dp) {
                Chart(
                    xs = cmp.distM, series = listOf(cmp.delta.toList() to Lb.c.fg), cursor = i, onCursor = { cursor = it }, height = 140,
                    zeroLine = true, signColors = Lb.c.crit to Lb.c.ok,
                    desc = "Time delta of lap ${b?.num} against lap ${a?.num}, ending ${Fmt.delta(cmp.delta.last())} seconds",
                )
            }
        } else {
            Text("Pick a lap B to see the delta.", color = Lb.c.muted, style = LbType.bodySmall)
        }
    }
}

@Composable
private fun Readout2(label: String, value: String, color: Color = Lb.c.fg) {
    Column {
        LabelText(label)
        Text(value, color = color, style = LbType.timing(24.sp))
    }
}

@Composable
fun LapPicker(label: String, laps: List<LapView>, selected: Int?, color: Color, allowNone: Boolean = false, onPick: (Int?) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = color, style = LbType.heading(22.sp), modifier = Modifier.width(26.dp))
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (allowNone) Pill("None", selected == null, { onPick(null) })
            laps.forEach { l -> Pill("L${l.num} ${Fmt.lap(l.timeS)}", selected == l.num, { onPick(l.num) }) }
        }
    }
}

/** Line chart against distance with a drag/tap cursor. [signColors] colours a delta line above/below zero. */
@Composable
private fun Chart(
    xs: DoubleArray,
    series: List<Pair<List<Double>, Color>>,
    cursor: Int?,
    onCursor: (Int?) -> Unit,
    height: Int,
    zeroLine: Boolean,
    desc: String,
    signColors: Pair<Color, Color>? = null,
) {
    val c = Lb.c
    val measurer = rememberTextMeasurer()
    val axisStyle = TextStyle(color = c.dim, fontSize = 10.sp, fontFamily = LbType.label.fontFamily)
    val all = series.flatMap { it.first }
    var lo = all.minOrNull() ?: 0.0
    var hi = all.maxOrNull() ?: 1.0
    if (zeroLine) {
        val m = max(abs(lo), abs(hi)).coerceAtLeast(0.1)
        lo = -m
        hi = m
    } else {
        lo = floor(lo / 10) * 10
        hi = ceil(hi / 10) * 10
        if (hi - lo < 10) hi = lo + 10
    }
    val maxX = xs.lastOrNull()?.coerceAtLeast(1.0) ?: 1.0
    fun idxAt(px: Float, w: Float): Int {
        val d = (px / w).coerceIn(0f, 1f) * maxX
        var best = 0
        for (k in xs.indices) if (abs(xs[k] - d) < abs(xs[best] - d)) best = k
        return best
    }
    Box(Modifier.fillMaxWidth().height(height.dp).semantics { contentDescription = desc }) {
        Canvas(
            Modifier.fillMaxWidth().height(height.dp)
                .pointerInput(xs) { detectTapGestures { onCursor(idxAt(it.x - 34.dp.toPx(), size.width - 34.dp.toPx())) } }
                .pointerInput(xs) { detectDragGestures { ch, _ -> onCursor(idxAt(ch.position.x - 34.dp.toPx(), size.width - 34.dp.toPx())) } },
        ) {
            val left = 34.dp.toPx()
            val bottom = size.height - 16.dp.toPx()
            val w = size.width - left
            fun x(d: Double) = left + (d / maxX * w).toFloat()
            fun y(v: Double) = (bottom - (v - lo) / (hi - lo) * bottom).toFloat()
            // grid: 4 horizontal lines with values
            for (g in 0..4) {
                val v = lo + (hi - lo) * g / 4
                val yy = y(v)
                drawLine(c.line, Offset(left, yy), Offset(size.width, yy), 1f)
                val label = if (zeroLine) Fmt.delta(v, 1) else v.toInt().toString()
                drawText(measurer, label, Offset(0f, yy - 7.dp.toPx()), axisStyle)
            }
            if (zeroLine) drawLine(c.muted, Offset(left, y(0.0)), Offset(size.width, y(0.0)), 1.5f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 6f)))
            // distance ticks
            val stepM = niceStep(maxX)
            var d = 0.0
            while (d <= maxX - stepM * 0.4) {
                drawText(measurer, if (d >= 1000) String.format(java.util.Locale.ROOT, "%.1fk", d / 1000) else "${d.toInt()}", Offset(x(d) - 6.dp.toPx(), bottom + 2.dp.toPx()), axisStyle)
                d += stepM
            }
            series.forEach { (vals, col) ->
                if (signColors != null) drawSigned(vals, xs, ::x, ::y, signColors)
                else {
                    val p = Path()
                    vals.forEachIndexed { k, v -> if (k == 0) p.moveTo(x(xs[k]), y(v)) else p.lineTo(x(xs[k]), y(v)) }
                    drawPath(p, col, style = Stroke(2.dp.toPx()))
                }
            }
            cursor?.let { k ->
                drawLine(c.fg.copy(alpha = 0.6f), Offset(x(xs[k]), 0f), Offset(x(xs[k]), bottom), 1.5f)
            }
        }
    }
}

private fun DrawScope.drawSigned(vals: List<Double>, xs: DoubleArray, x: (Double) -> Float, y: (Double) -> Float, colors: Pair<Color, Color>) {
    for (k in 1 until vals.size) {
        val col = if ((vals[k] + vals[k - 1]) / 2 > 0) colors.first else colors.second
        drawLine(col, Offset(x(xs[k - 1]), y(vals[k - 1])), Offset(x(xs[k]), y(vals[k])), 2.dp.toPx())
    }
}

private fun niceStep(max: Double): Double {
    val raw = max / 5
    val mag = Math.pow(10.0, floor(Math.log10(raw.coerceAtLeast(1.0))))
    return listOf(1.0, 2.0, 5.0, 10.0).map { it * mag }.first { it >= raw }
}

