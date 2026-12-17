package dev.nullsect0r.lapboard.nav

import android.content.Context
import dev.nullsect0r.blindspot.cameras.CameraRepo
import dev.nullsect0r.blindspot.core.avoid.NoRouteException
import dev.nullsect0r.blindspot.core.avoid.OptionKind
import dev.nullsect0r.blindspot.core.avoid.Plan
import dev.nullsect0r.blindspot.core.avoid.PlanSettings
import dev.nullsect0r.blindspot.core.avoid.Route
import dev.nullsect0r.blindspot.core.geo.CameraHit
import dev.nullsect0r.blindspot.core.geo.LatLon
import dev.nullsect0r.blindspot.core.valhalla.ValhallaEngine
import dev.nullsect0r.blindspot.data.Http
import dev.nullsect0r.blindspot.packs.PackStore
import dev.nullsect0r.blindspot.packs.PackWorker
import dev.nullsect0r.blindspot.packs.RegionInfo
import dev.nullsect0r.blindspot.routing.RoutingService
import dev.nullsect0r.blindspot.search.SearchRepo
import dev.nullsect0r.lapboard.BuildConfig
import dev.nullsect0r.lapboard.Prefs
import dev.nullsect0r.lapboard.core.EngineRoutes
import dev.nullsect0r.lapboard.core.Place
import dev.nullsect0r.lapboard.core.TripRoute
import dev.nullsect0r.lapboard.data.Units
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.withContext

/**
 * A route ready to drive: Lapboard's line and maneuvers for the screens, Blindspot's route for the
 * Navigator, and the cameras on it. [plan] holds every option of an on-device plan; null for an
 * online (OSRM) route, which has no camera avoidance.
 */
class PlannedRoute(
    val plan: Plan?,
    val kind: OptionKind?,
    val trip: TripRoute,
    val engine: Route,
    val hits: List<CameraHit>,
) {
    val online: Boolean get() = plan == null
    val cameras: Int get() = hits.size

    /** The same plan with another option chosen (on-device plans only). */
    fun with(k: OptionKind): PlannedRoute = plan?.let { of(it, k) } ?: this

    companion object {
        fun of(plan: Plan, k: OptionKind): PlannedRoute {
            val o = plan.option(k) ?: plan.chosen
            return PlannedRoute(plan, o.kind, EngineRoutes.toTrip(o.route), o.route, o.hits)
        }
    }
}

fun optionOf(s: String): OptionKind = when (s) { "fewest" -> OptionKind.FEWEST; "balanced" -> OptionKind.BALANCED; else -> OptionKind.FASTEST }
fun OptionKind.key(): String = name.lowercase()

/**
 * Blindspot's engine in Lapboard (navkit, PLAN-ANDROID-AUTO.md part 1): region packs downloaded from
 * Blindspot's pack server into Lapboard's own storage, on-device routing with camera avoidance, the
 * camera set and offline search. Where no installed region covers a trip, Navigate falls back to the
 * online servers ([TripServices]) when Settings allows it. Everything is built on first use, so the
 * recorder and every other screen never touch it.
 */
object NavEngine {
    /** Blindspot's pack server (same signed packs, same key). */
    const val PACK_SERVER = "https://blindspot.aricummings.com/downloads/blindspot/packs/"

    private lateinit var app: Context
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    fun init(ctx: Context) { app = ctx.applicationContext }

    val packs: PackStore by lazy { PackStore(app) }
    val http: Http by lazy { Http("Lapboard/${BuildConfig.VERSION_NAME}") }
    val routing: RoutingService by lazy { RoutingService(app, packs) }
    /**
     * The regions' offline search. SearchRepo opens pack databases with SQLCipher's SQLite (the platform's
     * has no FTS5), whose native library the app must load first: Blindspot's app does it in its Db,
     * Lapboard here (without it the first offline search crashed with UnsatisfiedLinkError).
     */
    val search: SearchRepo by lazy { System.loadLibrary("sqlcipher"); SearchRepo(packs) }
    @Volatile private var camerasBuilt = false
    /** Cameras from the installed packs (Lapboard has no marks of its own). */
    val cameras: CameraRepo by lazy { CameraRepo(app, packs, { emptyList() }, scope).also { camerasBuilt = true; it.reload() } }

    fun packServer(p: Prefs) = p.packServer.ifBlank { PACK_SERVER }

    fun onPacksChanged() {
        routing.invalidate()
        search.close()
        if (camerasBuilt) cameras.reload()
        // Camera refresh every 6 hours while regions are installed (a few KB each; Blindspot's default).
        if (hasPacks()) dev.nullsect0r.blindspot.packs.DeltaWorker.schedule(app, 6, true)
        else androidx.work.WorkManager.getInstance(app).cancelUniqueWork("delta")
    }

    fun onDeltas(changed: Boolean) { if (changed && camerasBuilt) cameras.reload() }

    fun hasPacks(): Boolean = packs.installed.value.isNotEmpty()

    @Volatile private var index: Map<String, RegionInfo>? = null

    /** The regions the pack server publishes (its index.json: size, cameras, build), cached; empty offline. */
    suspend fun published(prefs: Prefs, refresh: Boolean = false): Map<String, RegionInfo> {
        if (!refresh) index?.let { return it }
        return withContext(Dispatchers.IO) {
            runCatching {
                packs.json.decodeFromString<dev.nullsect0r.blindspot.packs.RegionList>(http.get(packServer(prefs).trimEnd('/') + "/index.json").decodeToString())
                    .regions.associateBy { it.id }
            }.getOrNull()?.also { index = it } ?: index ?: emptyMap()
        }
    }

    /** A bundled region with the server's size, cameras and build when known. */
    fun withPublished(r: RegionInfo): RegionInfo = index?.get(r.id)?.let { p -> r.copy(size = p.size, cameras = p.cameras, build = p.build) } ?: r

    /** Published on the server (true when the index couldn't be read: let the download say why). */
    fun isPublished(id: String): Boolean = index?.let { id in it } ?: true

    /** The region to download for a trip between [a] and [b] (the first end no installed pack covers). */
    fun missingRegion(a: LatLon?, b: LatLon?): RegionInfo? =
        listOfNotNull(a, b).firstOrNull { packs.installedAt(it) == null }?.let { packs.regionAt(it) }?.let { withPublished(it) }?.takeIf { isPublished(it.id) }

    fun download(ctx: Context, r: RegionInfo) = PackWorker.start(ctx, r.id, Prefs(ctx).packWifiOnly, r.name)

    /**
     * Places matching [query]: the installed regions' offline search first; the online search server
     * when that finds nothing and the fallback is on.
     */
    suspend fun searchPlaces(prefs: Prefs, query: String, near: Pair<Double, Double>?): List<Place> {
        if (hasPacks()) {
            val local = withContext(Dispatchers.IO) {
                search.search(query, near?.let { LatLon(it.first, it.second) }, limit = 8)
            }.map { Place(it.name, it.detail.orEmpty(), it.pos.lat, it.pos.lon) }
            if (local.isNotEmpty() || !prefs.navOnlineFallback) return local
        } else if (!prefs.navOnlineFallback) {
            throw NavError("Download an offline region in Settings → Navigation, or turn on online routing and search")
        }
        return TripServices.search(prefs, query, near)
    }

    /**
     * A route from [from] to [to]: Blindspot's planner on the phone when installed regions cover both
     * ends (every option planned, [kind] chosen), else the online route when allowed.
     */
    suspend fun route(prefs: Prefs, from: Pair<Double, Double>, to: Pair<Double, Double>, kind: OptionKind, headingDeg: Double? = null): PlannedRoute {
        val a = LatLon(from.first, from.second); val b = LatLon(to.first, to.second)
        val metric = prefs.units == Units.KMH
        if (hasPacks() && routing.missingRegionFor(listOf(a, b)) == null) {
            routing.units = if (metric) ValhallaEngine.Units.KILOMETERS else ValhallaEngine.Units.MILES
            try {
                val plan = routing.plan(listOf(a, b), cameras.loadedIndex(), PlanSettings(), headingDeg)
                return PlannedRoute.of(plan, kind)
            } catch (e: NoRouteException) {
                if (!prefs.navOnlineFallback) throw NavError(e.message ?: "No route")
            }
        }
        if (!prefs.navOnlineFallback) {
            val r = missingRegion(a, b)
            throw NavError(if (r != null) "Download ${r.name} to plan this route offline" else "Download an offline region to plan routes")
        }
        val trip = TripServices.route(prefs, from, to, headingDeg)
        val engine = EngineRoutes.toEngine(trip, metric)
        val hits = if (camerasBuilt || hasPacks()) runCatching { cameras.set.value.index.hits(engine.points) }.getOrDefault(emptyList()) else emptyList()
        return PlannedRoute(null, null, trip, engine, hits)
    }
}
