package dev.nullsect0r.lapboard.ui.review

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.ExportKind
import dev.nullsect0r.lapboard.data.Exports
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.LapView
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.SessionData
import dev.nullsect0r.lapboard.data.SessionEntity
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.common.LapRow
import dev.nullsect0r.lapboard.ui.common.LbMap
import dev.nullsect0r.lapboard.ui.common.Loaded
import dev.nullsect0r.lapboard.ui.common.MapPoint
import dev.nullsect0r.lapboard.ui.common.MapTrace
import dev.nullsect0r.lapboard.ui.common.PointKind
import dev.nullsect0r.lapboard.ui.common.SectorLegend
import dev.nullsect0r.lapboard.ui.common.rememberSessionData
import dev.nullsect0r.lapboard.ui.common.trackFor
import dev.nullsect0r.lapboard.ui.sessions.DeleteDialog
import dev.nullsect0r.lapboard.ui.sessions.SessionsLogic
import dev.nullsect0r.lapboard.ui.theme.CheckeredStrip
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbTextField
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Panel
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.Readout
import dev.nullsect0r.lapboard.ui.theme.SlantShape
import dev.nullsect0r.lapboard.ui.theme.StateChip
import dev.nullsect0r.lapboard.ui.theme.Tag
import dev.nullsect0r.lapboard.ui.tracks.TrackInfos
import dev.nullsect0r.lapboard.ui.tracks.TrackPickerSheet
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private val TABS = listOf("Laps", "Map", "Graphs", "Video")

/** Default comparison: A = best lap, B = the next-fastest. */
fun defaultPair(laps: List<LapView>): Pair<Int?, Int?> {
    val timed = laps.filter { it.timeS != null }.sortedBy { it.timeS }
    return timed.getOrNull(0)?.num to timed.getOrNull(1)?.num
}

@Composable
fun ReviewScreen(id: String, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val scope = rememberCoroutineScope()
    val s by repo.session(id).collectAsState(null)
    val tracks by repo.tracks().collectAsState(emptyList())
    val sessions by repo.sessions().collectAsState(emptyList())
    val jobs by repo.uploadJobs().collectAsState(emptyMap())
    val loaded by rememberSessionData(s, tracks, repo::cacheAnalysis)
    var tab by rememberSaveable { mutableStateOf(0) }
    var menu by remember { mutableStateOf(false) }
    var exportOpen by remember { mutableStateOf(false) }
    var renameOpen by remember { mutableStateOf(false) }
    var trackOpen by remember { mutableStateOf(false) }
    var deleteOpen by remember { mutableStateOf(false) }
    var selA by rememberSaveable(id) { mutableStateOf<Int?>(null) }
    var selB by rememberSaveable(id) { mutableStateOf<Int?>(null) }
    var pickedDefaults by rememberSaveable(id) { mutableStateOf(false) }
    var videoSeek by remember { mutableStateOf<Double?>(null) }
    val units = repo.prefs.units

    val data = (loaded as? Loaded.Ready)?.data
    if (data != null && !pickedDefaults) {
        val (a, b) = defaultPair(data.laps)
        selA = a
        selB = b
        pickedDefaults = true
    }
    val lapA = data?.laps?.firstOrNull { it.num == selA }
    val lapB = data?.laps?.firstOrNull { it.num == selB }

    val cur = s
    val landscape = LocalConfiguration.current.screenWidthDp > LocalConfiguration.current.screenHeightDp
    val chip = cur?.let { SessionsLogic.chip(it, jobs[it.id], repo.prefs.includeVideo) }
    val action: @Composable () -> Unit = {
        if (cur != null && chip != null) {
            if (chip.canUpload) {
                PrimaryButton(if (repo.prefs.paired) "Upload" else "Pair to upload", {
                    if (repo.prefs.paired) scope.launch { repo.upload(cur.id, now = true) }
                    else Toast.makeText(ctx, "Pair this phone in Settings first.", Toast.LENGTH_SHORT).show()
                }, height = 44.dp, textSize = 16)
            } else if (chip.canCancel) {
                Text("CANCEL", color = Lb.c.muted, style = LbType.labelBold, modifier = Modifier.clickable { repo.cancelUpload(cur.id) }.padding(12.dp))
            }
        }
    }
    Column(Modifier.fillMaxSize()) {
        // Top bar: back, title (track · date), [landscape: tabs, upload], overflow.
        Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = if (landscape) 2.dp else 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back", tint = Lb.c.fg) }
            Column(Modifier.weight(if (landscape) 0.8f else 1f)) {
                Text((cur?.title ?: cur?.displayTrack ?: "Session").uppercase(), color = Lb.c.fg, style = LbType.heading(if (landscape) 20.sp else 24.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (cur != null) LabelText("${Fmt.date(cur.startedAt)} · ${Fmt.time(cur.startedAt)}", color = Lb.c.accent)
            }
            if (landscape) {
                Box(Modifier.weight(1.4f)) { TabStrip(tab) { tab = it } }
                if (chip != null) StateChip(chip.label, chip.tone, progress = chip.progress, modifier = Modifier.padding(horizontal = 8.dp))
                action()
            }
            Box {
                IconButton({ menu = true }) { Icon(Icons.Outlined.MoreVert, "More", tint = Lb.c.fg) }
                DropdownMenu(menu, { menu = false }, containerColor = Lb.c.panel2) {
                    DropdownMenuItem({ Text("Rename", style = LbType.body) }, { menu = false; renameOpen = true })
                    DropdownMenuItem({ Text("Change track", style = LbType.body) }, { menu = false; trackOpen = true })
                    DropdownMenuItem({ Text("Export…", style = LbType.body) }, { menu = false; exportOpen = true })
                    DropdownMenuItem({ Text("Delete", style = LbType.body, color = Lb.c.crit) }, { menu = false; deleteOpen = true })
                }
            }
        }
        if (!landscape) {
            Spacer(Modifier.height(8.dp))
            TabStrip(tab) { tab = it }
        }
        CheckeredStrip()
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (val l = loaded) {
                Loaded.Loading -> Text("Reading the CSV…", color = Lb.c.muted, style = LbType.body, modifier = Modifier.padding(20.dp))
                is Loaded.Failed -> if (tab == 3 && cur != null) VideoTab(cur, null, units, repo.prefs.server, null)
                    else EmptyState(l.message, Modifier.padding(16.dp))
                is Loaded.Ready -> when (tab) {
                    0 -> LapsTab(l.data, units, selA, selB, onA = { selA = it; if (selB == it) selB = null }, onB = { selB = if (selB == it) null else it }, onVideo = { lap -> videoSeek = lap.startS; tab = 3 })
                    1 -> MapTab(l.data, cur?.let { trackFor(it, tracks)?.name }, lapA, lapB, units)
                    2 -> GraphsTab(l.data, lapA, lapB, units, onA = { selA = it }, onB = { selB = it })
                    else -> if (cur != null) VideoTab(cur, l.data, units, repo.prefs.server, videoSeek)
                }
            }
        }
        if (cur != null && chip != null && !landscape) {
            Divider()
            Row(Modifier.fillMaxWidth().background(Lb.c.panel).padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                StateChip(chip.label, chip.tone, progress = chip.progress)
                Spacer(Modifier.weight(1f))
                action()
            }
        }
    }

    if (exportOpen && cur != null) ExportSheet(cur) { exportOpen = false }
    if (renameOpen && cur != null) RenameDialog(cur.title ?: cur.displayTrack, onDismiss = { renameOpen = false }) { t ->
        renameOpen = false
        scope.launch { repo.rename(cur.id, t) }
    }
    if (trackOpen && cur != null) {
        val here = data?.fixes?.firstOrNull()
        TrackPickerSheet(
            infos = TrackInfos.build(tracks, sessions, here?.lat, here?.lon), units = units,
            selected = trackFor(cur, tracks)?.localId,
            onPick = { t ->
                trackOpen = false
                pickedDefaults = false
                scope.launch {
                    repo.changeTrack(cur.id, t)
                    Toast.makeText(ctx, if (cur.serverStatus != null) "Re-timed here; the server re-times it too." else "Re-timed against ${t?.name ?: "no track"}.", Toast.LENGTH_LONG).show()
                }
            },
            onNewHere = null,
            onDismiss = { trackOpen = false },
            noneLabel = "No track",
        )
    }
    if (deleteOpen && cur != null) DeleteDialog(1, cur.serverStatus != null, { deleteOpen = false }) { also ->
        deleteOpen = false
        scope.launch {
            val msg = repo.deleteSession(cur.id, also)
            Toast.makeText(ctx, msg ?: "Session deleted", Toast.LENGTH_LONG).show()
            onBack()
        }
    }
}

@Composable
private fun TabStrip(tab: Int, onTab: (Int) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp)) {
        TABS.forEachIndexed { i, t ->
            Column(Modifier.weight(1f).heightIn(min = 48.dp).clickable { onTab(i) }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Text(t.uppercase(), color = if (i == tab) Lb.c.fg else Lb.c.muted, style = LbType.labelBold.copy(fontSize = 14.sp))
                Spacer(Modifier.height(6.dp))
                Box(Modifier.width(40.dp).height(4.dp).background(if (i == tab) Lb.c.accent else androidx.compose.ui.graphics.Color.Transparent, SlantShape(30f, 1.dp)))
            }
        }
    }
}

@Composable
private fun LapsTab(data: SessionData, units: Units, a: Int?, b: Int?, onA: (Int) -> Unit, onB: (Int) -> Unit, onVideo: (LapView) -> Unit) {
    val landscape = LocalConfiguration.current.screenWidthDp > LocalConfiguration.current.screenHeightDp
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Panel(tag = "Session") {
            val items = listOf(
                Triple("Best", Fmt.lap(data.bestLap?.timeS), true),
                Triple("Theoretical", Fmt.lap(data.theoreticalS), false),
                Triple("Laps", data.timedLaps.size.toString(), false),
                Triple("Distance", Fmt.distance(data.distanceM, units), false),
                Triple("Top speed", Fmt.speed(data.topSpeedMps, units) + " " + Fmt.speedUnit(units), false),
            )
            val perRow = if (landscape) 5 else 2
            items.chunked(perRow).forEachIndexed { i, row ->
                if (i > 0) Spacer(Modifier.height(12.dp))
                Row(Modifier.fillMaxWidth()) {
                    row.forEach { (label, v, pb) -> Readout(label, v, Modifier.weight(1f), valueColor = if (pb) Lb.c.pb else Lb.c.fg, size = 28) }
                    repeat(perRow - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
        if (data.error != null) Text(data.error, color = Lb.c.slow, style = LbType.body)
        Panel(tag = "Laps") {
            SectorLegend(Modifier.padding(bottom = 8.dp))
            Text("Tap a lap to make it A, hold to make it B. A and B drive the Map and Graphs.", color = Lb.c.muted, style = LbType.bodySmall)
            if (data.laps.isEmpty()) {
                Spacer(Modifier.height(10.dp))
                Text(
                    if (data.definition == null) "No timing points for this session: choose a track (⋮ → Change track) to time laps."
                    else "No laps: the start/finish line was never crossed.",
                    color = Lb.c.muted, style = LbType.body,
                )
            }
            data.laps.forEachIndexed { i, lap ->
                if (i > 0) Divider()
                LapRow(
                    lap, data.bestLap?.timeS,
                    mark = when (lap.num) {
                        a -> "A"
                        b -> "B"
                        else -> null
                    },
                    markColor = if (lap.num == b) lapBColor() else Lb.c.accent,
                    onClick = { if (lap.timeS != null) onA(lap.num) else onVideo(lap) },
                    onLongClick = { if (lap.timeS != null) onB(lap.num) else onVideo(lap) },
                )
            }
        }
    }
}

@Composable
private fun MapTab(data: SessionData, trackName: String?, a: LapView?, b: LapView?, units: Units) {
    val traceA = remember(a, data) { if (a != null) data.trace(a) else data.trace(null) }
    val traceB = remember(b, data) { b?.let { data.trace(it) } }
    var tapped by remember(a, b) { mutableStateOf<Pair<Int, Int>?>(null) }
    val points = remember(data.definition) {
        val d = data.definition ?: return@remember emptyList<MapPoint>()
        buildList {
            d.start?.let { add(MapPoint(it.lat, it.lon, it.radiusM, PointKind.START, "S", it.headingDeg)) }
            add(MapPoint(d.finish.lat, d.finish.lon, d.finish.radiusM, PointKind.FINISH, "F", d.finish.headingDeg))
            d.splits.forEachIndexed { i, p -> add(MapPoint(p.lat, p.lon, p.radiusM, PointKind.SPLIT, (i + 1).toString(), p.headingDeg)) }
        }
    }
    // B first so A (shaded by speed) draws on top; tap indices are mapped back below.
    val traces = listOfNotNull(
        traceB?.let { MapTrace(it.lat, it.lon, null, lapBColor().copy(alpha = 0.8f), 2.5f) },
        MapTrace(traceA.lat, traceA.lon, traceA.speedMps, Lb.c.accent, 5f),
    )
    val aIndex = traces.lastIndex
    Box(Modifier.fillMaxSize()) {
        LbMap(Modifier.fillMaxSize(), traces = traces, points = points, fitKey = Pair(a?.num, data), onTraceTap = { t, i -> tapped = (if (t == aIndex) 0 else 1) to i })
        Column(
            Modifier.align(Alignment.BottomStart).padding(12.dp).background(Lb.c.panel.copy(alpha = 0.94f), RoundedCornerShape(12.dp)).padding(12.dp),
        ) {
            val t = tapped
            if (t == null) {
                Tag(if (a != null) "Lap ${a.num}" + (b?.let { " vs ${it.num}" } ?: "") else "Whole session")
                Spacer(Modifier.height(4.dp))
                Text("Brighter = faster. Tap the line for speed and time.", color = Lb.c.muted, style = LbType.bodySmall)
            } else {
                val tr = if (t.first == 0) traceA else traceB!!
                val i = t.second.coerceIn(0, tr.size - 1)
                LabelText(if (t.first == 0) "Lap ${a?.num ?: "—"} (A)" else "Lap ${b?.num} (B)", color = if (t.first == 0) Lb.c.accent else lapBColor())
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(Fmt.speed(tr.speedMps[i], units), color = Lb.c.fg, style = LbType.timing(30.sp))
                    Spacer(Modifier.width(4.dp))
                    Text(Fmt.speedUnit(units), color = Lb.c.muted, style = LbType.label, modifier = Modifier.padding(bottom = 5.dp))
                    Spacer(Modifier.width(16.dp))
                    Text(Fmt.lap(tr.timeS[i]), color = Lb.c.fg, style = LbType.timing(30.sp))
                }
                Text("${Fmt.distance(tr.distM[i], units)} into the lap", color = Lb.c.muted, style = LbType.bodySmall)
            }
            if (trackName != null) Text(trackName, color = Lb.c.dim, style = LbType.bodySmall)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ExportSheet(s: SessionEntity, onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf<ExportKind?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = Lb.c.panel, dragHandle = null) {
        Column(Modifier.navigationBarsPadding().padding(bottom = 12.dp)) {
            Tag("Export", Modifier.padding(20.dp))
            ExportKind.entries.forEach { k ->
                val available = when (k) {
                    ExportKind.VIDEO -> s.videoName != null
                    else -> s.csvName != null
                }
                Row(
                    Modifier.fillMaxWidth().clickable(enabled = available && busy == null) {
                        busy = k
                        error = null
                        scope.launch {
                            val r = withContext(Dispatchers.IO) { runCatching { Exports.file(ctx, s, k) } }
                            busy = null
                            r.onSuccess { Exports.share(ctx, listOf(it), k.mime, "Export ${k.label}"); onDismiss() }
                                .onFailure { error = "${k.label}: ${it.message ?: "export failed"}" }
                        }
                    }.heightIn(min = 60.dp).padding(horizontal = 20.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(k.label, color = if (available) Lb.c.fg else Lb.c.dim, style = LbType.bodyStrong)
                        Text(if (available) k.sub else "Not on this phone", color = Lb.c.muted, style = LbType.bodySmall)
                    }
                    LabelText(if (busy == k) "Preparing…" else ".${k.ext}", color = if (busy == k) Lb.c.accent else Lb.c.dim)
                }
            }
            error?.let { Text(it, color = Lb.c.crit, style = LbType.bodySmall, modifier = Modifier.padding(20.dp)) }
        }
    }
}

@Composable
private fun RenameDialog(current: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    var t by remember { mutableStateOf(current) }
    AlertDialog(
        onDismissRequest = onDismiss, containerColor = Lb.c.panel, shape = RoundedCornerShape(14.dp),
        title = { Text("RENAME", style = LbType.heading(24.sp), color = Lb.c.fg) },
        text = { LbTextField("Session name", t, { t = it }) },
        confirmButton = { Text("SAVE", color = Lb.c.accent, style = LbType.labelBold.copy(fontSize = 15.sp), modifier = Modifier.clickable { onSave(t) }.padding(14.dp)) },
        dismissButton = { Text("CANCEL", color = Lb.c.muted, style = LbType.labelBold.copy(fontSize = 15.sp), modifier = Modifier.clickable(onClick = onDismiss).padding(14.dp)) },
    )
}

