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
import dev.nullsect0r.lapboard.ui.record.RecLayoutEditor
import dev.nullsect0r.lapboard.ui.theme.ToggleRow
import androidx.compose.foundation.border
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow

@Composable
fun SettingsScreen(onPair: () -> Unit, onImport: () -> Unit, onDemo: () -> Unit = {}, onRegions: () -> Unit = {}) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val p = repo.prefs
    val tick by remember { p.changes() }.collectAsState(0)
    val used by produceState(0L, tick) { value = repo.usedBytes() }
    var license by remember { mutableStateOf<String?>(null) }
    var serverOpen by remember { mutableStateOf(false) }
    fun <T> set(block: () -> T): T {
        val r = block()
        AutoSyncWorker.schedule(ctx)
        dev.nullsect0r.lapboard.CleanupWorker.schedule(ctx)
        return r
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

            Group("Account", "Your Lapboard account lives on the website: email, password, two-factor, download your data.") {
                SettingRow("Manage account", sub = "Opens your account page", onClick = {
                    dev.nullsect0r.lapboard.StoreLinks.open(ctx, dev.nullsect0r.lapboard.StoreLinks.account(p.server))
                })
                Divider()
                SettingRow(
                    "Delete account",
                    sub = "Deletes your account and everything uploaded to it. Opens the website, where you confirm with your password.",
                    onClick = { dev.nullsect0r.lapboard.StoreLinks.open(ctx, dev.nullsect0r.lapboard.StoreLinks.deleteAccount(p.server)) },
                )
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
                Divider()
                // Livestream: the same prefs as the Record tab's switches (docs/spec/live.md)
                ToggleRow("Livestream", p.liveTelemetry, { v -> set { p.liveTelemetry = v } },
                    if (p.paired) "Follow the drive on the website's Live page while you record: map and timing (about 1 KB/s), plus camera and mic below."
                    else "Pair first. Follows the drive on the website's Live page.", enabled = p.paired)
                if (p.liveTelemetry && p.paired) {
                    Divider()
                    ToggleRow("Live video", p.liveVideo, { v -> set { p.liveVideo = v } }, "The camera on the Live page. Auto starts at 1080p60 and steps down when the connection can't keep up.")
                    if (p.liveVideo) {
                        Divider()
                        ChoiceRow("Live video quality", dev.nullsect0r.lapboard.ui.setup.LiveSetup.CHOICES, p.liveQuality, fill = true) { set { p.liveQuality = it } }
                    }
                    Divider()
                    ToggleRow("Live mic", p.liveMic, { v -> set { p.liveMic = v } })
                    dev.nullsect0r.lapboard.ui.setup.LiveSetup(true, p.liveVideo, p.liveQuality, p.liveMic).note(true, p.videoOn, p.videoFps)?.let {
                        Text(it, color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(bottom = 10.dp))
                    }
                }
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
            }

            Group("Recording screen", "The in-car screen: one or two panes (Nav, Overview, Cluster, Camera, Gauges), the top bar, side readouts and each view's options. A long-press on the screen while recording opens the same settings.") {
                var lay by remember(tick) { mutableStateOf(p.recLayout) }
                RecLayoutEditor(lay, { l -> lay = l; p.recLayout = l })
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
                Divider()
                ToggleRow("Speak turns", p.speakTurns, { v -> set { p.speakTurns = v } }, "\"Sharp left, 400\" before each corner of the track's planned route. Waits behind lap and sector calls.")
                if (p.speakTurns) {
                    Divider()
                    ChoiceRow("Call turns", listOf("3 s" to 3, "5 s" to 5, "7 s" to 7, "10 s" to 10), p.callLeadS,
                        sub = "How long before a corner, at your speed (never under 60 m).") { set { p.callLeadS = it } }
                    Divider()
                    ChoiceRow("Call corners up to grade", (1..6).map { "$it" to it }, p.callMaxGrade,
                        sub = "1 hairpin, 2 sharp, 3 tight, 4 medium, 5 easy, 6 slight. Gentler bends show on screen but aren't said; turns onto another road always are.") { set { p.callMaxGrade = it } }
                }
            }

            Group("Navigation", "Navigate mode and the street map. Every server is open source and can be self-hosted; leave a field empty for the default.") {
                ToggleRow("Spoken directions", p.navVoice, { v -> set { p.navVoice = v } }, "\"In 300 metres, turn left onto Main Street\". Music dips; the recording's audio is never paused.")
                Divider()
                // Blindspot's engine: offline regions, route options, camera alerts (PLAN-ANDROID-AUTO.md part 1)
                val regions by dev.nullsect0r.lapboard.nav.NavEngine.packs.installed.collectAsState()
                SettingRow(
                    "Offline regions",
                    sub = if (regions.isEmpty()) "None. Download a state to route on the phone, offline, around cameras."
                    else regions.joinToString(", ") { it.name },
                    onClick = onRegions,
                )
                Divider()
                ChoiceRow(
                    "Route", listOf("Fastest" to "fastest", "Fewest cameras" to "fewest", "Balanced" to "balanced"), p.navRouteOption,
                    sub = "Chosen first on routes planned offline; the preview shows all three with their cameras.", fill = true,
                ) { set { p.navRouteOption = it } }
                Divider()
                ToggleRow("Camera alerts", p.navCameraAlerts, { v -> set { p.navCameraAlerts = v } }, "\"Camera 400 m\" on the trip pane, and spoken with spoken directions on. From the offline regions' camera data.")
                Divider()
                ToggleRow("Online routing and search", p.navOnlineFallback, { v -> set { p.navOnlineFallback = v } }, "Where no offline region covers the trip (outside the US, or before a download), use the servers below. No camera avoidance there.")
                Divider()
                ToggleRow("Download regions on Wi-Fi only", p.packWifiOnly, { v -> set { p.packWifiOnly = v } })
                Divider()
                var tiles by remember { mutableStateOf(p.mapTiles) }
                var glyphs by remember { mutableStateOf(p.mapGlyphs) }
                var routing by remember { mutableStateOf(p.routingServer) }
                var search by remember { mutableStateOf(p.searchServer) }
                var packServer by remember { mutableStateOf(p.packServer) }
                Column(Modifier.padding(vertical = 8.dp)) {
                    dev.nullsect0r.lapboard.ui.theme.LbTextField("Map tiles", tiles, { tiles = it; p.mapTiles = it },
                        placeholder = dev.nullsect0r.lapboard.nav.NavServers.TILES,
                        hint = "Vector tiles in the OpenMapTiles schema: a TileJSON URL, or pmtiles://https://… or pmtiles://file://… for a PMTiles archive (offline).")
                    Spacer(Modifier.height(10.dp))
                    dev.nullsect0r.lapboard.ui.theme.LbTextField("Map fonts", glyphs, { glyphs = it; p.mapGlyphs = it },
                        placeholder = dev.nullsect0r.lapboard.nav.NavServers.GLYPHS, hint = "Label glyphs, with {fontstack} and {range}.")
                    Spacer(Modifier.height(10.dp))
                    dev.nullsect0r.lapboard.ui.theme.LbTextField("Routing server", routing, { routing = it; p.routingServer = it },
                        placeholder = dev.nullsect0r.lapboard.nav.NavServers.ROUTING, hint = "OSRM (route/v1/driving).")
                    Spacer(Modifier.height(10.dp))
                    dev.nullsect0r.lapboard.ui.theme.LbTextField("Search server", search, { search = it; p.searchServer = it },
                        placeholder = dev.nullsect0r.lapboard.nav.NavServers.SEARCH, hint = "Nominatim.")
                    Spacer(Modifier.height(10.dp))
                    dev.nullsect0r.lapboard.ui.theme.LbTextField("Region pack server", packServer, { packServer = it; p.packServer = it },
                        placeholder = dev.nullsect0r.lapboard.nav.NavEngine.PACK_SERVER, hint = "Blindspot's signed region packs (self-hostable).")
                }
                Text(
                    "Privacy: what you search, and the start and end of a route, go to these servers to find places and routes. Lapboard sends no account or device details with them. The trip (start, destination, route, distance, time) is saved only on this phone with the session; it is never uploaded. Map data © OpenStreetMap contributors, tiles © OpenMapTiles.",
                    color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(vertical = 8.dp),
                )
            }

            Group("Android Auto", "Lapboard on the car's screen while the phone records: your laps and sectors on the track map, and Navigate's directions. The car only shows; recordings start and stop on the phone, and the phone's screen stays as it is.") {
                ToggleRow("Use Android Auto", p.aaEnabled, { v -> set { p.aaEnabled = v } }, "Off: the car shows only how to turn this on.")
                if (p.aaEnabled) {
                    Divider()
                    ToggleRow("Directions on the car", p.aaNavigate, { v -> set { p.aaNavigate = v } }, "Navigate's turn-by-turn on the car screen and its own displays. Spoken directions play through the car either way.")
                    Divider()
                    ChoiceRow("Track map", listOf("Whole track" to false, "Follow the car" to true), p.aaTrackFollow, fill = true) { set { p.aaTrackFollow = it } }
                    Divider()
                    ToggleRow("Sector colours", p.aaSectorColours, { v -> set { p.aaSectorColours = v } }, "Purple, green or yellow on the track map as you finish each sector.")
                    Divider()
                    ToggleRow("Corner numbers", p.aaCornerNumbers, { v -> set { p.aaCornerNumbers = v } })
                    Divider()
                    ToggleRow("Delta", p.aaDelta, { v -> set { p.aaDelta = v } })
                    Divider()
                    ToggleRow("Last lap", p.aaLast, { v -> set { p.aaLast = v } })
                    Divider()
                    ToggleRow("Best lap", p.aaBest, { v -> set { p.aaBest = v } })
                    Divider()
                    ToggleRow("Sector times", p.aaSectors, { v -> set { p.aaSectors = v } })
                }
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
                ToggleRow("Upload TrackAddict recordings", p.autoSync, { v -> set { p.autoSync = v } }, "Optional, needs the Shizuku app: every 30 minutes, reads TrackAddict's folder (read-only) and uploads new recordings.")
            }

            Group("About") {
                val taps = remember { dev.nullsect0r.lapboard.core.VersionTaps() }
                SettingRow("Version", sub = "Lapboard ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})", onClick = {
                    if (p.advancedUnlocked) return@SettingRow
                    val left = taps.tap(android.os.SystemClock.elapsedRealtime())
                    if (left == 0) {
                        p.advancedUnlocked = true
                        android.widget.Toast.makeText(ctx, "Server address (advanced) is now in About.", android.widget.Toast.LENGTH_SHORT).show()
                    } else if (left <= 3) {
                        android.widget.Toast.makeText(ctx, "$left more tap${if (left == 1) "" else "s"}", android.widget.Toast.LENGTH_SHORT).show()
                    }
                }, trailing = {})
                Divider()
                if (p.showAdvancedServer) {
                    SettingRow(
                        "Server address (advanced)",
                        sub = if (p.customServer) "${p.server} (custom). For self-hosting and testing." else "${p.server} (default). Change it only to use your own Lapboard server.",
                        onClick = { serverOpen = true },
                    )
                    Divider()
                }
                SettingRow(
                    "Demo drive (simulated)",
                    sub = "The recording screen with a simulated car on a made-up circuit: live timing, nav and cluster. Nothing is recorded or uploaded. Hold Stop to end it.",
                    onClick = onDemo,
                )
                Divider()
                SettingRow(
                    "Check for updates",
                    sub = dev.nullsect0r.lapboard.ui.storeUpdateStatus(),
                    onClick = { dev.nullsect0r.lapboard.ui.checkForUpdates(ctx) },
                )
                Divider()
                SettingRow("Privacy policy", sub = "What Lapboard stores and why", onClick = {
                    dev.nullsect0r.lapboard.StoreLinks.open(ctx, dev.nullsect0r.lapboard.StoreLinks.privacy(p.server))
                })
                Divider()
                SettingRow("Terms", onClick = {
                    dev.nullsect0r.lapboard.StoreLinks.open(ctx, dev.nullsect0r.lapboard.StoreLinks.terms(p.server))
                })
                Divider()
                SettingRow("IBM Plex Mono and IBM Plex Sans", sub = "SIL Open Font License 1.1", onClick = { license = "licenses/IBMPlex-OFL.txt" })
                SettingRow("Fira Sans and Fira Sans Condensed", sub = "SIL Open Font License 1.1", onClick = { license = "licenses/FiraSans-OFL.txt" })
                SettingRow("MapLibre Native, OpenStreetMap, OpenMapTiles", sub = "BSD 2-Clause; map data ODbL", onClick = { license = "licenses/MapLibre-BSD2.txt" })
                // Blindspot's engine (third_party/blindspot) and what it brings.
                SettingRow("Blindspot engine", sub = "AGPL-3.0 · on-device routing, region packs and camera alerts · github.com/0xnullsect0r/blindspot")
                SettingRow("Valhalla, valhalla-mobile", sub = "MIT · routing engine")
                SettingRow("Region packs", sub = "Roads, places and search © OpenStreetMap contributors (ODbL 1.0); Protomaps basemap; camera locations from DeFlock / OpenStreetMap and Ghost Kit (ODbL 1.0)")
                SettingRow("SQLCipher", sub = "BSD 3-Clause (Zetetic) · offline search")
                SettingRow("Bouncy Castle", sub = "MIT · region pack signatures")
                SettingRow("Android for Cars App Library, kotlinx.serialization, OkHttp", sub = "Apache 2.0")
                Divider()
                SettingRow("Map tiles", sub = "Esri World Imagery and World Street Map")
                Divider()
                SettingRow("Source code", sub = "github.com/0xnullsect0r/lapboard", onClick = {
                    ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/0xnullsect0r/lapboard")))
                })
            }
        }
    }

    if (serverOpen) {
        var input by remember { mutableStateOf(if (p.customServer) p.server else "") }
        var err by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { serverOpen = false }, containerColor = Lb.c.panel, shape = SurfaceShape,
            title = { Text("Server address", style = LbType.heading(20.sp), color = Lb.c.fg) },
            text = {
                Column {
                    Text(
                        "Leave empty for ${BuildConfig.DEFAULT_SERVER}. A different server unpairs this phone; pair again with a code from that server.",
                        color = Lb.c.muted, style = LbType.bodySmall,
                    )
                    Spacer(Modifier.height(12.dp))
                    dev.nullsect0r.lapboard.ui.theme.LbTextField(
                        "Address", input, { input = it.trim(); err = null }, error = err,
                        hint = if (input.startsWith("http://")) "Plain http sends your token unencrypted. Use it only on your own network." else null,
                        placeholder = "lapboard.example.com",
                        keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Uri),
                        textStyle = LbType.mono,
                    )
                }
            },
            confirmButton = {
                DialogAction("Save", {
                    err = dev.nullsect0r.lapboard.core.ServerAddress.validate(input)
                    if (err == null) {
                        val unpaired = set { p.setCustomServer(input) }
                        if (unpaired) repo.serverList.value = emptyList() // the old server's sessions
                        serverOpen = false
                        if (unpaired) android.widget.Toast.makeText(ctx, "Server changed. Pair this phone again.", android.widget.Toast.LENGTH_LONG).show()
                    }
                })
            },
            dismissButton = { DialogAction("Cancel", { serverOpen = false }, color = Lb.c.muted) },
        )
    }

    license?.let { path ->
        val text = remember(path) { runCatching { ctx.assets.open(path).bufferedReader().readText() }.getOrDefault("License text missing.") }
        AlertDialog(
            onDismissRequest = { license = null }, containerColor = Lb.c.panel, shape = SurfaceShape,
            title = { Text("Licence", style = LbType.heading(20.sp), color = Lb.c.fg) },
            text = { Text(text, style = LbType.mono.copy(fontSize = 12.sp), color = Lb.c.muted, modifier = Modifier.verticalScroll(rememberScrollState())) },
            confirmButton = { DialogAction("Close", { license = null }) },
        )
    }
}

