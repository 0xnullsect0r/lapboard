package dev.nullsect0r.lapboard.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

/**
 * One icon family for the whole app: the website's Lucide shapes (24 × 24, 1.75 stroke,
 * round caps). Tinted by the caller; filled glyphs only where Lucide fills (play, pause).
 */
object LbIcons {
    private fun icon(name: String, vararg paths: String, filled: Boolean = false): ImageVector {
        val b = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f)
        paths.forEach { d ->
            val nodes = PathParser().parsePathString(d).toNodes()
            if (filled) b.addPath(nodes, fill = SolidColor(Color.Black))
            else b.addPath(
                nodes, stroke = SolidColor(Color.Black), strokeLineWidth = 1.75f,
                strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round,
            )
        }
        return b.build()
    }

    private fun circle(cx: Float, cy: Float, r: Float) = "M${cx - r} ${cy}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0"

    // Navigation
    val Record = icon("record", circle(12f, 12f, 9f), circle(12f, 12f, 3.5f))
    val Sessions = icon("sessions", "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01")
    val Tracks = icon("tracks", circle(6f, 19f, 3f), "M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15", circle(18f, 5f, 3f))
    val Settings = icon("settings", "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4")

    // Actions
    val Back = icon("back", "m12 19-7-7 7-7", "M19 12H5")
    val ChevronRight = icon("chevron-right", "m9 18 6-6-6-6")
    val ChevronDown = icon("chevron-down", "m6 9 6 6 6-6")
    val More = icon("more", circle(12f, 5f, 1f), circle(12f, 12f, 1f), circle(12f, 19f, 1f))
    val Close = icon("close", "M18 6 6 18", "m6 6 12 12")
    val Check = icon("check", "M20 6 9 17l-5-5")
    val Plus = icon("plus", "M5 12h14", "M12 5v14")
    val Minus = icon("minus", "M5 12h14")
    val Upload = icon("upload", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m17 8-5-5-5 5", "M12 3v12")
    val Share = icon("share", "M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8", "m16 6-4-4-4 4", "M12 2v13")
    val Trash = icon("trash", "M3 6h18", "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6", "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2")
    val Search = icon("search", circle(11f, 11f, 7f), "m20 20-4.35-4.35")
    val Locate = icon("locate", "M2 12h3M19 12h3M12 2v3M12 19v3", circle(12f, 12f, 7f), circle(12f, 12f, 3f))
    val MapPin = icon("map-pin", "M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z", circle(12f, 10f, 3f))
    val Ban = icon("ban", circle(12f, 12f, 10f), "m4.9 4.9 14.2 14.2")
    val Play = icon("play", "M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z", filled = true)
    val Pause = icon("pause", "M6 4h4v16H6zM14 4h4v16h-4z", filled = true)
    val External = icon("external", "M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6")

    // State
    val Alert = icon("alert", circle(12f, 12f, 10f), "M12 8v4", "M12 16h.01")
    val Warning = icon("warning", "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z", "M12 9v4", "M12 17h.01")
    val Info = icon("info", circle(12f, 12f, 10f), "M12 16v-4", "M12 8h.01")
    val VideoOff = icon("video-off", "M10.66 6H14a2 2 0 0 1 2 2v2.34l1 1L22 8v8", "M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2", "m2 2 20 20")
    val Unchecked = icon("unchecked", circle(12f, 12f, 9f))
    val Checked = icon("checked", circle(12f, 12f, 9f), "m8.5 12 2.5 2.5 4.5-5")
}
