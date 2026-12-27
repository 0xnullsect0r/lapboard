package dev.nullsect0r.lapboard.ui.sessions

import android.widget.Toast
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.ExportKind
import dev.nullsect0r.lapboard.data.Exports
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.SessionEntity
import dev.nullsect0r.lapboard.data.UploadChip
import dev.nullsect0r.lapboard.data.UploadJob
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.data.ListSort
import dev.nullsect0r.lapboard.data.SessionKind
import dev.nullsect0r.lapboard.data.SessionItem
import dev.nullsect0r.lapboard.data.SessionMerge
import dev.nullsect0r.lapboard.data.Source
import dev.nullsect0r.lapboard.ui.theme.LbTextField
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.DialogAction
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.ProgressLine
import dev.nullsect0r.lapboard.ui.theme.ScreenHeader
import dev.nullsect0r.lapboard.ui.theme.Segmented
import dev.nullsect0r.lapboard.ui.theme.StateChip
import dev.nullsect0r.lapboard.ui.theme.SurfaceShape
import dev.nullsect0r.lapboard.ui.theme.color
import dev.nullsect0r.lapboard.ui.theme.gutter
import androidx.compose.foundation.layout.widthIn
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File

enum class SessionSort { NEWEST, FASTEST }

/** Filter and sort for the Sessions list. Pure, unit-tested. */
object SessionsLogic {
    const val ALL = "All"

    fun trackFilters(sessions: List<SessionEntity>): List<String> =
        listOf(ALL) + sessions.map { it.displayTrack }.distinct().sortedBy { it.lowercase() }

    fun apply(sessions: List<SessionEntity>, filter: String, sort: SessionSort): List<SessionEntity> {
        val f = if (filter == ALL) sessions else sessions.filter { it.displayTrack == filter }
        return when (sort) {
            SessionSort.NEWEST -> f.sortedByDescending { it.startedAt }
            SessionSort.FASTEST -> f.sortedWith(compareBy<SessionEntity> { it.bestLapS ?: it.serverBestLapS ?: Double.MAX_VALUE }.thenByDescending { it.startedAt })
        }
    }

    fun chip(s: SessionEntity, job: UploadJob?, includeVideo: Boolean, videoBlocked: String? = null) = UploadChip.of(
        hasCsv = s.csvName != null, job = job, serverStatus = s.serverStatus, serverVideoStatus = s.serverVideoStatus,
        serverCsvComplete = s.serverCsvComplete, serverVideoComplete = s.serverVideoComplete, wantVideo = includeVideo && s.hasVideo,
        videoBlocked = videoBlocked, videoRemoved = s.serverVideoRemoved,
    )

    /** The Sessions row's retention line: the server dropped the raw video and this phone still has it. */
    fun videoRemovedNote(serverRemoved: Boolean, localVideo: java.io.File?): String? =
        if (serverRemoved && localVideo?.isFile == true) VIDEO_REMOVED else null

    const val VIDEO_REMOVED = "Original video removed on the server after 4 days — kept on this phone"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SessionsScreen(onOpen: (String) -> Unit, onImport: () -> Unit, onStorage: () -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val scope = rememberCoroutineScope()
    val sessions by repo.sessions().collectAsState(emptyList())
    val serverList by repo.serverList.collectAsState()
    val refreshing by repo.refreshing.collectAsState()
    val jobs by repo.uploadJobs().collectAsState(emptyMap())
    val serverError by repo.serverError.collectAsState()
    val prefsTick by remember { repo.prefs.changes() }.collectAsState(0)
    var filter by rememberSaveable { mutableStateOf(SessionMerge.ALL) }
    var sort by rememberSaveable { mutableStateOf(ListSort.NEWEST) }
    var kind by rememberSaveable { mutableStateOf(SessionKind.ALL) }
    var query by rememberSaveable { mutableStateOf("") }
    var searching by rememberSaveable { mutableStateOf(false) }
    var selected by remember { mutableStateOf(setOf<String>()) }
    var confirm by remember { mutableStateOf<List<String>?>(null) }
    var menu by remember { mutableStateOf(false) }
    var pulling by remember { mutableStateOf(false) }
    val used by produceState(0L, sessions) { value = repo.usedBytes() }
    val free = remember(sessions) { repo.freeBytes() }
    val paired = repo.prefs.paired

    // Index the folders, show the cached server list at once, then refresh it when the tab opens
    // (if paired) and poll while it stays open (faster while something is in flight).
    LaunchedEffect(Unit) {
        repo.loadCachedList()
        repo.rescan()
        launch { repo.analyzeMissing() }
        while (true) {
            repo.refreshServer()
            val busy = repo.db.sessions().list().any { it.serverVideoStatus in setOf("queued", "rendering") || it.serverStatus in setOf("analyzing", "queued", "uploading") }
            delay(if (busy) 15_000 else 60_000)
        }
    }

    val items = remember(sessions, serverList, jobs) { SessionMerge.merge(sessions, serverList, jobs) }
    val filters = SessionMerge.trackFilters(items)
    if (filter !in filters) filter = SessionMerge.ALL
    val shown = SessionMerge.apply(items, filter, query, sort, kind)
    val hasSim = items.any { it.sim }
    val selecting = selected.isNotEmpty()
    val byId = sessions.associateBy { it.id }

    val g = gutter()
    Column(Modifier.fillMaxSize()) {
        if (selecting) {
            SelectionBar(
                count = selected.size,
                onClose = { selected = emptySet() },
                onUpload = {
                    scope.launch { selected.forEach { repo.upload(it, now = true) } }
                    Toast.makeText(ctx, "Uploading ${selected.size} session(s)", Toast.LENGTH_SHORT).show()
                    selected = emptySet()
                },
                onExport = {
                    val files = sessions.filter { it.id in selected }.mapNotNull { s -> s.csvName?.let { File(s.dir, it) } }
                    if (files.isNotEmpty()) Exports.share(ctx, files, ExportKind.CSV.mime, "Export ${files.size} CSV")
                },
                onDelete = { confirm = selected.toList() },
            )
        } else {
            val onServer = serverList.size
            ScreenHeader("Sessions", "${sessions.size} on this phone" + if (paired) " · $onServer on the server" else "") {
                IconButton({ searching = !searching; if (!searching) query = "" }) { Icon(if (searching) LbIcons.Close else LbIcons.Search, if (searching) "Close search" else "Search", tint = Lb.c.fg) }
                Box {
                    IconButton({ menu = true }) { Icon(LbIcons.More, "More", tint = Lb.c.fg) }
                    DropdownMenu(menu, { menu = false }, containerColor = Lb.c.panel) {
                        DropdownMenuItem({ Text("Import from TrackAddict", style = LbType.body) }, { menu = false; onImport() })
                        DropdownMenuItem({ Text("Refresh from server", style = LbType.body) }, {
                            menu = false
                            scope.launch { repo.rescan(); repo.refreshServer() }
                        })
                        DropdownMenuItem({ Text("Storage settings", style = LbType.body) }, { menu = false; onStorage() })
                    }
                }
            }
        }
        PullToRefreshBox(
            isRefreshing = pulling && refreshing,
            onRefresh = {
                pulling = true
                scope.launch { repo.rescan(); repo.refreshServer(); pulling = false }
            },
            modifier = Modifier.fillMaxSize(),
        ) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
                if (searching) item {
                    LbTextField("Search", query, { query = it }, Modifier.padding(horizontal = g).padding(bottom = 12.dp), placeholder = "Title or notes")
                }
                item {
                    Row(Modifier.fillMaxWidth().padding(horizontal = g).padding(bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        TrackFilter(filters, filter) { filter = it }
                        Spacer(Modifier.weight(1f))
                        Segmented(listOf("Newest" to ListSort.NEWEST, "Fastest" to ListSort.FASTEST), sort, { sort = it }, compact = true)
                    }
                }
                if (hasSim) item {
                    Row(Modifier.fillMaxWidth().padding(horizontal = g).padding(bottom = 12.dp)) {
                        Segmented(listOf("All" to SessionKind.ALL, "Real" to SessionKind.REAL, "Sim" to SessionKind.SIM), kind, { kind = it }, compact = true)
                    }
                }
                if (serverError != null) item {
                    Note(serverError!!, Tone.SLOW, Modifier.padding(horizontal = g).padding(bottom = 12.dp))
                }
                if (shown.isEmpty()) item {
                    EmptyState(
                        when {
                            items.isEmpty() -> "No sessions yet. Record one on the Record tab, or import old TrackAddict recordings." + if (!paired) " Pair the phone in Settings to see the server's sessions here too." else ""
                            query.isNotBlank() -> "No sessions match \u201c$query\u201d."
                            else -> "No sessions at $filter."
                        },
                        Modifier.padding(horizontal = g),
                        action = if (items.isEmpty()) "Import from TrackAddict" else null,
                        onAction = onImport,
                    )
                } else item {
                    Column(Modifier.padding(horizontal = g)) {
                        if (query.isNotBlank()) Text("${shown.size} ${if (shown.size == 1) "match" else "matches"} for \u201c$query\u201d", color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(bottom = 8.dp))
                        Row(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
                            LabelText("Session", Modifier.weight(1f))
                            LabelText("Best lap")
                        }
                        Divider(color = Lb.c.lineStrong)
                    }
                }
                items(shown, key = { it.id }) { it ->
                    val local = byId[it.id]
                    val blocked = remember(prefsTick, it.id) { repo.prefs.videoBlocked(it.id) }
                    val chip = local?.let { s -> SessionsLogic.chip(s, jobs[s.id], repo.prefs.includeVideo, blocked) }
                    val row: @Composable () -> Unit = {
                        ItemRow(
                            it, chip, repo.prefs.units, selected = it.id in selected, selecting = selecting,
                            onClick = { if (selecting) { if (local != null) selected = selected.toggle(it.id) } else onOpen(it.id) },
                            onLongClick = { if (local != null) selected = selected.toggle(it.id) },
                        )
                    }
                    if (local != null) SwipeRow(onSwiped = { confirm = listOf(it.id) }) { row() } else row()
                }
                item { StorageBar(used, free, onStorage) }
            }
        }
    }

    confirm?.let { ids ->
        DeleteDialog(
            count = ids.size,
            onServerOption = sessions.any { it.id in ids && it.serverStatus != null },
            onDismiss = { confirm = null },
            onConfirm = { alsoServer ->
                confirm = null
                selected = emptySet()
                scope.launch {
                    val msgs = ids.mapNotNull { repo.deleteSession(it, alsoServer) }.distinct()
                    Toast.makeText(ctx, msgs.firstOrNull() ?: if (ids.size == 1) "Session deleted" else "${ids.size} sessions deleted", Toast.LENGTH_LONG).show()
                }
            },
        )
    }
}

/** The badge: where the session is, made specific by the upload job or the server's video. */
fun badgeOf(item: SessionItem, chip: UploadChip?): Pair<String, Tone> {
    val video = when (item.videoStatus) {
        "ready" -> " · video"
        "queued", "rendering" -> " · rendering"
        else -> ""
    }
    return when (item.source) {
        Source.UPLOADING -> (chip?.label?.takeIf { chip.tone == Tone.ACCENT || chip.tone == Tone.MUTED && it.startsWith("Waiting") } ?: "Uploading") to Tone.ACCENT
        Source.PHONE -> if (chip != null && chip.tone == Tone.CRIT) chip.label to Tone.CRIT else Source.PHONE.label to Tone.MUTED
        Source.SERVER -> (Source.SERVER.label + video) to Tone.NEUTRAL
        Source.BOTH -> (Source.BOTH.label + video) to Tone.OK
    }
}

/** A row of the merged list: title and best lap, date and the badge, then laps, duration, theoretical, distance, car. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ItemRow(
    it: SessionItem,
    chip: UploadChip?,
    units: dev.nullsect0r.lapboard.data.Units,
    selected: Boolean = false,
    selecting: Boolean = false,
    onClick: () -> Unit = {},
    onLongClick: () -> Unit = {},
) {
    val c = Lb.c
    val (badge, tone) = badgeOf(it, chip)
    Column(Modifier.fillMaxWidth().background(if (selected) c.accentSoft else c.bg)) {
        Row(
            Modifier.fillMaxWidth().combinedClickable(onClick = onClick, onLongClick = onLongClick, onLongClickLabel = if (it.local != null) "Select" else null)
                .padding(horizontal = gutter(), vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (selecting) {
                Icon(if (selected) LbIcons.Checked else LbIcons.Unchecked, if (selected) "Selected" else "Not selected", tint = if (selected) c.accentBright else if (it.local == null) c.line else c.dim)
                Spacer(Modifier.width(14.dp))
            }
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(it.title, color = c.fg, style = LbType.bodyStrong.copy(fontSize = 16.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    Spacer(Modifier.width(12.dp))
                    Text(Fmt.lap(it.bestLapS), color = if (it.bestLapS != null) c.fg else c.dim, style = LbType.timing(20.sp))
                }
                Spacer(Modifier.height(2.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val track = if (it.title != it.track) " · ${it.track}" else ""
                    Text("${Fmt.date(it.startedAtMs)} · ${Fmt.time(it.startedAtMs)}$track", color = c.muted, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    if (it.local?.interrupted == true) {
                        StateChip("Interrupted", Tone.SLOW)
                        Spacer(Modifier.width(10.dp))
                    }
                    if (it.sim) {
                        StateChip("SIM", Tone.ACCENT)
                        Spacer(Modifier.width(10.dp))
                    }
                    StateChip(badge, tone, Modifier.widthIn(max = 190.dp))
                }
                val bits = listOfNotNull(
                    when (it.mode) {
                        "trail" -> "Trail"
                        "raw" -> "Raw"
                        "segment", "drag" -> if (it.laps > 0) "${it.laps} run${if (it.laps == 1) "" else "s"}" else "No runs"
                        else -> if (it.laps > 0) "${it.laps} lap${if (it.laps == 1) "" else "s"}" else "No laps"
                    },
                    it.durationS?.takeIf { d -> d > 0 }?.let { d -> Fmt.duration(d) },
                    it.theoreticalS?.let { t -> "theo ${Fmt.lap(t)}" },
                    it.distanceM?.let { d -> Fmt.distance(d, units) },
                    it.car,
                    it.local?.let { l -> Fmt.bytes(l.totalSize) },
                )
                Text(bits.joinToString(" · "), color = c.dim, style = LbType.bodySmall.copy(fontSize = 12.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                val local = it.local
                val removed = it.server?.videoRemoved == true || local?.serverVideoRemoved == true
                val removedNote = remember(removed, local) {
                    SessionsLogic.videoRemovedNote(removed, local?.videoName?.let { n -> java.io.File(local.dir, n) })
                }
                if (removedNote != null) {
                    Spacer(Modifier.height(2.dp))
                    Text(removedNote, color = c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp))
                }
                if (chip?.progress != null && it.source == Source.UPLOADING) {
                    Spacer(Modifier.height(8.dp))
                    ProgressLine(chip.progress, color = chip.tone.color())
                }
            }
        }
        Divider(Modifier.padding(horizontal = gutter()))
    }
}

private fun Set<String>.toggle(id: String) = if (id in this) this - id else this + id

/** "All tracks ▾": a bordered button that opens the track list. */
@Composable
private fun TrackFilter(filters: List<String>, value: String, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val c = Lb.c
    Box {
        Row(
            Modifier.heightIn(min = 48.dp).clip(ControlShape).background(c.panel).border(1.dp, c.lineStrong, ControlShape)
                .clickable(onClickLabel = "Filter by track") { open = true }.padding(start = 12.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(if (value == SessionsLogic.ALL) "All tracks" else value, color = c.fg, style = LbType.control.copy(fontSize = 14.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 160.dp))
            Spacer(Modifier.width(4.dp))
            Icon(LbIcons.ChevronDown, null, tint = c.muted, modifier = Modifier.size(18.dp))
        }
        DropdownMenu(open, { open = false }, containerColor = c.panel) {
            filters.forEach { f ->
                DropdownMenuItem(
                    { Text(if (f == SessionsLogic.ALL) "All tracks" else f, style = LbType.body, color = if (f == value) c.accentBright else c.fg) },
                    { open = false; onPick(f) },
                    trailingIcon = if (f == value) ({ Icon(LbIcons.Check, null, tint = c.accentBright, modifier = Modifier.size(18.dp)) }) else null,
                )
            }
        }
    }
}

@Composable
private fun StorageBar(used: Long, free: Long, onClick: () -> Unit) {
    val total = (used + free).coerceAtLeast(1)
    Column(Modifier.fillMaxWidth().clickable(onClickLabel = "Storage settings", onClick = onClick).padding(horizontal = gutter(), vertical = 20.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Storage", color = Lb.c.fg, style = LbType.bodyStrong)
            Spacer(Modifier.width(8.dp))
            Text("${Fmt.bytes(used)} used · ${Fmt.bytes(free)} free", color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.weight(1f))
            Icon(LbIcons.ChevronRight, null, tint = Lb.c.dim, modifier = Modifier.size(18.dp))
        }
        Spacer(Modifier.height(8.dp))
        ProgressLine(used.toFloat() / total, color = if (free < 5_000_000_000L) Lb.c.slow else Lb.c.accent)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SwipeRow(onSwiped: () -> Unit, content: @Composable () -> Unit) {
    val state = rememberSwipeToDismissBoxState(confirmValueChange = { v ->
        if (v == SwipeToDismissBoxValue.EndToStart) onSwiped()
        false
    })
    SwipeToDismissBox(
        state, enableDismissFromStartToEnd = false,
        backgroundContent = {
            if (state.dismissDirection == SwipeToDismissBoxValue.EndToStart) Row(Modifier.fillMaxSize().background(Lb.c.crit).padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                Spacer(Modifier.weight(1f))
                Icon(LbIcons.Trash, null, tint = Lb.c.onData, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
                Text("Delete", color = Lb.c.onData, style = LbType.control)
            }
        },
    ) { content() }
}

/**
 * One logbook row: track (or title) and best lap on the first line; date, time, laps,
 * duration and size under it, with the upload state as a word and a shape on the right.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun SessionRow(
    s: SessionEntity,
    chip: UploadChip,
    units: dev.nullsect0r.lapboard.data.Units,
    selected: Boolean = false,
    selecting: Boolean = false,
    onClick: () -> Unit = {},
    onLongClick: () -> Unit = {},
) {
    val c = Lb.c
    Column(Modifier.fillMaxWidth().background(if (selected) c.accentSoft else c.bg)) {
        Row(
            Modifier
                .fillMaxWidth()
                .combinedClickable(onClick = onClick, onLongClick = onLongClick, onLongClickLabel = "Select")
                .padding(horizontal = gutter(), vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (selecting) {
                Icon(if (selected) LbIcons.Checked else LbIcons.Unchecked, if (selected) "Selected" else "Not selected", tint = if (selected) c.accentBright else c.dim)
                Spacer(Modifier.width(14.dp))
            }
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(s.title ?: s.displayTrack, color = c.fg, style = LbType.bodyStrong.copy(fontSize = 16.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    Spacer(Modifier.width(12.dp))
                    val best = s.bestLapS ?: s.serverBestLapS
                    Text(Fmt.lap(best), color = if (best != null) c.fg else c.dim, style = LbType.timing(20.sp))
                }
                Spacer(Modifier.height(2.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("${Fmt.date(s.startedAt)} · ${Fmt.time(s.startedAt)}", color = c.muted, style = LbType.bodySmall, maxLines = 1, modifier = Modifier.weight(1f))
                    if (s.interrupted) {
                        StateChip("Interrupted", Tone.SLOW)
                        Spacer(Modifier.width(12.dp))
                    }
                    StateChip(chip.label, chip.tone, Modifier.widthIn(max = 200.dp))
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val bits = listOfNotNull(
                        when (s.mode) {
                            "TRAIL" -> "Trail"
                            "SEGMENT", "DRAG" -> if (s.laps > 0) "${s.laps} run${if (s.laps == 1) "" else "s"}" else "No runs"
                            else -> if (s.laps > 0) "${s.laps} lap${if (s.laps == 1) "" else "s"}" else "No laps"
                        },
                        if (s.durationS > 0) Fmt.duration(s.durationS) else null,
                        if (!s.hasVideo) "no video" else "video",
                    )
                    Text(bits.joinToString(" · ") + " · ", color = c.dim, style = LbType.bodySmall.copy(fontSize = 12.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    Text(Fmt.bytes(s.totalSize), color = c.dim, style = LbType.bodySmall.copy(fontSize = 12.sp), maxLines = 1)
                }
                if (chip.progress != null) {
                    Spacer(Modifier.height(8.dp))
                    ProgressLine(chip.progress, color = chip.tone.color())
                }
            }
        }
        Divider(Modifier.padding(horizontal = gutter()))
    }
}

@Composable
private fun SelectionBar(count: Int, onClose: () -> Unit, onUpload: () -> Unit, onExport: () -> Unit, onDelete: () -> Unit) {
    Column {
        Row(Modifier.fillMaxWidth().background(Lb.c.panel).padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClose) { Icon(LbIcons.Close, "Clear selection", tint = Lb.c.fg) }
            Text("$count selected", color = Lb.c.fg, style = LbType.heading(20.sp), modifier = Modifier.weight(1f))
            IconButton(onUpload) { Icon(LbIcons.Upload, "Upload selected", tint = Lb.c.fg) }
            IconButton(onExport) { Icon(LbIcons.Share, "Export selected", tint = Lb.c.fg) }
            IconButton(onDelete) { Icon(LbIcons.Trash, "Delete selected", tint = Lb.c.crit) }
        }
        Divider()
        Spacer(Modifier.height(12.dp))
    }
}

@Composable
fun DeleteDialog(count: Int, onServerOption: Boolean, onDismiss: () -> Unit, onConfirm: (alsoServer: Boolean) -> Unit) {
    var alsoServer by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Lb.c.panel,
        shape = SurfaceShape,
        title = { Text(if (count == 1) "Delete this session?" else "Delete $count sessions?", style = LbType.heading(20.sp), color = Lb.c.fg) },
        text = {
            Column {
                Text("The CSV and video are removed from this phone. This can't be undone.", style = LbType.body, color = Lb.c.muted)
                if (onServerOption) {
                    Spacer(Modifier.height(10.dp))
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { alsoServer = !alsoServer }, verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(alsoServer, { alsoServer = it }, colors = CheckboxDefaults.colors(checkedColor = Lb.c.crit, uncheckedColor = Lb.c.lineStrong))
                        Text("Delete from the server too", style = LbType.bodyStrong, color = Lb.c.fg)
                    }
                }
            }
        },
        confirmButton = { DialogAction("Delete", { onConfirm(alsoServer) }, color = Lb.c.crit) },
        dismissButton = { DialogAction("Keep", onDismiss, color = Lb.c.fg) },
    )
}
