package dev.nullsect0r.lapboard.ui.session

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Replay
import dev.nullsect0r.lapboard.data.ReplayLine
import dev.nullsect0r.lapboard.data.SessionView
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.common.ChartHeader
import dev.nullsect0r.lapboard.ui.common.ChartMode
import dev.nullsect0r.lapboard.ui.common.MarkPin
import dev.nullsect0r.lapboard.ui.common.ReplayBar
import dev.nullsect0r.lapboard.ui.common.ReplayChart
import dev.nullsect0r.lapboard.ui.common.ReplayMap
import dev.nullsect0r.lapboard.ui.common.ReplayOptions
import dev.nullsect0r.lapboard.ui.common.ReplayPlayback
import dev.nullsect0r.lapboard.ui.common.ReplayReadouts
import dev.nullsect0r.lapboard.ui.common.ReplayState
import dev.nullsect0r.lapboard.ui.common.cornerPins
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Segmented
import dev.nullsect0r.lapboard.ui.theme.VDivider
import dev.nullsect0r.lapboard.ui.theme.gutter
import dev.nullsect0r.lapboard.ui.theme.isLandscape
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

/** What the map pane shows: the website's speed-map analysis, or just lines (phone-only and untimed sessions). */
data class MapModel(
    val lines: List<ReplayLine>,
    val bestKey: String,
    val initial: String,
    val corners: List<SessionView.Corner> = emptyList(),
    val runs: Map<String, List<SessionView.CornerRun?>> = emptyMap(),
    val source: String = "lap",
    val spacing: Double = 0.0,
) {
    companion object {
        fun of(sm: SessionView.SpeedMap) = MapModel(sm.lines, sm.bestKey, sm.initial, sm.corners, sm.runs, sm.source, sm.spacing)
    }
}

/** Speed in the user's units, rounded. */
private fun sp(v: Double?, u: Units) = v?.let { (it * if (u == Units.MPH) 2.2369363 else 3.6).roundToInt() }
private fun short(m: Double?, u: Units) = m?.let { (if (u == Units.MPH) it * 3.28084 else it).roundToInt() }
private fun shortUnit(u: Units) = if (u == Units.MPH) "ft" else "m"
private fun gap(s: Double?) = if (s == null || !s.isFinite()) "—" else (if (s < 0) "−" else "+") + String.format(Locale.ROOT, "%.2f", abs(s))

@Composable
private fun gapColor(g: Double?) = when {
    g == null || abs(g) < Replay.EVEN -> Lb.c.muted
    g < 0 -> Lb.c.ok
    else -> Lb.c.crit
}

/**
 * The session map with the replay (Slopes-style), the website's speed map and corners:
 * lap / compare / colour controls, the coloured line, corner tags and the corner zoom view with
 * brake / min / exit and the comparison lap, the scrubber, readouts and the synced chart.
 * Portrait: map on top, the rest scrolls below. Landscape: map left, panel right.
 */
@Composable
fun SpeedMapPane(model: MapModel, state: ReplayState, units: Units) {
    val lines = model.lines
    if (lines.isEmpty()) return
    val byKey = remember(lines) { lines.associateBy { it.key } }
    val best = byKey[model.bestKey] ?: lines.first()
    fun fastestOther(k: String) = lines.filter { it.key != k }.minByOrNull { it.time ?: 1e9 }?.key
    var lapKey by rememberSaveable(model) { mutableStateOf(if (model.initial in byKey) model.initial else best.key) }
    var cmpKey by rememberSaveable(model) { mutableStateOf(if (lapKey != best.key) best.key else fastestOther(lapKey)) }
    var paintMode by rememberSaveable { mutableStateOf(Replay.Paint.SPEED) }
    var sel by rememberSaveable(model) { mutableStateOf<Int?>(null) }
    var showCmp by rememberSaveable { mutableStateOf(true) }
    var chartMode by rememberSaveable { mutableStateOf(ChartMode.SPEED) }

    val line = byKey[lapKey] ?: best
    val cmp = cmpKey?.takeIf { it != lapKey }?.let { byKey[it] }
    val hasLean = line.roll != null
    val m = if (paintMode == Replay.Paint.LEAN && !hasLean) Replay.Paint.SPEED else paintMode
    val own = model.runs[line.key].orEmpty()
    val bestRuns = model.runs[best.key].orEmpty()
    val cmpRuns = cmp?.let { model.runs[it.key] }.orEmpty()
    val corner = sel?.let { model.corners.getOrNull(it - 1) }
    val run = sel?.let { own.getOrNull(it - 1) }
    val cmpRun = sel?.let { cmpRuns.getOrNull(it - 1) }
    val isBest = line.key == best.key

    val tl = remember(lines, if (line.startT == null) lapKey else null) { Replay.timeline(lines, if (line.startT == null) lapKey else null) }
    val range = remember(tl, run, line.key) { run?.let { Replay.windowTimes(tl, line.key, it.from, it.to) } ?: (tl.t0 to tl.t1) }
    val frameAt = remember(tl, best) { { t: Double -> Replay.frameAt(tl, t, best) } }
    val painted = remember(line, m, run) { Replay.paint(line, m, run?.from, run?.to) }
    ReplayPlayback(state, range)

    // Crossing into another lap selects it (not in the corner view, which stays on its lap).
    val selNow by rememberUpdatedState(sel)
    LaunchedEffect(tl) {
        snapshotFlow { Replay.segAt(tl, state.t)?.key }.collect { k ->
            if (k != null && selNow == null && k != lapKey && byKey.containsKey(k)) {
                lapKey = k
                if (cmpKey == k) cmpKey = if (k != best.key) best.key else fastestOther(k)
            }
        }
    }
    val chooseLap = { k: String ->
        lapKey = k
        if (cmpKey == k) cmpKey = if (k != best.key) best.key else fastestOther(k)
        byKey[k]?.startT?.let { state.seek(it) }
    }
    val pick = { n: Int? ->
        sel = n
        if (n != null) {
            own.getOrNull(n - 1)?.let { r -> Replay.windowTimes(tl, line.key, r.from, r.to)?.let { state.seek(it.first) } }
        }
    }
    val marks = remember(run, cmpRun, cmp, showCmp, line, units) {
        if (run == null) emptyList() else buildList {
            fun at(l: ReplayLine, d: Double) = Replay.pointAt(l, d)
            if (run.brake != null) at(line, run.brake.start).let { add(MarkPin(MarkPin.Kind.BRAKE, it.first, it.second, "Brake ${sp(run.entry, units)}")) }
            else at(line, run.from).let { add(MarkPin(MarkPin.Kind.ENTRY, it.first, it.second, "In ${sp(run.entry, units)}")) }
            at(line, run.minAt).let { add(MarkPin(MarkPin.Kind.MIN, it.first, it.second, "Min ${sp(run.min, units)}")) }
            at(line, run.to).let { add(MarkPin(MarkPin.Kind.EXIT, it.first, it.second, "Out ${sp(run.exit, units)}")) }
            if (cmp != null && cmpRun != null && showCmp) {
                cmpRun.brake?.let { b -> at(cmp, b.start).let { add(MarkPin(MarkPin.Kind.BRAKE, it.first, it.second, "", other = true)) } }
                at(cmp, cmpRun.minAt).let { add(MarkPin(MarkPin.Kind.MIN, it.first, it.second, "", other = true)) }
            }
        }
    }
    val pins = remember(model.corners, own, line) { cornerPins(model.corners, own, line) }
    val onPick = { i: Int ->
        Replay.timeOfSample(tl, line.key, i)?.let { state.playing = false; state.seek(it.coerceIn(range.first, range.second)) }
        Unit
    }

    val map: @Composable (Modifier) -> Unit = { mod ->
        ReplayMap(
            mod, line, painted.colors, state, frameAt, cmp = if (showCmp) cmp else null, corners = pins, selected = sel,
            focus = run?.let { it.from to it.to }, marks = marks, onCorner = { pick(it) }, onPick = onPick,
        )
    }
    val g = gutter()
    val panel: @Composable () -> Unit = {
        Column(Modifier.padding(horizontal = g), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            ReplayReadouts(state, frameAt, units)
            Column {
                ChartHeader(chartMode, { chartMode = it }, tl.segs.any { it.line.altM != null }, units)
                Spacer(Modifier.height(6.dp))
                ReplayChart(state, tl, range, units, chartMode, Modifier.height(140.dp))
            }
            ReplayOptions(state)
            Divider()
            if (lines.size > 1) Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
                Picker("", lineLabel(line, best), lines.map { it.key to lineLabel(it, best) }, "Choose the lap") { chooseLap(it) }
                Spacer(Modifier.width(8.dp))
                Picker("vs", cmp?.let { lineLabel(it, null) } ?: "None", listOf<Pair<String?, String>>(null to "None") + lines.filter { it.key != lapKey }.map { it.key to lineLabel(it, null) }, "Choose the comparison lap") { cmpKey = it }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Colour", color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.weight(1f))
                Segmented(
                    listOfNotNull("Speed" to Replay.Paint.SPEED, "Braking" to Replay.Paint.ACCEL, if (hasLean) "Lean" to Replay.Paint.LEAN else null),
                    m, { paintMode = it }, compact = true,
                )
            }
            Legend(m, painted, units, zoomed = corner != null, cmp = if (showCmp && corner != null) cmp else null)
            if (corner != null) {
                CornerDetail(
                    corner, model.corners.size, line, run, cmp, cmpRun,
                    bestGap = if (run != null && bestRuns.getOrNull(corner.n - 1) != null && !isBest && cmp?.key != best.key) run.time - bestRuns[corner.n - 1]!!.time else null,
                    bestLabel = best.label, units = units, showCmp = showCmp, onShowCmp = { showCmp = it }, onPick = pick,
                )
            } else if (model.corners.isNotEmpty() || lines.size > 1) {
                LapSummary(model, line, best, own, bestRuns, units, onPick = { pick(it) })
            }
            if (model.corners.isNotEmpty()) {
                CornerTable(model.corners, own, bestRuns, cmpRuns.takeIf { cmp != null && cmp.key != best.key }, isBest, best.label, cmp?.label, sel, units) { pick(it) }
            }
            Spacer(Modifier.height(20.dp))
        }
    }
    if (isLandscape()) {
        Row(Modifier.fillMaxSize()) {
            Column(Modifier.weight(0.56f).fillMaxHeight()) {
                map(Modifier.weight(1f).fillMaxWidth())
                ReplayBar(state, tl, range, Modifier.padding(horizontal = 12.dp, vertical = 6.dp), scope = corner?.let { "Corner ${it.n}" })
            }
            VDivider()
            Column(Modifier.weight(0.44f).fillMaxHeight().verticalScroll(rememberScrollState())) { Spacer(Modifier.height(8.dp)); panel() }
        }
    } else {
        Column(Modifier.fillMaxSize()) {
            map(Modifier.fillMaxWidth().weight(0.47f))
            ReplayBar(state, tl, range, Modifier.padding(horizontal = g, vertical = 6.dp), scope = corner?.let { "Corner ${it.n}" })
            Divider()
            Column(Modifier.weight(0.53f).verticalScroll(rememberScrollState())) { panel() }
        }
    }
}

private fun lineLabel(l: ReplayLine, best: ReplayLine?): String =
    l.label + (l.time?.let { " · " + Fmt.lap(it) } ?: "") + if (best != null && l.key == best.key) " (best)" else ""

/** A bordered button that opens a list (Lap / Compare). */
@Composable
private fun <T> Picker(label: String, value: String, options: List<Pair<T, String>>, what: String, onPick: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val c = Lb.c
    Box {
        Row(
            Modifier.heightIn(min = 40.dp).clip(ControlShape).background(c.panel).border(1.dp, c.lineStrong, ControlShape)
                .clickable(onClickLabel = what) { open = true }.padding(start = 10.dp, end = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (label.isNotEmpty()) Text("$label ", color = c.muted, style = LbType.label.copy(fontSize = 13.sp))
            Text(value, color = c.fg, style = LbType.control.copy(fontSize = 14.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 170.dp))
            Icon(LbIcons.ChevronDown, null, tint = c.muted, modifier = Modifier.size(18.dp))
        }
        DropdownMenu(open, { open = false }, containerColor = c.panel) {
            options.forEach { (k, t) -> DropdownMenuItem({ Text(t, style = LbType.body, color = if (t == value) c.accentBright else c.fg) }, { open = false; onPick(k) }) }
        }
    }
}

@Composable
private fun Legend(mode: Replay.Paint, p: Replay.Painted, units: Units, zoomed: Boolean, cmp: ReplayLine?) {
    val c = Lb.c
    fun col(rgb: Int) = Color(0xFF000000.toInt() or rgb)
    Row(verticalAlignment = Alignment.CenterVertically) {
        when (mode) {
            Replay.Paint.SPEED -> if (p.lo != null && p.hi != null) {
                Text("${sp(p.lo, units)}", color = c.fg, style = LbType.timing(13.sp))
                Spacer(Modifier.width(6.dp))
                Box(Modifier.width(110.dp).height(8.dp).clip(RoundedCornerShape(2.dp)).background(Brush.horizontalGradient(Replay.SPEED_STOPS.map { col(it) })))
                Spacer(Modifier.width(6.dp))
                Text("${sp(p.hi, units)}", color = c.fg, style = LbType.timing(13.sp))
                Spacer(Modifier.width(8.dp))
                Text("${Fmt.speedUnit(units)}, slow to fast ${if (zoomed) "in this corner" else "on this lap"}", color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Replay.Paint.ACCEL -> {
                Box(Modifier.width(26.dp).height(8.dp).clip(RoundedCornerShape(2.dp)).background(Brush.horizontalGradient(listOf(col(Replay.accelColor(-0.1)), col(Replay.accelColor(-0.6))))))
                Text(" Braking  ", color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp))
                Box(Modifier.width(14.dp).height(8.dp).clip(RoundedCornerShape(2.dp)).background(col(Replay.COAST)))
                Text(" Coasting  ", color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp))
                Box(Modifier.width(26.dp).height(8.dp).clip(RoundedCornerShape(2.dp)).background(Brush.horizontalGradient(listOf(col(Replay.accelColor(0.1)), col(Replay.accelColor(0.4))))))
                Text(" Accelerating", color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp))
            }
            Replay.Paint.LEAN -> p.maxLean?.let { mx ->
                Text("Left ${mx.roundToInt()}°  ", color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp))
                Box(Modifier.width(110.dp).height(8.dp).clip(RoundedCornerShape(2.dp)).background(Brush.horizontalGradient(listOf(col(Replay.leanColor(-mx, mx)), col(Replay.leanColor(0.0, mx)), col(Replay.leanColor(mx, mx))))))
                Text("  Right ${mx.roundToInt()}°", color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp))
            }
        }
        if (cmp != null) Text("  · dashed: ${cmp.label}", color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp), maxLines = 1)
    }
}

@Composable
private fun LapSummary(
    model: MapModel, line: ReplayLine, best: ReplayLine, own: List<SessionView.CornerRun?>, bestRuns: List<SessionView.CornerRun?>, units: Units, onPick: (Int) -> Unit,
) {
    val c = Lb.c
    val isBest = line.key == best.key
    val deltas = own.mapIndexed { i, r -> if (r != null && bestRuns.getOrNull(i) != null && !isBest) r.time - bestRuns[i]!!.time else null }
    val ranked = deltas.mapIndexedNotNull { i, d -> d?.let { it to i + 1 } }
    val lost = ranked.sortedByDescending { it.first }.filter { it.first >= Replay.EVEN }.take(3)
    val gained = ranked.sortedBy { it.first }.filter { it.first <= -Replay.EVEN }.take(3)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(line.label + if (isBest) ", the best lap" else "", color = c.fg, style = LbType.section)
        if (model.corners.isNotEmpty()) Text(
            if (model.source == "route") "${model.corners.size} corners from the track's route, matched by position on every lap. Tap a number on the map, or a row below, to zoom in."
            else "${model.corners.size} corners, found on ${if (isBest) "this lap" else best.label} and matched by position on every lap. Tap a number to zoom in.",
            color = c.muted, style = LbType.bodySmall,
        )
        Row(Modifier.fillMaxWidth()) {
            Cell("Lap time", line.time?.let { Fmt.lap(it) } ?: "—", Modifier.weight(1f))
            if (isBest) Cell("Corners", model.corners.size.toString(), Modifier.weight(1f))
            else Cell("vs ${best.label}", if (line.time != null && best.time != null) gap(line.time - best.time) else "—", Modifier.weight(1f), gapColor(if (line.time != null && best.time != null) line.time - best.time else null))
            Cell("Slowest", "${sp(line.v.minOrNull(), units)} ${Fmt.speedUnit(units)}", Modifier.weight(1f))
            Cell("Fastest", "${sp(line.v.maxOrNull(), units)} ${Fmt.speedUnit(units)}", Modifier.weight(1f))
        }
        if (!isBest && (lost.isNotEmpty() || gained.isNotEmpty())) {
            Row(Modifier.fillMaxWidth()) {
                CornerList("Lost to ${best.label}", lost, Modifier.weight(1f), onPick)
                Spacer(Modifier.width(16.dp))
                CornerList("Gained", gained, Modifier.weight(1f), onPick)
            }
        }
        if (model.spacing > 15) Text(
            "This lap's trace has a point every ${model.spacing.roundToInt()} m, so braking points and corner speeds are approximate.",
            color = c.slow, style = LbType.bodySmall,
        )
    }
}

@Composable
private fun Cell(label: String, value: String, modifier: Modifier, color: Color = Lb.c.fg, size: Int = 20) {
    Column(modifier) {
        LabelText(label)
        Text(value, color = color, style = LbType.timing(size.sp), maxLines = 1, softWrap = false)
    }
}

@Composable
private fun CornerList(title: String, items: List<Pair<Double, Int>>, modifier: Modifier, onPick: (Int) -> Unit) {
    Column(modifier) {
        if (items.isEmpty()) return@Column
        LabelText(title)
        items.forEach { (g, n) ->
            Row(Modifier.fillMaxWidth().heightIn(min = 40.dp).clickable(onClickLabel = "Zoom to corner $n") { onPick(n) }, verticalAlignment = Alignment.CenterVertically) {
                Text("Corner $n", color = Lb.c.fg, style = LbType.bodySmall, modifier = Modifier.weight(1f))
                Text(gap(g), color = gapColor(g), style = LbType.timing(16.sp))
            }
        }
    }
}

/** The zoomed corner: what happened through it on this lap and the comparison lap. Swipe or arrows step corners. */
@Composable
private fun CornerDetail(
    corner: SessionView.Corner, count: Int, line: ReplayLine, run: SessionView.CornerRun?, cmp: ReplayLine?, cmpRun: SessionView.CornerRun?,
    bestGap: Double?, bestLabel: String, units: Units, showCmp: Boolean, onShowCmp: (Boolean) -> Unit, onPick: (Int?) -> Unit,
) {
    val c = Lb.c
    val n = corner.n
    var dragged by remember { mutableStateOf(0f) }
    Column(
        Modifier.fillMaxWidth().pointerInput(n) {
            detectHorizontalDragGestures(
                onDragStart = { dragged = 0f },
                onDragEnd = {
                    if (dragged < -80) onPick(minOf(count, n + 1)) else if (dragged > 80) onPick(maxOf(1, n - 1))
                },
            ) { ch, dx -> ch.consume(); dragged += dx }
        },
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Text("Corner $n", color = c.fg, style = LbType.section)
                    Text(" of $count", color = c.muted, style = LbType.bodySmall)
                }
                Text(
                    "${if (corner.left) "Left" else "Right"}, ${corner.angle}° · ${Fmt.distance(run?.turnIn ?: corner.turnIn, units)} into the lap",
                    color = c.muted, style = LbType.bodySmall,
                )
            }
            StepButton(LbIcons.Back, "Previous corner", n > 1) { onPick(n - 1) }
            Spacer(Modifier.width(6.dp))
            StepButton(LbIcons.ChevronRight, "Next corner", n < count) { onPick(n + 1) }
            Spacer(Modifier.width(6.dp))
            GhostButton("Whole lap", { onPick(null) })
        }
        if (run == null) {
            Text("${line.label} didn't drive this corner (a different route, or the lap ended first).", color = c.muted, style = LbType.bodySmall)
            return@Column
        }
        val gapV = if (cmpRun != null) run.time - cmpRun.time else null
        Divider()
        Row(Modifier.fillMaxWidth()) {
            Column(Modifier.weight(1f)) {
                LabelText("Time through")
                Text(String.format(Locale.ROOT, "%.2f", run.time), color = c.fg, style = LbType.timing(28.sp))
                Text("${short(run.to - run.from, units)} ${shortUnit(units)} of road", color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp))
            }
            Column(Modifier.weight(1f)) {
                if (cmp != null) {
                    LabelText("vs ${cmp.label}")
                    Text(gap(gapV), color = gapColor(gapV), style = LbType.timing(28.sp))
                    if (bestGap != null) Text("${gap(bestGap)} vs $bestLabel", color = gapColor(bestGap), style = LbType.bodySmall.copy(fontSize = 12.sp))
                } else if (bestGap != null) {
                    LabelText("vs $bestLabel")
                    Text(gap(bestGap), color = gapColor(bestGap), style = LbType.timing(28.sp))
                } else {
                    LabelText("Slowest")
                    Text("${sp(run.min, units)} ${Fmt.speedUnit(units)}", color = c.fg, style = LbType.timing(28.sp))
                }
            }
        }
        Divider()
        val S = Fmt.speedUnit(units)
        val D = shortUnit(units)
        fun brakeBefore(r: SessionView.CornerRun?) = r?.brake?.let { r.turnIn - it.start }
        fun bp(r: SessionView.CornerRun): String = r.brake?.let { val x = short(brakeBefore(r), units)!!; if (x < 0) "${-x} past" else "$x" } ?: "None"
        fun num(x: Number?, d: Int = 0) = x?.let { if (d == 0) it.toString() else String.format(Locale.ROOT, "%.${d}f", it.toDouble()) } ?: "—"
        fun diff(a: Double?, b: Double?, d: Int = 0): String {
            if (a == null || b == null) return ""
            val x = a - b
            val r = String.format(Locale.ROOT, "%.${d}f", abs(x))
            return (if (r.toDouble() == 0.0) "±" else if (x > 0) "+" else "−") + r
        }
        val rows = listOf(
            listOf("${if (run.brake != null) "Entry, at the brakes" else "Entry"} ($S)", num(sp(run.entry, units)), num(sp(cmpRun?.entry, units)), diff(sp(run.entry, units)?.toDouble(), sp(cmpRun?.entry, units)?.toDouble())),
            listOf("Brakes before turn-in ($D)", bp(run), cmpRun?.let { bp(it) } ?: "—", diff(short(brakeBefore(run), units)?.toDouble(), short(brakeBefore(cmpRun), units)?.toDouble())),
            listOf("Braking distance ($D)", num(short(run.brake?.dist, units)), num(short(cmpRun?.brake?.dist, units)), diff(short(run.brake?.dist, units)?.toDouble(), short(cmpRun?.brake?.dist, units)?.toDouble())),
            listOf("Braking time (s)", num(run.brake?.time, 1), num(cmpRun?.brake?.time, 1), diff(run.brake?.time, cmpRun?.brake?.time, 1)),
            listOf("Peak braking (g)", num(run.brake?.peakG, 2), num(cmpRun?.brake?.peakG, 2), ""),
            listOf("Slowest ($S)", num(sp(run.min, units)), num(sp(cmpRun?.min, units)), diff(sp(run.min, units)?.toDouble(), sp(cmpRun?.min, units)?.toDouble())),
            listOf("Exit ($S)", num(sp(run.exit, units)), num(sp(cmpRun?.exit, units)), diff(sp(run.exit, units)?.toDouble(), sp(cmpRun?.exit, units)?.toDouble())),
        )
        Row(Modifier.fillMaxWidth()) {
            Spacer(Modifier.weight(1.6f))
            Text(line.label, color = c.accentBright, style = LbType.label, textAlign = TextAlign.End, modifier = Modifier.weight(0.8f), maxLines = 1)
            if (cmp != null) {
                Text(cmp.label, color = c.muted, style = LbType.label, textAlign = TextAlign.End, modifier = Modifier.weight(0.8f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("Diff", color = c.muted, style = LbType.label, textAlign = TextAlign.End, modifier = Modifier.weight(0.6f))
            }
        }
        rows.forEach { r ->
            Divider()
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(r[0], color = c.muted, style = LbType.bodySmall, modifier = Modifier.weight(1.6f))
                Text(r[1], color = c.fg, style = LbType.timing(16.sp), textAlign = TextAlign.End, modifier = Modifier.weight(0.8f))
                if (cmp != null) {
                    Text(r[2], color = c.muted, style = LbType.timing(16.sp), textAlign = TextAlign.End, modifier = Modifier.weight(0.8f))
                    Text(r[3], color = c.muted, style = LbType.timing(13.sp), textAlign = TextAlign.End, modifier = Modifier.weight(0.6f))
                }
            }
        }
        if (cmp != null) Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable { onShowCmp(!showCmp) }, verticalAlignment = Alignment.CenterVertically) {
            Text("Show ${cmp.label}'s line and markers", color = c.muted, style = LbType.bodySmall, modifier = Modifier.weight(1f))
            dev.nullsect0r.lapboard.ui.theme.LbSwitch(showCmp, onShowCmp)
        }
        Text("Swipe sideways here to step through the corners.", color = c.dim, style = LbType.bodySmall.copy(fontSize = 12.sp))
    }
}

@Composable
private fun StepButton(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, enabled: Boolean, onClick: () -> Unit) {
    val c = Lb.c
    Box(
        Modifier.size(44.dp).clip(ControlShape).background(c.panel).border(1.dp, c.lineStrong, ControlShape).clickable(enabled = enabled, onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, tint = if (enabled) c.fg else c.dim, modifier = Modifier.size(20.dp)) }
}

@Composable
private fun CornerTable(
    corners: List<SessionView.Corner>, own: List<SessionView.CornerRun?>, bestRuns: List<SessionView.CornerRun?>, cmpRuns: List<SessionView.CornerRun?>?,
    isBest: Boolean, bestLabel: String, cmpLabel: String?, sel: Int?, units: Units, onPick: (Int) -> Unit,
) {
    val c = Lb.c
    Column {
        Row(verticalAlignment = Alignment.Bottom) {
            Text("Corners", color = c.fg, style = LbType.section, modifier = Modifier.weight(1f))
            Text(if (isBest) "the best lap" else "gap to $bestLabel", color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp))
        }
        Spacer(Modifier.height(6.dp))
        Row(Modifier.fillMaxWidth().padding(bottom = 6.dp)) {
            LabelText("Corner", Modifier.weight(0.9f))
            listOf("Entry", "Min", "Exit", "Time").forEach { Text(it, color = c.muted, style = LbType.label, textAlign = TextAlign.End, modifier = Modifier.weight(0.8f)) }
            if (!isBest) Text("Gap", color = c.muted, style = LbType.label, textAlign = TextAlign.End, modifier = Modifier.weight(0.9f))
            if (cmpRuns != null) Text("vs ${cmpLabel ?: ""}", color = c.muted, style = LbType.label, textAlign = TextAlign.End, modifier = Modifier.weight(0.9f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Divider(color = c.lineStrong)
        corners.forEachIndexed { i, cn ->
            val r = own.getOrNull(i)
            val g = if (r != null && !isBest) bestRuns.getOrNull(i)?.let { r.time - it.time } else null
            val cg = if (r != null) cmpRuns?.getOrNull(i)?.let { r.time - it.time } else null
            Row(
                Modifier.fillMaxWidth().background(if (sel == cn.n) c.accentSoft else Color.Transparent).heightIn(min = 44.dp)
                    .clickable(onClickLabel = "Zoom to corner ${cn.n}") { onPick(cn.n) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("C${cn.n}", color = c.fg, style = LbType.timing(16.sp), modifier = Modifier.weight(0.9f))
                if (r == null) Text("Not driven on this lap", color = c.muted, style = LbType.bodySmall, modifier = Modifier.weight(4f))
                else {
                    listOf(sp(r.entry, units).toString(), sp(r.min, units).toString(), sp(r.exit, units).toString(), String.format(Locale.ROOT, "%.2f", r.time)).forEach {
                        Text(it, color = c.fg, style = LbType.timing(16.sp), textAlign = TextAlign.End, modifier = Modifier.weight(0.8f))
                    }
                    if (!isBest) Text(gap(g), color = gapColor(g), style = LbType.timing(16.sp), textAlign = TextAlign.End, modifier = Modifier.weight(0.9f))
                    if (cmpRuns != null) Text(gap(cg), color = gapColor(cg), style = LbType.timing(16.sp), textAlign = TextAlign.End, modifier = Modifier.weight(0.9f))
                }
            }
            Divider()
        }
        Spacer(Modifier.height(6.dp))
        Text("Speeds in ${Fmt.speedUnit(units)}. Time runs from just before the braking point to just past the exit, between the same two places on every lap. Gaps: minus is quicker.", color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp))
    }
}
