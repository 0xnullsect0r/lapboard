package dev.nullsect0r.lapboard.ui.tracks

import dev.nullsect0r.lapboard.core.TrackMode

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Geo
import dev.nullsect0r.lapboard.data.SessionEntity
import dev.nullsect0r.lapboard.data.TrackEntity
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.data.def
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbTextField
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import androidx.compose.foundation.background

/** A track with what the lists show next to it. */
data class TrackInfo(val track: TrackEntity, val distanceM: Double?, val bestLapS: Double?, val sectors: Int?) {
    val hasDefinition get() = sectors != null
}

object TrackInfos {
    /** The point distance is measured to: the finish (circuit) or the start (point to point). */
    fun anchor(t: TrackEntity): Pair<Double, Double>? = t.def()?.let { d -> (d.start ?: d.finish).let { it.lat to it.lon } }

    fun build(tracks: List<TrackEntity>, sessions: List<SessionEntity>, lat: Double?, lon: Double?): List<TrackInfo> = tracks.map { t ->
        val d = t.def()
        val a = anchor(t)
        val dist = if (lat != null && lon != null && a != null) Geo.distanceM(lat, lon, a.first, a.second) else null
        val best = sessions.filter { s -> (t.serverId != null && s.trackId == t.serverId) || (s.trackName != null && s.trackName.equals(t.name, true)) }
            .mapNotNull { it.bestLapS ?: it.serverBestLapS }.minOrNull()
        TrackInfo(t, dist, best, d?.sectorCount)
    }.sortedWith(compareBy<TrackInfo> { it.distanceM ?: Double.MAX_VALUE }.thenBy { it.track.name.lowercase() })

    /**
     * Auto: the nearest track whose start/finish is within 2 km. With [mode], only tracks of that
     * kind (a point-to-point track never becomes Circuit's nearest, nor a circuit Point to point's);
     * tracks without timing points fit either.
     */
    fun nearest(infos: List<TrackInfo>, withinM: Double = 2000.0, mode: TrackMode? = null): TrackInfo? =
        infos.filter { it.distanceM != null && it.distanceM <= withinM && (mode == null || fits(it.track, mode)) }.minByOrNull { it.distanceM!! }

    fun fits(t: TrackEntity, mode: TrackMode): Boolean = t.def()?.mode?.let { it == mode } ?: true

    fun describe(i: TrackInfo): String = listOfNotNull(
        i.sectors?.let { if (it == 1) "1 sector" else "$it sectors" } ?: "No timing points",
        i.bestLapS?.let { "best ${Fmt.lap(it)}" },
    ).joinToString(" · ")
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TrackPickerSheet(
    infos: List<TrackInfo>,
    units: Units,
    selected: Long?,
    onPick: (TrackEntity?) -> Unit,
    onNewHere: (() -> Unit)?,
    onDismiss: () -> Unit,
    noneLabel: String = "No track (just log)",
) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var q by remember { mutableStateOf("") }
    val shown = infos.filter { q.isBlank() || it.track.name.contains(q.trim(), ignoreCase = true) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = state, containerColor = Lb.c.panel, contentColor = Lb.c.fg, shape = androidx.compose.foundation.shape.RoundedCornerShape(topStart = 12.dp, topEnd = 12.dp)) {
        Column(Modifier.navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp), verticalAlignment = Alignment.Bottom) {
                Text("Choose a track", color = Lb.c.fg, style = LbType.heading(20.sp), modifier = Modifier.weight(1f))
                Text("Nearest first", color = Lb.c.muted, style = LbType.bodySmall)
            }
            LbTextField("Search", q, { q = it }, Modifier.padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 8.dp), placeholder = "Track name")
            LazyColumn(Modifier.heightIn(max = 520.dp)) {
                if (onNewHere != null) item {
                    ActionRow(LbIcons.MapPin, "New track here", "Start/finish at your position, then set splits", Lb.c.accent, onNewHere)
                }
                item { ActionRow(LbIcons.Ban, noneLabel, "Record GPS and video without lap timing", Lb.c.muted) { onPick(null) } }
                item { Divider(Modifier.padding(horizontal = 20.dp), color = Lb.c.lineStrong) }
                if (shown.isEmpty()) item {
                    Text(
                        if (infos.isEmpty()) "No tracks yet. Make one here, or pull to refresh on the Tracks tab to get the website's." else "No track matches “$q”.",
                        color = Lb.c.muted, style = LbType.body, modifier = Modifier.padding(20.dp),
                    )
                }
                items(shown, key = { it.track.localId }) { i ->
                    val sel = i.track.localId == selected
                    Row(
                        Modifier.fillMaxWidth().clickable { onPick(i.track) }.background(if (sel) Lb.c.accentSoft else androidx.compose.ui.graphics.Color.Transparent)
                            .heightIn(min = 64.dp).padding(horizontal = 20.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(i.track.name, color = Lb.c.fg, style = LbType.bodyStrong, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(TrackInfos.describe(i), color = if (i.hasDefinition) Lb.c.muted else Lb.c.slow, style = LbType.bodySmall)
                        }
                        Text(i.distanceM?.let { Fmt.distance(it, units) } ?: "—", color = Lb.c.muted, style = LbType.timing(17.sp))
                        if (sel) {
                            Spacer(Modifier.width(10.dp))
                            Icon(LbIcons.Check, "Selected", tint = Lb.c.accentBright, modifier = Modifier.size(20.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ActionRow(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, sub: String, tint: Color, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).heightIn(min = 60.dp).padding(horizontal = 20.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = tint, modifier = Modifier.size(22.dp))
        Spacer(Modifier.width(14.dp))
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(title, color = Lb.c.fg, style = LbType.bodyStrong)
            Text(sub, color = Lb.c.muted, style = LbType.bodySmall)
        }
    }
}
