package dev.nullsect0r.lapboard

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import org.json.JSONArray
import java.io.InputStream

/** One file of a recording, and how to read it. */
data class RecFile(val name: String, val size: Long, val mtime: Long, val source: String, val ref: String)

/** A TrackAddict recording: "Log-YYYYMMDD-HHMMSS <track> - <lap>" + .csv/.mp4/.tad/.txt */
data class Recording(val base: String, val files: List<RecFile>) {
    val id: String get() = ID.find(base)?.value ?: base
    val track: String get() = NAME.find(base)?.groupValues?.get(1)?.trim().orEmpty()
    val lap: String get() = NAME.find(base)?.groupValues?.get(2).orEmpty()
    val csv get() = files.firstOrNull { it.name.endsWith(".csv", true) }
    val video get() = files.firstOrNull { it.name.endsWith(".mp4", true) || it.name.endsWith(".mov", true) }
    val totalSize get() = files.sumOf { it.size }
    val newest get() = files.maxOfOrNull { it.mtime } ?: 0L
    val startedAt: String
        get() = DATE.find(base)?.destructured?.let { (y, mo, d, h, mi) -> "$y-$mo-$d $h:$mi" }.orEmpty()

    companion object {
        private val ID = Regex("^Log-\\d{8}-\\d{6}")
        private val NAME = Regex("^Log-\\d{8}-\\d{6}\\s+(.*?)(?:\\s+-\\s+([\\d:.]+))?$")
        private val DATE = Regex("^Log-(\\d{4})(\\d{2})(\\d{2})-(\\d{2})(\\d{2})")
    }
}

object Recordings {
    const val TRACKADDICT_DIR = "/storage/emulated/0/Android/data/com.hptuners.trackaddict/files"

    /** The Shizuku file service only reads inside TrackAddict's folder (not "files2", not "../"). */
    fun insideTrackAddict(canonicalPath: String) =
        canonicalPath == TRACKADDICT_DIR || canonicalPath.startsWith("$TRACKADDICT_DIR/")

    private val EXT = Regex("\\.(csv|mp4|mov|tad|txt)$", RegexOption.IGNORE_CASE)

    fun group(files: List<RecFile>): List<Recording> =
        files.filter { EXT.containsMatchIn(it.name) && it.name.startsWith("Log-") }
            .groupBy { it.name.replace(EXT, "") }
            .map { (base, fs) -> Recording(base, fs.sortedBy { it.name }) }
            .sortedByDescending { it.base }

    /** Recordings in TrackAddict's folder, read through Shizuku. */
    suspend fun fromTrackAddict(): List<Recording> {
        val svc = ShizukuBridge.files()
        val arr = JSONArray(svc.list(TRACKADDICT_DIR))
        val files = (0 until arr.length()).map {
            val o = arr.getJSONObject(it)
            RecFile(o.getString("name"), o.getLong("size"), o.getLong("mtime"), "shizuku", "$TRACKADDICT_DIR/${o.getString("name")}")
        }
        return group(files)
    }

    /** Files shared to the app (from TrackAddict's share menu or a file manager). */
    fun fromShared(context: Context, uris: List<Uri>): List<Recording> {
        val files = uris.mapNotNull { uri ->
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (!c.moveToFirst()) return@use null
                RecFile(c.getString(0) ?: return@use null, c.getLong(1), System.currentTimeMillis(), "uri", uri.toString())
            }
        }
        return group(files)
    }

    suspend fun open(context: Context, f: RecFile): InputStream = when (f.source) {
        "shizuku" -> android.os.ParcelFileDescriptor.AutoCloseInputStream(ShizukuBridge.files().open(f.ref))
        "file" -> java.io.File(f.ref).inputStream()
        else -> context.contentResolver.openInputStream(Uri.parse(f.ref)) ?: error("can't open ${f.name}")
    }
}
