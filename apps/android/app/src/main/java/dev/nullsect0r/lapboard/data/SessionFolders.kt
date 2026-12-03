package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.SessionMeta
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** The phone's own edits to a session, kept next to the recorder's session.json. */
data class SessionEdits(
    val title: String? = null,
    val trackId: Long? = null,
    val trackName: String? = null,
    val trackChanged: Boolean = false,
    /** Best lap and lap count from the last local analysis (review/summary), for the list. */
    val bestLapS: Double? = null,
    val laps: Int? = null,
)

/**
 * Reads and edits session folders: `<files>/sessions/<id>/` with `<base>.csv`, `<base>.mp4`,
 * `session.json` (the recorder's [SessionMeta]) and `app.json` ([SessionEdits]).
 */
class SessionFolders(val root: File) {
    init {
        root.mkdirs()
    }

    fun dir(id: String) = File(root, id)

    fun scan(): List<SessionEntity> = (root.listFiles() ?: emptyArray())
        .filter { it.isDirectory }
        .mapNotNull { runCatching { read(it) }.getOrNull() }
        .sortedByDescending { it.startedAt }

    /** One folder → index row. A folder without session.json (an import, or a crash before the first write) is described from its file names. */
    fun read(dir: File): SessionEntity? {
        val files = dir.listFiles()?.filter { it.isFile } ?: return null
        val csv = files.filter { it.name.endsWith(".csv", true) }.maxByOrNull { it.length() }
        val video = files.filter { it.name.endsWith(".mp4", true) || it.name.endsWith(".mov", true) }.maxByOrNull { it.length() }
        val metaFile = File(dir, META)
        val meta = if (metaFile.isFile) runCatching { parseMeta(metaFile.readText()) }.getOrNull() else null
        if (meta == null && csv == null && video == null) return null
        val edits = readEdits(dir)
        val base = meta?.base ?: (csv ?: video)!!.name.substringBeforeLast('.')
        val id = meta?.id ?: Regex("^Log-\\d{8}-\\d{6}").find(base)?.value ?: dir.name
        val fromName = Regex("^Log-\\d{8}-\\d{6}\\s+(.*?)(?:\\s+-\\s+([\\d:.]+))?$").find(base)
        val nameTrack = fromName?.groupValues?.get(1)?.trim()?.takeIf { it.isNotEmpty() }
        val nameLap = fromName?.groupValues?.get(2)?.takeIf { it.isNotEmpty() }?.let { parseLap(it) }
        return SessionEntity(
            id = id,
            base = base,
            dir = dir.absolutePath,
            startedAt = meta?.startedAtUtcMillis ?: Fmt.startFromId(id) ?: dir.lastModified(),
            durationS = meta?.durationS ?: 0.0,
            mode = meta?.mode?.name ?: RecordMode.CIRCUIT.name,
            trackId = if (edits.trackChanged) edits.trackId else meta?.trackId,
            trackName = if (edits.trackChanged) edits.trackName else if (meta != null) meta.trackName else nameTrack,
            title = edits.title,
            laps = edits.laps ?: meta?.laps ?: 0,
            bestLapS = if (edits.laps != null) edits.bestLapS else meta?.bestLapS ?: nameLap,
            hasVideo = video != null,
            interrupted = meta?.interrupted ?: false,
            warnings = meta?.warnings?.joinToString("\n").orEmpty(),
            csvName = csv?.name,
            csvSize = csv?.length() ?: 0,
            videoName = video?.name,
            videoSize = video?.length() ?: 0,
            totalSize = files.sumOf { it.length() },
            appVersion = meta?.appVersion,
        )
    }

    fun readEdits(dir: File): SessionEdits {
        val f = File(dir, EDITS)
        if (!f.isFile) return SessionEdits()
        return runCatching {
            val o = JSONObject(f.readText())
            SessionEdits(
                title = if (o.isNull("title")) null else o.optString("title").takeIf { it.isNotBlank() },
                trackId = if (o.has("trackId") && !o.isNull("trackId")) o.getLong("trackId") else null,
                trackName = o.optString("trackName").takeIf { it.isNotBlank() && !o.isNull("trackName") },
                trackChanged = o.optBoolean("trackChanged"),
                bestLapS = if (o.has("bestLapS") && !o.isNull("bestLapS")) o.getDouble("bestLapS") else null,
                laps = if (o.has("laps") && !o.isNull("laps")) o.getInt("laps") else null,
            )
        }.getOrDefault(SessionEdits())
    }

    fun writeEdits(id: String, e: SessionEdits) {
        val o = JSONObject()
            .put("title", e.title ?: JSONObject.NULL)
            .put("trackId", e.trackId ?: JSONObject.NULL)
            .put("trackName", e.trackName ?: JSONObject.NULL)
            .put("trackChanged", e.trackChanged)
            .put("bestLapS", e.bestLapS ?: JSONObject.NULL)
            .put("laps", e.laps ?: JSONObject.NULL)
        val f = File(dir(id), EDITS)
        val tmp = File(f.parentFile, "$EDITS.tmp")
        tmp.writeText(o.toString(2))
        tmp.renameTo(f)
    }

    fun delete(id: String): Boolean = dir(id).deleteRecursively()

    fun deleteVideo(id: String) {
        dir(id).listFiles()?.filter { it.name.endsWith(".mp4", true) || it.name.endsWith(".mov", true) }?.forEach { it.delete() }
    }

    fun usedBytes(): Long = root.walkTopDown().filter { it.isFile }.sumOf { it.length() }

    companion object {
        const val META = "session.json"
        const val EDITS = "app.json"

        fun parseLap(s: String): Double? {
            // TrackAddict writes "13.28.937" (m.ss.fff) or "59.123"
            val parts = s.split('.', ':')
            return runCatching {
                when (parts.size) {
                    3 -> parts[0].toInt() * 60 + parts[1].toInt() + ("0." + parts[2]).toDouble()
                    2 -> parts[0].toInt() + ("0." + parts[1]).toDouble()
                    else -> null
                }
            }.getOrNull()
        }

        /** session.json → [SessionMeta]: the recorder's reader, or a tolerant one for older/partial files. */
        fun parseMeta(json: String): SessionMeta =
            runCatching { dev.nullsect0r.lapboard.recorder.SessionStore.metaFromJson(JSONObject(json)) }.getOrElse { parseMetaTolerant(json) }

        fun parseMetaTolerant(json: String): SessionMeta {
            val o = JSONObject(json)
            fun dbl(k: String) = if (!o.has(k) || o.isNull(k)) null else o.optDouble(k).takeUnless { it.isNaN() }
            fun lng(k: String) = if (!o.has(k) || o.isNull(k)) null else o.optLong(k)
            val id = o.getString("id")
            return SessionMeta(
                id = id,
                base = o.optString("base", id).ifBlank { id },
                startedAtUtcMillis = lng("startedAtUtcMillis") ?: Fmt.startFromId(id) ?: 0L,
                durationS = dbl("durationS") ?: 0.0,
                mode = runCatching { RecordMode.valueOf(o.optString("mode", "CIRCUIT").uppercase()) }.getOrDefault(RecordMode.CIRCUIT),
                trackId = lng("trackId"),
                trackName = if (o.isNull("trackName")) null else o.optString("trackName").takeIf { it.isNotBlank() },
                laps = o.optInt("laps", 0),
                bestLapS = dbl("bestLapS"),
                hasVideo = o.optBoolean("hasVideo", false),
                interrupted = o.optBoolean("interrupted", false),
                warnings = o.optJSONArray("warnings")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList(),
                appVersion = o.optString("appVersion", ""),
            )
        }

        fun metaJson(m: SessionMeta): String = JSONObject()
            .put("id", m.id).put("base", m.base).put("startedAtUtcMillis", m.startedAtUtcMillis).put("durationS", m.durationS)
            .put("mode", m.mode.name).put("trackId", m.trackId ?: JSONObject.NULL).put("trackName", m.trackName ?: JSONObject.NULL)
            .put("laps", m.laps).put("bestLapS", m.bestLapS ?: JSONObject.NULL).put("hasVideo", m.hasVideo)
            .put("interrupted", m.interrupted).put("warnings", JSONArray(m.warnings)).put("appVersion", m.appVersion)
            .toString(2)
    }
}
