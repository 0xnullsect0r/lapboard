package dev.nullsect0r.lapboard.data

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import dev.nullsect0r.lapboard.core.Core
import java.io.File

enum class ExportKind(val label: String, val ext: String, val mime: String, val sub: String) {
    CSV("RaceRender CSV", "csv", "text/csv", "TrackAddict-compatible log for RaceRender and the website"),
    GPX("GPX", "gpx", "application/gpx+xml", "GPS track for maps and Strava-style tools"),
    KML("KML", "kml", "application/vnd.google-earth.kml+xml", "Google Earth line"),
    VBO("VBO", "vbo", "application/octet-stream", "Racelogic VBOX format for Circuit Tools"),
    VIDEO("Video", "mp4", "video/mp4", "The original recording"),
}

/** Builds export files (via :core) and hands them to the Android share sheet through FileProvider. */
object Exports {
    fun authority(ctx: Context) = ctx.packageName + ".files"

    /** The file to share for [kind]; GPX/KML/VBO are written to cache/exports. Throws with a readable message. */
    fun file(ctx: Context, s: SessionEntity, kind: ExportKind): File {
        val dir = File(s.dir)
        when (kind) {
            ExportKind.CSV -> return File(dir, s.csvName ?: error("This session has no CSV."))
            ExportKind.VIDEO -> return File(dir, s.videoName ?: error("This session has no video on the phone."))
            else -> Unit
        }
        val csv = File(dir, s.csvName ?: error("This session has no CSV."))
        val fixes = csv.reader().use { Core.readFixes(it) }
        if (fixes.isEmpty()) error("No GPS fixes to export.")
        val outDir = File(ctx.cacheDir, "exports").apply { mkdirs() }
        val out = File(outDir, "${s.base}.${kind.ext}")
        val name = s.title ?: s.displayTrack
        out.writer().use { w ->
            when (kind) {
                ExportKind.GPX -> Core.exportGpx(fixes, name, w)
                ExportKind.KML -> Core.exportKml(fixes, name, w)
                ExportKind.VBO -> Core.exportVbo(fixes, w)
                else -> Unit
            }
        }
        return out
    }

    fun share(ctx: Context, files: List<File>, mime: String, title: String) {
        val uris = files.map { FileProvider.getUriForFile(ctx, authority(ctx), it) }
        val intent = if (uris.size == 1) {
            Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris[0])
        } else {
            Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris))
        }
        intent.type = mime
        intent.clipData = ClipData.newRawUri(title, uris[0]).apply { uris.drop(1).forEach { addItem(ClipData.Item(it)) } }
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        ctx.startActivity(Intent.createChooser(intent, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
