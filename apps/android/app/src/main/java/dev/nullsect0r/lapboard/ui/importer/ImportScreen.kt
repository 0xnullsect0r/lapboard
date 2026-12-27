package dev.nullsect0r.lapboard.ui.importer

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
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
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.nullsect0r.lapboard.Api
import dev.nullsect0r.lapboard.AutoSyncWorker
import dev.nullsect0r.lapboard.Recording
import dev.nullsect0r.lapboard.Recordings
import dev.nullsect0r.lapboard.ServerSession
import dev.nullsect0r.lapboard.ShizukuBridge
import dev.nullsect0r.lapboard.UploadWorker
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.ui.AppEvents
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.PageHeader
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.Section
import dev.nullsect0r.lapboard.ui.theme.SectionLabel
import dev.nullsect0r.lapboard.ui.theme.StateChip
import dev.nullsect0r.lapboard.ui.theme.gutter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import rikka.shizuku.Shizuku

/** Import from TrackAddict: its folder through Shizuku, or files shared from its menu. */
@Composable
fun ImportScreen(onBack: () -> Unit, onOpen: (String) -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val scope = rememberCoroutineScope()
    var shizuku by remember { mutableStateOf(ShizukuBridge.State.NOT_RUNNING) }
    var recs by remember { mutableStateOf<List<Recording>>(emptyList()) }
    var server by remember { mutableStateOf<Map<String, ServerSession>>(emptyMap()) }
    var error by remember { mutableStateOf<String?>(null) }
    var tick by remember { mutableIntStateOf(0) }
    val copying = remember { mutableStateMapOf<String, String>() }
    val sharedUris by AppEvents.shared.collectAsState()
    val shared = remember(sharedUris) { Recordings.fromShared(ctx, sharedUris) }
    val jobs by repo.uploadJobs().collectAsState(emptyMap())
    val local by repo.sessions().collectAsState(emptyList())

    DisposableEffect(Unit) {
        val l = Shizuku.OnRequestPermissionResultListener { _, _ -> tick++ }
        Shizuku.addRequestPermissionResultListener(l)
        onDispose { Shizuku.removeRequestPermissionResultListener(l) }
    }
    LifecycleResumeEffect(Unit) {
        tick++
        onPauseOrDispose { }
    }
    LaunchedEffect(tick) {
        shizuku = ShizukuBridge.state()
        error = null
        if (shizuku == ShizukuBridge.State.READY) {
            recs = runCatching { withContext(Dispatchers.IO) { Recordings.fromTrackAddict() } }
                .onFailure { error = "Couldn't read TrackAddict's folder: ${it.message}" }.getOrDefault(emptyList())
        }
        repo.api()?.let { api -> server = runCatching { withContext(Dispatchers.IO) { api.sessions() } }.getOrDefault(emptyMap()) }
    }

    fun upload(r: Recording) {
        if (!repo.prefs.paired) {
            Toast.makeText(ctx, "Pair this phone in Settings first.", Toast.LENGTH_SHORT).show()
            return
        }
        // a tap tries a refused video again, but never one the server removed by retention
        repo.prefs.unblockVideo(r.id)
        val video = dev.nullsect0r.lapboard.core.UploadRules.sendVideo(r.video != null, repo.prefs.includeVideo, server[r.id]?.videoRemoved == true, false)
        UploadWorker.enqueue(ctx, r, video, wifiOnly = false)
    }

    fun copy(r: Recording) {
        copying[r.id] = "0 %"
        scope.launch {
            runCatching { repo.importRecording(r, withVideo = true) { done, total -> copying[r.id] = "${done * 100 / total} %" } }
                .onSuccess { copying.remove(r.id); Toast.makeText(ctx, "Added to Sessions", Toast.LENGTH_SHORT).show() }
                .onFailure { copying[r.id] = "Failed: ${it.message}" }
        }
    }

    Column(Modifier.fillMaxSize()) {
        PageHeader("Import from TrackAddict", eyebrow = "Old recordings", onBack = onBack)
        Divider()
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 16.dp)) {
            item {
                Section(
                    "TrackAddict's folder",
                    note = when (shizuku) {
                        ShizukuBridge.State.READY -> "Through Shizuku"
                        ShizukuBridge.State.NO_PERMISSION -> "Needs permission"
                        ShizukuBridge.State.NOT_RUNNING -> "Shizuku isn't running"
                    },
                    noteColor = if (shizuku == ShizukuBridge.State.READY) Lb.c.ok else Lb.c.slow,
                ) {
                    when (shizuku) {
                        ShizukuBridge.State.READY -> Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("${recs.size} recordings on this phone", color = Lb.c.fg, style = LbType.body, modifier = Modifier.weight(1f))
                            GhostButton("Upload new", {
                                recs.filter { it.csv != null && !AutoSyncWorker.isComplete(it, server[it.id], repo.prefs.includeVideo, repo.prefs.videoBlocked(it.id) != null) }.forEach(::upload)
                            })
                        }
                        ShizukuBridge.State.NO_PERMISSION -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Allow Lapboard to use Shizuku so it can read TrackAddict's recordings directly. It only reads TrackAddict's folder, read-only.", color = Lb.c.muted, style = LbType.body)
                            PrimaryButton("Allow", { ShizukuBridge.requestPermission() })
                        }
                        ShizukuBridge.State.NOT_RUNNING -> Text(
                            "Optional. Android keeps TrackAddict's folder private, so Lapboard can't see it on its own. Shizuku is a separate free app that can give Lapboard read-only access to that one folder (Android/data/com.hptuners.trackaddict) for one-tap imports; Lapboard reads nothing else through it. Start Shizuku (Wireless debugging → Start in the Shizuku app) to use it, or skip it and share a recording's files to Lapboard from TrackAddict's menu.",
                            color = Lb.c.muted, style = LbType.body,
                        )
                    }
                    error?.let { Spacer(Modifier.height(8.dp)); Note(it, Tone.CRIT) }
                }
                Spacer(Modifier.height(16.dp))
            }
            if (shared.isNotEmpty()) {
                item { SectionLabel("Shared to Lapboard") }
                items(shared, key = { "s:" + it.base }) { r -> RecRow(r, server[r.id], jobs[r.id]?.let { "${it.state}" }, copying[r.id], local.any { it.id == r.id }, ::upload, ::copy, onOpen) }
            }
            if (recs.isNotEmpty()) {
                item { SectionLabel("On this phone") }
                items(recs, key = { it.base }) { r -> RecRow(r, server[r.id], jobs[r.id]?.let { "${it.state}" }, copying[r.id], local.any { it.id == r.id }, ::upload, ::copy, onOpen) }
            }
            if (recs.isEmpty() && shared.isEmpty() && shizuku == ShizukuBridge.State.READY) item {
                EmptyState("No TrackAddict recordings found in its folder.", Modifier.padding(horizontal = gutter()))
            }
        }
    }
}

@Composable
private fun RecRow(
    r: Recording,
    server: ServerSession?,
    job: String?,
    copying: String?,
    inSessions: Boolean,
    onUpload: (Recording) -> Unit,
    onCopy: (Recording) -> Unit,
    onOpen: (String) -> Unit,
) {
    val done = server != null && AutoSyncWorker.isComplete(r, server, true)
    Column(Modifier.fillMaxWidth().padding(horizontal = gutter(), vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(r.track.ifEmpty { r.base }, color = Lb.c.fg, style = LbType.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("${r.startedAt} · ${Fmt.bytes(r.totalSize)}${if (r.video == null) " · no video" else ""}", color = Lb.c.muted, style = LbType.bodySmall)
            }
            Text(r.lap.replaceFirst('.', ':').ifEmpty { "—" }, color = Lb.c.fg, style = LbType.timing(20.sp))
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            when {
                r.csv == null -> StateChip("No .csv: not usable", Tone.MUTED)
                job == "RUNNING" -> StateChip("Uploading", Tone.ACCENT)
                job == "ENQUEUED" -> StateChip("Waiting for network", Tone.MUTED)
                done -> StateChip(if (server?.videoStatus == "ready") "Video ready" else "On server", Tone.OK)
                server != null -> StateChip("Partly uploaded", Tone.SLOW)
                else -> StateChip("New", Tone.NEUTRAL)
            }
            Spacer(Modifier.weight(1f))
        }
        if (r.csv != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (!done) GhostButton(if (server != null) "Resume upload" else "Upload", { onUpload(r) }, Modifier.weight(1f))
            when {
                inSessions -> GhostButton("Open", { onOpen(r.id) }, Modifier.weight(1f))
                copying != null -> Text(copying, color = Lb.c.accentBright, style = LbType.bodySmall, modifier = Modifier.weight(1f).padding(12.dp))
                else -> GhostButton("Add to sessions", { onCopy(r) }, Modifier.weight(1f))
            }
        }
    }
    Divider(Modifier.padding(horizontal = gutter()))
}

