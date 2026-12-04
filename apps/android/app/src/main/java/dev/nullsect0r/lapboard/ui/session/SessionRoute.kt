package dev.nullsect0r.lapboard.ui.session

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.ReplayLine
import dev.nullsect0r.lapboard.data.SessionData
import dev.nullsect0r.lapboard.data.SessionMerge
import dev.nullsect0r.lapboard.data.SessionView
import dev.nullsect0r.lapboard.data.Source
import dev.nullsect0r.lapboard.ui.common.ReplayState
import dev.nullsect0r.lapboard.ui.review.ReviewScreen
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.PageHeader
import dev.nullsect0r.lapboard.ui.theme.gutter
import kotlinx.coroutines.launch

/**
 * Opening a session from the list: the website's views when the server has it (from the bundle,
 * or the phone's cached copy offline), else the phone's own analysis (ReviewScreen).
 */
@Composable
fun SessionRoute(id: String, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val scope = rememberCoroutineScope()
    val local by repo.session(id).collectAsState(null)
    val serverList by repo.serverList.collectAsState()
    val jobs by repo.uploadJobs().collectAsState(emptyMap())
    var view by remember(id) { mutableStateOf<SessionView?>(null) }
    var fetching by remember(id) { mutableStateOf(true) }
    var error by remember(id) { mutableStateOf<String?>(null) }
    var phoneCopy by rememberSaveable(id) { mutableStateOf(false) }
    val state = remember(id) { ReplayState(0.0) }
    val inList = serverList.any { it.id == id }

    val load: suspend () -> Unit = {
        fetching = true
        repo.fetchView(id).onSuccess { view = it; error = null }.onFailure { error = it.message ?: "no connection" }
        fetching = false
    }
    LaunchedEffect(id) {
        repo.loadCachedList()
        view = repo.cachedView(id)
        if (repo.prefs.paired) load() else fetching = false
    }
    // start the replay at the first lap the speed map shows
    LaunchedEffect(view) {
        val v = view ?: return@LaunchedEffect
        if (state.t == 0.0) {
            val sm = v.speedMap
            state.t = sm?.lines?.firstOrNull { it.key == sm.initial }?.startT ?: v.map.trace?.t?.firstOrNull() ?: 0.0
        }
    }

    val v = view
    val l = local
    when {
        phoneCopy && l != null -> ReviewScreen(id, onBack = { phoneCopy = false }, replay = state)
        v != null -> {
            val source = SessionMerge.merge(listOfNotNull(l), serverList.filter { it.id == id }, jobs).firstOrNull()?.source ?: Source.SERVER
            ServerSessionScreen(
                v, l, source,
                cached = if (error != null && !fetching) "Offline: showing the copy saved on this phone (${error})." else null,
                state = state, onBack = onBack,
                onRefresh = { scope.launch { load(); repo.refreshServer() } },
                onPhoneCopy = if (l != null) ({ phoneCopy = true }) else null,
            )
        }
        fetching && (inList || l == null) -> Column(Modifier.fillMaxSize()) {
            PageHeader(title = "Session", onBack = onBack)
            Text("Loading the session from the server…", color = Lb.c.muted, style = LbType.body, modifier = Modifier.padding(gutter()))
        }
        l != null -> ReviewScreen(id, onBack, replay = state)
        else -> Column(Modifier.fillMaxSize()) {
            PageHeader(title = "Session", onBack = onBack)
            EmptyState(
                "Couldn't load this session from the server${error?.let { ": $it" } ?: ""}. Open it once while online and it's kept on the phone.",
                Modifier.padding(gutter()), action = "Try again", onAction = { scope.launch { load() } },
            )
        }
    }
}

/** The phone's own analysis as replay lines: each timed lap, or the whole recording without laps. */
fun localMapModel(data: SessionData): MapModel? {
    val t = data.t
    if (t.size < 2) return null
    fun line(key: String, num: Int, label: String, time: Double?, from: Double, to: Double): ReplayLine? {
        val idx = t.indices.filter { t[it] in from..to }
        if (idx.size < 2) return null
        val d = DoubleArray(idx.size)
        for (k in 1 until idx.size) {
            val a = data.fixes[idx[k - 1]]
            val b = data.fixes[idx[k]]
            d[k] = d[k - 1] + dev.nullsect0r.lapboard.data.Geo.distanceM(a.lat, a.lon, b.lat, b.lon)
        }
        val alt = if (idx.all { data.fixes[it].altM != null }) DoubleArray(idx.size) { data.fixes[idx[it]].altM!! } else null
        return ReplayLine(
            key, num, label, time, from, DoubleArray(idx.size) { t[idx[it]] - from }, d,
            DoubleArray(idx.size) { data.fixes[idx[it]].lat }, DoubleArray(idx.size) { data.fixes[idx[it]].lon },
            DoubleArray(idx.size) { data.fixes[idx[it]].speedMps }, altM = alt,
        )
    }
    val noun = if (data.mode == dev.nullsect0r.lapboard.recorder.RecordMode.SEGMENT) "Run" else "Lap"
    val laps = data.laps.filter { it.num >= 1 && it.timeS != null && it.endS != null }.mapNotNull { line(it.num.toString(), it.num, "$noun ${it.num}", it.timeS, it.startS, it.endS!!) }
    if (laps.isNotEmpty()) {
        val best = laps.minBy { it.time ?: 1e9 }
        return MapModel(laps, best.key, best.key)
    }
    val all = line("all", 0, "Session", null, t.first(), t.last()) ?: return null
    return MapModel(listOf(all), all.key, all.key)
}

