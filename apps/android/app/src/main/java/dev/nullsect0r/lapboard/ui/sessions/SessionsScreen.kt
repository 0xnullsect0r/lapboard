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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.CloudUpload
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.IosShare
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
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
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.PanelShape
import dev.nullsect0r.lapboard.ui.theme.Pill
import dev.nullsect0r.lapboard.ui.theme.ProgressLine
import dev.nullsect0r.lapboard.ui.theme.ScreenHeader
import dev.nullsect0r.lapboard.ui.theme.StateChip
import dev.nullsect0r.lapboard.ui.theme.color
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

    fun chip(s: SessionEntity, job: UploadJob?, includeVideo: Boolean) = UploadChip.of(
        hasCsv = s.csvName != null, job = job, serverStatus = s.serverStatus, serverVideoStatus = s.serverVideoStatus,
        serverCsvComplete = s.serverCsvComplete, serverVideoComplete = s.serverVideoComplete, wantVideo = includeVideo && s.hasVideo,
    )
}

@Composable
fun SessionsScreen(onOpen: (String) -> Unit, onImport: () -> Unit, onStorage: () -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val scope = rememberCoroutineScope()
    val sessions by repo.sessions().collectAsState(emptyList())
    val jobs by repo.uploadJobs().collectAsState(emptyMap())
    val serverError by repo.serverError.collectAsState()
    var filter by rememberSaveable { mutableStateOf(SessionsLogic.ALL) }
    var sort by rememberSaveable { mutableStateOf(SessionSort.NEWEST) }
    var selected by remember { mutableStateOf(setOf<String>()) }
    var confirm by remember { mutableStateOf<List<String>?>(null) }
    var menu by remember { mutableStateOf(false) }
    val used by produceState(0L, sessions) { value = repo.usedBytes() }
    val free = remember(sessions) { repo.freeBytes() }

    // Index the folders, then poll the server while this tab is open (faster while something is in flight).
    LaunchedEffect(Unit) {
        repo.rescan()
        launch { repo.analyzeMissing() }
        while (true) {
            repo.refreshServer()
            val busy = repo.db.sessions().list().any { it.serverVideoStatus in setOf("queued", "rendering") || it.serverStatus in setOf("analyzing", "queued", "uploading") }
            delay(if (busy) 15_000 else 60_000)
        }
    }

    val filters = SessionsLogic.trackFilters(sessions)
    if (filter !in filters) filter = SessionsLogic.ALL
    val shown = SessionsLogic.apply(sessions, filter, sort)
    val selecting = selected.isNotEmpty()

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
            ScreenHeader("Sessions", "${sessions.size} on this phone") {
                Box {
                    IconButton({ menu = true }) { Icon(Icons.Outlined.MoreVert, "More", tint = Lb.c.fg) }
                    DropdownMenu(menu, { menu = false }, containerColor = Lb.c.panel2) {
                        DropdownMenuItem({ Text("Import from TrackAddict", style = LbType.body) }, { menu = false; onImport() })
                        DropdownMenuItem({ Text("Refresh from server", style = LbType.body) }, {
                            menu = false
                            scope.launch { repo.rescan(); repo.refreshServer() }
                        })
                    }
                }
            }
        }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
            item {
                StorageBar(used, free, onStorage)
            }
            item {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    filters.forEach { f -> Pill(f, filter == f, { filter = f }) }
                }
                Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    LabelText("Sort")
                    Spacer(Modifier.width(10.dp))
                    SortToggle("Newest", sort == SessionSort.NEWEST) { sort = SessionSort.NEWEST }
                    Spacer(Modifier.width(14.dp))
                    SortToggle("Fastest", sort == SessionSort.FASTEST) { sort = SessionSort.FASTEST }
                }
            }
            if (serverError != null) item {
                Text(serverError!!, color = Lb.c.slow, style = LbType.bodySmall, modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp))
            }
            if (shown.isEmpty()) item {
                EmptyState(
                    if (sessions.isEmpty()) "No sessions yet. Record one on the Record tab, or import old TrackAddict recordings." else "No sessions at $filter.",
                    Modifier.padding(16.dp),
                    action = if (sessions.isEmpty()) "Import from TrackAddict" else null,
                    onAction = onImport,
                )
            }
            items(shown, key = { it.id }) { s ->
                val chip = SessionsLogic.chip(s, jobs[s.id], repo.prefs.includeVideo)
                SwipeRow(onSwiped = { confirm = listOf(s.id) }) {
                    SessionRow(
                        s, chip, repo.prefs.units, selected = s.id in selected, selecting = selecting,
                        onClick = { if (selecting) selected = selected.toggle(s.id) else onOpen(s.id) },
                        onLongClick = { selected = selected.toggle(s.id) },
                    )
                }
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

private fun Set<String>.toggle(id: String) = if (id in this) this - id else this + id

@Composable
private fun SortToggle(label: String, on: Boolean, onClick: () -> Unit) {
    Text(
        label.uppercase(), color = if (on) Lb.c.accent else Lb.c.muted, style = LbType.labelBold.copy(fontSize = 13.sp),
        modifier = Modifier.heightIn(min = 40.dp).clickable(onClick = onClick).padding(vertical = 12.dp),
    )
}

@Composable
private fun StorageBar(used: Long, free: Long, onClick: () -> Unit) {
    val total = (used + free).coerceAtLeast(1)
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 20.dp, vertical = 12.dp)) {
        Row(verticalAlignment = Alignment.Bottom) {
            Text("Using ", color = Lb.c.muted, style = LbType.bodySmall)
            Text(Fmt.bytes(used), color = Lb.c.fg, style = LbType.timing(18.sp))
            Text(" of ", color = Lb.c.muted, style = LbType.bodySmall)
            Text(Fmt.bytes(free), color = Lb.c.fg, style = LbType.timing(18.sp))
            Text(" free", color = Lb.c.muted, style = LbType.bodySmall)
            Spacer(Modifier.weight(1f))
            LabelText("Storage ›", color = Lb.c.accent)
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
            if (state.dismissDirection == SwipeToDismissBoxValue.EndToStart) Row(Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 5.dp).clip(PanelShape).background(Lb.c.crit), verticalAlignment = Alignment.CenterVertically) {
                Spacer(Modifier.weight(1f))
                Icon(Icons.Outlined.Delete, null, tint = Lb.c.onData)
                Spacer(Modifier.width(8.dp))
                Text("DELETE", color = Lb.c.onData, style = LbType.labelBold)
                Spacer(Modifier.width(12.dp))
            }
        },
    ) { content() }
}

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
    val zone = java.time.ZoneId.systemDefault()
    val day = java.time.Instant.ofEpochMilli(s.startedAt).atZone(zone)
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 5.dp)
            .clip(PanelShape)
            .background(if (selected) c.accent.copy(alpha = 0.12f).compositeOver(c.panel) else c.panel)
            .border(1.dp, if (selected) c.accent else c.line, PanelShape)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick),
    ) {
        Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 16.dp, top = 14.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            if (selecting) {
                Icon(if (selected) Icons.Outlined.CheckCircle else Icons.Outlined.RadioButtonUnchecked, if (selected) "Selected" else "Not selected", tint = if (selected) c.accent else c.muted)
                Spacer(Modifier.width(12.dp))
            }
            // Date block: day number + month, like a timing sheet's header.
            Column(Modifier.width(46.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(day.dayOfMonth.toString(), color = c.fg, style = LbType.timing(28.sp))
                Text(day.month.getDisplayName(java.time.format.TextStyle.SHORT, java.util.Locale.US).uppercase(), color = c.muted, style = LbType.labelBold.copy(fontSize = 11.sp))
            }
            Box(Modifier.padding(horizontal = 12.dp).width(1.dp).height(44.dp).background(c.line))
            Column(Modifier.weight(1f)) {
                Text(s.title ?: s.displayTrack, color = c.fg, style = LbType.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val bits = listOfNotNull(
                    Fmt.time(s.startedAt),
                    if (s.laps > 0) "${s.laps} lap${if (s.laps == 1) "" else "s"}" else null,
                    if (s.durationS > 0) Fmt.duration(s.durationS) else null,
                    if (!s.hasVideo) "no video" else null,
                )
                Text(bits.joinToString(" · "), color = c.muted, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.width(8.dp))
            val best = s.bestLapS ?: s.serverBestLapS
            Column(horizontalAlignment = Alignment.End) {
                LabelText(if (best != null) "Best" else "")
                Text(Fmt.lap(best), color = if (best != null) c.fg else c.dim, style = LbType.timing(24.sp))
            }
        }
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            StateChip(chip.label, chip.tone, progress = chip.progress)
            if (s.interrupted) {
                Spacer(Modifier.width(8.dp))
                StateChip("Interrupted", dev.nullsect0r.lapboard.data.Tone.SLOW)
            }
            Spacer(Modifier.weight(1f))
            Text(Fmt.bytes(s.totalSize), color = c.dim, style = LbType.bodySmall)
        }
    }
}

@Composable
private fun SelectionBar(count: Int, onClose: () -> Unit, onUpload: () -> Unit, onExport: () -> Unit, onDelete: () -> Unit) {
    Column {
        Row(Modifier.fillMaxWidth().background(Lb.c.panel2).padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClose) { Icon(Icons.Outlined.Close, "Clear selection", tint = Lb.c.fg) }
            Text("$count SELECTED", color = Lb.c.fg, style = LbType.heading(24.sp), modifier = Modifier.weight(1f))
            IconButton(onUpload) { Icon(Icons.Outlined.CloudUpload, "Upload selected", tint = Lb.c.accent) }
            IconButton(onExport) { Icon(Icons.Outlined.IosShare, "Export selected", tint = Lb.c.fg) }
            IconButton(onDelete) { Icon(Icons.Outlined.Delete, "Delete selected", tint = Lb.c.crit) }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Lb.c.line))
    }
}

@Composable
fun DeleteDialog(count: Int, onServerOption: Boolean, onDismiss: () -> Unit, onConfirm: (alsoServer: Boolean) -> Unit) {
    var alsoServer by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Lb.c.panel,
        shape = RoundedCornerShape(14.dp),
        title = { Text(if (count == 1) "DELETE SESSION?" else "DELETE $count SESSIONS?", style = LbType.heading(24.sp), color = Lb.c.fg) },
        text = {
            Column {
                Text("The CSV and video are removed from this phone. This can't be undone.", style = LbType.body, color = Lb.c.muted)
                if (onServerOption) {
                    Spacer(Modifier.height(10.dp))
                    Row(Modifier.fillMaxWidth().clickable { alsoServer = !alsoServer }, verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(alsoServer, { alsoServer = it }, colors = CheckboxDefaults.colors(checkedColor = Lb.c.crit, uncheckedColor = Lb.c.lineStrong))
                        Text("Delete from server too", style = LbType.bodyStrong, color = Lb.c.fg)
                    }
                }
            }
        },
        confirmButton = {
            Text("DELETE", color = Lb.c.crit, style = LbType.labelBold.copy(fontSize = 15.sp), modifier = Modifier.clickable { onConfirm(alsoServer) }.padding(14.dp))
        },
        dismissButton = {
            Text("KEEP", color = Lb.c.fg, style = LbType.labelBold.copy(fontSize = 15.sp), modifier = Modifier.clickable(onClick = onDismiss).padding(14.dp))
        },
    )
}

