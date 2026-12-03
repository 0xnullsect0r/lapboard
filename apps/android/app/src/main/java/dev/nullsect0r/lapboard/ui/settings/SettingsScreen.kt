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
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.ui.theme.ChoiceRow
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.DangerButton
import dev.nullsect0r.lapboard.ui.theme.DialogAction
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.Group
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.ProgressLine
import dev.nullsect0r.lapboard.ui.theme.ScreenHeader
import dev.nullsect0r.lapboard.ui.theme.SettingRow
import dev.nullsect0r.lapboard.ui.theme.StateChip
import dev.nullsect0r.lapboard.ui.theme.SurfaceShape
import dev.nullsect0r.lapboard.ui.theme.ThemeChoice
import dev.nullsect0r.lapboard.ui.theme.ToggleRow
import androidx.compose.foundation.border
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow

/** Recording-screen box channels (android.md §3). */
val DASH_CHANNELS = linkedMapOf(
    "SPEED" to "Speed", "LAP_TIME" to "Lap time", "LAST_LAP" to "Last lap", "BEST_LAP" to "Best lap",
    "PREDICTED" to "Predicted lap", "SECTOR" to "Sector time", "HEADING" to "Heading",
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
    var license by remember { mutableStateOf<String?>(null) }
    fun set(block: () -> Unit) {
        block()
        AutoSyncWorker.schedule(ctx)
        dev.nullsect0r.lapboard.CleanupWorker.schedule(ctx)
    }

    Column(Modifier.fillMaxSize()) {
        ScreenHeader("Settings", if (p.paired) "Paired as ${p.deviceName.ifBlank { "this phone" }}" else "Not paired")
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            Group("Website", if (p.paired) "Sessions upload here and tracks sync both ways." else "Recording works offline. Pair to upload sessions and sync tracks.", first = true) {
                if (p.paired) {
                    Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        StateChip("Paired", Tone.OK)
                        Spacer(Modifier.width(10.dp))
                        Text(p.deviceName.ifBlank { "this phone" }, color = Lb.c.muted, style = LbType.bodySmall)
                    }
                    Text(p.server, color = Lb.c.fg, style = LbType.mono, modifier = Modifier.padding(bottom = 12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        GhostButton("Open website", { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(p.server))) }, icon = LbIcons.External)
                        DangerButton("Unpair", { set { p.unpair() } }, armedText = "Tap again to unpair")
                    }
                } else {
                    Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        StateChip("Not paired", Tone.MUTED)
                    }
                    PrimaryButton("Pair this phone", onPair)
                }
            }

            Group("Uploads", "When finished sessions go to the website. Video is about 2 GB per 15 minutes.") {
                ToggleRow("Upload after recording", p.autoUpload, { v -> set { p.autoUpload = v } }, "Queues the session as soon as you stop.")
                Divider()
                ToggleRow("Wi-Fi only", p.wifiOnly, { v -> set { p.wifiOnly = v } }, "Upload now in a session ignores this.")
                Divider()
                ToggleRow("Only while charging", p.chargingOnly, { v -> set { p.chargingOnly = v } })
                Divider()
                ToggleRow("Include video", p.includeVideo, { v -> set { p.includeVideo = v } }, "Off: telemetry only, so laps and sectors but no overlay video.")
                Divider()
                ToggleRow("Delete video after the render", p.deleteAfterRender, { v -> set { p.deleteAfterRender = v } }, "Once the website's overlay video is ready. The CSV and laps stay.")
            }

            Group("Recording", "Defaults for the Record tab and the in-car screen.") {
                ChoiceRow("Units", listOf("mph" to Units.MPH, "km/h" to Units.KMH), p.units) { set { p.units = it } }
                Divider()
                ChoiceRow("Default mode", MODES.filter { it.third == null }.map { it.second to it.first.name }, p.defaultMode, fill = true) { set { p.defaultMode = it } }
                Divider()
                ToggleRow("Pick the nearest track", p.autoDetectTrack, { v -> set { p.autoDetectTrack = v } }, "Within 2 km of its start/finish when you start.")
                Divider()
                ToggleRow("Volume keys start and stop", p.volumeKeys, { v -> set { p.volumeKeys = v } }, "Volume up on the Record and recording screens.")
                Divider()
                ToggleRow("Keep the screen on", p.keepScreenOn, { v -> set { p.keepScreenOn = v } }, "While recording.")
                Divider()
                ToggleRow("Start automatically", p.autoStart, { v -> set { p.autoStart = v } }, "Circuit and point to point: arm on the Record tab and recording starts at 10 mph.")
                Divider()
                ToggleRow("Stop automatically", p.autoStop, { v -> set { p.autoStop = v } }, "Circuit: after 2 minutes stopped near the start/finish. Point to point: 30 seconds stopped after a run.")
                Divider()
                ChoiceRow("Theme", listOf("System" to ThemeChoice.SYSTEM, "Dark" to ThemeChoice.DARK, "Light" to ThemeChoice.LIGHT), p.theme) { set { p.theme = it } }
            }

            Group("Dashboard", "The three readouts on the left of the recording screen. Tap one to change it.") {
                Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    p.dashboard.forEachIndexed { i, ch ->
                        Column(
                            Modifier.weight(1f).heightIn(min = 48.dp).clip(ControlShape).background(Lb.c.panel).border(1.dp, Lb.c.lineStrong, ControlShape)
                                .clickable(onClickLabel = "Change readout ${i + 1}") { dashSlot = i }.padding(horizontal = 12.dp, vertical = 10.dp),
                        ) {
                            LabelText("Readout ${i + 1}")
                            Text(DASH_CHANNELS[ch] ?: ch, color = Lb.c.fg, style = LbType.bodyStrong, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Spacer(Modifier.height(2.dp))
                            Text(dashSample(ch, p.units), color = Lb.c.muted, style = LbType.timing(20.sp), maxLines = 1)
                        }
                    }
                }
            }

            Group("Video", "Recording defaults; the Record tab can change them per session.") {
                ChoiceRow("Resolution", listOf("1080p" to false, "4K" to true), p.video4k) { set { p.video4k = it } }
                Divider()
                ChoiceRow("Frame rate", listOf("30 fps" to 30, "60 fps" to 60), p.videoFps) { set { p.videoFps = it } }
                Divider()
                ToggleRow("Stabilization", p.stabilization, { v -> set { p.stabilization = v } })
                Divider()
                ToggleRow("Audio", p.audio, { v -> set { p.audio = v } })
                Divider()
                ToggleRow("Split files at 4 GB", p.splitAt4Gb, { v -> set { p.splitAt4Gb = v } }, "Keeps files under FAT32's limit for card readers and old tools.")
            }

            Group("Alerts", "Sounds and spoken times while you drive.") {
                ToggleRow("Tone on lap complete", p.toneLap, { v -> set { p.toneLap = v } }, "One short beep. Drag splits beep too.")
                Divider()
                ToggleRow("Tone on new best", p.toneBest, { v -> set { p.toneBest = v } }, "Two beeps instead of one.")
                Divider()
                ToggleRow("Spoken lap time", p.speakLap, { v -> set { p.speakLap = v } }, "\"Lap 3, 1 28 point 9\". Runs and drag splits too.")
                Divider()
                ToggleRow("Spoken sector deltas", p.speakSectors, { v -> set { p.speakSectors = v } }, "\"Sector 2, up 0 point 3\" against your best sector this session.")
            }

            Group("Storage", "Sessions on this phone. Uploaded ones can be cleared automatically.") {
                val free = repo.freeBytes()
                Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.Bottom) {
                    Text(Fmt.bytes(used), color = Lb.c.fg, style = LbType.timing(26.sp))
                    Text("  used by sessions · ${Fmt.bytes(free)} free", color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(bottom = 4.dp))
                }
                Spacer(Modifier.height(8.dp))
                ProgressLine(used.toFloat() / (used + free).coerceAtLeast(1))
                Spacer(Modifier.height(8.dp))
                ChoiceRow("Delete uploaded sessions older than", listOf("Never" to 0, "7 days" to 7, "30 days" to 30), p.cleanupDays) { set { p.cleanupDays = it } }
            }

            Group("Import", "Recordings made with TrackAddict.") {
                SettingRow("Import from TrackAddict", sub = "Old recordings, through Shizuku or the share menu", onClick = onImport)
                Divider()
                ToggleRow("Upload TrackAddict recordings", p.autoSync, { v -> set { p.autoSync = v } }, "Every 30 minutes through Shizuku.")
            }

            Group("About") {
                SettingRow("Version", sub = "Lapboard ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
                Divider()
                SettingRow("Fira Sans and Fira Sans Condensed", sub = "SIL Open Font License 1.1", onClick = { license = "licenses/FiraSans-OFL.txt" })
                Divider()
                SettingRow("Map tiles", sub = "Esri World Imagery and World Street Map")
                Divider()
                SettingRow("Source code", sub = "github.com/0xnullsect0r/lapboard", onClick = {
                    ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/0xnullsect0r/lapboard")))
                })
            }
        }
    }

    license?.let { path ->
        val text = remember(path) { runCatching { ctx.assets.open(path).bufferedReader().readText() }.getOrDefault("License text missing.") }
        AlertDialog(
            onDismissRequest = { license = null }, containerColor = Lb.c.panel, shape = SurfaceShape,
            title = { Text("Font licence", style = LbType.heading(20.sp), color = Lb.c.fg) },
            text = { Text(text, style = LbType.mono.copy(fontSize = 12.sp), color = Lb.c.muted, modifier = Modifier.verticalScroll(rememberScrollState())) },
            confirmButton = { DialogAction("Close", { license = null }) },
        )
    }

    dashSlot?.let { slot ->
        AlertDialog(
            onDismissRequest = { dashSlot = null }, containerColor = Lb.c.panel, shape = SurfaceShape,
            title = { Text("Readout ${slot + 1}", style = LbType.heading(20.sp), color = Lb.c.fg) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()).selectableGroup()) {
                    DASH_CHANNELS.forEach { (k, label) ->
                        val on = p.dashboard[slot] == k
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(on, role = Role.RadioButton) {
                                p.dashboard = p.dashboard.toMutableList().also { it[slot] = k }
                                dashSlot = null
                            },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(on, null, colors = RadioButtonDefaults.colors(selectedColor = Lb.c.accent, unselectedColor = Lb.c.lineStrong))
                            Spacer(Modifier.width(12.dp))
                            Text(label, color = Lb.c.fg, style = if (on) LbType.bodyStrong else LbType.body, modifier = Modifier.weight(1f))
                            Text(dashSample(k, p.units), color = Lb.c.muted, style = LbType.timing(16.sp))
                        }
                    }
                }
            },
            confirmButton = { DialogAction("Cancel", { dashSlot = null }, color = Lb.c.muted) },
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
