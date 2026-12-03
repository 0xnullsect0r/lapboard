package dev.nullsect0r.lapboard.ui.record

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.R

/** design.md dark tokens. The recording screen is always dark (it's in a car, often at night). */
object RecorderColors {
    val bg = Color(0xFF080B0F)
    val panel = Color(0xFF0E1319)
    val panel2 = Color(0xFF131A22)
    val fg = Color(0xFFE6EEF5)
    val muted = Color(0xFF7D8C9B)
    val dim = Color(0xFF4B5866)
    val line = Color(0xFF1A232D)
    val lineStrong = Color(0xFF2A3744)
    val accent = Color(0xFF21D4ED)
    val accentInk = Color(0xFF04161A)
    val crit = Color(0xFFFF4D5E)
    val pb = Color(0xFFB56CFF)
    val ok = Color(0xFF33E07A)
    val slow = Color(0xFFFFD23A)
}

object RecorderType {
    val fira = FontFamily(
        Font(R.font.fira_sans_condensed_regular, FontWeight.Normal),
        Font(R.font.fira_sans_condensed_semibold, FontWeight.SemiBold),
        Font(R.font.fira_sans_condensed_bold, FontWeight.Bold),
        Font(R.font.fira_sans_condensed_extrabold, FontWeight.ExtraBold),
    )

    /** Timing numerals: heavy italic condensed, tabular so digits don't jiggle as they change. */
    val timing = TextStyle(
        fontFamily = fira, fontWeight = FontWeight.ExtraBold, fontStyle = FontStyle.Italic,
        fontFeatureSettings = "tnum", letterSpacing = 0.em,
    )

    /** Labels/tags: small, uppercase, tracked out, quiet. */
    val label = TextStyle(
        fontFamily = fira, fontWeight = FontWeight.Bold, fontSize = 13.sp, letterSpacing = 0.14.em,
    )
}
