package dev.nullsect0r.lapboard.nav

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.Prefs
import dev.nullsect0r.lapboard.core.Beeline
import dev.nullsect0r.lapboard.core.Place
import dev.nullsect0r.blindspot.core.avoid.OptionKind
import dev.nullsect0r.blindspot.core.geo.LatLon
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Section
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.Segmented
import dev.nullsect0r.lapboard.ui.theme.SurfaceShape
import dev.nullsect0r.lapboard.ui.theme.TextAction
import dev.nullsect0r.lapboard.data.Tone
import kotlinx.coroutines.launch
import java.util.Locale

/** What the Navigate page of the Record tab is planning: from, to, and the route between. */
@Stable
class TripPlan {
    var query by mutableStateOf("")
    var results by mutableStateOf<List<Place>>(emptyList())
    var searching by mutableStateOf(false)
    var searchError by mutableStateOf<String?>(null)
    var searched by mutableStateOf(false)
    var dest by mutableStateOf<Place?>(null)
    /** null = the current GPS position. */
    var start by mutableStateOf<Place?>(null)
    /** The next map tap sets the start instead of the destination. */
    var pickingStart by mutableStateOf(false)
    /** The planned route (Blindspot's engine on the phone, or the online fallback). */
    var planned by mutableStateOf<PlannedRoute?>(null)
    /** Fastest / Fewest cameras / Balanced; starts from Settings → Navigation. */
    var option by mutableStateOf<OptionKind?>(null)
    var routing by mutableStateOf(false)
    var routeError by mutableStateOf<String?>(null)
    /** Bumped by Retry to fetch the route again. */
    var routeTry by mutableIntStateOf(0)

    /** Go is allowed with a route, or with a failed route (then the trip guides by straight line). */
    fun ready(here: Pair<Double, Double>?): Boolean =
        dest != null && !routing && (planned != null || routeError != null) && (start != null || here != null)
}

/**
 * The plan on the Record tab, kept for the app's lifetime: it survives rotating the phone and
 * coming back from a recording (the route is planned again from where the phone is then).
 */
object TripPlans {
    val current = TripPlan()

    /** After Go: the next trip plans its route afresh from wherever the phone is then. */
    fun used() {
        current.planned = null
        current.routeError = null
        current.routeTry++
    }
}

/** Formats a duration as "1 h 05 min" / "12 min". */
fun tripDuration(s: Double): String {
    if (s < 60) return "< 1 min"
    val m = (s / 60).toInt()
    return if (m >= 60) "%d h %02d min".format(Locale.ROOT, m / 60, m % 60) else "$m min"
}

/**
 * The Navigate mode's planning panel (docs/spec/navigate.md "Planning"): search (on submit, not
 * per keystroke: Nominatim's policy), results, a map to tap a destination (or the start), and the
 * route preview with distance and time. Every network action shows a spinner and, on failure, its
 * reason and Retry.
 *
 * Routes and search run on Blindspot's engine where an offline region is installed (with the
 * Fastest / Fewest cameras / Balanced options and the cameras on each); elsewhere the online servers
 * are the fallback, marked "Online route, no camera avoidance", with the region to download.
 */
@Composable
fun NavigateSetup(plan: TripPlan, here: Pair<Double, Double>?, units: Units) {
    val ctx = LocalContext.current
    val prefs = Prefs(ctx)
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val c = Lb.c

    fun search() {
        val q = plan.query.trim()
        if (q.length < 2 || plan.searching) return
        focus.clearFocus()
        plan.searching = true; plan.searchError = null
        scope.launch {
            try {
                attempt { NavEngine.searchPlaces(prefs, q, here) }
                    .onSuccess { plan.results = it; plan.searched = true }
                    .onFailure { plan.searchError = it.message ?: "Search failed"; plan.results = emptyList() }
            } finally {
                plan.searching = false
            }
        }
    }

    // route whenever the ends change (or Retry); from the GPS position once there's a fix
    val from = plan.start?.let { it.lat to it.lon } ?: here
    val fromKey = plan.start ?: here?.let { (la, lo) -> Math.round(la * 2000) to Math.round(lo * 2000) } // ~50 m buckets
    LaunchedEffect(plan.dest, fromKey != null, plan.start, plan.routeTry) {
        val d = plan.dest ?: return@LaunchedEffect
        val f = from ?: return@LaunchedEffect
        plan.routing = true; plan.routeError = null; plan.planned = null
        val kind = plan.option ?: optionOf(prefs.navRouteOption).also { plan.option = it }
        try {
            // an online route names the region to download: read what the server publishes first
            attempt { NavEngine.route(prefs, f, d.lat to d.lon, kind).also { if (it.online) NavEngine.published(prefs) } }
                .onSuccess { plan.planned = it }
                .onFailure { plan.routeError = it.message ?: "Routing failed" }
        } finally {
            // a newer request (the ends changed) has taken over when this one was cancelled
            plan.routing = false
        }
    }

    Section("Destination", note = if (plan.dest == null) "Search or tap the map" else null) {
        // From
        Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("From", color = c.muted, style = LbType.bodySmall, modifier = Modifier.width(48.dp))
            Text(
                when {
                    plan.pickingStart -> "Tap the map to set the start"
                    plan.start != null -> plan.start!!.name
                    here != null -> "Current location"
                    else -> "Current location (waiting for GPS)"
                },
                color = if (plan.pickingStart) c.accentBright else c.fg, style = LbType.body, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (plan.start != null) TextAction("Use my location", { plan.start = null; plan.pickingStart = false })
            else TextAction(if (plan.pickingStart) "Cancel" else "Change", { plan.pickingStart = !plan.pickingStart })
        }
        Divider()
        Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("To", color = c.muted, style = LbType.bodySmall, modifier = Modifier.width(48.dp))
            Column(Modifier.weight(1f)) {
                Text(plan.dest?.name ?: "Not set", color = if (plan.dest == null) c.dim else c.fg, style = LbType.bodyStrong, maxLines = 1, overflow = TextOverflow.Ellipsis)
                plan.dest?.detail?.takeIf { it.isNotBlank() }?.let { Text(it, color = c.muted, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
            if (plan.dest != null) TextAction("Clear", { plan.dest = null; plan.planned = null; plan.routeError = null })
        }
        Spacer(Modifier.height(10.dp))

        // Search
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                plan.query, { plan.query = it; plan.searchError = null },
                modifier = Modifier.weight(1f).semantics { contentDescription = "Search for a destination" },
                singleLine = true,
                placeholder = { Text("Search a place or address", color = c.dim, style = LbType.body) },
                textStyle = LbType.body.copy(fontSize = 16.sp, color = c.fg),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { search() }),
                shape = ControlShape,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = c.accent, unfocusedBorderColor = c.lineStrong,
                    focusedTextColor = c.fg, unfocusedTextColor = c.fg, cursorColor = c.accent,
                    focusedContainerColor = c.panel, unfocusedContainerColor = c.panel,
                ),
            )
            Spacer(Modifier.width(8.dp))
            Box(
                Modifier.size(56.dp).clip(ControlShape).background(c.accent).clickable(onClickLabel = "Search", enabled = !plan.searching) { search() },
                contentAlignment = Alignment.Center,
            ) {
                if (plan.searching) CircularProgressIndicator(Modifier.size(22.dp), color = c.accentInk, strokeWidth = 2.5.dp)
                else Icon(LbIcons.Search, "Search", tint = c.accentInk)
            }
        }
        if (plan.searching) Status("Searching…", spinner = true)
        plan.searchError?.let { e -> ErrorLine(e) { search() } }
        if (!plan.searching && plan.searched && plan.results.isEmpty() && plan.searchError == null) Status("No places found. Try other words, or tap the map.")
        if (plan.results.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            Column(Modifier.fillMaxWidth().clip(SurfaceShape).border(1.dp, c.line, SurfaceShape)) {
                plan.results.forEachIndexed { i, p ->
                    if (i > 0) Divider()
                    Row(
                        Modifier.fillMaxWidth().clickable {
                            plan.dest = p; plan.results = emptyList(); plan.searched = false; plan.pickingStart = false
                        }.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(p.name, color = c.fg, style = LbType.bodyStrong, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (p.detail.isNotBlank()) Text(p.detail, color = c.muted, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        here?.let { (la, lo) ->
                            Text(Fmt.distance(Beeline.between(la, lo, p.lat, p.lon).distanceM, units), color = c.muted, style = LbType.bodySmall)
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(10.dp))

        // Map: tap to drop the destination (or the start)
        val planned = plan.planned
        val route = planned?.trip
        NavMap(
            Modifier.fillMaxWidth().height(240.dp).clip(SurfaceShape).border(1.dp, c.line, SurfaceShape),
            ahead = route?.let { GeoLine(it.lat, it.lon) } ?: GeoLine.EMPTY,
            car = here?.let { MapCar(it.first, it.second, null, 0.0) },
            dest = plan.dest?.let { it.lat to it.lon },
            start = plan.start?.let { it.lat to it.lon },
            cameras = planned?.hits?.map { it.camera.lat to it.camera.lon } ?: emptyList(),
            fitKey = listOf(plan.dest, plan.start, route, here == null),
            onTap = { la, lo ->
                val p = Place("Dropped pin", "%.5f, %.5f".format(Locale.ROOT, la, lo), la, lo)
                if (plan.pickingStart) { plan.start = p; plan.pickingStart = false } else plan.dest = p
            },
        )
        Spacer(Modifier.height(8.dp))

        // Route summary
        when {
            plan.dest == null -> {}
            from == null -> Status("Waiting for a GPS fix to plan from here…", spinner = true)
            plan.routing -> Status("Finding a route…", spinner = true)
            plan.routeError != null -> {
                ErrorLine(plan.routeError!!) { plan.routeTry++ }
                val b = Beeline.between(from.first, from.second, plan.dest!!.lat, plan.dest!!.lon)
                Text("Go works without a route: it points the way in a straight line (${Fmt.distance(b.distanceM, units)} ${b.compass}).",
                    color = c.muted, style = LbType.bodySmall)
            }
            planned != null && route != null -> Column {
                // The options of an on-device plan; picking one needs no new route.
                planned.plan?.takeIf { it.options.size > 1 }?.let { pl ->
                    Segmented(
                        pl.options.map { o -> optionLabel(o.kind, o.cameras) to o.kind }, planned.kind ?: pl.selected,
                        { k -> plan.option = k; plan.planned = planned.with(k) },
                        Modifier.fillMaxWidth(), compact = true, equalWidth = true, wrap = true,
                    )
                    Spacer(Modifier.height(8.dp))
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(Fmt.distance(route.distanceM, units), color = c.fg, style = LbType.title)
                    Spacer(Modifier.width(12.dp))
                    Text(tripDuration(route.durationS), color = c.muted, style = LbType.title)
                    Spacer(Modifier.width(12.dp))
                    Text("${route.steps.size.coerceAtLeast(2) - 2} turns", color = c.dim, style = LbType.bodySmall)
                    if (!planned.online || planned.cameras > 0) {
                        Spacer(Modifier.width(12.dp))
                        Text(cameraCount(planned.cameras), color = c.dim, style = LbType.bodySmall)
                    }
                }
                if (planned.online) {
                    Spacer(Modifier.height(8.dp))
                    val missing = remember(plan.dest, from) { NavEngine.missingRegion(from?.let { LatLon(it.first, it.second) }, plan.dest?.let { LatLon(it.lat, it.lon) }) }
                    Note(
                        "Online route, no camera avoidance." + if (missing != null) " Download ${missing.name}${missing.size?.let { " (${Fmt.bytes(it)})" } ?: ""} to route on the phone, offline." else "",
                        Tone.SLOW,
                        action = missing?.let { r -> { TextAction("Download ${r.name}", { NavEngine.download(ctx, r) }) } },
                    )
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(
            "Your recording works as in every mode: video, GPS and sensors. Navigation is drawn on top. " +
                (if (planned != null && !planned.online) "This route was planned on the phone from your offline regions; searches there stay on the phone too."
                else "Searches and routes outside your offline regions go to the map servers (OpenStreetMap-based, set in Settings).") +
                " The trip is saved only on this phone with the session.",
            color = c.dim, style = LbType.bodySmall,
        )
    }
}

private fun optionLabel(k: OptionKind, cameras: Int): String =
    when (k) { OptionKind.FASTEST -> "Fastest"; OptionKind.FEWEST -> "Fewest cameras"; OptionKind.BALANCED -> "Balanced" } + " · $cameras"

private fun cameraCount(n: Int) = if (n == 1) "1 camera" else "$n cameras"

@Composable
private fun Status(text: String, spinner: Boolean = false) {
    Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (spinner) {
            CircularProgressIndicator(Modifier.size(16.dp), color = Lb.c.accent, strokeWidth = 2.dp)
            Spacer(Modifier.width(10.dp))
        }
        Text(text, color = Lb.c.muted, style = LbType.bodySmall)
    }
}

@Composable
private fun ErrorLine(text: String, onRetry: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(LbIcons.Warning, null, tint = Lb.c.slow, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(8.dp))
        Text(text, color = Lb.c.slow, style = LbType.bodySmall, modifier = Modifier.weight(1f))
        TextAction("Retry", onRetry)
    }
}
