package dev.nullsect0r.lapboard

import android.Manifest
import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.IntentCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.asFlow
import androidx.lifecycle.viewModelScope
import androidx.work.WorkInfo
import androidx.work.WorkManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import rikka.shizuku.Shizuku

// Fleetboard / Lapboard instrument palette
private val Bg = Color(0xFF0B0C0E)
private val Panel = Color(0xFF111214)
private val Fg = Color(0xFFE8E6DF)
private val Muted = Color(0xFF8B877C)
private val Dim = Color(0xFF5C5950)
private val Line = Color(0xFF24231F)
private val LineStrong = Color(0xFF3A3832)
private val Accent = Color(0xFFFFB000)
private val Crit = Color(0xFFC8503A)
private val Ok = Color(0xFF33D67A)
private val Pb = Color(0xFFB56CFF)
private val Mono = FontFamily.Monospace

data class UiState(
    val paired: Boolean = false,
    val server: String = "",
    val device: String = "",
    val shizuku: ShizukuBridge.State = ShizukuBridge.State.NOT_RUNNING,
    val recordings: List<Recording> = emptyList(),
    val shared: List<Recording> = emptyList(),
    val serverSessions: Map<String, ServerSession> = emptyMap(),
    val uploads: Map<String, WorkInfo> = emptyMap(),
    val loading: Boolean = false,
    val error: String? = null,
    val pairError: String? = null,
)

class MainViewModel(app: Application) : AndroidViewModel(app) {
    private val prefs = Prefs(app)
    val state = MutableStateFlow(UiState(paired = prefs.paired, server = prefs.server, device = prefs.deviceName))
    val settings = MutableStateFlow(prefs)

    init {
        viewModelScope.launch {
            WorkManager.getInstance(app).getWorkInfosByTagLiveData(UploadWorker.TAG).asFlow().collect { infos ->
                val byId = infos.groupBy { w -> w.tags.firstOrNull { it.startsWith("id:") }?.removePrefix("id:") ?: "" }
                    .mapValues { (_, list) -> list.maxBy { if (it.state.isFinished) 0 else 1 } }
                state.value = state.value.copy(uploads = byId)
                if (infos.any { it.state == WorkInfo.State.SUCCEEDED }) refreshServer()
            }
        }
        refresh()
    }

    fun refresh() = viewModelScope.launch {
        val sh = ShizukuBridge.state()
        state.value = state.value.copy(shizuku = sh, loading = true, error = null)
        val recs = if (sh == ShizukuBridge.State.READY) {
            runCatching { withContext(Dispatchers.IO) { Recordings.fromTrackAddict() } }
                .onFailure { state.value = state.value.copy(error = "Couldn't read TrackAddict's folder: ${it.message}") }
                .getOrDefault(emptyList())
        } else emptyList()
        state.value = state.value.copy(recordings = recs, loading = false)
        refreshServer()
    }

    private fun refreshServer() = viewModelScope.launch {
        if (!prefs.paired) return@launch
        runCatching { withContext(Dispatchers.IO) { Api(prefs.server, prefs.token).sessions() } }
            .onSuccess { state.value = state.value.copy(serverSessions = it) }
            .onFailure {
                if (it is ApiError && it.code == 401) {
                    prefs.unpair()
                    state.value = state.value.copy(paired = false, error = "This phone was unpaired on the server. Pair it again.")
                } else state.value = state.value.copy(error = "Server unreachable: ${it.message}")
            }
    }

    fun pair(server: String, code: String) = viewModelScope.launch {
        val url = server.trim().trimEnd('/').let { if (it.startsWith("http")) it else "https://$it" }
        state.value = state.value.copy(pairError = null, loading = true)
        runCatching { withContext(Dispatchers.IO) { Api(url).pair(code) } }
            .onSuccess { (token, device) ->
                prefs.server = url
                prefs.token = token
                prefs.deviceName = device
                state.value = state.value.copy(paired = true, server = url, device = device, loading = false)
                refresh()
            }
            .onFailure { state.value = state.value.copy(pairError = it.message ?: "Pairing failed.", loading = false) }
    }

    fun unpair() {
        prefs.unpair()
        state.value = state.value.copy(paired = false)
    }

    fun setShared(uris: List<Uri>) {
        state.value = state.value.copy(shared = Recordings.fromShared(getApplication(), uris))
    }

    fun upload(r: Recording) = UploadWorker.enqueue(getApplication(), r)

    fun uploadAllNew() {
        val st = state.value
        st.recordings.filter { it.csv != null && !AutoSyncWorker.isComplete(it, st.serverSessions[it.id], prefs.includeVideo) && st.uploads[it.id]?.state?.isFinished != false }
            .forEach { upload(it) }
    }

    fun cancel(r: Recording) = WorkManager.getInstance(getApplication()).cancelUniqueWork(UploadWorker.workName(r))

    fun updateSettings(block: Prefs.() -> Unit) {
        prefs.block()
        AutoSyncWorker.schedule(getApplication())
        settings.value = prefs
        state.value = state.value.copy()
    }
}

class MainActivity : ComponentActivity() {
    private val vm: MainViewModel by viewModels()
    private var pairLink by mutableStateOf<Pair<String, String>?>(null)
    private val notifPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}
    private val shizukuListener = Shizuku.OnRequestPermissionResultListener { _, _ -> vm.refresh() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 33) notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        Shizuku.addRequestPermissionResultListener(shizukuListener)
        handle(intent)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme(background = Bg, surface = Panel, primary = Accent, onPrimary = Bg, onSurface = Fg, onBackground = Fg)) {
                Box(Modifier.fillMaxSize().background(Bg).safeDrawingPadding()) {
                    App(vm, pairLink, ::openWeb)
                }
            }
        }
    }

    override fun onDestroy() {
        Shizuku.removeRequestPermissionResultListener(shizukuListener)
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    override fun onResume() {
        super.onResume()
        vm.refresh()
    }

    private fun handle(intent: Intent?) {
        when (intent?.action) {
            Intent.ACTION_VIEW -> intent.data?.takeIf { it.scheme == "lapboard" && it.host == "pair" }?.let {
                pairLink = (it.getQueryParameter("server") ?: "") to (it.getQueryParameter("code") ?: "")
            }
            Intent.ACTION_SEND -> IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let { vm.setShared(listOf(it)) }
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let { vm.setShared(it) }
        }
    }

    private fun openWeb(path: String) {
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Prefs(this).server + path)))
    }
}

/* ------------------------------------------------------------------ UI */

@Composable
private fun Label(text: String, color: Color = Muted) =
    Text(text.uppercase(), color = color, fontSize = 10.sp, letterSpacing = 2.sp, fontFamily = Mono)

@Composable
private fun Btn(text: String, onClick: () -> Unit, color: Color = Accent, enabled: Boolean = true, modifier: Modifier = Modifier) =
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier,
        shape = androidx.compose.foundation.shape.RoundedCornerShape(0.dp),
        border = BorderStroke(1.dp, if (enabled) color else LineStrong),
        colors = ButtonDefaults.outlinedButtonColors(contentColor = color),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
    ) { Text(text.uppercase(), fontSize = 11.sp, letterSpacing = 2.sp, fontFamily = Mono) }

@Composable
private fun Section(title: String, right: String? = null, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().border(1.dp, Line).background(Panel)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Label(title)
            Spacer(Modifier.weight(1f))
            right?.let { Text(it, color = Muted, fontSize = 11.sp, fontFamily = Mono) }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
        Column(Modifier.padding(14.dp)) { content() }
    }
}

@Composable
fun App(vm: MainViewModel, pairLink: Pair<String, String>?, openWeb: (String) -> Unit) {
    val st by vm.state.collectAsState()
    var showSettings by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("LAPBOARD", color = Fg, fontFamily = Mono, fontWeight = FontWeight.Bold, letterSpacing = 5.sp, fontSize = 14.sp)
            Spacer(Modifier.weight(1f))
            if (st.paired) {
                Text(if (showSettings) "DONE" else "SETTINGS", color = Muted, fontSize = 11.sp, letterSpacing = 2.sp, fontFamily = Mono,
                    modifier = Modifier.clickable { showSettings = !showSettings }.padding(6.dp))
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
        when {
            !st.paired || pairLink != null && pairLink.second.isNotEmpty() && !st.paired -> PairScreen(vm, st, pairLink)
            showSettings -> SettingsScreen(vm, st)
            else -> HomeScreen(vm, st, openWeb)
        }
    }
}

@Composable
private fun PairScreen(vm: MainViewModel, st: UiState, link: Pair<String, String>?) {
    var server by remember(link) { mutableStateOf(link?.first?.takeIf { it.isNotEmpty() } ?: st.server.ifEmpty { "https://" }) }
    var code by remember(link) { mutableStateOf(link?.second ?: "") }
    LaunchedEffect(link) { if (link != null && link.first.isNotEmpty() && link.second.isNotEmpty() && !st.paired) vm.pair(link.first, link.second) }
    val fieldColors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Accent, unfocusedBorderColor = LineStrong, focusedTextColor = Fg, unfocusedTextColor = Fg, cursorColor = Accent)
    Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("Pair this phone", color = Accent, fontSize = 32.sp, fontWeight = FontWeight.Medium)
        Text("On the website, open Settings → Devices and tap Pair a phone. Enter the address and the 8-character code here, or open the website on this phone and tap the button under the code.",
            color = Muted, fontSize = 12.sp, lineHeight = 18.sp, fontFamily = Mono)
        Label("Server")
        OutlinedTextField(server, { server = it }, singleLine = true, colors = fieldColors, modifier = Modifier.fillMaxWidth(),
            textStyle = TextStyle(fontFamily = Mono, fontSize = 14.sp), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
        Label("Pairing code")
        OutlinedTextField(code, { code = it.uppercase() }, singleLine = true, colors = fieldColors, modifier = Modifier.fillMaxWidth(),
            textStyle = TextStyle(fontFamily = Mono, fontSize = 22.sp, letterSpacing = 6.sp), keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters))
        if (server.startsWith("http://")) Text("Plain http sends your token unencrypted. Use it only on your own network.", color = Crit, fontSize = 11.sp, fontFamily = Mono)
        st.pairError?.let { Text(it, color = Crit, fontSize = 12.sp, fontFamily = Mono) }
        Btn(if (st.loading) "Pairing…" else "Pair", { vm.pair(server, code) }, enabled = !st.loading && code.length >= 8 && server.length > 8)
    }
}

@Composable
private fun HomeScreen(vm: MainViewModel, st: UiState, openWeb: (String) -> Unit) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        item {
            Section("TrackAddict folder", right = when (st.shizuku) {
                ShizukuBridge.State.READY -> "via Shizuku"
                ShizukuBridge.State.NO_PERMISSION -> "needs permission"
                ShizukuBridge.State.NOT_RUNNING -> "Shizuku not running"
            }) {
                when (st.shizuku) {
                    ShizukuBridge.State.READY -> Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("${st.recordings.size} recordings on this phone", color = Fg, fontSize = 12.sp, fontFamily = Mono, modifier = Modifier.weight(1f))
                        Btn("Upload new", vm::uploadAllNew)
                    }
                    ShizukuBridge.State.NO_PERMISSION -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Allow Lapboard to use Shizuku so it can read TrackAddict's recordings directly.", color = Muted, fontSize = 12.sp, fontFamily = Mono)
                        Btn("Allow", { ShizukuBridge.requestPermission() })
                    }
                    ShizukuBridge.State.NOT_RUNNING -> Text(
                        "Android keeps TrackAddict's folder private. Start Shizuku (Wireless debugging → Start in the Shizuku app) for one-tap uploads and auto-sync, or share a recording's files to Lapboard from TrackAddict.",
                        color = Muted, fontSize = 12.sp, lineHeight = 18.sp, fontFamily = Mono)
                }
                st.error?.let { Spacer(Modifier.height(8.dp)); Text(it, color = Crit, fontSize = 11.sp, fontFamily = Mono) }
            }
        }
        if (st.shared.isNotEmpty()) {
            item { Label("Shared to Lapboard") }
            items(st.shared, key = { "s:" + it.base }) { RecordingRow(it, st, vm, openWeb) }
        }
        if (st.recordings.isNotEmpty()) {
            item { Label("On this phone") }
            items(st.recordings, key = { it.base }) { RecordingRow(it, st, vm, openWeb) }
        }
        item {
            Text("${st.device} · ${st.server}", color = Dim, fontSize = 10.sp, fontFamily = Mono, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.clickable { openWeb("/") }.padding(vertical = 8.dp))
        }
    }
}

private fun fmtSize(n: Long): String = if (n > 1 shl 30) "%.1f GB".format(n / 1073741824.0) else "%.0f MB".format(n / 1048576.0)

private fun fmtLap(s: Double?): String {
    if (s == null) return "—"
    val m = (s / 60).toInt()
    return if (m > 0) "%d:%06.3f".format(m, s - m * 60) else "%.3f".format(s)
}

@Composable
private fun RecordingRow(r: Recording, st: UiState, vm: MainViewModel, openWeb: (String) -> Unit) {
    val server = st.serverSessions[r.id]
    val work = st.uploads[r.id]
    val running = work != null && !work.state.isFinished
    val sent = work?.progress?.getLong(UploadWorker.KEY_SENT, 0) ?: 0
    val total = work?.progress?.getLong(UploadWorker.KEY_TOTAL, 1)?.coerceAtLeast(1) ?: 1
    val done = AutoSyncWorker.isComplete(r, server, true) || (server != null && r.video == null && server.status != "uploading")
    val (status, color) = when {
        running && work!!.state == WorkInfo.State.ENQUEUED -> "WAITING FOR NETWORK" to Muted
        running -> "UPLOADING ${sent * 100 / total}%" to Accent
        work?.state == WorkInfo.State.FAILED -> "FAILED: ${work.outputData.getString("error") ?: ""}" to Crit
        server?.videoStatus == "ready" -> "VIDEO READY" to Ok
        server?.videoStatus == "rendering" || server?.videoStatus == "queued" -> "RENDERING ON SERVER" to Accent
        server?.status == "analyzing" -> "ANALYZING" to Accent
        done -> "ON SERVER" to Ok
        server != null -> "PARTLY UPLOADED" to Muted
        r.csv == null -> "NO .CSV (NOT USABLE)" to Dim
        else -> "NEW" to Fg
    }
    Column(Modifier.fillMaxWidth().border(1.dp, Line).background(Panel).padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(r.track.ifEmpty { r.base }, color = Fg, fontSize = 16.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("${r.startedAt} · ${fmtSize(r.totalSize)}${if (r.video == null) " · no video" else ""}", color = Muted, fontSize = 11.sp, fontFamily = Mono)
            }
            Text(fmtLap(server?.bestLap) .takeIf { server?.bestLap != null } ?: r.lap.replaceFirst('.', ':'),
                color = if (server?.bestLap != null) Pb else Fg, fontFamily = Mono, fontWeight = FontWeight.Bold, fontSize = 16.sp)
        }
        if (running && work!!.state == WorkInfo.State.RUNNING) {
            LinearProgressIndicator(progress = { sent.toFloat() / total }, color = Accent, trackColor = Line, modifier = Modifier.fillMaxWidth().height(3.dp))
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(6.dp).background(color))
            Spacer(Modifier.width(8.dp))
            Text(status, color = color, fontSize = 10.sp, letterSpacing = 2.sp, fontFamily = Mono, modifier = Modifier.weight(1f), maxLines = 2)
            when {
                running -> Btn("Cancel", { vm.cancel(r) }, color = Muted)
                server != null && done -> Btn("Open", { openWeb("/sessions/" + Api.enc(r.id)) })
                r.csv != null -> Btn(if (server != null) "Resume" else "Upload", { vm.upload(r) })
            }
        }
    }
}

@Composable
private fun SettingsScreen(vm: MainViewModel, st: UiState) {
    val p by vm.settings.collectAsState()
    var tick by remember { mutableStateOf(0) }
    @Composable
    fun Toggle(title: String, sub: String, value: Boolean, set: (Boolean) -> Unit) {
        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, color = Fg, fontSize = 14.sp)
                Text(sub, color = Muted, fontSize = 11.sp, fontFamily = Mono, lineHeight = 15.sp)
            }
            Switch(value, { set(it); tick++ }, colors = SwitchDefaults.colors(checkedThumbColor = Bg, checkedTrackColor = Accent))
        }
    }
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        key(tick) {
            Section("Sync") {
                Toggle("Auto-upload new drives", "Every 30 minutes, upload finished recordings from TrackAddict's folder. Needs Shizuku.", p.autoSync) { v -> vm.updateSettings { autoSync = v } }
                Toggle("Wi-Fi only", "Videos are about 2 GB per 15 minutes.", p.wifiOnly) { v -> vm.updateSettings { wifiOnly = v } }
                Toggle("Only while charging", "For auto-upload.", p.chargingOnly) { v -> vm.updateSettings { chargingOnly = v } }
                Toggle("Include video", "Off = telemetry only (laps and sectors, no overlay video).", p.includeVideo) { v -> vm.updateSettings { includeVideo = v } }
            }
        }
        Section("Server", right = st.device) {
            Text(st.server, color = Fg, fontSize = 12.sp, fontFamily = Mono)
            Spacer(Modifier.height(10.dp))
            Btn("Unpair", { vm.unpair() }, color = Crit)
        }
    }
}

@Composable
private fun key(k: Any, content: @Composable () -> Unit) = androidx.compose.runtime.key(k) { content() }
