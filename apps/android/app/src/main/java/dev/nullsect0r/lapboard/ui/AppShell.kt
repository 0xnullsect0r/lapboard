package dev.nullsect0r.lapboard.ui

import android.app.Activity
import android.content.Context
import android.content.pm.ActivityInfo
import android.view.WindowManager
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.text.font.FontWeight
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.Logo
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.recorder.RecorderController
import dev.nullsect0r.lapboard.ui.importer.ImportScreen
import dev.nullsect0r.lapboard.ui.pair.PairScreen
import dev.nullsect0r.lapboard.ui.record.RecordingScreen
import dev.nullsect0r.lapboard.ui.sessions.SessionsScreen
import dev.nullsect0r.lapboard.ui.settings.SettingsScreen
import dev.nullsect0r.lapboard.ui.setup.SetupScreen
import dev.nullsect0r.lapboard.ui.summary.SummaryScreen
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.tracks.TrackEditorScreen
import dev.nullsect0r.lapboard.ui.tracks.TracksScreen
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/** App-wide UI signals (volume key, current route, pair links, shared files). */
object AppEvents {
    val route = MutableStateFlow<String?>(null)
    /** The Record screen's current config when it could start now (volume-up start), else null. */
    @Volatile var setupConfig: () -> dev.nullsect0r.lapboard.recorder.RecordingConfig? = { null }
    /** lapboard://pair?server=…&code=… */
    val pairLink = MutableStateFlow<Pair<String, String>?>(null)
    /** Files shared to the app (TrackAddict's share menu). */
    val shared = MutableStateFlow<List<android.net.Uri>>(emptyList())
}

/** The recorder, or null while this build doesn't have one (the recorder is built separately). */
object RecorderAccess {
    @Volatile private var failed: String? = null
    val error: String? get() = failed

    fun controller(context: Context): RecorderController? = try {
        dev.nullsect0r.lapboard.recorder.Recorder.controller(context)
    } catch (e: Throwable) {
        failed = e.message ?: e.javaClass.simpleName
        null
    }
}

object Routes {
    const val PAIR = "pair"
    const val RECORD = "record"
    const val RECORDING = "recording"
    const val SUMMARY = "summary/{id}"
    const val SESSIONS = "sessions"
    const val REVIEW = "review/{id}"
    const val TRACKS = "tracks"
    const val TRACK = "track/{id}"
    const val SETTINGS = "settings"
    const val IMPORT = "import"
    const val REGIONS = "regions"

    fun summary(id: String) = "summary/" + android.net.Uri.encode(id)
    fun review(id: String) = "review/" + android.net.Uri.encode(id)
    fun track(localId: Long) = "track/$localId"
}

private data class Dest(val route: String, val label: String, val icon: ImageVector)

private val DESTS = listOf(
    Dest(Routes.RECORD, "Record", LbIcons.Record),
    Dest(Routes.SESSIONS, "Sessions", LbIcons.Sessions),
    Dest(Routes.TRACKS, "Tracks", LbIcons.Tracks),
    Dest(Routes.SETTINGS, "Settings", LbIcons.Settings),
)

private val TOP_LEVEL = DESTS.map { it.route }.toSet()

@Composable
fun LapboardRoot(nav: NavHostController = rememberNavController()) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    LaunchedEffect(route) { AppEvents.route.value = route }
    val start = remember { if (repo.prefs.paired || repo.prefs.pairSkipped) Routes.RECORD else Routes.PAIR }
    val pairLink by AppEvents.pairLink.collectAsState()
    val shared by AppEvents.shared.collectAsState()
    LaunchedEffect(pairLink) { if (pairLink != null && route != Routes.PAIR) nav.navigate(Routes.PAIR) }
    LaunchedEffect(shared) { if (shared.isNotEmpty() && route != Routes.IMPORT) nav.navigate(Routes.IMPORT) }
    LaunchedEffect(Unit) {
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            runCatching { dev.nullsect0r.lapboard.recorder.SessionStore.recoverInterrupted(ctx) }
        }
        runCatching { repo.seedBuiltInTracks() }
        repo.rescan()
        repo.refreshServer()
    }

    val landscape = LocalConfiguration.current.screenWidthDp > LocalConfiguration.current.screenHeightDp
    val showBar = route in TOP_LEVEL
    val c = Lb.c
    val go: (String) -> Unit = { r ->
        nav.navigate(r) {
            popUpTo(Routes.RECORD) { saveState = true }
            launchSingleTop = true
            restoreState = true
        }
    }

    val host: @Composable (Modifier) -> Unit = { m ->
        NavHost(nav, startDestination = start, modifier = m) {
            composable(Routes.PAIR) {
                PairScreen(
                    onDone = { device ->
                        if (device != null) Toast.makeText(ctx, "Paired as $device", Toast.LENGTH_SHORT).show()
                        nav.navigate(Routes.RECORD) { popUpTo(0) }
                    },
                )
            }
            composable(Routes.RECORD) {
                SetupScreen(onStart = { nav.navigate(Routes.RECORDING) { launchSingleTop = true } }, onNewTrack = { nav.navigate(Routes.track(0)) }, onOpenTracks = { go(Routes.TRACKS) })
            }
            composable(Routes.RECORDING) { RecordingRoute(nav) }
            composable(Routes.SUMMARY, arguments = listOf(navArgument("id") { type = NavType.StringType })) { e ->
                val id = e.arguments?.getString("id").orEmpty()
                SummaryScreen(
                    id,
                    onView = { nav.navigate(Routes.review(id)) { popUpTo(Routes.RECORD) } },
                    onDone = { nav.navigate(Routes.RECORD) { popUpTo(Routes.RECORD) { inclusive = true } } },
                )
            }
            composable(Routes.SESSIONS) {
                SessionsScreen(onOpen = { nav.navigate(Routes.review(it)) }, onImport = { nav.navigate(Routes.IMPORT) }, onStorage = { go(Routes.SETTINGS) })
            }
            composable(Routes.REVIEW, arguments = listOf(navArgument("id") { type = NavType.StringType })) { e ->
                dev.nullsect0r.lapboard.ui.session.SessionRoute(e.arguments?.getString("id").orEmpty(), onBack = { nav.popBackStack() })
            }
            composable(Routes.TRACKS) { TracksScreen(onOpen = { nav.navigate(Routes.track(it)) }) }
            composable(Routes.TRACK, arguments = listOf(navArgument("id") { type = NavType.LongType })) { e ->
                TrackEditorScreen(e.arguments?.getLong("id") ?: 0L, onBack = { nav.popBackStack() })
            }
            composable(Routes.SETTINGS) {
                SettingsScreen(
                    onPair = { nav.navigate(Routes.PAIR) }, onImport = { nav.navigate(Routes.IMPORT) },
                    onRegions = { nav.navigate(Routes.REGIONS) },
                    onDemo = {
                        val c = RecorderAccess.controller(ctx)
                        if (c != null) {
                            c.start(dev.nullsect0r.lapboard.recorder.DemoDrive.config(ctx))
                            nav.navigate(Routes.RECORDING) { launchSingleTop = true }
                        }
                    },
                )
            }
            composable(Routes.IMPORT) { ImportScreen(onBack = { nav.popBackStack() }, onOpen = { nav.navigate(Routes.review(it)) }) }
            composable(Routes.REGIONS) { dev.nullsect0r.lapboard.nav.RegionsScreen(onBack = { nav.popBackStack() }) }
        }
    }

    Box(Modifier.fillMaxSize().background(c.bg)) {
        if (route == Routes.RECORDING) {
            host(Modifier.fillMaxSize())
        } else if (landscape && showBar) {
            Row(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Vertical))) {
                NavRail(route, go)
                Box(Modifier.fillMaxHeight().width(1.dp).background(c.line))
                host(Modifier.weight(1f).fillMaxHeight())
            }
        } else {
            Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.statusBars)) {
                Box(Modifier.weight(1f).fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))) {
                    host(Modifier.fillMaxSize())
                }
                if (showBar) BottomBar(route, go)
                else Spacer(Modifier.windowInsetsPadding(WindowInsets.navigationBars))
            }
        }
    }
    // The launch update check and its prompt (per store flavour). Never over the recording screen;
    // a running GitHub download carries on underneath.
    StoreUpdateHost(visible = route != Routes.RECORDING)
}

@Composable
private fun RecordingRoute(nav: NavHostController) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val controller = remember { RecorderAccess.controller(ctx) }
    // Landscape (phones) and screen-on while the recording screen is in front.
    DisposableEffect(Unit) {
        val act = ctx as? Activity
        // Landscape on phones only; large screens keep their orientation (WindowMode).
        val before = act?.run { with(dev.nullsect0r.lapboard.ui.common.WindowMode) { requestLandscapeOnPhone() } }
        if (repo.prefs.keepScreenOn) act?.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose {
            act?.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            act?.requestedOrientation = before ?: ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
    }
    if (controller == null) {
        LaunchedEffect(Unit) { nav.popBackStack() }
        return
    }
    val layout = remember { repo.prefs.recLayout }
    RecordingScreen(
        controller = controller,
        onStopped = { id ->
            val st = controller.state.value
            if (st.config?.demo == true) { // nothing was kept: back to where the demo started
                nav.popBackStack()
                return@RecordingScreen
            }
            // Not the screen's scope: navigating to the summary disposes it and would cancel the
            // index + auto-upload half-way (the session then never uploaded).
            repo.appScope.launch { repo.onRecordingStopped(id, st) }
            nav.navigate(Routes.summary(id)) { popUpTo(Routes.RECORD) }
        },
        metric = repo.prefs.units == dev.nullsect0r.lapboard.data.Units.KMH,
        layout = layout,
        onLayout = { repo.prefs.recLayout = it },
    )
}

@Composable
private fun BottomBar(route: String?, go: (String) -> Unit) {
    val c = Lb.c
    Column(Modifier.fillMaxWidth().background(c.bg)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.line))
        Row(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.navigationBars).height(60.dp).selectableGroup()) {
            DESTS.forEach { d -> NavItem(d, route == d.route, Modifier.weight(1f).fillMaxHeight()) { go(d.route) } }
        }
    }
}

/** Landscape: a narrow rail with the mark on top, icon over label, a 3 dp accent edge on the active item. */
@Composable
private fun NavRail(route: String?, go: (String) -> Unit) {
    val c = Lb.c
    Column(Modifier.width(80.dp).fillMaxHeight().background(c.bg).padding(vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Logo(20.dp, Modifier.padding(top = 4.dp, bottom = 8.dp))
        Spacer(Modifier.weight(1f))
        Column(Modifier.selectableGroup()) {
            DESTS.forEach { d -> NavItem(d, route == d.route, Modifier.fillMaxWidth().height(68.dp), rail = true) { go(d.route) } }
        }
        Spacer(Modifier.weight(1f))
    }
}

@Composable
private fun NavItem(d: Dest, selected: Boolean, modifier: Modifier, rail: Boolean = false, onClick: () -> Unit) {
    val c = Lb.c
    Box(modifier.selectable(selected, role = Role.Tab, onClick = onClick), contentAlignment = Alignment.Center) {
        if (selected) {
            if (rail) Box(Modifier.align(Alignment.CenterStart).size(width = 3.dp, height = 36.dp).background(c.accent, RoundedCornerShape(topEnd = 2.dp, bottomEnd = 2.dp)))
            else Box(Modifier.align(Alignment.TopCenter).size(width = 40.dp, height = 2.dp).background(c.accent, RoundedCornerShape(bottomStart = 2.dp, bottomEnd = 2.dp)))
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(d.icon, contentDescription = null, tint = if (selected) c.accentBright else c.muted, modifier = Modifier.size(22.dp))
            Spacer(Modifier.height(4.dp))
            Text(d.label, color = if (selected) c.fg else c.muted, style = LbType.label.copy(fontSize = 12.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium))
        }
    }
}
