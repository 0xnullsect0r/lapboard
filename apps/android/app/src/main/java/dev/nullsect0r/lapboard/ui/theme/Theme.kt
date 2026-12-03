package dev.nullsect0r.lapboard.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.R

/** design.md tokens. Same names as the website's CSS variables. */
@Immutable
data class LapboardColors(
    val bg: Color,
    val panel: Color,
    val panel2: Color,
    val fg: Color,
    val muted: Color,
    val dim: Color,
    val line: Color,
    val lineStrong: Color,
    val accent: Color,
    val accentInk: Color,
    val crit: Color,
    val pb: Color,
    val ok: Color,
    val slow: Color,
    val isDark: Boolean,
) {
    /** Text drawn on a data-colour fill (sector chips, banners). */
    val onData: Color get() = if (isDark) Color(0xFF080B0F) else Color.White
}

val DarkColors = LapboardColors(
    bg = Color(0xFF080B0F),
    panel = Color(0xFF0E1319),
    panel2 = Color(0xFF131A22),
    fg = Color(0xFFE6EEF5),
    muted = Color(0xFF7D8C9B),
    dim = Color(0xFF4B5866),
    line = Color(0xFF1A232D),
    lineStrong = Color(0xFF2A3744),
    accent = Color(0xFF21D4ED),
    accentInk = Color(0xFF04161A),
    crit = Color(0xFFFF4D5E),
    pb = Color(0xFFB56CFF),
    ok = Color(0xFF33E07A),
    slow = Color(0xFFFFD23A),
    isDark = true,
)

val LightColors = LapboardColors(
    bg = Color(0xFFEEF3F7),
    panel = Color(0xFFFFFFFF),
    panel2 = Color(0xFFF3F7FA),
    fg = Color(0xFF0C141C),
    muted = Color(0xFF5A6876),
    dim = Color(0xFF93A1AE),
    line = Color(0xFFDBE3EA),
    lineStrong = Color(0xFFC3CFD9),
    accent = Color(0xFF0093A8),
    accentInk = Color(0xFFFFFFFF),
    crit = Color(0xFFD42C3E),
    pb = Color(0xFF7D32C8),
    ok = Color(0xFF138A47),
    slow = Color(0xFF9A7400),
    isDark = false,
)

val FiraCondensed = FontFamily(
    Font(R.font.fira_sans_condensed_regular, FontWeight.Normal),
    Font(R.font.fira_sans_condensed_semibold, FontWeight.SemiBold),
    Font(R.font.fira_sans_condensed_bold, FontWeight.Bold),
    Font(R.font.fira_sans_condensed_bold_italic, FontWeight.Bold, FontStyle.Italic),
    Font(R.font.fira_sans_condensed_extrabold, FontWeight.ExtraBold),
    Font(R.font.fira_sans_condensed_extrabold_italic, FontWeight.ExtraBold, FontStyle.Italic),
)

val PlexSans = FontFamily(
    Font(R.font.plex_sans_regular, FontWeight.Normal),
    Font(R.font.plex_sans_medium, FontWeight.Medium),
    Font(R.font.plex_sans_semibold, FontWeight.SemiBold),
)

/** Type roles from design.md. */
object LbType {
    /** Lap times, deltas, speeds: heavy italic condensed with tabular figures. */
    fun timing(size: TextUnit) = TextStyle(
        fontFamily = FiraCondensed,
        fontWeight = FontWeight.ExtraBold,
        fontStyle = FontStyle.Italic,
        fontSize = size,
        lineHeight = size * 1.05f,
        fontFeatureSettings = "tnum",
    )

    /** Page and card headings (callers uppercase the text). */
    fun heading(size: TextUnit) = TextStyle(
        fontFamily = FiraCondensed,
        fontWeight = FontWeight.ExtraBold,
        fontStyle = FontStyle.Italic,
        fontSize = size,
        lineHeight = size * 1.05f,
        letterSpacing = 0.01.em,
    )

    /** Small uppercase labels and tags, +0.14em. */
    val label = TextStyle(
        fontFamily = FiraCondensed,
        fontWeight = FontWeight.SemiBold,
        fontSize = 12.sp,
        lineHeight = 14.sp,
        letterSpacing = 0.14.em,
    )
    val labelBold = label.copy(fontWeight = FontWeight.Bold)

    val body = TextStyle(fontFamily = PlexSans, fontWeight = FontWeight.Normal, fontSize = 15.sp, lineHeight = 22.sp)
    val bodySmall = TextStyle(fontFamily = PlexSans, fontWeight = FontWeight.Normal, fontSize = 13.sp, lineHeight = 19.sp)
    val bodyStrong = TextStyle(fontFamily = PlexSans, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 22.sp)
    val title = TextStyle(fontFamily = PlexSans, fontWeight = FontWeight.SemiBold, fontSize = 17.sp, lineHeight = 22.sp)
    val mono = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, lineHeight = 18.sp)
}

val LocalLb = staticCompositionLocalOf { DarkColors }

/** Shorthand: `Lb.c.accent`. */
object Lb {
    val c: LapboardColors @Composable get() = LocalLb.current
}

enum class ThemeChoice { SYSTEM, DARK, LIGHT }

@Composable
fun LapboardTheme(choice: ThemeChoice = ThemeChoice.SYSTEM, content: @Composable () -> Unit) {
    val dark = when (choice) {
        ThemeChoice.SYSTEM -> isSystemInDarkTheme()
        ThemeChoice.DARK -> true
        ThemeChoice.LIGHT -> false
    }
    val c = if (dark) DarkColors else LightColors
    val scheme = if (dark) {
        darkColorScheme(
            primary = c.accent, onPrimary = c.accentInk, primaryContainer = c.panel2, onPrimaryContainer = c.fg,
            secondary = c.accent, onSecondary = c.accentInk, secondaryContainer = c.panel2, onSecondaryContainer = c.fg,
            background = c.bg, onBackground = c.fg, surface = c.panel, onSurface = c.fg,
            surfaceVariant = c.panel2, onSurfaceVariant = c.muted, outline = c.lineStrong, outlineVariant = c.line,
            error = c.crit, onError = c.accentInk, surfaceTint = Color.Transparent,
            surfaceContainerLowest = c.bg, surfaceContainerLow = c.panel, surfaceContainer = c.panel,
            surfaceContainerHigh = c.panel2, surfaceContainerHighest = c.panel2, inverseSurface = c.fg, inverseOnSurface = c.bg,
            scrim = Color(0xCC000000),
        )
    } else {
        lightColorScheme(
            primary = c.accent, onPrimary = c.accentInk, primaryContainer = c.panel2, onPrimaryContainer = c.fg,
            secondary = c.accent, onSecondary = c.accentInk, secondaryContainer = c.panel2, onSecondaryContainer = c.fg,
            background = c.bg, onBackground = c.fg, surface = c.panel, onSurface = c.fg,
            surfaceVariant = c.panel2, onSurfaceVariant = c.muted, outline = c.lineStrong, outlineVariant = c.line,
            error = c.crit, onError = Color.White, surfaceTint = Color.Transparent,
            surfaceContainerLowest = c.panel, surfaceContainerLow = c.panel, surfaceContainer = c.panel,
            surfaceContainerHigh = c.panel2, surfaceContainerHighest = c.panel2, inverseSurface = c.fg, inverseOnSurface = c.bg,
            scrim = Color(0x99000000),
        )
    }
    val type = Typography(
        bodyLarge = LbType.body, bodyMedium = LbType.bodySmall, bodySmall = LbType.bodySmall.copy(fontSize = 12.sp),
        titleLarge = LbType.heading(24.sp), titleMedium = LbType.title, titleSmall = LbType.bodyStrong,
        labelLarge = LbType.labelBold.copy(fontSize = 14.sp), labelMedium = LbType.label, labelSmall = LbType.label.copy(fontSize = 11.sp),
        headlineSmall = LbType.heading(26.sp), headlineMedium = LbType.heading(30.sp), headlineLarge = LbType.heading(36.sp),
    )
    CompositionLocalProvider(LocalLb provides c) {
        MaterialTheme(colorScheme = scheme, typography = type, content = content)
    }
}
