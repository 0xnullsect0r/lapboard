package dev.nullsect0r.lapboard.ui.session

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.widget.Toast
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.LapView
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.SectorView
import dev.nullsect0r.lapboard.data.SessionEntity
import dev.nullsect0r.lapboard.data.SessionView
import dev.nullsect0r.lapboard.data.Source
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.common.DragRunsTable
import dev.nullsect0r.lapboard.ui.common.LapRow
import dev.nullsect0r.lapboard.ui.common.LapTableHeader
import dev.nullsect0r.lapboard.ui.common.ReplayState
import dev.nullsect0r.lapboard.ui.common.SectorLegend
import dev.nullsect0r.lapboard.ui.common.TrailReadouts
import dev.nullsect0r.lapboard.ui.review.lapBColor
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.DialogAction
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbTabs
import dev.nullsect0r.lapboard.ui.theme.LbTextField
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.PageHeader
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.Readout
import dev.nullsect0r.lapboard.ui.theme.ReadoutStrip
import dev.nullsect0r.lapboard.ui.theme.Section
import dev.nullsect0r.lapboard.ui.theme.StateChip
import dev.nullsect0r.lapboard.ui.theme.SurfaceShape
import dev.nullsect0r.lapboard.ui.theme.gutter
import dev.nullsect0r.lapboard.ui.theme.isLandscape
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

fun videoTone(s: String?) = when (s) {
    "ready" -> Tone.OK
    "queued", "rendering" -> Tone.ACCENT
    "failed" -> Tone.CRIT
    "needs_input", "waiting" -> Tone.SLOW
    else -> Tone.MUTED
}

/** The website's colour words as the app's tones. */
fun sectorTone(color: String) = when (color) {
    "purple" -> Tone.PB
    "green" -> Tone.OK
    "yellow" -> Tone.SLOW
    else -> Tone.MUTED
}

/** Server laps as the app's lap rows (purple only when the session holds the layout's PB, like the website). */
fun lapViews(v: SessionView): List<LapView> = v.laps.filter { !v.meta.segment || it.num > 0 }.map { l ->
    LapView(
        l.num, l.startT, l.endT, l.timeS, if (l.timeS != null) Tone.NEUTRAL else Tone.MUTED,
        isBest = l.timeS != null && l.timeS == v.best && (v.pb?.thisSession ?: true),
        sectors = if (l.num >= 1) l.sectors.map { SectorView(it.sector, it.timeS, it.complete, sectorTone(it.color)) } else emptyList(),
    )
}

/**
 * A session the server has: the website's session page, laid out for a phone. Tabs: Laps (or
 * Runs / Trail / Summary) · Map (speed map, corners and the replay) · Compare · Video · Details.
 * [cached] = shown from the phone's copy because the server couldn't be reached.
 */
@Composable
fun ServerSessionScreen(
    v: SessionView,
    local: SessionEntity?,
    source: Source,
    cached: String?,
    state: ReplayState,
    onBack: () -> Unit,
    onRefresh: () -> Unit,
    onPhoneCopy: (() -> Unit)?,
) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val units = repo.prefs.units
    val meta = v.meta
    val first = when (meta.mode) {
        "drag" -> "Runs"
        "trail" -> "Trail"
        "raw" -> "Summary"
        else -> if (meta.segment) "Runs" else "Laps"
    }
    val tabs = listOfNotNull(first, "Map", if (v.compare != null) "Compare" else null, "Video", "Details")
    var tab by rememberSaveable { mutableIntStateOf(0) }
    if (tab >= tabs.size) tab = 0
    var menu by remember { mutableStateOf(false) }
    var share by remember { mutableStateOf<Pair<String, List<dev.nullsect0r.lapboard.ui.share.ShareTarget>>?>(null) }
    val zone = runCatching { ZoneId.of(v.timezone) }.getOrDefault(ZoneId.systemDefault())
    val whenMs = meta.whenS * 1000
    val eyebrow = "${meta.track ?: "Unassigned"} · ${Fmt.date(whenMs, zone)} · ${Fmt.time(whenMs, zone)}"
    val landscape = isLandscape()
    val title = meta.title.takeIf { it.isNotBlank() && !it.startsWith("Log-") } ?: meta.track ?: meta.id

    Column(Modifier.fillMaxSize()) {
        val actions: @Composable () -> Unit = {
            StateChip(source.label, source.tone, Modifier.widthIn(max = 150.dp))
            IconButton({ share = "This session" to listOf(dev.nullsect0r.lapboard.ui.share.sessionShare(meta.id)) }) { Icon(LbIcons.Share, "Share", tint = Lb.c.fg) }
            Box {
                IconButton({ menu = true }) { Icon(LbIcons.More, "More", tint = Lb.c.fg) }
                DropdownMenu(menu, { menu = false }, containerColor = Lb.c.panel) {
                    DropdownMenuItem({ Text("Refresh from server", style = LbType.body) }, { menu = false; onRefresh() })
                    DropdownMenuItem({ Text("Open on the website", style = LbType.body) }, {
                        menu = false
                        ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(repo.prefs.server + "/sessions/" + Uri.encode(meta.id))))
                    })
                    if (onPhoneCopy != null) DropdownMenuItem({ Text("Phone copy (upload, export, delete)", style = LbType.body) }, { menu = false; onPhoneCopy() })
                }
            }
        }
        if (landscape) {
            Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onBack) { Icon(LbIcons.Back, "Back", tint = Lb.c.fg) }
                Column(Modifier.weight(0.9f)) {
                    Text(title, color = Lb.c.fg, style = LbType.heading(18.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(eyebrow, color = Lb.c.muted, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Box(Modifier.weight(1.6f)) { LbTabs(tabs, tab, { tab = it }, rule = false) }
                actions()
            }
            Divider()
        } else {
            PageHeader(title = title, eyebrow = eyebrow, onBack = onBack, actions = { actions() })
            LbTabs(tabs, tab, { tab = it })
        }
        if (cached != null) Note(cached, Tone.SLOW, Modifier.padding(horizontal = gutter(), vertical = 8.dp))
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (tabs[tab]) {
                "Map" -> {
                    val model = v.speedMap?.let { MapModel.of(it) } ?: v.traceLine()?.let { MapModel(listOf(it), it.key, it.key) }
                    if (model == null) EmptyState("No GPS trace yet. It appears once the telemetry is analysed.", Modifier.padding(gutter()))
                    else SpeedMapPane(model, state, units)
                }
                "Compare" -> CompareTab(v, units)
                "Video" -> ServerVideoTab(v, state, units)
                "Details" -> DetailsTab(v, onSaved = onRefresh)
                else -> OverviewTab(v, units, onShare = { lap -> share = "${meta.lapWord} ${lap.num}" to listOf(dev.nullsect0r.lapboard.ui.share.lapShare(meta.id, lap.num)) }, onLap = { lap ->
                    state.seek(lap.startS)
                    tab = tabs.indexOf("Map")
                })
            }
        }
    }
    share?.let { (what, targets) ->
        dev.nullsect0r.lapboard.ui.share.ShareSheet(what, targets, unavailable = dev.nullsect0r.lapboard.ui.share.shareUnavailable(repo.prefs.paired)) { share = null }
    }
}

/* ---------------------------------------------------------------- Laps / Runs / Trail / Summary */

@Composable
private fun OverviewTab(v: SessionView, units: Units, onShare: (LapView) -> Unit, onLap: (LapView) -> Unit) {
    val meta = v.meta
    val landscape = isLandscape()
    val c = Lb.c
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 4.dp, bottom = 24.dp)) {
        if (meta.status == "failed") Note("Analysis failed: ${meta.statusNote.ifBlank { "see the job log on the website" }}.", Tone.CRIT, Modifier.padding(horizontal = gutter(), vertical = 8.dp))
        else if (meta.status != "ready") Note("Analysing on the server. Pull to refresh on the list, or refresh from ⋮.", Tone.ACCENT, Modifier.padding(horizontal = gutter(), vertical = 8.dp))
        val speedUnit = Fmt.speedUnit(units)
        val top = Fmt.speed(meta.vmaxMps, units) + " " + speedUnit
        ReadoutStrip(topRule = false) {
            when {
                meta.timed -> {
                    val noun = meta.lapWord.lowercase()
                    val pbHere = v.pb?.thisSession == true && v.best != null
                    val bestSub = when {
                        v.pb == null || v.best == null -> null
                        pbHere -> "Personal best"
                        else -> "${Fmt.delta(v.best - v.pb.timeS, 3)} to your best"
                    }
                    val theoSub = if (v.theoretical != null && v.best != null) "${Fmt.delta(v.theoretical - v.best, 3)} · best sectors" else "Needs every sector"
                    if (landscape) Row(Modifier.fillMaxWidth()) {
                        Readout("Best $noun", Fmt.lap(v.best), Modifier.weight(1.3f), sub = bestSub, valueColor = if (pbHere) c.pb else if (v.best != null) c.fg else c.dim, size = 34)
                        Readout("Theoretical best", Fmt.lap(v.theoretical), Modifier.weight(1.3f), sub = theoSub, size = 34)
                        Readout("Timed ${noun}s", v.timedLaps.size.toString(), Modifier.weight(0.8f), sub = meta.durationS?.let { Fmt.duration(it) + " on track" }, size = 24)
                        Readout("Distance", Fmt.distance(meta.distanceM, units), Modifier.weight(0.8f), size = 24)
                        Readout("Top speed", top, Modifier.weight(1f), size = 24)
                    } else {
                        Row(Modifier.fillMaxWidth()) {
                            Readout("Best $noun", Fmt.lap(v.best), Modifier.weight(1f), sub = bestSub, valueColor = if (pbHere) c.pb else if (v.best != null) c.fg else c.dim, size = 34)
                            Readout("Theoretical best", Fmt.lap(v.theoretical), Modifier.weight(1f), sub = theoSub, size = 34)
                        }
                        Row(Modifier.fillMaxWidth()) {
                            Readout("Timed ${noun}s", v.timedLaps.size.toString(), Modifier.weight(1f), sub = meta.durationS?.let { Fmt.duration(it) }, size = 22)
                            Readout("Distance", Fmt.distance(meta.distanceM, units), Modifier.weight(1f), size = 22)
                            Readout("Top speed", top, Modifier.weight(1f), size = 22)
                        }
                    }
                }
                meta.mode == "drag" -> {
                    val runs = v.drag?.runs.orEmpty()
                    val best = runs.firstOrNull { it.run == v.drag?.best }
                    val key = if (best?.splits?.get("quarter") != null) "quarter" else if (best?.splits?.get("eighth") != null) "eighth" else "60ft"
                    val label = mapOf("quarter" to "Best 1/4 mile", "eighth" to "Best 1/8 mile", "60ft" to "Best 60 ft")[key]!!
                    Row(Modifier.fillMaxWidth()) {
                        Readout(label, best?.splits?.get(key)?.timeS?.let { String.format(Locale.ROOT, "%.3f", it) } ?: "—", Modifier.weight(1.2f), valueColor = if (best != null) c.pb else c.dim, size = 30,
                            sub = best?.let { b -> "Run ${b.run}" + (b.splits[key]?.takeIf { key != "60ft" }?.let { " · ${Fmt.speed(it.speedMps, units)} $speedUnit trap" } ?: "") } ?: "No runs past 60 ft")
                        Readout("Runs", runs.size.toString(), Modifier.weight(0.8f), sub = meta.durationS?.let { Fmt.duration(it) + " recorded" }, size = 26)
                    }
                    Row(Modifier.fillMaxWidth()) {
                        Readout("Best 60 ft", runs.mapNotNull { it.splits["60ft"]?.timeS }.minOrNull()?.let { String.format(Locale.ROOT, "%.3f", it) } ?: "—", Modifier.weight(1f), size = 22)
                        Readout("Top speed", top, Modifier.weight(1f), size = 22)
                    }
                }
                else -> Row(Modifier.fillMaxWidth()) {
                    Readout("Distance", Fmt.distance(meta.distanceM, units), Modifier.weight(1f), size = 26)
                    Readout("Duration", meta.durationS?.let { Fmt.duration(it) } ?: "—", Modifier.weight(1f), size = 26)
                    Readout("Top speed", top, Modifier.weight(1f), size = 26)
                }
            }
        }
        Spacer(Modifier.height(24.dp))
        when {
            meta.timed -> Section(if (meta.segment) "Runs" else "Laps") {
                SectorLegend()
                Spacer(Modifier.height(6.dp))
                Text("Tap a ${meta.lapWord.lowercase()} to replay it on the map.", color = c.muted, style = LbType.bodySmall)
                Spacer(Modifier.height(14.dp))
                val laps = lapViews(v)
                if (laps.isEmpty()) EmptyState(if (meta.status == "ready") "No laps: this recording never crossed the start/finish line." else "Laps appear once the telemetry is analysed.")
                else {
                    LapTableHeader(noun = meta.lapWord, share = true)
                    laps.forEachIndexed { i, lap ->
                        if (i > 0) Divider()
                        LapRow(lap, v.best, noun = meta.lapWord, onClick = if (lap.num >= 1) ({ onLap(lap) }) else null,
                            onShare = if (lap.num >= 1 && lap.timeS != null) ({ onShare(lap) }) else null, shareColumn = true)
                    }
                    Divider()
                }
                v.layoutTheoretical?.let { lt ->
                    Spacer(Modifier.height(10.dp))
                    Text("Layout theoretical best ${Fmt.lap(lt)}: best sectors of every session on ${v.meta.layoutLabel ?: "this layout"}.", color = c.muted, style = LbType.bodySmall)
                }
            }
            meta.mode == "drag" -> {
                Section("Runs", note = if ((v.drag?.runs?.size ?: 0) > 1) "Purple: best in each column" else null) {
                    val runs = v.drag?.runs.orEmpty()
                    if (runs.isEmpty()) EmptyState("No runs: a run starts after a second or more stopped and counts once it reaches 60 ft.")
                    else DragRunsTable(runs.map { r -> dev.nullsect0r.lapboard.core.DragRun(r.run, r.t0S, r.splits.mapValues { dev.nullsect0r.lapboard.core.DragSplit(it.value.timeS, it.value.speedMps) }, r.speedSplits, r.vmaxMps, r.distanceM) }, units)
                }
                val series = v.drag?.series.orEmpty()
                if (series.isNotEmpty()) {
                    Spacer(Modifier.height(24.dp))
                    Section("Speed by distance", note = "From launch · dashed: other runs") { DistanceChart(series.map { (run, d, sp) -> Triple("Run $run", d, sp) }, v.drag?.best?.let { "Run $it" }, units, "From launch") }
                }
            }
            meta.mode == "trail" -> Section("Trail") {
                val t = v.trail
                TrailReadouts(t?.let { dev.nullsect0r.lapboard.core.TrailSummary(it.maxPitchDeg, it.minPitchDeg, it.maxRollDeg, it.minRollDeg, it.climbM ?: 0.0, it.descentM ?: 0.0) }, meta.vmaxMps, units, landscape)
                if (t?.elevD != null && t.elevAltFt != null && t.elevD.size > 1) {
                    Spacer(Modifier.height(20.dp))
                    Text("Elevation", color = c.fg, style = LbType.section)
                    Spacer(Modifier.height(8.dp))
                    DistanceChart(listOf(Triple("Elevation", t.elevD, DoubleArray(t.elevAltFt.size) { t.elevAltFt[it] * 0.3048 })), null, units, "Distance", elevation = true)
                }
            }
            else -> Section("Recorded without timing") { Text("A raw drive: the map has the line and the replay.", color = c.muted, style = LbType.bodySmall) }
        }
    }
}

/** Lines against distance (drag speed by distance, trail elevation). Values: m/s, or metres when [elevation]. */
@Composable
private fun DistanceChart(series: List<Triple<String, DoubleArray, DoubleArray>>, highlight: String?, units: Units, xLabel: String, elevation: Boolean = false) {
    val c = Lb.c
    val measurer = rememberTextMeasurer()
    val axis = LbType.label.copy(fontSize = 10.sp, color = c.muted)
    val k = if (elevation) (if (units == Units.MPH) 3.28084 else 1.0) else (if (units == Units.MPH) 2.2369363 else 3.6)
    val xMax = series.maxOf { it.second.lastOrNull() ?: 0.0 }.coerceAtLeast(1.0)
    val all = series.flatMap { s -> s.third.map { it * k } }
    val lo = if (elevation) (all.minOrNull() ?: 0.0) - 3 else 0.0
    val hi = (all.maxOrNull() ?: 1.0) * (if (elevation) 1.0 else 1.05) + if (elevation) 3 else 0
    Column {
        Canvas(Modifier.fillMaxWidth().height(180.dp)) {
            val l = 34.dp.toPx()
            val bot = size.height - 16.dp.toPx()
            fun x(d: Double) = (l + d / xMax * (size.width - l)).toFloat()
            fun y(v: Double) = (bot - (v - lo) / (hi - lo).coerceAtLeast(1e-6) * (bot - 6.dp.toPx())).toFloat()
            for (i in 0..3) {
                val v = lo + (hi - lo) * i / 3
                drawLine(c.line, Offset(l, y(v)), Offset(size.width, y(v)))
                val m = measurer.measure(v.roundToInt().toString(), axis)
                drawText(m, topLeft = Offset(l - m.size.width - 4.dp.toPx(), y(v) - m.size.height / 2))
            }
            series.forEach { (name, d, vals) ->
                val p = Path()
                d.indices.forEach { i -> if (i == 0) p.moveTo(x(d[i]), y(vals[i] * k)) else p.lineTo(x(d[i]), y(vals[i] * k)) }
                val main = highlight == null || name == highlight
                drawPath(p, if (main) c.accent else c.muted, style = Stroke(if (main) 2.dp.toPx() else 1.2.dp.toPx(), pathEffect = if (main) null else PathEffect.dashPathEffect(floatArrayOf(6f, 6f))))
            }
            val m = measurer.measure("${Fmt.distance(xMax, units)}", axis)
            drawText(m, topLeft = Offset(size.width - m.size.width, bot + 2.dp.toPx()))
        }
        Text("$xLabel → · ${if (elevation) (if (units == Units.MPH) "ft" else "m") else Fmt.speedUnit(units)}", color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp))
    }
}

/* ---------------------------------------------------------------- Compare */

/**
 * Two laps against distance: speed traces overlaid and the running time delta (B minus A, below
 * zero = B ahead), like the website's Compare laps. Drag for a readout.
 */
@Composable
private fun CompareTab(v: SessionView, units: Units) {
    val cmp = v.compare ?: return
    val word = v.meta.lapWord
    data class Opt(val key: String, val label: String, val s: SessionView.Series)
    val options = remember(cmp) { listOfNotNull(cmp.reference?.let { Opt("ref", it.label, it) }) + cmp.laps.map { Opt(it.num.toString(), "$word ${it.num}", it) } }
    // defaults like the website's, from timed laps (an in lap is still selectable)
    val laps = cmp.laps.filter { it.time != null }.ifEmpty { cmp.laps }
    val fastest = laps.minByOrNull { it.time ?: 1e9 }
    val second = laps.sortedBy { it.time ?: 1e9 }.getOrNull(1)
    val latest = laps.lastOrNull()
    var aKey by rememberSaveable { mutableStateOf(if (cmp.reference != null) "ref" else (if (latest != null && fastest != null && latest.num == fastest.num && second != null) second.num else fastest?.num).toString()) }
    var bKey by rememberSaveable { mutableStateOf((if (cmp.reference != null) fastest?.num else latest?.num).toString()) }
    val a = options.firstOrNull { it.key == aKey } ?: options.firstOrNull() ?: return
    val b = options.firstOrNull { it.key == bKey } ?: options.first()
    var cursor by remember { mutableStateOf<Double?>(null) }
    val c = Lb.c
    val k = if (units == Units.MPH) 2.2369363 else 3.6
    val bColor = lapBColor()
    val dMax = minOf(a.s.d.lastOrNull() ?: 0.0, b.s.d.lastOrNull() ?: 0.0).coerceAtLeast(1.0)
    fun at(xs: DoubleArray, ys: DoubleArray, x: Double) = dev.nullsect0r.lapboard.data.Replay.interp(xs, ys, x)
    val n = 300
    val xs = DoubleArray(n) { it * dMax / (n - 1) }
    val delta = DoubleArray(n) { at(b.s.d, b.s.t, xs[it]) - at(a.s.d, a.s.t, xs[it]) }
    val measurer = rememberTextMeasurer()
    val axis = LbType.label.copy(fontSize = 10.sp, color = c.muted)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = gutter(), vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            OptPicker("A", a.label, options.map { it.key to it.label }, c.accent, Modifier.weight(1f)) { aKey = it }
            Spacer(Modifier.width(10.dp))
            OptPicker("B", b.label, options.map { it.key to it.label }, lapBColor(), Modifier.weight(1f)) { bKey = it }
        }
        val final = delta.last()
        val hx = cursor
        Row(verticalAlignment = Alignment.Bottom) {
            Column(Modifier.weight(1f)) {
                LabelText(if (hx == null) "B vs A at the end" else "At ${Fmt.distance(hx, units)}")
                val dv = if (hx == null) final else at(xs, delta, hx)
                Text(Fmt.delta(dv), color = if (abs(dv) < 0.05) c.muted else if (dv < 0) c.ok else c.crit, style = LbType.timing(28.sp))
            }
            if (hx != null) Column(horizontalAlignment = Alignment.End) {
                Text("A ${Fmt.speed(at(a.s.d, a.s.v, hx), units)}  B ${Fmt.speed(at(b.s.d, b.s.v, hx), units)} ${Fmt.speedUnit(units)}", color = c.fg, style = LbType.timing(16.sp))
            }
        }
        Canvas(
            Modifier.fillMaxWidth().height(320.dp)
                .pointerInput(dMax) { detectTapGestures { o -> cursor = ((o.x - 34.dp.toPx()) / (size.width - 34.dp.toPx())).coerceIn(0f, 1f) * dMax } }
                .pointerInput(dMax) { detectHorizontalDragGestures { ch, _ -> ch.consume(); cursor = ((ch.position.x - 34.dp.toPx()) / (size.width - 34.dp.toPx())).coerceIn(0f, 1f) * dMax } },
        ) {
            val l = 34.dp.toPx()
            val h1 = size.height * 0.6f
            val top2 = h1 + 28.dp.toPx()
            val h2 = size.height - top2 - 16.dp.toPx()
            val vMax = max(a.s.v.maxOrNull() ?: 1.0, b.s.v.maxOrNull() ?: 1.0) * k * 1.05
            val dAbs = max(0.5, delta.maxOf { abs(it) })
            fun x(d: Double) = (l + d / dMax * (size.width - l)).toFloat()
            fun yv(v: Double) = (h1 - v * k / vMax * (h1 - 6.dp.toPx())).toFloat()
            fun yd(v: Double) = (top2 + h2 / 2 - v / dAbs * (h2 / 2 - 4.dp.toPx())).toFloat()
            for (vv in dev.nullsect0r.lapboard.ui.review.niceTicks(0.0, vMax, 4, listOf(1.0, 2.0, 2.5, 5.0, 10.0)).filter { it > 0 && it < vMax }) {
                val yy = (h1 - vv / vMax * (h1 - 6.dp.toPx())).toFloat()
                drawLine(c.line, Offset(l, yy), Offset(size.width, yy))
                val m = measurer.measure(vv.roundToInt().toString(), axis)
                drawText(m, topLeft = Offset(l - m.size.width - 4.dp.toPx(), yy - m.size.height / 2))
            }
            fun trace(s: SessionView.Series, col: Color, w: Float) {
                val p = Path()
                var started = false
                for (i in s.d.indices) {
                    if (s.d[i] > dMax) break
                    if (!started) { p.moveTo(x(s.d[i]), yv(s.v[i])); started = true } else p.lineTo(x(s.d[i]), yv(s.v[i]))
                }
                drawPath(p, col, style = Stroke(w))
            }
            trace(b.s, bColor, 1.5.dp.toPx())
            trace(a.s, c.accent, 2.dp.toPx())
            drawLine(c.lineStrong, Offset(l, yd(0.0)), Offset(size.width, yd(0.0)))
            val dp = Path()
            xs.indices.forEach { i -> if (i == 0) dp.moveTo(x(xs[i]), yd(delta[i])) else dp.lineTo(x(xs[i]), yd(delta[i])) }
            drawPath(dp, c.fg, style = Stroke(1.6.dp.toPx()))
            val ml = measurer.measure("Time gained (B − A)", axis)
            drawText(ml, topLeft = Offset(l, h1 + 8.dp.toPx()))
            val mx = measurer.measure(Fmt.distance(dMax, units), axis)
            drawText(mx, topLeft = Offset(size.width - mx.size.width, size.height - mx.size.height))
            hx?.let { drawLine(c.fg, Offset(x(it), 0f), Offset(x(it), size.height - 16.dp.toPx()), strokeWidth = 1.dp.toPx()) }
        }
        Text("Above: speed (${Fmt.speedUnit(units)}) by distance, A cyan and B grey. Below: B's time against A; below the line B is ahead. Drag across for a readout.", color = c.muted, style = LbType.bodySmall)
    }
}

@Composable
private fun OptPicker(tag: String, value: String, options: List<Pair<String, String>>, color: Color, modifier: Modifier, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val c = Lb.c
    Box(modifier) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(ControlShape).background(c.panel).border(1.dp, c.lineStrong, ControlShape)
                .clickable(onClickLabel = "Choose lap $tag") { open = true }.padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(width = 16.dp, height = 3.dp).background(color))
            Spacer(Modifier.width(8.dp))
            Text("$tag  ", color = c.muted, style = LbType.labelBold)
            Text(value, color = c.fg, style = LbType.control.copy(fontSize = 14.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Icon(LbIcons.ChevronDown, null, tint = c.muted, modifier = Modifier.size(18.dp))
        }
        DropdownMenu(open, { open = false }, containerColor = c.panel) {
            options.forEach { (k, t) -> DropdownMenuItem({ Text(t, style = LbType.body) }, { open = false; onPick(k) }) }
        }
    }
}

/* ---------------------------------------------------------------- Details and Files */

@Composable
private fun DetailsTab(v: SessionView, onSaved: () -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val scope = rememberCoroutineScope()
    val meta = v.meta
    var title by rememberSaveable(meta.id, meta.title) { mutableStateOf(meta.title) }
    var notes by rememberSaveable(meta.id, meta.notes) { mutableStateOf(meta.notes) }
    var car by rememberSaveable(meta.id, meta.carId) { mutableStateOf(meta.carId) }
    var track by rememberSaveable(meta.id, meta.trackId) { mutableStateOf(meta.trackId) }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    var confirm by remember { mutableStateOf(false) }
    val moving = track != meta.trackId
    val c = Lb.c
    val save = {
        val body = JSONObject()
        if (title.trim() != meta.title) body.put("title", title.trim())
        if (notes != meta.notes) body.put("notes", notes)
        if (car != meta.carId) body.put("car_id", car ?: JSONObject.NULL)
        if (moving) body.put("track_id", track ?: JSONObject.NULL)
        if (body.length() == 0) msg = "Nothing changed." to false
        else {
            busy = true
            scope.launch {
                val err = repo.patchSession(meta.id, body)
                busy = false
                msg = if (err == null) (if (moving) "Saved. The server is re-timing the session." else "Saved.") to false else err to true
                if (err == null) onSaved()
            }
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = gutter(), vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("Details", color = c.fg, style = LbType.section)
        LbTextField("Title", title, { title = it }, error = if (title.isBlank()) "A title is needed." else null)
        NamedPicker("Track", track, v.tracks, "None (unassigned)") { track = it }
        if (moving) Text("Changing the track re-times the session with that track's points.", color = c.slow, style = LbType.bodySmall)
        NamedPicker("Car", car, v.cars, "None") { car = it }
        LbTextField("Notes", notes, { notes = it }, singleLine = false, keyboardOptions = KeyboardOptions.Default)
        Row(verticalAlignment = Alignment.CenterVertically) {
            PrimaryButton(if (busy) "Saving…" else if (moving) "Save and re-time" else "Save", { if (moving) confirm = true else save() }, enabled = !busy && title.isNotBlank())
            Spacer(Modifier.width(14.dp))
            msg?.let { (t, err) -> Text(t, color = if (err) c.crit else c.muted, style = LbType.bodySmall, modifier = Modifier.weight(1f)) }
        }
        Divider(Modifier.padding(top = 8.dp))
        FilesSection(v)
    }
    if (confirm) AlertDialog(
        onDismissRequest = { confirm = false }, containerColor = c.panel, shape = SurfaceShape,
        title = { Text("Re-time this session?", style = LbType.heading(20.sp), color = c.fg) },
        text = { Text("Its laps and sectors are worked out again with ${v.tracks.firstOrNull { it.id == track }?.name ?: "no track"}'s timing points.", style = LbType.body, color = c.muted) },
        confirmButton = { DialogAction("Re-time", { confirm = false; save() }) },
        dismissButton = { DialogAction("Cancel", { confirm = false }, color = c.muted) },
    )
}

@Composable
private fun NamedPicker(label: String, value: Long?, options: List<SessionView.Named>, none: String, onPick: (Long?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val c = Lb.c
    Column {
        Text(label, color = c.fg, style = LbType.label.copy(fontSize = 13.sp))
        Spacer(Modifier.height(6.dp))
        Box {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 52.dp).clip(ControlShape).background(c.panel).border(1.dp, c.lineStrong, ControlShape)
                    .clickable(onClickLabel = "Choose $label") { open = true }.padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(options.firstOrNull { it.id == value }?.name ?: none, color = c.fg, style = LbType.body.copy(fontSize = 16.sp), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Icon(LbIcons.ChevronDown, null, tint = c.muted)
            }
            DropdownMenu(open, { open = false }, containerColor = c.panel) {
                DropdownMenuItem({ Text(none, style = LbType.body, color = if (value == null) c.accentBright else c.fg) }, { open = false; onPick(null) })
                options.forEach { o -> DropdownMenuItem({ Text(o.name, style = LbType.body, color = if (o.id == value) c.accentBright else c.fg) }, { open = false; onPick(o.id) }) }
            }
        }
    }
}

@Composable
private fun FilesSection(v: SessionView) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val c = Lb.c
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("Files", color = c.fg, style = LbType.section)
        Text("Downloads go to the phone's Downloads folder.", color = c.muted, style = LbType.bodySmall)
        Spacer(Modifier.height(6.dp))
        val all = v.files + listOfNotNull(v.video.url?.takeIf { v.files.none { f -> f.kind == "render" } }?.let { SessionView.FileItem("render", "overlay.mp4", 0, 0, true, it) })
        all.forEachIndexed { i, f ->
            if (i > 0) Divider()
            Row(
                Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(enabled = f.complete, onClickLabel = "Download ${f.name}") { download(ctx, repo, v, f) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(f.kind.uppercase(), color = c.muted, style = LbType.mono.copy(fontSize = 11.sp), textAlign = androidx.compose.ui.text.style.TextAlign.Center, modifier = Modifier.width(64.dp).clip(ControlShape).background(c.panel2).padding(vertical = 2.dp))
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(f.name, color = c.fg, style = LbType.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(
                        when {
                            f.kind == "render" -> (if (f.size > 0) Fmt.bytes(f.size) + " · " else "") + "overlay video rendered on the server"
                            f.received < f.size -> if (f.received == 0L && f.kind == "video") "Removed" else "${(f.received * 100 / f.size.coerceAtLeast(1))}% uploaded"
                            else -> Fmt.bytes(f.size)
                        },
                        color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp),
                    )
                }
                if (f.complete) Icon(LbIcons.Upload, "Download", tint = c.muted, modifier = Modifier.size(20.dp).rotate(180f))
            }
        }
    }
}

private fun download(ctx: Context, repo: Repo, v: SessionView, f: SessionView.FileItem) {
    val api = repo.api() ?: return
    val name = (if (f.kind == "render") "${v.meta.id} overlay.mp4" else f.name).replace(Regex("[^A-Za-z0-9._ -]"), "_")
    runCatching {
        val req = DownloadManager.Request(Uri.parse(api.url(f.url) + if (f.kind == "render" || f.kind == "video") "?download" else ""))
            .setTitle(name).setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "Lapboard/$name")
        api.authHeaders().forEach { (k, value) -> req.addRequestHeader(k, value) }
        ctx.getSystemService(DownloadManager::class.java).enqueue(req)
        Toast.makeText(ctx, "Downloading $name", Toast.LENGTH_SHORT).show()
    }.onFailure { Toast.makeText(ctx, "Download failed: ${it.message}", Toast.LENGTH_LONG).show() }
}
