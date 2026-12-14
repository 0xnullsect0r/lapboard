package dev.nullsect0r.lapboard.nav

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.work.WorkInfo
import androidx.work.WorkManager
import dev.nullsect0r.blindspot.packs.Manifest
import dev.nullsect0r.blindspot.packs.PackWorker
import dev.nullsect0r.blindspot.packs.RegionInfo
import dev.nullsect0r.lapboard.Prefs
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.ui.theme.DangerButton
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.PageHeader
import dev.nullsect0r.lapboard.ui.theme.ProgressLine
import dev.nullsect0r.lapboard.ui.theme.Section
import dev.nullsect0r.lapboard.ui.theme.StateChip
import dev.nullsect0r.lapboard.ui.theme.TextAction
import dev.nullsect0r.lapboard.ui.theme.gutter

/**
 * Settings → Navigation → Offline regions (PLAN-ANDROID-AUTO.md part 1): Blindspot's region packs,
 * one per US state (roads for on-device routing, search, cameras). Download, update and delete, with
 * size and build date; downloads run in the background and resume where they stopped.
 */
@Composable
fun RegionsScreen(onBack: () -> Unit) {
    val ctx = LocalContext.current
    val packs = NavEngine.packs
    val installed by packs.installed.collectAsState()
    val work by remember { WorkManager.getInstance(ctx).getWorkInfosByTagFlow("pack") }.collectAsState(emptyList())
    val used = remember(installed, work.count { it.state.isFinished }) { packs.usedBytes() }
    var filter by remember { mutableStateOf("") }
    val prefs = remember { Prefs(ctx) }
    val wifiOnly = prefs.packWifiOnly
    // what the server publishes (sizes, cameras); unknown while offline
    var published by remember { mutableStateOf<Map<String, RegionInfo>?>(null) }
    androidx.compose.runtime.LaunchedEffect(Unit) { published = NavEngine.published(prefs, refresh = true).takeIf { it.isNotEmpty() } }

    fun running(id: String) = work.firstOrNull { PackWorker.tag(id) in it.tags && !it.state.isFinished }
    fun failed(id: String) = work.filter { PackWorker.tag(id) in it.tags && it.state == WorkInfo.State.FAILED }.maxByOrNull { it.id.toString() }
        ?.outputData?.getString(PackWorker.KEY_ERROR)

    Column(Modifier.fillMaxSize()) {
        PageHeader("Offline regions", eyebrow = "Navigate", meta = "${Fmt.bytes(used)} on this phone", onBack = onBack)
        Divider()
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 16.dp)) {
            item {
                Column(Modifier.padding(horizontal = gutter())) {
                    Text(
                        "A region lets Navigate route on the phone, offline, around speed and licence-plate cameras, and search places without a connection. " +
                            "Regions are US states, from Blindspot's open map packs (OpenStreetMap). Elsewhere Navigate uses the online route when Settings allows it." +
                            if (wifiOnly) " Downloads wait for Wi-Fi." else "",
                        color = Lb.c.muted, style = LbType.bodySmall,
                    )
                    if (packs.mixedBuilds()) {
                        Spacer(Modifier.height(10.dp))
                        Note("Your regions are from different map builds, so routes across their borders can fail. Update them all.", Tone.SLOW)
                    }
                }
                Spacer(Modifier.height(8.dp))
            }
            if (installed.isNotEmpty()) item {
                Section("On this phone") {
                    installed.forEachIndexed { i, m ->
                        if (i > 0) Divider()
                        InstalledRow(m, running(m.region), failed(m.region), onUpdate = { PackWorker.start(ctx, m.region, wifiOnly, m.name) }, onDelete = {
                            packs.delete(m.region); NavEngine.onPacksChanged()
                        })
                    }
                }
            }
            item {
                Section("United States") {
                    dev.nullsect0r.lapboard.ui.theme.LbTextField("Find a state", filter, { filter = it })
                    Spacer(Modifier.height(4.dp))
                }
            }
            val ids = installed.map { it.region }.toSet()
            val pub = published
            val list = packs.bundledRegions.map { r -> pub?.get(r.id)?.let { p -> r.copy(size = p.size, cameras = p.cameras, build = p.build) } ?: r }
                .filter { it.id !in ids && it.name.contains(filter.trim(), ignoreCase = true) }
                .sortedWith(compareBy({ pub != null && it.id !in pub }, { it.name }))
            if (pub == null) item {
                Text("Couldn't reach the region server: sizes and availability show when you're online.", color = Lb.c.muted, style = LbType.bodySmall,
                    modifier = Modifier.padding(horizontal = gutter(), vertical = 6.dp))
            }
            items(list, key = { it.id }) { r ->
                Column(Modifier.padding(horizontal = gutter())) {
                    AvailableRow(r, pub == null || r.id in pub, running(r.id), failed(r.id), onDownload = { PackWorker.start(ctx, r.id, wifiOnly, r.name) }, onPause = { PackWorker.pause(ctx, r.id) })
                    Divider()
                }
            }
        }
    }
}

@Composable
private fun InstalledRow(m: Manifest, w: WorkInfo?, error: String?, onUpdate: () -> Unit, onDelete: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(m.name, color = Lb.c.fg, style = LbType.bodyStrong)
                Text(
                    listOfNotNull(Fmt.bytes(m.totalSize), "map ${m.build}", m.cameras?.let { "$it cameras" }).joinToString(" · "),
                    color = Lb.c.muted, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            if (w == null) StateChip("Installed", Tone.OK)
        }
        if (w != null) Progress(w) else {
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                GhostButton("Update", onUpdate)
                DangerButton("Delete", onDelete, armedText = "Tap again to delete")
            }
        }
        error?.takeIf { w == null }?.let { Text(it, color = Lb.c.slow, style = LbType.bodySmall, modifier = Modifier.padding(top = 6.dp)) }
    }
}

@Composable
private fun AvailableRow(r: RegionInfo, available: Boolean, w: WorkInfo?, error: String?, onDownload: () -> Unit, onPause: () -> Unit) {
    Column(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(vertical = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(r.name, color = Lb.c.fg, style = LbType.bodyStrong)
                val sub = if (!available) "Not available yet" else listOfNotNull(r.size?.let { Fmt.bytes(it) }, r.cameras?.let { "$it cameras" }).joinToString(" · ")
                if (sub.isNotEmpty()) Text(sub, color = if (available) Lb.c.muted else Lb.c.dim, style = LbType.bodySmall)
            }
            if (w != null) TextAction("Pause", onPause) else if (available) TextAction("Download", onDownload)
        }
        if (w != null) Progress(w)
        error?.takeIf { w == null }?.let { Text(it, color = Lb.c.slow, style = LbType.bodySmall, modifier = Modifier.padding(top = 4.dp)) }
    }
}

@Composable
private fun Progress(w: WorkInfo) {
    val done = w.progress.getLong(PackWorker.KEY_DONE, 0)
    val total = w.progress.getLong(PackWorker.KEY_TOTAL, 0)
    Spacer(Modifier.height(8.dp))
    ProgressLine(if (total > 0) done.toFloat() / total else 0f)
    Spacer(Modifier.height(4.dp))
    Row {
        Text(
            when {
                w.state == WorkInfo.State.ENQUEUED -> "Waiting for a connection"
                total > 0 -> "${Fmt.bytes(done)} of ${Fmt.bytes(total)}"
                else -> "Starting"
            },
            color = Lb.c.muted, style = LbType.bodySmall,
        )
        Spacer(Modifier.width(8.dp))
    }
}
