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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.WarningAmber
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
import dev.nullsect0r.lapboard.ui.common.Loaded
import dev.nullsect0r.lapboard.ui.common.SectorLegend
import dev.nullsect0r.lapboard.ui.common.rememberSessionData
import dev.nullsect0r.lapboard.ui.sessions.SessionsLogic
import dev.nullsect0r.lapboard.ui.theme.CheckeredStrip
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Panel
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.Readout
import dev.nullsect0r.lapboard.ui.theme.StateChip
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
    val best = data?.bestLap?.timeS ?: s?.bestLapS
    val units = repo.prefs.units

    Column(Modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 20.dp)) {
                LabelText(if (s != null) "${Fmt.date(s!!.startedAt)} · ${Fmt.time(s!!.startedAt)}" else "Session", color = Lb.c.accent)
                if (best != null) {
                    Text((s?.title ?: s?.displayTrack ?: "").uppercase(), color = Lb.c.fg, style = LbType.heading(30.sp))
                    Text(Fmt.lap(best), color = Lb.c.pb, style = LbType.timing(64.sp))
                    LabelText("Best lap", color = Lb.c.pb)
                } else {
                    Text("DRIVE SAVED", color = Lb.c.fg, style = LbType.heading(44.sp))
                }
            }
            Spacer(Modifier.height(14.dp))
            CheckeredStrip()
            if (s != null) {
                Row(Modifier.fillMaxWidth().padding(20.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    Readout("Laps", (data?.timedLaps?.size ?: s!!.laps).toString(), Modifier.weight(1f))
                    Readout("Time", Fmt.clock(s!!.durationS.takeIf { it > 0 } ?: data?.t?.lastOrNull() ?: 0.0), Modifier.weight(1f))
                    Readout("Top", data?.let { Fmt.speed(it.topSpeedMps, units) } ?: "—", Modifier.weight(1f), sub = Fmt.speedUnit(units))
                }
            }
            val warnings = buildList {
                s?.let { if (it.interrupted) add("Recording was interrupted; data is saved up to the last second written.") }
                addAll(s?.warningList.orEmpty())
            }
            if (warnings.isNotEmpty()) {
                Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    warnings.forEach { w ->
                        Row(
                            Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(Lb.c.slow.copy(alpha = 0.08f))
                                .border(1.dp, Lb.c.slow.copy(alpha = 0.45f), RoundedCornerShape(10.dp)).padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Outlined.WarningAmber, null, tint = Lb.c.slow, modifier = Modifier.size(20.dp))
                            Spacer(Modifier.width(10.dp))
                            Text(w, color = Lb.c.fg, style = LbType.bodySmall)
                        }
                    }
                }
                Spacer(Modifier.height(14.dp))
            }
            Box(Modifier.padding(horizontal = 16.dp)) {
                Panel(tag = "Laps") {
                    when (val l = loaded) {
                        Loaded.Loading -> Text("Reading the CSV…", color = Lb.c.muted, style = LbType.body)
                        is Loaded.Failed -> Text(l.message, color = Lb.c.crit, style = LbType.body)
                        is Loaded.Ready -> {
                            val d = l.data
                            if (d.error != null) Text(d.error, color = Lb.c.slow, style = LbType.body)
                            if (d.laps.none { it.num > 0 }) {
                                if (d.error == null) Text(
                                    if (d.definition == null) "No lap timing for this drive. Pick a track in View session to time it."
                                    else "No laps: the start/finish line was never crossed.",
                                    color = Lb.c.muted, style = LbType.body,
                                )
                            } else {
                                SectorLegend(Modifier.padding(bottom = 4.dp))
                                d.laps.forEachIndexed { i, lap ->
                                    if (i > 0) Divider()
                                    LapRow(lap, d.bestLap?.timeS)
                                }
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
        }
        Divider()
        Column(Modifier.fillMaxWidth().background(Lb.c.panel).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            val cur = s
            if (cur != null) {
                val chip = SessionsLogic.chip(cur, jobs[cur.id], repo.prefs.includeVideo)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StateChip(chip.label, chip.tone, progress = chip.progress)
                    Spacer(Modifier.width(10.dp))
                    val note = when {
                        !repo.prefs.paired -> "Not paired: pair in Settings to upload."
                        repo.prefs.autoUpload && repo.prefs.wifiOnly && chip.canUpload -> "Uploads on Wi-Fi"
                        else -> null
                    }
                    if (note != null) Text(note, color = Lb.c.muted, style = LbType.bodySmall)
                }
                if (chip.canUpload && repo.prefs.paired) {
                    PrimaryButton("Upload now", { scope.launch { repo.upload(cur.id, now = true) } }, Modifier.fillMaxWidth())
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                GhostButton("View session", onView, Modifier.weight(1f))
                GhostButton("Done", onDone, Modifier.weight(1f))
            }
        }
    }
}
