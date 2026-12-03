package dev.nullsect0r.lapboard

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

class ApiError(val code: Int, message: String) : IOException(message)

data class ServerSession(val id: String, val status: String, val videoStatus: String, val bestLap: Double?, val files: Map<String, Pair<Long, Long>>)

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
            if (!res.isSuccessful) throw ApiError(res.code, obj.optString("error", "HTTP ${res.code}"))
            return obj
        }
    }

    fun pair(code: String): Pair<String, String> {
        val o = call(req("/api/device/pair").post(JSONObject().put("code", code).toString().toRequestBody(json)).build())
        return o.getString("token") to o.optString("device")
    }

    fun me(): String = call(req("/api/device/me").get().build()).optString("device")

    fun sessions(): Map<String, ServerSession> {
        val arr = call(req("/api/device/sessions").get().build()).getJSONArray("sessions")
        val out = HashMap<String, ServerSession>()
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            val f = o.optJSONObject("files") ?: JSONObject()
            val files = f.keys().asSequence().associateWith { k -> f.getJSONObject(k).let { it.getLong("size") to it.getLong("received") } }
            out[o.getString("id")] = ServerSession(o.getString("id"), o.getString("status"), o.getString("video_status"), if (o.isNull("best_lap_s")) null else o.getDouble("best_lap_s"), files)
        }
        return out
    }

    data class Started(val session: String, val chunk: Int, val files: List<Triple<String, String, Long>>) // kind, name, received

    fun start(base: String, files: List<Pair<String, Long>>): Started {
        val body = JSONObject().put("name", base).put("files", JSONArray(files.map { JSONObject().put("name", it.first).put("size", it.second) }))
        val o = call(req("/api/device/uploads").post(body.toString().toRequestBody(json)).build())
        val fs = o.getJSONArray("files")
        return Started(o.getString("session"), o.getInt("chunkSize"), (0 until fs.length()).map { fs.getJSONObject(it).let { f -> Triple(f.getString("kind"), f.getString("name"), f.getLong("received")) } })
    }

    /** Sends `length` bytes from `input` at `offset`; returns the server's new received count. */
    fun putChunk(session: String, kind: String, offset: Long, input: InputStream, length: Int): Long {
        val body = object : RequestBody() {
            override fun contentType() = octet
            override fun contentLength() = length.toLong()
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
            if (!res.isSuccessful) throw ApiError(res.code, o.optString("error", "HTTP ${res.code}"))
            return o.getLong("received")
        }
    }

    fun complete(session: String): String =
        call(req("/api/device/uploads/${enc(session)}/complete").post("{}".toRequestBody(json)).build()).optString("url")

    class OffsetMismatch(val received: Long) : IOException("offset mismatch")

    companion object {
        val client: OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .writeTimeout(120, TimeUnit.SECONDS)
            .readTimeout(120, TimeUnit.SECONDS)
            .build()

        fun enc(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
    }
}
