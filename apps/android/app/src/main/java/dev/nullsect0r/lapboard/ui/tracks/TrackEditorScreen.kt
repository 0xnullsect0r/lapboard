package dev.nullsect0r.lapboard.ui.tracks

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import dev.nullsect0r.lapboard.data.Geo
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.TrackEntity
import dev.nullsect0r.lapboard.data.TrackJson
import dev.nullsect0r.lapboard.data.def
import dev.nullsect0r.lapboard.ui.RecorderAccess
import dev.nullsect0r.lapboard.ui.common.LbMap
import dev.nullsect0r.lapboard.ui.common.MapPoint
import dev.nullsect0r.lapboard.ui.common.PointKind
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.ui.theme.DangerButton
import dev.nullsect0r.lapboard.ui.theme.DialogAction
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbTextField
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.PageHeader
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.Segmented
import dev.nullsect0r.lapboard.ui.theme.StateChip
import dev.nullsect0r.lapboard.ui.theme.SurfaceShape
import dev.nullsect0r.lapboard.ui.theme.TextAction
import dev.nullsect0r.lapboard.ui.theme.ToggleRow
import dev.nullsect0r.lapboard.ui.theme.VDivider
import dev.nullsect0r.lapboard.ui.theme.gutter
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.semantics.Role
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** A timing point while editing: position may be unset until placed on the map. */
data class EditPoint(val lat: Double? = null, val lon: Double? = null, val radiusM: Double = 20.0, val headingDeg: Double? = null) {
    val placed get() = lat != null && lon != null
    fun toCore(): TimingPoint? = if (lat != null && lon != null) TimingPoint(lat, lon, radiusM, headingDeg) else null

    companion object {
        fun of(p: TimingPoint?) = p?.let { EditPoint(it.lat, it.lon, it.radiusM, it.headingDeg) } ?: EditPoint()
    }
}

/** Which point the controls edit: -2 = start, -1 = finish, 0.. = split index. */
private const val START = -2
private const val FINISH = -1

/** Editor state → definition, or the reason it can't be saved yet. */
object TrackEditing {
    fun build(mode: TrackMode, start: EditPoint, finish: EditPoint, splits: List<EditPoint>, version: Int): Pair<TrackDefinition?, String?> {
        val f = finish.toCore() ?: return null to (if (mode == TrackMode.SEGMENT) "Place the finish point." else "Place the start/finish point.")
        val s = if (mode == TrackMode.SEGMENT) start.toCore() ?: return null to "Place the start point." else null
        val sp = splits.mapIndexed { i, p -> p.toCore() ?: return null to "Place split ${i + 1}, or remove it." }
        val d = TrackDefinition(mode, s, f, sp, version)
        val err = TrackJson.validate(d) { a, b -> Geo.distanceM(a.lat, a.lon, b.lat, b.lon) }
        return (if (err == null) d else null) to err
    }
}

@Composable
fun TrackEditorScreen(localId: Long, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val scope = rememberCoroutineScope()
    val stored by repo.db.tracks().byId(localId).collectAsState(null)
    val gps = remember { RecorderAccess.controller(ctx) }?.state?.collectAsState()
    val here: Pair<Double, Double>? = gps?.value?.gps?.lastFix?.let { it.lat to it.lon } ?: remember { repo.lastLocation()?.let { it.latitude to it.longitude } }

    var loaded by remember { mutableStateOf(localId == 0L) }
    var name by remember { mutableStateOf("") }
    var mode by remember { mutableStateOf(TrackMode.CIRCUIT) }
    var start by remember { mutableStateOf(EditPoint()) }
    var finish by remember { mutableStateOf(EditPoint(here?.first, here?.second)) }
    val splits = remember { mutableStateListOf<EditPoint>() }
    var sel by remember { mutableStateOf(FINISH) }
    var savedId by remember { mutableStateOf(localId) }
    var error by remember { mutableStateOf<String?>(null) }
    var fitKey by remember { mutableStateOf(0) }

    LaunchedEffect(stored) {
        val t = stored ?: return@LaunchedEffect
        if (loaded && localId != 0L && savedId == localId && name.isNotEmpty()) return@LaunchedEffect
        name = t.name
        val d = t.def()
        mode = d?.mode ?: TrackMode.CIRCUIT
        start = EditPoint.of(d?.start)
        finish = EditPoint.of(d?.finish)
        splits.clear()
        d?.splits?.forEach { splits.add(EditPoint.of(it)) }
        loaded = true
        fitKey++
    }
    // New track: put the start/finish where you are as soon as a position arrives.
    LaunchedEffect(here) {
        if (localId == 0L && savedId == 0L && !finish.placed && here != null) {
            finish = finish.copy(lat = here.first, lon = here.second)
            fitKey++
        }
    }
    val current = repo.db.tracks().byId(savedId).collectAsState(null).value

    fun get(i: Int) = when (i) {
        START -> start
        FINISH -> finish
        else -> splits.getOrNull(i) ?: EditPoint()
    }

    fun set(i: Int, p: EditPoint) {
        when (i) {
            START -> start = p
            FINISH -> finish = p
            else -> if (i in splits.indices) splits[i] = p
        }
        error = null
    }

    fun save() {
        val (d, err) = TrackEditing.build(mode, start, finish, splits, (current?.version ?: 0) + 1)
        if (name.isBlank()) {
            error = "Give the track a name."
            return
        }
        if (d == null) {
            error = err
            return
        }
        val base = current ?: TrackEntity(serverId = null, name = name, definition = null, version = 0, isDefault = false, dirty = true, updatedAt = 0)
        scope.launch {
            savedId = repo.saveTrack(base.copy(localId = savedId, name = name.trim(), definition = TrackJson.encode(d)))
            val after = repo.db.tracks().get(savedId)
            Toast.makeText(
                ctx,
                when {
                    after?.conflict != null -> "Saved on the phone; the website has a newer version."
                    after?.dirty == false -> "Saved and synced"
                    repo.prefs.paired -> "Saved on the phone; it syncs when the server is reachable."
                    else -> "Saved on the phone (not paired)"
                },
                Toast.LENGTH_SHORT,
            ).show()
        }
    }

    val points = buildList {
        if (mode == TrackMode.SEGMENT && start.placed) add(MapPoint(start.lat!!, start.lon!!, start.radiusM, PointKind.START, "S", start.headingDeg, sel == START))
        if (finish.placed) add(MapPoint(finish.lat!!, finish.lon!!, finish.radiusM, PointKind.FINISH, "F", finish.headingDeg, sel == FINISH))
        splits.forEachIndexed { i, p -> if (p.placed) add(MapPoint(p.lat!!, p.lon!!, p.radiusM, PointKind.SPLIT, "${i + 1}", p.headingDeg, sel == i)) }
    }
    val landscape = LocalConfiguration.current.screenWidthDp > LocalConfiguration.current.screenHeightDp

    val map: @Composable (Modifier) -> Unit = { m ->
        LbMap(
            m, points = points, me = here, fitKey = fitKey,
            center = if (points.isEmpty()) here else null,
            onTap = { la, lo -> set(sel, get(sel).copy(lat = la, lon = lo)) },
        )
    }

    val controls: @Composable () -> Unit = {
        val g = gutter()
        Column(Modifier.padding(horizontal = g, vertical = 16.dp)) {
            LbTextField("Name", name, { name = it; error = null }, placeholder = "Track name")
            Spacer(Modifier.height(16.dp))
            Text("Mode", color = Lb.c.fg, style = LbType.label.copy(fontSize = 13.sp))
            Spacer(Modifier.height(6.dp))
            Segmented(
                listOf("Circuit" to TrackMode.CIRCUIT, "Point to point" to TrackMode.SEGMENT), mode,
                { m -> mode = m; if (m == TrackMode.CIRCUIT && sel == START) sel = FINISH }, Modifier.fillMaxWidth(), equalWidth = true,
            )

            Spacer(Modifier.height(24.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Timing points", color = Lb.c.fg, style = LbType.section, modifier = Modifier.weight(1f))
                TextAction("Add split", {
                    if (splits.size < 30) {
                        splits.add(EditPoint())
                        sel = splits.lastIndex
                    }
                })
            }
            Text("Pick a point, then tap the map or use your position.", color = Lb.c.muted, style = LbType.bodySmall)
            Spacer(Modifier.height(8.dp))
            Divider(color = Lb.c.lineStrong)
            val rows = buildList {
                if (mode == TrackMode.SEGMENT) add(START to start)
                add(FINISH to finish)
                splits.forEachIndexed { i, p -> add(i to p) }
            }
            rows.forEach { (i, p) ->
                PointRow(pointName(i, mode), p, sel == i) { sel = i }
                Divider()
            }

            val p = get(sel)
            Spacer(Modifier.height(20.dp))
            Text(pointName(sel, mode), color = Lb.c.fg, style = LbType.section)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (p.placed) String.format(java.util.Locale.ROOT, "%.6f, %.6f", p.lat, p.lon) else "Not placed: tap the map or use your position",
                    color = if (p.placed) Lb.c.muted else Lb.c.slow, style = if (p.placed) LbType.mono else LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(8.dp))
                GhostButton("My position", {
                    if (here != null) set(sel, p.copy(lat = here.first, lon = here.second))
                    else error = "No GPS position yet. Allow location on the Record tab, or tap the map."
                }, icon = LbIcons.Locate)
            }
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Trigger radius", color = Lb.c.fg, style = LbType.bodyStrong)
                    Text("How close the line must pass", color = Lb.c.muted, style = LbType.bodySmall)
                }
                Text("${p.radiusM.roundToInt()} m", color = Lb.c.fg, style = LbType.timing(20.sp))
            }
            Slider(
                p.radiusM.toFloat(), { set(sel, p.copy(radiusM = it.roundToInt().toDouble())) }, valueRange = 5f..200f,
                colors = SliderDefaults.colors(thumbColor = Lb.c.accent, activeTrackColor = Lb.c.accent, inactiveTrackColor = Lb.c.lineStrong),
            )
            Divider()
            ToggleRow(
                "Only in one direction", p.headingDeg != null, { on ->
                    val h = gps?.value?.gps?.lastFix?.headingDeg ?: 0.0
                    set(sel, p.copy(headingDeg = if (on) h else null))
                },
                sub = if (p.headingDeg == null) "Counts crossings either way" else "Heading ${p.headingDeg.roundToInt()}°, ±45°",
            )
            if (p.headingDeg != null) {
                Slider(
                    p.headingDeg.toFloat(), { set(sel, p.copy(headingDeg = it.roundToInt().toDouble())) }, valueRange = 0f..359f,
                    colors = SliderDefaults.colors(thumbColor = Lb.c.accent, activeTrackColor = Lb.c.accent, inactiveTrackColor = Lb.c.lineStrong),
                )
            }
            if (sel >= 0) {
                Divider()
                TextAction("Remove this split", {
                    splits.removeAt(sel)
                    sel = FINISH
                }, color = Lb.c.crit, modifier = Modifier.padding(top = 4.dp))
            }
            error?.let {
                Spacer(Modifier.height(12.dp))
                Note(it, Tone.CRIT)
            }
            current?.let { t ->
                val (chip, tone) = syncChip(t)
                Spacer(Modifier.height(24.dp))
                Divider()
                Row(Modifier.padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    StateChip(chip, tone)
                    Spacer(Modifier.width(10.dp))
                    Text("Version ${t.version}", color = Lb.c.muted, style = LbType.bodySmall)
                }
                if (t.serverId == null) DangerButton("Delete track", {
                    scope.launch { repo.deleteLocalTrack(t.localId); onBack() }
                }, armedText = "Tap again to delete")
            }
        }
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        PageHeader(
            if (localId == 0L && savedId == 0L) "New track" else name.ifBlank { "Track" },
            eyebrow = "Timing points",
            onBack = onBack,
        ) { PrimaryButton("Save", ::save, Modifier.padding(end = 8.dp), height = 44.dp) }
        if (landscape) {
            Row(Modifier.weight(1f)) {
                map(Modifier.weight(1.2f).fillMaxHeight())
                VDivider()
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) { controls() }
            }
        } else {
            Divider()
            map(Modifier.fillMaxWidth().height(300.dp))
            Divider()
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) { controls() }
        }
    }

    val conflictTrack = current?.takeIf { it.conflict != null }
    if (conflictTrack != null) {
        AlertDialog(
            onDismissRequest = {}, containerColor = Lb.c.panel, shape = SurfaceShape,
            title = { Text("Changed on the website", style = LbType.heading(20.sp), color = Lb.c.fg) },
            text = {
                Text(
                    "Someone saved different timing points for ${conflictTrack.name} on the website (version ${conflictTrack.conflictVersion}) after you started editing. Keep yours and overwrite the website's, or use the website's and drop your changes?",
                    style = LbType.body, color = Lb.c.muted,
                )
            },
            confirmButton = {
                DialogAction("Keep mine", { scope.launch { repo.resolveConflict(conflictTrack.localId, keepMine = true) } })
            },
            dismissButton = {
                DialogAction("Use the website's", {
                    scope.launch {
                        repo.resolveConflict(conflictTrack.localId, keepMine = false)
                        val t = repo.db.tracks().get(conflictTrack.localId)?.def()
                        mode = t?.mode ?: TrackMode.CIRCUIT
                        start = EditPoint.of(t?.start)
                        finish = EditPoint.of(t?.finish)
                        splits.clear()
                        t?.splits?.forEach { splits.add(EditPoint.of(it)) }
                        fitKey++
                    }
                }, color = Lb.c.fg)
            },
        )
    }
}

private fun pointName(i: Int, mode: TrackMode) = when (i) {
    START -> "Start"
    FINISH -> if (mode == TrackMode.SEGMENT) "Finish" else "Start/finish"
    else -> "Split ${i + 1}"
}

/** One timing point in the list: name, placed or not (word + shape), selected with an accent edge. */
@Composable
private fun PointRow(name: String, p: EditPoint, selected: Boolean, onClick: () -> Unit) {
    val c = Lb.c
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .background(if (selected) c.accentSoft else androidx.compose.ui.graphics.Color.Transparent)
            .drawBehind { if (selected) drawRect(c.accent, size = androidx.compose.ui.geometry.Size(3.dp.toPx(), size.height)) }
            .selectable(selected, role = Role.RadioButton, onClick = onClick)
            .padding(start = 14.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(name, color = c.fg, style = if (selected) LbType.bodyStrong else LbType.body, modifier = Modifier.weight(1f))
        StateChip(if (p.placed) "${p.radiusM.roundToInt()} m" + (p.headingDeg?.let { " · ${it.roundToInt()}°" } ?: "") else "Not placed", if (p.placed) Tone.MUTED else Tone.SLOW)
    }
}
