package dev.nullsect0r.lapboard

import android.os.ParcelFileDescriptor
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.system.exitProcess

/**
 * Shizuku user service: runs as the shell user (like adb), which can read
 * /sdcard/Android/data/com.hptuners.trackaddict/files. Read-only, and only
 * inside that folder.
 */
class FileService : IFileService.Stub() {
    override fun destroy() {
        exitProcess(0)
    }

    override fun list(dir: String): String {
        val d = File(dir)
        require(allowed(d)) { "outside TrackAddict's folder" }
        val arr = JSONArray()
        d.listFiles()?.filter { it.isFile }?.forEach {
            arr.put(JSONObject().put("name", it.name).put("size", it.length()).put("mtime", it.lastModified()))
        }
        return arr.toString()
    }

    override fun open(path: String): ParcelFileDescriptor {
        val f = File(path)
        require(allowed(f)) { "outside TrackAddict's folder" }
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    private fun allowed(f: File) = f.canonicalPath.startsWith(Recordings.TRACKADDICT_DIR)
}
