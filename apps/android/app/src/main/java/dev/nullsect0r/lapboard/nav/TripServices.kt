package dev.nullsect0r.lapboard.nav

import android.os.SystemClock
import dev.nullsect0r.lapboard.BuildConfig
import dev.nullsect0r.lapboard.Prefs
import dev.nullsect0r.lapboard.core.NominatimParse
import dev.nullsect0r.lapboard.core.OsrmParse
import dev.nullsect0r.lapboard.core.Place
import dev.nullsect0r.lapboard.core.TripRoute
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * The open map stack behind Navigate (docs/spec/navigate.md "Providers"). Every one is open
 * source and self-hostable; Settings → Navigation overrides each URL.
 */
object NavServers {
    /** OpenFreeMap: OpenMapTiles-schema vector tiles from OSM, free, no key (TileJSON). */
    const val TILES = "https://tiles.openfreemap.org/planet"
    const val GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf"
    /** FOSSGIS's public OSRM (car profile). */
    const val ROUTING = "https://routing.openstreetmap.de/routed-car"
    /** OSM's Nominatim: 1 request a second, a real User-Agent, no search-as-you-type. */
    const val SEARCH = "https://nominatim.openstreetmap.org"

    fun tiles(p: Prefs) = p.mapTiles.ifBlank { TILES }
    fun glyphs(p: Prefs) = p.mapGlyphs.ifBlank { GLYPHS }
    fun routing(p: Prefs) = p.routingServer.ifBlank { ROUTING }.trimEnd('/')
    fun search(p: Prefs) = p.searchServer.ifBlank { SEARCH }.trimEnd('/')

    /** Identifies the app (not the user) to the public servers, as their policies ask. */
    val userAgent = "Lapboard-Android/${BuildConfig.VERSION_NAME} (+https://github.com/0xnullsect0r/lapboard)"
}

/** [runCatching] for suspend calls that lets coroutine cancellation through (a cancelled request is not an error). */
suspend fun <T> attempt(block: suspend () -> T): Result<T> = try {
    Result.success(block())
} catch (e: kotlinx.coroutines.CancellationException) {
    throw e
} catch (e: Exception) {
    Result.failure(e)
}

/** A network action that failed, with words for the screen. */
class NavError(message: String) : IOException(message)

object TripServices {
    private val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .callTimeout(25, TimeUnit.SECONDS)
        .build()

    // Nominatim's policy: at most one request a second, from the whole app.
    private val searchGate = Mutex()
    private var lastSearch = 0L

    /** Places matching [query], nearest-biased to [near] when known. */
    suspend fun search(prefs: Prefs, query: String, near: Pair<Double, Double>?): List<Place> = withContext(Dispatchers.IO) {
        val base = NavServers.search(prefs).toHttpUrlOrNull() ?: throw NavError("The search server address isn't valid")
        val url = base.newBuilder().addPathSegment("search")
            .addQueryParameter("format", "jsonv2")
            .addQueryParameter("q", query.trim())
            .addQueryParameter("limit", "8")
            .addQueryParameter("accept-language", Locale.getDefault().toLanguageTag())
            .apply {
                // a soft bias toward where the phone is (about ±1°), not a hard bound
                near?.let { (la, lo) -> addQueryParameter("viewbox", "${lo - 1},${la + 1},${lo + 1},${la - 1}") }
            }.build()
        searchGate.withLock {
            val wait = 1100 - (SystemClock.elapsedRealtime() - lastSearch)
            if (wait > 0) delay(wait)
            lastSearch = SystemClock.elapsedRealtime()
            NominatimParse.parse(get(url.toString(), "Search"))
        }
    }

    /** A driving route from [from] to [to] (lat, lon). */
    suspend fun route(prefs: Prefs, from: Pair<Double, Double>, to: Pair<Double, Double>, bearingDeg: Double? = null): TripRoute = withContext(Dispatchers.IO) {
        val base = NavServers.routing(prefs)
        fun f(d: Double) = "%.6f".format(Locale.ROOT, d)
        val coords = "${f(from.second)},${f(from.first)};${f(to.second)},${f(to.first)}"
        val url = ("$base/route/v1/driving/$coords").toHttpUrlOrNull()?.newBuilder()
            ?.addQueryParameter("overview", "full")
            ?.addQueryParameter("geometries", "polyline6")
            ?.addQueryParameter("steps", "true")
            // rerouting while moving: start off in the direction the car is going
            ?.apply { bearingDeg?.let { addQueryParameter("bearings", "${it.toInt().mod(360)},60;") } }
            ?.build() ?: throw NavError("The routing server address isn't valid")
        try {
            OsrmParse.parse(get(url.toString(), "Routing"))
        } catch (e: OsrmParse.RoutingError) {
            throw NavError(e.message ?: "Routing failed")
        }
    }

    private fun get(url: String, what: String): String {
        val req = Request.Builder().url(url).header("User-Agent", NavServers.userAgent).build()
        try {
            http.newCall(req).execute().use { res ->
                val body = res.body?.string().orEmpty()
                if (res.code == 429) throw NavError("$what is busy. Try again in a moment.")
                // OSRM answers 400 with a JSON reason (NoRoute etc.): let the parser read it
                if (!res.isSuccessful && !(res.code == 400 && body.startsWith("{"))) throw NavError("$what failed (HTTP ${res.code})")
                return body
            }
        } catch (e: NavError) {
            throw e
        } catch (e: IOException) {
            throw NavError("$what needs a connection. ${e.message?.takeIf { it.length < 80 } ?: ""}".trim())
        }
    }
}
