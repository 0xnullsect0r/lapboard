package dev.nullsect0r.lapboard.ui.record

import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.R
import dev.nullsect0r.lapboard.ui.theme.DarkColors

/** The app's brand palette ([DarkColors], aricummings.com tokens). The recording screen is always dark: it's in a car, often at night. */
object RecorderColors {
    val bg = DarkColors.bg
    val panel = DarkColors.panel
    val panel2 = DarkColors.panel2
    val fg = DarkColors.fg
    val muted = DarkColors.muted
    val dim = DarkColors.dim
    val line = DarkColors.line
    val lineStrong = DarkColors.lineStrong
    val accent = DarkColors.accent
    val accentBright = DarkColors.accentBright
    val accentInk = DarkColors.accentInk
    val crit = DarkColors.crit
    val pb = DarkColors.pb
    val ok = DarkColors.ok
    val slow = DarkColors.slow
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
