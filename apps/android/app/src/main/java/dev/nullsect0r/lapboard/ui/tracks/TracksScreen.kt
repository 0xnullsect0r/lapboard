package dev.nullsect0r.lapboard.ui.tracks

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.data.TrackEntity
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.PanelShape
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.ScreenHeader
import dev.nullsect0r.lapboard.ui.theme.StateChip
import kotlinx.coroutines.launch

/** "Synced" / "Not synced" / "Changed on the website". */
fun syncChip(t: TrackEntity): Pair<String, Tone> = when {
    t.conflict != null -> "Changed on the website" to Tone.CRIT
    t.dirty || t.serverId == null -> "Not synced" to Tone.SLOW
    else -> "Synced" to Tone.OK
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TracksScreen(onOpen: (Long) -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val scope = rememberCoroutineScope()
    val tracks by repo.tracks().collectAsState(emptyList())
    val sessions by repo.sessions().collectAsState(emptyList())
    val syncing by repo.syncing.collectAsState()
    var message by remember { mutableStateOf<String?>(null) }
    val here = remember { repo.lastLocation() }
    val infos = TrackInfos.build(tracks, sessions, here?.latitude, here?.longitude)
    LaunchedEffect(Unit) { message = repo.syncTracks() }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            ScreenHeader("Tracks", if (syncing) "Syncing…" else "${tracks.size} track${if (tracks.size == 1) "" else "s"} · pull to sync")
            PullToRefreshBox(syncing, { scope.launch { message = repo.syncTracks() } }, Modifier.weight(1f)) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 8.dp, bottom = 100.dp)) {
                    if (message != null) item {
                        Text(message!!, color = Lb.c.slow, style = LbType.bodySmall, modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp))
                    }
                    if (infos.isEmpty()) item {
                        EmptyState(
                            "No tracks yet. Make one where you are with New track, or define tracks on the website and pull down here to sync them.",
                            Modifier.padding(16.dp),
                        )
                    }
                    items(infos, key = { it.track.localId }) { i -> TrackRow(i, repo.prefs.units) { onOpen(i.track.localId) } }
                }
            }
        }
        PrimaryButton("New track", { onOpen(0) }, Modifier.align(Alignment.BottomEnd).padding(20.dp), icon = Icons.Outlined.Add, height = 56.dp)
    }
}

@Composable
private fun TrackRow(i: TrackInfo, units: dev.nullsect0r.lapboard.data.Units, onClick: () -> Unit) {
    val c = Lb.c
    val (chip, tone) = syncChip(i.track)
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 5.dp).clip(PanelShape).background(c.panel).border(1.dp, c.line, PanelShape)
            .clickable(onClick = onClick).padding(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(i.track.name, color = c.fg, style = LbType.heading(22.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(TrackInfos.describe(i).replace(" · best ", " · "), color = if (i.hasDefinition) c.muted else c.slow, style = LbType.bodySmall)
            }
            Column(horizontalAlignment = Alignment.End) {
                LabelText(if (i.bestLapS != null) "Best" else "Away")
                Text(
                    if (i.bestLapS != null) Fmt.lap(i.bestLapS) else i.distanceM?.let { if (it < 50) "Here" else Fmt.distance(it, units) } ?: "—",
                    color = if (i.bestLapS != null) c.pb else c.fg, style = LbType.timing(22.sp),
                )
            }
        }
        Spacer(Modifier.height(10.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StateChip(chip, tone)
            if (i.track.isDefault) StateChip("Default", Tone.ACCENT)
            Spacer(Modifier.weight(1f))
            if (i.distanceM != null && i.bestLapS != null) Text("${Fmt.distance(i.distanceM, units)} away", color = c.muted, style = LbType.bodySmall)
        }
    }
}

