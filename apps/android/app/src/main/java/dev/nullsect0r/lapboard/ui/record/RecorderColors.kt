package dev.nullsect0r.lapboard.ui.record

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.R

/** design.md dark tokens (same values as the website's dark theme). The recording screen is always dark: it's in a car, often at night. */
object RecorderColors {
    val bg = Color(0xFF0C0E11)
    val panel = Color(0xFF13161B)
    val panel2 = Color(0xFF1A1E24)
    val fg = Color(0xFFE8EBEF)
    val muted = Color(0xFF9AA3AE)
    val dim = Color(0xFF7A838F)
    val line = Color(0xFF22272E)
    val lineStrong = Color(0xFF313842)
    val accent = Color(0xFF2CC9DE)
    val accentInk = Color(0xFF03161A)
    val crit = Color(0xFFF2555A)
    val pb = Color(0xFFB57BFF)
    val ok = Color(0xFF3DD68C)
    val slow = Color(0xFFF2C94C)
}

/**
 * In-car type. Numerals are Fira Sans Condensed Bold, upright and tabular: at arm's length an
 * upright figure keeps its shape (a slanted 1 and 7 blur together) and tabular widths stop the
 * numbers jiggling as they change. Weight, not slant, carries the emphasis here.
 */
object RecorderType {
    val fira = FontFamily(
        Font(R.font.fira_sans_condensed_regular, FontWeight.Normal),
        Font(R.font.fira_sans_condensed_semibold, FontWeight.SemiBold),
        Font(R.font.fira_sans_condensed_bold, FontWeight.Bold),
        Font(R.font.fira_sans_condensed_extrabold, FontWeight.ExtraBold),
    )
    private val sans = FontFamily(
        Font(R.font.fira_sans_regular, FontWeight.Normal),
        Font(R.font.fira_sans_medium, FontWeight.Medium),
        Font(R.font.fira_sans_semibold, FontWeight.SemiBold),
    )

    /** Timing numerals: bold condensed, upright, tabular lining figures. */
    val timing = TextStyle(fontFamily = fira, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum, lnum", letterSpacing = 0.em)

    /** Labels: sentence case Fira Sans, larger than on other screens because they're read at a glance. */
    val label = TextStyle(fontFamily = sans, fontWeight = FontWeight.Medium, fontSize = 15.sp, letterSpacing = 0.em)
}
