package dev.nullsect0r.lapboard.ui.settings

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.AutoSyncWorker
import dev.nullsect0r.lapboard.BuildConfig
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.setup.MODES
import dev.nullsect0r.lapboard.ui.theme.DangerButton
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Pill
import dev.nullsect0r.lapboard.ui.theme.ProgressLine
import dev.nullsect0r.lapboard.ui.theme.ScreenHeader
import dev.nullsect0r.lapboard.ui.theme.SectionLabel
import dev.nullsect0r.lapboard.ui.theme.SettingRow
import dev.nullsect0r.lapboard.ui.theme.SlantShape
import dev.nullsect0r.lapboard.ui.theme.ThemeChoice
import dev.nullsect0r.lapboard.ui.theme.ToggleRow
import dev.nullsect0r.lapboard.ui.theme.GhostButton

/** Recording-screen box channels (android.md §3). */
val DASH_CHANNELS = linkedMapOf(
    "SPEED" to "Speed", "LAP_TIME" to "Lap time", "LAST_LAP" to "Last lap", "BEST_LAP" to "Best lap",
    "PREDICTED" to "Predicted lap", "SECTOR" to "Sector time", "GFORCE" to "G-force", "HEADING" to "Heading",
    "ALTITUDE" to "Altitude", "ACCURACY" to "Accuracy", "CLOCK" to "Clock", "DISTANCE" to "Distance",
)

@Composable
fun SettingsScreen(onPair: () -> Unit, onImport: () -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val p = repo.prefs
    val tick by remember { p.changes() }.collectAsState(0)
    val used by produceState(0L, tick) { value = repo.usedBytes() }
    var dashSlot by remember { mutableStateOf<Int?>(null) }
    fun set(block: () -> Unit) {
        block()
        AutoSyncWorker.schedule(ctx)
    }

    Column(Modifier.fillMaxSize()) {
        ScreenHeader("Settings", if (p.paired) "Paired as ${p.deviceName.ifBlank { "this phone" }}" else "Not paired")
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            SectionLabel("Server")
            if (p.paired) {
                SettingRow("Server", sub = p.server)
                SettingRow("Device name", sub = p.deviceName.ifBlank { "—" })
                SettingRow("Status", sub = "Paired. Uploads and track sync are on.")
                SettingRow("Open website", sub = "Sessions, tracks and overlay videos", onClick = {
                    ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(p.server)))
                })
                Box(Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) {
                    DangerButton("Unpair", { set { p.unpair() } }, armedText = "Tap again to unpair")
                }
            } else {
                SettingRow("Not paired", sub = "Recording works offline. Pair to upload and sync tracks.", onClick = onPair) {
                    GhostButton("Pair", onPair)
                }
            }

            SectionLabel("Uploads")
            ToggleRow("Auto-upload after recording", p.autoUpload, { v -> set { p.autoUpload = v } }, "Queues the session as soon as you stop.")
            ToggleRow("Wi-Fi only", p.wifiOnly, { v -> set { p.wifiOnly = v } }, "Video is about 2 GB per 15 minutes. Upload now in a session ignores this.")
            ToggleRow("Only while charging", p.chargingOnly, { v -> set { p.chargingOnly = v } })
            ToggleRow("Include video", p.includeVideo, { v -> set { p.includeVideo = v } }, "Off = telemetry only: laps and sectors, no overlay video.")
            ToggleRow("Delete video from phone after render", p.deleteAfterRender, { v -> set { p.deleteAfterRender = v } }, "Once the server's overlay video is ready. The CSV and laps stay.")

            SectionLabel("Recording")
            ChoiceRow("Units", listOf("mph" to Units.MPH, "km/h" to Units.KMH), p.units) { set { p.units = it } }
            ChoiceRow("Default mode", MODES.filter { it.third == null }.map { it.second to it.first.name }, p.defaultMode) { set { p.defaultMode = it } }
            ToggleRow("Auto-detect track", p.autoDetectTrack, { v -> set { p.autoDetectTrack = v } }, "Pick the nearest track within 2 km when you start.")
            ToggleRow("Volume keys start/stop", p.volumeKeys, { v -> set { p.volumeKeys = v } }, "Volume up on the Record and recording screens.")
            ToggleRow("Keep screen on", p.keepScreenOn, { v -> set { p.keepScreenOn = v } }, "Always on while recording.")
            ToggleRow("Auto start", p.autoStart, { v -> set { p.autoStart = v } }, "Circuit: start logging at 10 mph.")
            ToggleRow("Auto stop", p.autoStop, { v -> set { p.autoStop = v } }, "Stop 2 minutes after stopping at the start/finish.")
            ChoiceRow("Theme", listOf("System" to ThemeChoice.SYSTEM, "Dark" to ThemeChoice.DARK, "Light" to ThemeChoice.LIGHT), p.theme) { set { p.theme = it } }

            SectionLabel("Dashboard")
            Text("The three boxes on the left of the recording screen.", color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(horizontal = 20.dp))
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                p.dashboard.forEachIndexed { i, ch ->
                    Column(
                        Modifier.weight(1f).clip(RoundedCornerShape(10.dp)).background(Lb.c.panel2).clickable { dashSlot = i }.padding(12.dp),
                    ) {
                        LabelText("Box ${i + 1}")
                        Text(DASH_CHANNELS[ch] ?: ch, color = Lb.c.fg, style = LbType.heading(20.sp), maxLines = 1)
                        Spacer(Modifier.height(4.dp))
                        Text(dashSample(ch, p.units), color = Lb.c.accent, style = LbType.timing(24.sp), maxLines = 1)
                    }
                }
            }

            SectionLabel("Video")
            ChoiceRow("Resolution", listOf("1080p" to false, "4K" to true), p.video4k) { set { p.video4k = it } }
            ChoiceRow("Frame rate", listOf("30" to 30, "60" to 60), p.videoFps) { set { p.videoFps = it } }
            ToggleRow("Stabilization", p.stabilization, { v -> set { p.stabilization = v } })
            ToggleRow("Audio", p.audio, { v -> set { p.audio = v } })
            ToggleRow("Split files at 4 GB", p.splitAt4Gb, { v -> set { p.splitAt4Gb = v } }, "Keeps files under FAT32's limit for card readers and old tools.")

            SectionLabel("Alerts")
            Text("Coming in a later update: these are saved now and take effect when alerts ship.", color = Lb.c.slow, style = LbType.bodySmall, modifier = Modifier.padding(horizontal = 20.dp))
            ToggleRow("Tone on lap complete", p.toneLap, { v -> set { p.toneLap = v } })
            ToggleRow("Tone on new best", p.toneBest, { v -> set { p.toneBest = v } })
            ToggleRow("Spoken lap time", p.speakLap, { v -> set { p.speakLap = v } })
            ToggleRow("Spoken sector deltas", p.speakSectors, { v -> set { p.speakSectors = v } })

            SectionLabel("Storage")
            val free = repo.freeBytes()
            Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(Fmt.bytes(used), color = Lb.c.fg, style = LbType.timing(28.sp))
                    Text("  used by sessions · ${Fmt.bytes(free)} free", color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(bottom = 4.dp))
                }
                Spacer(Modifier.height(8.dp))
                ProgressLine(used.toFloat() / (used + free).coerceAtLeast(1))
            }
            ChoiceRow("Delete uploaded sessions older than", listOf("Never" to 0, "7 days" to 7, "30 days" to 30), p.cleanupDays) { set { p.cleanupDays = it } }

            SectionLabel("Import")
            SettingRow("Import from TrackAddict", sub = "Old recordings, through Shizuku or the share menu", onClick = onImport)
            ToggleRow("Auto-upload TrackAddict recordings", p.autoSync, { v -> set { p.autoSync = v } }, "Every 30 minutes through Shizuku.")

            SectionLabel("About")
            SettingRow("Version", sub = "Lapboard ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
            var license by remember { mutableStateOf<String?>(null) }
            SettingRow("Fira Sans Condensed", sub = "SIL Open Font License 1.1", onClick = { license = "licenses/FiraSans-OFL.txt" })
            SettingRow("IBM Plex Sans", sub = "SIL Open Font License 1.1", onClick = { license = "licenses/IBMPlexSans-OFL.txt" })
            SettingRow("Map tiles", sub = "Esri World Imagery and World Street Map")
            SettingRow("Source code", sub = "github.com/0xnullsect0r/lapboard", onClick = {
                ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/0xnullsect0r/lapboard")))
            })
            license?.let { path ->
                val text = remember(path) { runCatching { ctx.assets.open(path).bufferedReader().readText() }.getOrDefault("License text missing.") }
                AlertDialog(
                    onDismissRequest = { license = null }, containerColor = Lb.c.panel, shape = RoundedCornerShape(14.dp),
                    title = { Text("LICENSE", style = LbType.heading(22.sp), color = Lb.c.fg) },
                    text = { Text(text, style = LbType.mono.copy(fontSize = 11.sp), color = Lb.c.muted, modifier = Modifier.verticalScroll(rememberScrollState())) },
                    confirmButton = { Text("CLOSE", color = Lb.c.accent, style = LbType.labelBold, modifier = Modifier.clickable { license = null }.padding(14.dp)) },
                )
            }
        }
    }

    dashSlot?.let { slot ->
        AlertDialog(
            onDismissRequest = { dashSlot = null }, containerColor = Lb.c.panel, shape = RoundedCornerShape(14.dp),
            title = { Text("BOX ${slot + 1}", style = LbType.heading(22.sp), color = Lb.c.fg) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    DASH_CHANNELS.forEach { (k, label) ->
                        val on = p.dashboard[slot] == k
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable {
                                p.dashboard = p.dashboard.toMutableList().also { it[slot] = k }
                                dashSlot = null
                            },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(Modifier.width(5.dp).height(20.dp).background(if (on) Lb.c.accent else Lb.c.line, SlantShape(10f, 1.dp)))
                            Spacer(Modifier.width(12.dp))
                            Text(label, color = if (on) Lb.c.accent else Lb.c.fg, style = LbType.bodyStrong)
                        }
                    }
                }
            },
            confirmButton = {},
        )
    }
}

private fun dashSample(ch: String, units: Units): String = when (ch) {
    "SPEED" -> if (units == Units.MPH) "62 mph" else "100 km/h"
    "LAP_TIME" -> "1:23.4"
    "LAST_LAP", "BEST_LAP" -> "2:14.937"
    "PREDICTED" -> "2:13.9"
    "SECTOR" -> "S3 26.3"
    "GFORCE" -> "0.82 g"
    "HEADING" -> "274°"
    "ALTITUDE" -> if (units == Units.MPH) "312 ft" else "95 m"
    "ACCURACY" -> "±4 m"
    "CLOCK" -> "14:05"
    "DISTANCE" -> if (units == Units.MPH) "12.4 mi" else "20.0 km"
    else -> "—"
}

@Composable
private fun <T> ChoiceRow(title: String, options: List<Pair<String, T>>, value: T, onPick: (T) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Text(title, color = Lb.c.fg, style = LbType.bodyStrong)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            options.forEach { (label, v) -> Pill(label, v == value, { onPick(v) }) }
        }
    }
}

