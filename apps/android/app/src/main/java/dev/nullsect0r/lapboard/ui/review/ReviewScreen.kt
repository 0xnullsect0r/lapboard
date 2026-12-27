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
import dev.nullsect0r.lapboard.ui.common.DragRunsTable
import dev.nullsect0r.lapboard.ui.common.TrailReadouts
import dev.nullsect0r.lapboard.ui.common.AttitudeReadouts
import dev.nullsect0r.lapboard.ui.common.modeOf
import dev.nullsect0r.lapboard.recorder.RecordMode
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
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.ui.common.LapTableHeader
import dev.nullsect0r.lapboard.ui.theme.DialogAction
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.EmptyState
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
import dev.nullsect0r.lapboard.ui.theme.TextAction
import dev.nullsect0r.lapboard.ui.theme.gutter
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.draw.clip
import dev.nullsect0r.lapboard.ui.tracks.TrackInfos
import dev.nullsect0r.lapboard.ui.tracks.TrackPickerSheet
import dev.nullsect0r.lapboard.ui.share.ShareSheet
import dev.nullsect0r.lapboard.ui.share.lapShare
import dev.nullsect0r.lapboard.ui.share.sessionShare
import dev.nullsect0r.lapboard.ui.share.shareUnavailable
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
fun ReviewScreen(id: String, onBack: () -> Unit, replay: dev.nullsect0r.lapboard.ui.common.ReplayState? = null) {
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
    var share by remember { mutableStateOf<Pair<String, List<dev.nullsect0r.lapboard.ui.share.ShareTarget>>?>(null) }
    var selA by rememberSaveable(id) { mutableStateOf<Int?>(null) }
    var selB by rememberSaveable(id) { mutableStateOf<Int?>(null) }
    var pickedDefaults by rememberSaveable(id) { mutableStateOf(false) }
    var videoSeek by remember { mutableStateOf<Double?>(null) }
    val replayState = replay ?: remember(id) { dev.nullsect0r.lapboard.ui.common.ReplayState(0.0) }
    val units = repo.prefs.units

    val data = (loaded as? Loaded.Ready)?.data
    if (data != null && !pickedDefaults) {
        val (a, b) = defaultPair(data.laps)
        selA = a
        selB = b
        pickedDefaults = true
        if (replayState.t == 0.0) replayState.t = data.laps.firstOrNull { it.num == a }?.startS ?: data.t.firstOrNull() ?: 0.0
    }
    val lapA = data?.laps?.firstOrNull { it.num == selA }
    val lapB = data?.laps?.firstOrNull { it.num == selB }

    val cur = s
    val tabs = listOf(when (cur?.let { modeOf(it) }) { RecordMode.SEGMENT, RecordMode.DRAG -> "Runs"; RecordMode.TRAIL -> "Trail"; else -> "Laps" }) + TABS.drop(1)
    val landscape = LocalConfiguration.current.screenWidthDp > LocalConfiguration.current.screenHeightDp
    val chip = cur?.let { SessionsLogic.chip(it, jobs[it.id], repo.prefs.includeVideo, repo.prefs.videoBlocked(it.id)) }
    val action: @Composable () -> Unit = {
        if (cur != null && chip != null) {
            if (chip.canUpload) {
                PrimaryButton(if (repo.prefs.paired) "Upload" else "Pair to upload", {
                    if (repo.prefs.paired) scope.launch { repo.upload(cur.id, now = true) }
                    else Toast.makeText(ctx, "Pair this phone in Settings first.", Toast.LENGTH_SHORT).show()
                }, height = 44.dp, icon = if (repo.prefs.paired) LbIcons.Upload else null)
            } else if (chip.canCancel) {
                TextAction("Cancel upload", { repo.cancelUpload(cur.id) }, color = Lb.c.muted)
            }
        }
    }
    val more: @Composable () -> Unit = {
        Box {
            Row {
                if (cur != null) IconButton({ share = "This session" to listOf(sessionShare(cur.id)) }) { Icon(LbIcons.Share, "Share", tint = Lb.c.fg) }
                IconButton({ menu = true }) { Icon(LbIcons.More, "More", tint = Lb.c.fg) }
            }
            DropdownMenu(menu, { menu = false }, containerColor = Lb.c.panel) {
                DropdownMenuItem({ Text("Rename", style = LbType.body) }, { menu = false; renameOpen = true })
                DropdownMenuItem({ Text("Change track", style = LbType.body) }, { menu = false; trackOpen = true })
                DropdownMenuItem({ Text("Export…", style = LbType.body) }, { menu = false; exportOpen = true })
                DropdownMenuItem({ Text("Delete", style = LbType.body, color = Lb.c.crit) }, { menu = false; deleteOpen = true })
            }
        }
    }
    Column(Modifier.fillMaxSize()) {
        if (landscape) {
            Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onBack) { Icon(LbIcons.Back, "Back", tint = Lb.c.fg) }
                Column(Modifier.weight(0.9f)) {
                    Text(cur?.title ?: cur?.displayTrack ?: "Session", color = Lb.c.fg, style = LbType.heading(18.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (cur != null) Text("${Fmt.date(cur.startedAt)} · ${Fmt.time(cur.startedAt)}", color = Lb.c.muted, style = LbType.bodySmall, maxLines = 1)
                }
                Box(Modifier.weight(1.4f)) { LbTabs(tabs, tab, { tab = it }, rule = false) }
                if (chip != null) StateChip(chip.label, chip.tone, Modifier.padding(horizontal = 12.dp).widthIn(max = 160.dp))
                action()
                more()
            }
            Divider()
        } else {
            PageHeader(
                title = cur?.title ?: cur?.displayTrack ?: "Session",
                eyebrow = cur?.let { "${Fmt.date(it.startedAt)} · ${Fmt.time(it.startedAt)}" },
                onBack = onBack,
                actions = { more() },
            )
            LbTabs(tabs, tab, { tab = it })
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (val l = loaded) {
                Loaded.Loading -> Text("Reading the CSV…", color = Lb.c.muted, style = LbType.body, modifier = Modifier.padding(20.dp))
                is Loaded.Failed -> if (tab == 3 && cur != null) VideoTab(cur, null, units, repo.prefs.server, null, replayState)
                    else EmptyState(l.message, Modifier.padding(20.dp))
                is Loaded.Ready -> when (tab) {
                    0 -> LapsTab(l.data, units, selA, selB, onA = { n ->
                        selA = n
                        if (selB == n) selB = null
                        l.data.laps.firstOrNull { it.num == n }?.let { replayState.seek(it.startS) }
                    }, onB = { selB = if (selB == it) null else it }, onVideo = { lap -> videoSeek = lap.startS; replayState.seek(lap.startS); tab = 3 },
                        onShare = { lap -> share = "${if (l.data.mode == RecordMode.SEGMENT) "Run" else "Lap"} ${lap.num}" to listOf(lapShare(id, lap.num)) })
                    1 -> {
                        val model = remember(l.data) { dev.nullsect0r.lapboard.ui.session.localMapModel(l.data) }
                        if (model == null) EmptyState("No GPS fixes in this recording.", Modifier.padding(20.dp))
                        else dev.nullsect0r.lapboard.ui.session.SpeedMapPane(model, replayState, units)
                    }
                    2 -> GraphsTab(l.data, lapA, lapB, units, onA = { selA = it }, onB = { selB = it })
                    else -> if (cur != null) VideoTab(cur, l.data, units, repo.prefs.server, videoSeek, replayState)
                }
            }
        }
        if (cur != null && chip != null && !landscape) {
            Divider()
            Row(Modifier.fillMaxWidth().background(Lb.c.bg).padding(horizontal = gutter(), vertical = 10.dp).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                StateChip(chip.label, chip.tone, Modifier.weight(1f), progress = chip.progress)
                action()
            }
        }
    }

    if (exportOpen && cur != null) ExportSheet(cur) { exportOpen = false }
    share?.let { (what, targets) ->
        ShareSheet(what, targets, unavailable = shareUnavailable(repo.prefs.paired, cur?.serverStatus.let { it != null && it != "uploading" })) { share = null }
    }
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
private fun LapsTab(data: SessionData, units: Units, a: Int?, b: Int?, onA: (Int) -> Unit, onB: (Int) -> Unit, onVideo: (LapView) -> Unit, onShare: ((LapView) -> Unit)? = null) {
    val landscape = LocalConfiguration.current.screenWidthDp > LocalConfiguration.current.screenHeightDp
    if (data.mode == RecordMode.DRAG || data.mode == RecordMode.TRAIL) {
        ModeTab(data, units, landscape)
        return
    }
    val segment = data.mode == RecordMode.SEGMENT
    val noun = if (segment) "Run" else "Lap"
    val nounL = noun.lowercase()
    Column(Modifier.verticalScroll(rememberScrollState()).padding(top = 4.dp, bottom = 24.dp)) {
        ReadoutStrip(topRule = false) {
            val best = data.bestLap
            val theo = data.theoreticalS
            if (landscape) {
                Row(Modifier.fillMaxWidth()) {
                    Readout("Best $nounL", Fmt.lap(best?.timeS), Modifier.weight(1.3f), valueColor = if (best != null) Lb.c.pb else Lb.c.dim, size = 34, sub = best?.let { "$noun ${it.num}" })
                    Readout("Theoretical best", Fmt.lap(theo), Modifier.weight(1.3f), size = 34, sub = if (theo != null && best?.timeS != null) "${Fmt.delta(theo - best.timeS!!, 3)} · best sectors summed" else "Needs every sector timed")
                    Readout("Timed ${nounL}s", data.timedLaps.size.toString(), Modifier.weight(0.8f), size = 24)
                    Readout("Distance", Fmt.distance(data.distanceM, units), Modifier.weight(0.8f), size = 24)
                    Readout("Top speed", Fmt.speed(data.topSpeedMps, units) + " " + Fmt.speedUnit(units), Modifier.weight(1f), size = 24)
                }
            } else {
                Row(Modifier.fillMaxWidth()) {
                    Readout("Best $nounL", Fmt.lap(best?.timeS), Modifier.weight(1f), valueColor = if (best != null) Lb.c.pb else Lb.c.dim, size = 34, sub = best?.let { "$noun ${it.num}" })
                    Readout("Theoretical best", Fmt.lap(theo), Modifier.weight(1f), size = 34, sub = if (theo != null && best?.timeS != null) "${Fmt.delta(theo - best.timeS!!, 3)} · best sectors" else "Needs every sector")
                }
                Row(Modifier.fillMaxWidth()) {
                    Readout("Timed ${nounL}s", data.timedLaps.size.toString(), Modifier.weight(1f), size = 22)
                    Readout("Distance", Fmt.distance(data.distanceM, units), Modifier.weight(1f), size = 22)
                    Readout("Top speed", Fmt.speed(data.topSpeedMps, units) + " " + Fmt.speedUnit(units), Modifier.weight(1f), size = 22)
                }
            }
        }
        if (data.error != null) Note(data.error, Tone.SLOW, Modifier.padding(horizontal = gutter(), vertical = 12.dp))
        data.attitude?.let { att ->
            Spacer(Modifier.height(28.dp))
            Section("Lean and pitch") { AttitudeReadouts(att, landscape) }
        }
        Spacer(Modifier.height(28.dp))
        Section("${noun}s") {
            SectorLegend()
            Spacer(Modifier.height(6.dp))
            Text("Tap a $nounL to make it A (the replay jumps to it), hold to make it B. A and B drive the graphs.", color = Lb.c.muted, style = LbType.bodySmall)
            Spacer(Modifier.height(16.dp))
            if (data.laps.isEmpty() || (segment && data.laps.none { it.num > 0 })) {
                EmptyState(
                    if (data.definition == null) "No timing points for this session: choose a track (⋮ → Change track) to time laps."
                    else if (segment) "No runs: a run starts when you pull away from a stop (or at the start point) and ends at the finish." else "No laps: the start/finish line was never crossed.",
                )
            } else {
                LapTableHeader(marks = true, noun = noun, share = onShare != null)
                data.laps.filter { !segment || it.num > 0 }.forEachIndexed { i, lap ->
                    if (i > 0) Divider()
                    LapRow(
                        lap, data.bestLap?.timeS, noun = noun,
                        mark = when (lap.num) {
                            a -> "A"
                            b -> "B"
                            else -> null
                        },
                        markColor = if (lap.num == b) lapBColor() else Lb.c.accentBright,
                        markColumn = true,
                        onClick = { if (lap.timeS != null) onA(lap.num) else onVideo(lap) },
                        onLongClick = { if (lap.timeS != null) onB(lap.num) else onVideo(lap) },
                        onShare = if (onShare != null && lap.timeS != null && lap.num > 0) ({ onShare(lap) }) else null,
                        shareColumn = onShare != null,
                    )
                }
                Divider()
            }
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
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = Lb.c.panel, shape = RoundedCornerShape(topStart = 12.dp, topEnd = 12.dp)) {
        Column(Modifier.navigationBarsPadding().padding(bottom = 12.dp)) {
            Text("Export", color = Lb.c.fg, style = LbType.heading(20.sp), modifier = Modifier.padding(start = 20.dp, end = 20.dp, bottom = 4.dp))
            Text("Shares a file through Android's share menu.", color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(8.dp))
            ExportKind.entries.forEachIndexed { i, k ->
                val available = when (k) {
                    ExportKind.VIDEO -> s.videoName != null
                    else -> s.csvName != null
                }
                if (i > 0) Divider(Modifier.padding(horizontal = 20.dp))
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
                    Text(if (busy == k) "Preparing…" else ".${k.ext}", color = if (busy == k) Lb.c.accentBright else Lb.c.dim, style = LbType.mono)
                }
            }
            error?.let { Note(it, Tone.CRIT, Modifier.padding(20.dp)) }
        }
    }
}

@Composable
private fun RenameDialog(current: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    var t by remember { mutableStateOf(current) }
    AlertDialog(
        onDismissRequest = onDismiss, containerColor = Lb.c.panel, shape = SurfaceShape,
        title = { Text("Rename session", style = LbType.heading(20.sp), color = Lb.c.fg) },
        text = { LbTextField("Name", t, { t = it }) },
        confirmButton = { DialogAction("Save", { onSave(t) }) },
        dismissButton = { DialogAction("Cancel", onDismiss, color = Lb.c.muted) },
    )
}

/** First tab for drag and trail sessions: the runs table or the trail readouts, plus distance and top speed. */
@Composable
private fun ModeTab(data: SessionData, units: Units, landscape: Boolean) {
    Column(Modifier.verticalScroll(rememberScrollState()).padding(top = 4.dp, bottom = 24.dp)) {
        if (data.mode == RecordMode.DRAG) {
            val runs = data.dragRuns.orEmpty()
            ReadoutStrip(topRule = false) {
                Row(Modifier.fillMaxWidth()) {
                    val q = runs.mapNotNull { it.splits["quarter"]?.timeS }.minOrNull()
                    val e = runs.mapNotNull { it.splits["eighth"]?.timeS }.minOrNull()
                    Readout("Best 1/4 mile", dev.nullsect0r.lapboard.data.DragFmt.time(q), Modifier.weight(1.2f), valueColor = if (q != null) Lb.c.pb else Lb.c.dim, size = 30)
                    Readout("Best 1/8 mile", dev.nullsect0r.lapboard.data.DragFmt.time(e), Modifier.weight(1.2f), valueColor = if (e != null) Lb.c.pb else Lb.c.dim, size = 30)
                    Readout("Runs", runs.size.toString(), Modifier.weight(0.8f), size = 24)
                    if (landscape) Readout("Top speed", Fmt.speed(data.topSpeedMps, units) + " " + Fmt.speedUnit(units), Modifier.weight(1f), size = 24)
                }
            }
            if (data.error != null) Note(data.error, Tone.SLOW, Modifier.padding(horizontal = gutter(), vertical = 12.dp))
            data.attitude?.let { att ->
                Spacer(Modifier.height(28.dp))
                Section("Lean and pitch") { AttitudeReadouts(att, landscape) }
            }
            Spacer(Modifier.height(28.dp))
            Section("Runs") {
                if (runs.isEmpty()) EmptyState("No runs. A run starts from a stop of at least a second and counts once it passes 60 ft.")
                else DragRunsTable(runs, units)
            }
        } else {
            Spacer(Modifier.height(8.dp))
            Section("Trail") {
                if (data.trail == null) Text("This session has no attitude summary (recorded without the accelerometer, or by an older app).", color = Lb.c.muted, style = LbType.bodySmall)
                TrailReadouts(data.trail, data.topSpeedMps, units, landscape)
                Spacer(Modifier.height(12.dp))
                Text("Angles are relative to the level captured while you stood still at the start. Distance " + Fmt.distance(data.distanceM, units) + ".",
                    color = Lb.c.muted, style = LbType.bodySmall)
            }
        }
    }
}
