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
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.ScreenHeader
import dev.nullsect0r.lapboard.ui.theme.StateChip
import dev.nullsect0r.lapboard.ui.theme.gutter
import androidx.compose.foundation.layout.width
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

    val g = gutter()
    Column(Modifier.fillMaxSize()) {
        ScreenHeader("Tracks", if (syncing) "Syncing…" else "${tracks.size} track${if (tracks.size == 1) "" else "s"} · pull down to sync") {
            PrimaryButton("New track", { onOpen(0) }, Modifier.padding(end = 8.dp), icon = LbIcons.Plus, height = 44.dp)
        }
        PullToRefreshBox(syncing, { scope.launch { message = repo.syncTracks() } }, Modifier.weight(1f)) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 4.dp, bottom = 32.dp)) {
                if (message != null) item {
                    Note(message!!, Tone.SLOW, Modifier.padding(horizontal = g).padding(bottom = 12.dp))
                }
                if (infos.isEmpty()) item {
                    EmptyState(
                        "No tracks yet. Make one where you are with New track, or define tracks on the website and pull down here to sync them.",
                        Modifier.padding(horizontal = g),
                    )
                } else item {
                    Column(Modifier.padding(horizontal = g)) {
                        Row(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
                            LabelText("Track", Modifier.weight(1f))
                            LabelText("Your best")
                        }
                        Divider(color = Lb.c.lineStrong)
                    }
                }
                items(infos, key = { it.track.localId }) { i -> TrackRow(i, repo.prefs.units) { onOpen(i.track.localId) } }
            }
        }
    }
}

@Composable
private fun TrackRow(i: TrackInfo, units: dev.nullsect0r.lapboard.data.Units, onClick: () -> Unit) {
    val c = Lb.c
    val (chip, tone) = syncChip(i.track)
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick)) {
        Column(Modifier.fillMaxWidth().padding(horizontal = gutter(), vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.Bottom) {
                Text(i.track.name, color = c.fg, style = LbType.bodyStrong.copy(fontSize = 16.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Spacer(Modifier.width(12.dp))
                Text(Fmt.lap(i.bestLapS), color = if (i.bestLapS != null) c.pb else c.dim, style = LbType.timing(20.sp))
            }
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                val where = i.distanceM?.let { if (it < 50) "you're here" else "${Fmt.distance(it, units)} away" }
                Text(
                    listOfNotNull(i.sectors?.let { if (it == 1) "1 sector" else "$it sectors" } ?: "No timing points", where).joinToString(" · "),
                    color = if (i.hasDefinition) c.muted else c.slow, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
                )
                if (i.track.isDefault) {
                    StateChip("Default", Tone.ACCENT)
                    Spacer(Modifier.width(12.dp))
                }
                StateChip(chip, tone)
            }
        }
        Divider(Modifier.padding(horizontal = gutter()))
    }
}
