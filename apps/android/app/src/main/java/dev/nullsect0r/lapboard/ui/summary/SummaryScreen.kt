package dev.nullsect0r.lapboard.ui.summary

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.ui.common.LapRow
import dev.nullsect0r.lapboard.ui.common.DragRunsTable
import dev.nullsect0r.lapboard.ui.common.TrailReadouts
import dev.nullsect0r.lapboard.ui.common.AttitudeReadouts
import dev.nullsect0r.lapboard.ui.common.modeOf
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.ui.common.Loaded
import dev.nullsect0r.lapboard.ui.common.SectorLegend
import dev.nullsect0r.lapboard.ui.common.rememberSessionData
import dev.nullsect0r.lapboard.ui.sessions.SessionsLogic
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.ui.common.LapTableHeader
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.PageHeader
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.Readout
import dev.nullsect0r.lapboard.ui.theme.ReadoutStrip
import dev.nullsect0r.lapboard.ui.theme.Section
import dev.nullsect0r.lapboard.ui.theme.StateChip
import dev.nullsect0r.lapboard.ui.theme.gutter
import dev.nullsect0r.lapboard.ui.theme.isLandscape
import kotlinx.coroutines.launch

/** Title of the summary: "Willamina Loop · 13:28.937" with a best lap, else "Drive saved". */
fun summaryTitle(track: String?, bestS: Double?): String = if (bestS != null) "${track ?: "Best lap"} · ${Fmt.lap(bestS)}" else "Drive saved"

@Composable
fun SummaryScreen(id: String, onView: () -> Unit, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val scope = rememberCoroutineScope()
    val s by repo.session(id).collectAsState(null)
    val tracks by repo.tracks().collectAsState(emptyList())
    val jobs by repo.uploadJobs().collectAsState(emptyMap())
    val loaded by rememberSessionData(s, tracks, repo::cacheAnalysis)
    LaunchedEffect(id) { repo.rescan() }

    val data = (loaded as? Loaded.Ready)?.data
    val mode = s?.let { modeOf(it) }
    val segment = mode == RecordMode.SEGMENT
    val untimed = mode == RecordMode.DRAG || mode == RecordMode.TRAIL
    val noun = if (segment) "Run" else "Lap"
    val best = if (untimed) null else data?.bestLap?.timeS ?: s?.bestLapS
    val units = repo.prefs.units

    val g = gutter()
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            PageHeader(
                title = if (best != null) (s?.title ?: s?.displayTrack ?: "Session") else "Drive saved",
                eyebrow = if (s != null) "Saved · ${Fmt.date(s!!.startedAt)} · ${Fmt.time(s!!.startedAt)}" else "Session",
                meta = if (best == null) s?.let { it.title ?: it.displayTrack } else null,
            )
            if (s != null) {
                val land = isLandscape()
                ReadoutStrip {
                    val rest: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit = {
                        when (mode) {
                            RecordMode.DRAG -> Readout("Runs", (data?.dragRuns?.size ?: s!!.laps).toString(), Modifier.weight(1f), size = 24)
                            RecordMode.TRAIL -> Readout("Distance", data?.let { Fmt.distance(it.distanceM, units) } ?: "—", Modifier.weight(1f), size = 24)
                            else -> Readout(if (segment) "Timed runs" else "Timed laps", (data?.timedLaps?.size ?: s!!.laps).toString(), Modifier.weight(1f), size = 24)
                        }
                        Readout("On track", Fmt.clock(s!!.durationS.takeIf { it > 0 } ?: data?.t?.lastOrNull() ?: 0.0), Modifier.weight(1f), size = 24)
                        Readout("Top speed", data?.let { Fmt.speed(it.topSpeedMps, units) + " " + Fmt.speedUnit(units) } ?: "—", Modifier.weight(1f), size = 24)
                    }
                    if (land) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
                        if (best != null) Readout("Best ${noun.lowercase()}", Fmt.lap(best), Modifier.weight(1.6f), valueColor = Lb.c.pb, size = 40, sub = data?.bestLap?.let { "$noun ${it.num}" })
                        rest()
                    } else {
                        if (best != null) Readout("Best ${noun.lowercase()}", Fmt.lap(best), valueColor = Lb.c.pb, size = 44, sub = data?.bestLap?.let { "$noun ${it.num}" })
                        Row(Modifier.fillMaxWidth(), content = rest)
                    }
                }
            }
            val warnings = buildList {
                s?.let { if (it.interrupted) add("Recording was interrupted; data is saved up to the last second written.") }
                addAll(s?.warningList.orEmpty())
            }
            if (warnings.isNotEmpty()) {
                Column(Modifier.padding(horizontal = g, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    // "Stopped automatically" is a plain note, not a warning.
                    warnings.forEach { w -> if (w == dev.nullsect0r.lapboard.recorder.AutoStopRule.NOTE) Note(w, Tone.MUTED, icon = LbIcons.Info) else Note(w, Tone.SLOW) }
                }
            }
            Spacer(Modifier.height(24.dp))
            // Navigate drives: the trip saved with the session (on this phone only)
            val trip = remember(s?.dir) { s?.let { dev.nullsect0r.lapboard.nav.TripNavigator.savedTrip(java.io.File(it.dir.toString())) } }
            trip?.let { t ->
                Section("Trip", note = if (t.arrived) "Arrived" else "Not finished", noteColor = if (t.arrived) Lb.c.ok else Lb.c.muted) {
                    Text("${t.startName} → ${t.destName}", color = Lb.c.fg, style = LbType.bodyStrong)
                    Spacer(Modifier.height(8.dp))
                    Row(Modifier.fillMaxWidth()) {
                        Readout("Driven", Fmt.distance(t.drivenDistanceM, units), Modifier.weight(1f), size = 22)
                        Readout("Time", Fmt.clock(t.drivenDurationS), Modifier.weight(1f), size = 22)
                        Readout("Route", if (t.routeDistanceM.isFinite()) Fmt.distance(t.routeDistanceM, units) else "Straight line", Modifier.weight(1f), size = 22,
                            sub = if (t.reroutes > 0) "${t.reroutes} reroute${if (t.reroutes > 1) "s" else ""}" else null)
                    }
                    Spacer(Modifier.height(6.dp))
                    Text("Saved on this phone only; not uploaded.", color = Lb.c.dim, style = LbType.bodySmall)
                }
                Spacer(Modifier.height(24.dp))
            }
            data?.attitude?.takeIf { mode != RecordMode.TRAIL }?.let { a ->
                Section("Lean and pitch") { AttitudeReadouts(a, isLandscape()) }
                Spacer(Modifier.height(24.dp))
            }
            Section(when (mode) { RecordMode.TRAIL -> "Trail"; RecordMode.DRAG -> "Runs"; else -> "${noun}s" }) {
                when (val l = loaded) {
                    Loaded.Loading -> Text("Reading the CSV…", color = Lb.c.muted, style = LbType.body)
                    is Loaded.Failed -> Text(l.message, color = Lb.c.crit, style = LbType.body)
                    is Loaded.Ready -> {
                        val d = l.data
                        if (d.error != null) Text(d.error, color = Lb.c.slow, style = LbType.body)
                        when {
                            mode == RecordMode.DRAG -> {
                                val runs = d.dragRuns.orEmpty()
                                if (runs.isEmpty()) EmptyState("No runs. Stop for a second, then launch; a run that ends before 60 ft doesn't count.")
                                else DragRunsTable(runs, units)
                            }
                            mode == RecordMode.TRAIL -> TrailReadouts(d.trail, d.topSpeedMps, units, isLandscape())
                            d.laps.none { it.num > 0 } -> if (d.error == null) EmptyState(
                                when {
                                    d.definition == null -> "No lap timing for this drive. Pick a track in View session to time it."
                                    segment -> "No runs: a run starts when you pull away from a stop (or at the start point) and ends at the finish."
                                    else -> "No laps: the start/finish line was never crossed."
                                },
                            )
                            else -> {
                                SectorLegend(Modifier.padding(bottom = 16.dp))
                                LapTableHeader(noun = noun)
                                d.laps.filter { !segment || it.num > 0 }.forEachIndexed { i, lap ->
                                    if (i > 0) Divider()
                                    LapRow(lap, d.bestLap?.timeS, noun = noun)
                                }
                                Divider()
                            }
                        }
                    }
                }
            }
        }
        Divider()
        val cur = s
        val chip = cur?.let { SessionsLogic.chip(it, jobs[it.id], repo.prefs.includeVideo, repo.prefs.videoBlocked(it.id)) }
        val note = when {
            !repo.prefs.paired -> "Pair in Settings to upload."
            chip != null && repo.prefs.autoUpload && repo.prefs.wifiOnly && chip.canUpload -> "Uploads on Wi-Fi"
            else -> null
        }
        val status: @Composable () -> Unit = {
            if (chip != null) Row(verticalAlignment = Alignment.CenterVertically) {
                StateChip(chip.label, chip.tone, progress = chip.progress)
                if (note != null) {
                    Spacer(Modifier.width(8.dp))
                    Text("· $note", color = Lb.c.muted, style = LbType.bodySmall, maxLines = 1)
                }
            }
        }
        val upload: @Composable (Modifier) -> Unit = { m ->
            if (cur != null && chip != null && chip.canUpload && repo.prefs.paired) {
                PrimaryButton("Upload now", { scope.launch { repo.upload(cur.id, now = true) } }, m, icon = LbIcons.Upload)
            }
        }
        if (isLandscape()) {
            Row(Modifier.fillMaxWidth().background(Lb.c.bg).padding(horizontal = g, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.weight(1f)) { status() }
                upload(Modifier)
                GhostButton("View session", onView)
                GhostButton("Done", onDone)
            }
        } else {
            Column(Modifier.fillMaxWidth().background(Lb.c.bg).padding(horizontal = g, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                status()
                upload(Modifier.fillMaxWidth())
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    GhostButton("View session", onView, Modifier.weight(1f))
                    GhostButton("Done", onDone, Modifier.weight(1f))
                }
            }
        }
    }
}
