package dev.nullsect0r.lapboard

import dev.nullsect0r.lapboard.core.RemoteSession
import dev.nullsect0r.lapboard.core.ServerErrors
import dev.nullsect0r.lapboard.core.ShareRequest
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.io.InputStream
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/**
 * An HTTP error from the server. [jsonError]: the body's `error` when the body was JSON (null for
 * an HTML 404 page, i.e. an older server without the route); [errorCode]: the body's `code`
 * (`email_unverified`, …).
 */
class ApiError(val code: Int, message: String, val jsonError: String? = null, val errorCode: String? = null) : IOException(message) {
    val unverified: Boolean get() = ServerErrors.isUnverified(code, errorCode, jsonError)
}

data class ServerSession(
    val id: String,
    val status: String,
    val videoStatus: String,
    val bestLap: Double?,
    val files: Map<String, Pair<Long, Long>>,
    val trackId: Long? = null,
    val lapsDone: Int? = null,
    /** Raw video removed by retention (accounts.md): `videoRemoved: true`, or `files.video` marked deleted. */
    val videoRemoved: Boolean = false,
) {
    fun complete(kind: String): Boolean = files[kind]?.let { it.second >= it.first } ?: false

    fun remote() = RemoteSession(status, videoStatus, files["csv"], files["video"], videoRemoved)
}

/** POST /api/device/shares answer. */
data class ShareLink(val url: String, val id: String)

/** A track from GET /api/device/tracks; definition is the server's JSON (or null). */
data class ServerTrack(
    val id: Long, val name: String, val definition: String?, val version: Int, val isDefault: Boolean,
    /**
     * When the track's planned route last changed (docs/spec/navigation.md): null = no route;
     * [ROUTE_UNKNOWN] = an older server that doesn't send the field (treated as no route, cache kept).
     */
    val routeUpdatedAt: Long? = ROUTE_UNKNOWN,
) {
    companion object { const val ROUTE_UNKNOWN = Long.MIN_VALUE }
}

/** The Lapboard device API (see docs/upload-protocol.md in the repo). */
class Api(private val server: String, private val token: String = "") {
    private val json = "application/json".toMediaType()
    private val octet = "application/octet-stream".toMediaType()

    private fun req(path: String) = Request.Builder().url(server + path).header("accept", "application/json").apply {
        if (token.isNotEmpty()) header("authorization", "Bearer $token")
    }

    private fun call(r: Request): JSONObject {
        client.newCall(r).execute().use { res ->
            val body = res.body?.string().orEmpty()
            val obj = runCatching { JSONObject(body) }.getOrElse { JSONObject() }
            if (!res.isSuccessful) throw error(res.code, obj)
            return obj
        }
    }

    /** POST /api/device/shares (accounts.md "Sharing") → the public link. */
    fun share(body: ShareRequest): ShareLink {
        val o = call(req("/api/device/shares").post(body.toJson().toRequestBody(json)).build())
        return ShareLink(o.getString("url").let(::url), o.opt("id")?.toString().orEmpty())
    }

    fun pair(code: String): Pair<String, String> {
        val o = call(req("/api/device/pair").post(JSONObject().put("code", code).toString().toRequestBody(json)).build())
        unverified.value = false
        return o.getString("token") to o.optString("device")
    }

    fun me(): String = call(req("/api/device/me").get().build()).optString("device")

    fun sessions(): Map<String, ServerSession> = parseSessions(call(req("/api/device/sessions").get().build()))

    /** POST /api/device/uploads body. */
    fun startBody(base: String, files: List<Pair<String, Long>>, trackId: Long?, mode: String?): JSONObject {
        val body = JSONObject().put("name", base).put("files", JSONArray(files.map { JSONObject().put("name", it.first).put("size", it.second) }))
        if (trackId != null) body.put("trackId", trackId)
        if (mode != null) body.put("mode", mode)
        return body
    }

    data class Started(val session: String, val chunk: Int, val files: List<Triple<String, String, Long>>) // kind, name, received

    /** [mode]: the recording mode (`circuit`, `segment`, `drag`, `trail`, `raw`); null for TrackAddict imports. */
    fun start(base: String, files: List<Pair<String, Long>>, trackId: Long? = null, mode: String? = null): Started {
        val body = startBody(base, files, trackId, mode)
        val o = call(req("/api/device/uploads").post(body.toString().toRequestBody(json)).build())
        unverified.value = false
        val fs = o.getJSONArray("files")
        return Started(o.getString("session"), o.getInt("chunkSize"), (0 until fs.length()).map { fs.getJSONObject(it).let { f -> Triple(f.getString("kind"), f.getString("name"), f.getLong("received")) } })
    }

    /** Sends `length` bytes from `input` at `offset`; returns the server's new received count. */
    fun putChunk(session: String, kind: String, offset: Long, input: InputStream, length: Int): Long {
        val body = object : RequestBody() {
            override fun contentType() = octet
            override fun contentLength() = length.toLong()
            // The body streams from the shared file stream and can't be replayed: without this,
            // OkHttp silently retries a dropped pooled connection and sends the NEXT `length` bytes
            // at this offset (a corrupt upload, seen after a Wi-Fi drop). Failing lets the worker
            // resume from the server's received count instead.
            override fun isOneShot() = true
            override fun writeTo(sink: BufferedSink) {
                val buf = ByteArray(64 * 1024)
                var left = length
                while (left > 0) {
                    val n = input.read(buf, 0, minOf(buf.size, left))
                    if (n < 0) throw IOException("file ended early")
                    sink.write(buf, 0, n)
                    left -= n
                }
            }
        }
        val r = req("/api/device/uploads/${enc(session)}/$kind?offset=$offset").put(body).build()
        client.newCall(r).execute().use { res ->
            val o = runCatching { JSONObject(res.body?.string().orEmpty()) }.getOrElse { JSONObject() }
            if (res.code == 409 && o.has("received")) throw OffsetMismatch(o.getLong("received"))
            if (!res.isSuccessful) throw error(res.code, o)
            return o.getLong("received")
        }
    }

    fun complete(session: String): String =
        call(req("/api/device/uploads/${enc(session)}/complete").post("{}".toRequestBody(json)).build()).optString("url")

    /** GET /api/device/tracks */
    fun tracks(): List<ServerTrack> {
        val arr = call(req("/api/device/tracks").get().build()).getJSONArray("tracks")
        return (0 until arr.length()).map { parseTrack(arr.getJSONObject(it)) }
    }

    /** GET /api/device/tracks/:id/line: the best lap's line for the recording screen, as the server's JSON text. */
    fun trackLine(id: Long): String = call(req("/api/device/tracks/$id/line").get().build()).toString()

    /** GET /api/device/tracks/:id/route: `{ route | null }` as the server's JSON text (docs/spec/navigation.md). */
    fun trackRoute(id: Long): String = call(req("/api/device/tracks/$id/route").get().build()).toString()

    /** POST /api/device/tracks -> (id, version) */
    fun createTrack(name: String, definition: JSONObject?): Pair<Long, Int> {
        val body = JSONObject().put("name", name).put("definition", definition ?: JSONObject.NULL)
        val o = call(req("/api/device/tracks").post(body.toString().toRequestBody(json)).build())
        return o.getLong("id") to o.optInt("version", 1)
    }

    /** PUT /api/device/tracks/:id -> new version; [TrackConflict] with the server copy on 409. */
    fun updateTrack(id: Long, definition: JSONObject?, baseVersion: Int): Int {
        val body = JSONObject().put("definition", definition ?: JSONObject.NULL).put("baseVersion", baseVersion)
        val r = req("/api/device/tracks/$id").put(body.toString().toRequestBody(json)).build()
        client.newCall(r).execute().use { res ->
            val o = runCatching { JSONObject(res.body?.string().orEmpty()) }.getOrElse { JSONObject() }
            if (res.code == 409) {
                val t = o.optJSONObject("track") ?: o
                val def = t.optJSONObject("definition")
                throw TrackConflict(def?.toString(), t.optInt("version", def?.optInt("version", 0) ?: 0))
            }
            if (!res.isSuccessful) throw error(res.code, o)
            return o.optInt("version", baseVersion + 1)
        }
    }

    /** DELETE /api/device/sessions/:id. Older servers answer 404/405: callers say "delete it on the website". */
    fun deleteSession(id: String) {
        call(req("/api/device/sessions/${enc(id)}").delete().build())
    }

    /** GET /api/device/sessions as the server's JSON text (the Sessions tab caches it). */
    fun sessionsText(): String = call(req("/api/device/sessions?kind=all").get().build()).toString()

    /** GET /api/device/sessions/:id/view: the website's session page as one JSON bundle (text, cached as is). */
    fun sessionView(id: String): String = call(req("/api/device/sessions/${enc(id)}/view").get().build()).toString()

    /** PATCH /api/device/sessions/:id with any of title, notes, car_id, track_id (null clears). */
    fun patchSession(id: String, body: JSONObject) {
        call(req("/api/device/sessions/${enc(id)}").patch(body.toString().toRequestBody(json)).build())
    }

    /** Absolute URL of a device route path the bundle gave (file downloads, the overlay video). */
    fun url(path: String): String = if (path.startsWith("http")) path else server + path

    /** Headers a player or downloader needs for the device file routes. */
    fun authHeaders(): Map<String, String> = if (token.isNotEmpty()) mapOf("authorization" to "Bearer $token") else emptyMap()

    /**
     * POST /api/device/live: one live telemetry batch (docs/spec/live.md). True when the server took
     * it. Short timeouts and no OkHttp retry: a batch that doesn't make it is simply dropped.
     */
    fun liveBatch(body: String): Boolean {
        val r = req("/api/device/live").post(body.toRequestBody(json)).build()
        liveClient.newCall(r).execute().use { res ->
            if (res.code == 403) {
                val o = runCatching { JSONObject(res.body?.string().orEmpty()) }.getOrElse { JSONObject() }
                if (error(403, o).unverified) unverified.value = true
            } else if (res.isSuccessful) unverified.value = false
            return res.isSuccessful
        }
    }

    /** One piece of the live fMP4 stream (docs/spec/live.md); returns the HTTP status. 5 s for the whole call. */
    fun liveMedia(liveId: String, query: String, body: ByteArray): Int {
        val r = req("/api/device/live/${enc(liveId)}/media?$query").post(body.toRequestBody(octet)).build()
        mediaClient.newCall(r).execute().use { res -> return res.code }
    }

    class TrackConflict(val serverDefinition: String?, val serverVersion: Int) : IOException("changed on the website")

    class OffsetMismatch(val received: Long) : IOException("offset mismatch")

    companion object {
        val client: OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .writeTimeout(120, TimeUnit.SECONDS)
            .readTimeout(120, TimeUnit.SECONDS)
            .build()

        /** Live video posts: 5 s for the whole call, no retry (the stream drops what's late). */
        val mediaClient: OkHttpClient by lazy {
            client.newBuilder()
                .callTimeout(5, TimeUnit.SECONDS)
                .connectTimeout(5, TimeUnit.SECONDS)
                .readTimeout(5, TimeUnit.SECONDS)
                .writeTimeout(5, TimeUnit.SECONDS)
                .retryOnConnectionFailure(false)
                .build()
        }

        /** Live batches: 3 s for the whole call, no retry on a dropped connection. */
        val liveClient: OkHttpClient by lazy {
            client.newBuilder()
                .callTimeout(3, TimeUnit.SECONDS)
                .connectTimeout(3, TimeUnit.SECONDS)
                .readTimeout(3, TimeUnit.SECONDS)
                .writeTimeout(3, TimeUnit.SECONDS)
                .retryOnConnectionFailure(false)
                .build()
        }

        fun parseTrack(o: JSONObject): ServerTrack {
            val raw = if (o.isNull("definition")) null else o.opt("definition")
            val def = when (raw) {
                is JSONObject -> raw.toString()
                is String -> raw.takeIf { it.startsWith("{") }
                else -> null
            }
            val route = when {
                !o.has("routeUpdatedAt") -> ServerTrack.ROUTE_UNKNOWN
                o.isNull("routeUpdatedAt") -> null
                else -> o.optDouble("routeUpdatedAt").takeUnless { it.isNaN() }?.toLong()
            }
            return ServerTrack(o.getLong("id"), o.getString("name"), def, o.optInt("version", 0), o.optBoolean("isDefault", false), route)
        }

        fun enc(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

        /**
         * The server said the account's email isn't verified (403 on pair, upload or live). The
         * recording screen and Sessions show [ServerErrors.UNVERIFIED] while it's true; a pair,
         * upload or live batch that goes through clears it.
         */
        val unverified = kotlinx.coroutines.flow.MutableStateFlow(false)

        /** An [ApiError] from a status and the (possibly empty) JSON body. */
        fun error(code: Int, o: JSONObject): ApiError {
            val msg = o.optString("error").takeIf { o.has("error") && it.isNotEmpty() }
            val e = ApiError(code, msg ?: "HTTP $code", msg, o.optString("code").takeIf { o.has("code") && it.isNotEmpty() })
            if (e.unverified) unverified.value = true
            return e
        }

        /** GET /api/device/sessions → id → session. */
        fun parseSessions(root: JSONObject): Map<String, ServerSession> {
            val arr = root.getJSONArray("sessions")
            val out = HashMap<String, ServerSession>()
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val f = o.optJSONObject("files") ?: JSONObject()
                val files = HashMap<String, Pair<Long, Long>>()
                var deleted = false
                for (k in f.keys()) {
                    val fo = f.getJSONObject(k)
                    if (k == "video" && fileDeleted(fo)) {
                        deleted = true
                        continue
                    }
                    files[k] = fo.getLong("size") to fo.getLong("received")
                }
                out[o.getString("id")] = ServerSession(
                    o.getString("id"), o.getString("status"), o.optString("video_status", "none"),
                    if (o.isNull("best_lap_s") || !o.has("best_lap_s")) null else o.getDouble("best_lap_s"), files,
                    trackId = if (o.has("track_id") && !o.isNull("track_id")) o.getLong("track_id") else null,
                    lapsDone = if (o.has("laps_done") && !o.isNull("laps_done")) o.getInt("laps_done") else null,
                    videoRemoved = deleted || videoRemovedFlag(o),
                )
            }
            return out
        }

        /** The session's retention flag: `videoRemoved` (agreed name), `video_removed` accepted too. */
        fun videoRemovedFlag(o: JSONObject): Boolean = o.optBoolean("videoRemoved", false) || o.optBoolean("video_removed", false)

        /** A `files.video` entry the server marks deleted (`deleted: true` or a `deleted_at` / `deletedAt` time). */
        fun fileDeleted(fo: JSONObject): Boolean =
            fo.optBoolean("deleted", false) || listOf("deleted_at", "deletedAt").any { fo.has(it) && !fo.isNull(it) }
    }
}
