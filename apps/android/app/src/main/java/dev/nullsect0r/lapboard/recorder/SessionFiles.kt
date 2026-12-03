package dev.nullsect0r.lapboard.recorder

import android.content.Context
import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.CsvHeader
import dev.nullsect0r.lapboard.core.CsvWriter
import dev.nullsect0r.lapboard.core.TrackDefinition
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.io.StringWriter
import java.io.Writer
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Where sessions live: `<external files>/sessions/<Log-id>/` holding `<base>.csv`, `<base>.mp4`
 * (more parts as `<base>-2.mp4` after a 4 GB split) and `session.json`.
 */
object SessionStore {
    const val META_FILE = "session.json"

    fun root(context: Context): File {
        val base = context.getExternalFilesDir(null) ?: context.filesDir
        return File(base, "sessions").apply { mkdirs() }
    }

    fun dir(context: Context, id: String) = File(root(context), id)

    /** All sessions on the phone, newest first. Folders without a readable session.json are skipped. */
    fun list(context: Context): List<SessionMeta> =
        root(context).listFiles().orEmpty()
            .mapNotNull { d -> File(d, META_FILE).takeIf { it.isFile }?.let { runCatching { readMeta(it) }.getOrNull() } }
            .sortedByDescending { it.startedAtUtcMillis }

    fun readMeta(file: File): SessionMeta = metaFromJson(JSONObject(file.readText()))

    /** Session ids whose recording didn't finish (process killed, phone died). */
    internal fun isOpen(file: File): Boolean =
        runCatching { JSONObject(file.readText()).optBoolean("recording", false) }.getOrDefault(false)

    fun metaFromJson(o: JSONObject): SessionMeta = SessionMeta(
        id = o.getString("id"),
        base = o.getString("base"),
        startedAtUtcMillis = o.getLong("startedAtUtcMillis"),
        durationS = o.optDouble("durationS", 0.0),
        mode = runCatching { RecordMode.valueOf(o.getString("mode")) }.getOrDefault(RecordMode.RAW),
        trackId = if (o.isNull("trackId") || !o.has("trackId")) null else o.getLong("trackId"),
        trackName = if (o.isNull("trackName") || !o.has("trackName")) null else o.getString("trackName"),
        laps = o.optInt("laps", 0),
        bestLapS = if (o.isNull("bestLapS") || !o.has("bestLapS")) null else o.getDouble("bestLapS"),
        hasVideo = o.optBoolean("hasVideo", false),
        interrupted = o.optBoolean("interrupted", false),
        warnings = o.optJSONArray("warnings")?.let { a -> List(a.length()) { a.getString(it) } } ?: emptyList(),
        appVersion = o.optString("appVersion", ""),
    )

    /**
     * Writes session.json atomically (temp file + rename). [extra] carries recorder-only keys:
     * `recording` (true while open), `videoFiles`, `finish` (tap-at-line point).
     */
    fun writeMeta(dir: File, meta: SessionMeta, extra: Map<String, Any?> = emptyMap()) {
        val o = JSONObject()
        o.put("id", meta.id)
        o.put("base", meta.base)
        o.put("startedAtUtcMillis", meta.startedAtUtcMillis)
        o.put("durationS", meta.durationS)
        o.put("mode", meta.mode.name)
        o.put("trackId", meta.trackId ?: JSONObject.NULL)
        o.put("trackName", meta.trackName ?: JSONObject.NULL)
        o.put("laps", meta.laps)
        o.put("bestLapS", meta.bestLapS ?: JSONObject.NULL)
        o.put("hasVideo", meta.hasVideo)
        o.put("interrupted", meta.interrupted)
        o.put("warnings", JSONArray(meta.warnings))
        o.put("appVersion", meta.appVersion)
        for ((k, v) in extra) o.put(k, v ?: JSONObject.NULL)
        val tmp = File(dir, "$META_FILE.tmp")
        tmp.writeText(o.toString(1))
        if (!tmp.renameTo(File(dir, META_FILE))) {
            File(dir, META_FILE).writeText(o.toString(1)); tmp.delete()
        }
    }

    /**
     * Marks sessions left open by a dead process as interrupted ("Recording interrupted at 12:31").
     * The CSV is valid up to its last flush; its last row gives the real duration. Called when the
     * recorder is created; the app may also call it at startup before listing sessions.
     */
    fun recoverInterrupted(context: Context, activeId: String? = null): List<String> {
        val fixed = mutableListOf<String>()
        for (d in root(context).listFiles().orEmpty()) {
            if (d.name == activeId) continue
            val f = File(d, META_FILE)
            if (!f.isFile || !isOpen(f)) continue
            runCatching {
                val o = JSONObject(f.readText())
                val meta = metaFromJson(o)
                val csv = File(d, meta.base + ".csv")
                val dur = lastCsvTime(csv) ?: meta.durationS
                val w = (meta.warnings + "Recording interrupted at ${clock(dur)}").toMutableList()
                val extra = mutableMapOf<String, Any?>("recording" to false, "csvFile" to csv.name)
                // An MP4 cut off mid-write has no index (moov) and won't play: say so, don't offer it.
                val files = o.optJSONArray("videoFiles") ?: JSONArray()
                val playable = JSONArray()
                for (i in 0 until files.length()) {
                    val v = files.getJSONObject(i)
                    if (hasMoov(File(d, v.getString("file")))) playable.put(v)
                }
                if (playable.length() < files.length()) w += "Video from this session couldn't be saved (recording was cut off)"
                extra["videoFiles"] = playable
                o.optJSONObject("finish")?.let { f ->
                    extra["finish"] = f
                    addFinishToHeader(csv, f.getDouble("lat"), f.getDouble("lon"), f.optDouble("headingDeg", -1.0))
                }
                writeMeta(d, meta.copy(durationS = dur, interrupted = true, warnings = w, hasVideo = playable.length() > 0), extra)
                fixed += meta.id
            }
        }
        return fixed
    }

    /** True when [f] is an MP4 whose top-level boxes include the moov index. */
    internal fun hasMoov(f: File): Boolean {
        if (!f.isFile) return false
        RandomAccessFile(f, "r").use { raf ->
            var pos = 0L
            val len = raf.length()
            val hdr = ByteArray(8)
            while (pos + 8 <= len) {
                raf.seek(pos); raf.readFully(hdr)
                var size = ((hdr[0].toLong() and 0xff) shl 24) or ((hdr[1].toLong() and 0xff) shl 16) or
                    ((hdr[2].toLong() and 0xff) shl 8) or (hdr[3].toLong() and 0xff)
                val type = String(hdr, 4, 4, Charsets.US_ASCII)
                if (type == "moov") return true
                if (size == 1L) size = raf.readLong() else if (size == 0L) return false
                if (size < 8) return false
                pos += size
            }
        }
        return false
    }

    /** Tap-at-line finish into an interrupted CSV's header (a normal stop rewrites it). */
    private fun addFinishToHeader(csv: File, lat: Double, lon: Double, heading: Double) {
        if (!csv.isFile) return
        val head = csv.bufferedReader().use { r -> generateSequence { r.readLine() }.takeWhile { it.startsWith("#") }.toList() }
        if (head.any { it.contains("End Point") }) return
        val tmp = File(csv.parentFile, csv.name + ".tmp")
        val line = String.format(Locale.ROOT, "# End Point: %.6f, %.6f  @ %.2f deg\n", lat, lon, if (heading.isNaN()) -1.0 else heading)
        tmp.bufferedWriter().use { w ->
            csv.bufferedReader().use { r ->
                var i = 0
                generateSequence { r.readLine() }.forEach { l -> w.write(l); w.write("\n"); if (i++ == 0) w.write(line) }
            }
        }
        if (!tmp.renameTo(csv)) tmp.delete()
    }

    /** Time of the last complete CSV row (reads only the file's tail). */
    internal fun lastCsvTime(csv: File): Double? {
        if (!csv.isFile || csv.length() == 0L) return null
        RandomAccessFile(csv, "r").use { raf ->
            val len = raf.length()
            val n = minOf(len, 8192L).toInt()
            raf.seek(len - n)
            val buf = ByteArray(n)
            raf.readFully(buf)
            val lines = String(buf).split('\n').map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("#") && !it.startsWith("\"") }
            // The final line may be torn by the crash; take the last one that parses.
            for (line in lines.asReversed()) {
                val cols = line.split(',')
                if (cols.size >= 21) cols[0].toDoubleOrNull()?.let { return it }
            }
        }
        return null
    }

    fun clock(s: Double): String {
        val t = s.toLong().coerceAtLeast(0)
        val h = t / 3600; val m = (t / 60) % 60; val sec = t % 60
        return if (h > 0) String.format(Locale.ROOT, "%d:%02d:%02d", h, m, sec) else String.format(Locale.ROOT, "%d:%02d", m, sec)
    }

    /** "Log-YYYYMMDD-HHMMSS" in local time: the folder name and the start of every base name. */
    fun sessionId(startUtcMillis: Long, zone: ZoneId = ZoneId.systemDefault()): String =
        "Log-" + DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").withZone(zone).format(Instant.ofEpochMilli(startUtcMillis))

    /** TrackAddict-style base name: "Log-20261202-191636 Willamina Loop - 13.28.937". */
    fun baseName(startUtcMillis: Long, track: String?, bestLapS: Double?, zone: ZoneId = ZoneId.systemDefault()): String =
        Core.sessionBaseName(startUtcMillis, zone, track, bestLapS)
}

internal fun openCsvWriter(out: Writer, header: CsvHeader): CsvWriter = Core.csvWriter(out, header)

/** Header lines only (to rewrite a CSV's header after a tap-at-line finish was set). */
internal fun csvHeaderText(header: CsvHeader): String {
    val sw = StringWriter()
    openCsvWriter(sw, header).close()
    return sw.toString()
}

internal fun definitionJson(d: TrackDefinition?): JSONObject? = d?.let {
    JSONObject().put("lat", it.finish.lat).put("lon", it.finish.lon).put("radiusM", it.finish.radiusM)
        .put("headingDeg", it.finish.headingDeg ?: JSONObject.NULL)
}
