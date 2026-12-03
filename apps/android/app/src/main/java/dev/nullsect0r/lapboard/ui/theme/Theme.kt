package dev.nullsect0r.lapboard.ui.theme

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import dev.nullsect0r.lapboard.R

/**
 * design.md tokens, the same names and values as the website's CSS variables
 * (apps/web/app/globals.css). Neutral graphite, one signal colour (accent) for what
 * you can act on; pb / ok / slow / crit are data colours and mean something.
 */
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
    val accentSoft: Color,
    val crit: Color,
    val pb: Color,
    val ok: Color,
    val slow: Color,
    val isDark: Boolean,
) {
    /** Text drawn on a data-colour fill (sector cells, banners): the page background, ≥ 4.5:1 on every fill. */
    val onData: Color get() = bg
}

val DarkColors = LapboardColors(
    bg = Color(0xFF0C0E11),
    panel = Color(0xFF13161B),
    panel2 = Color(0xFF1A1E24),
    fg = Color(0xFFE8EBEF),
    muted = Color(0xFF9AA3AE),
    dim = Color(0xFF7A838F),
    line = Color(0xFF22272E),
    lineStrong = Color(0xFF313842),
    accent = Color(0xFF2CC9DE),
    accentInk = Color(0xFF03161A),
    accentSoft = Color(0x1F2CC9DE),
    crit = Color(0xFFF2555A),
    pb = Color(0xFFB57BFF),
    ok = Color(0xFF3DD68C),
    slow = Color(0xFFF2C94C),
    isDark = true,
)

val LightColors = LapboardColors(
    bg = Color(0xFFF5F6F8),
    panel = Color(0xFFFFFFFF),
    panel2 = Color(0xFFECEEF1),
    fg = Color(0xFF121519),
    muted = Color(0xFF535C67),
    dim = Color(0xFF67707B),
    line = Color(0xFFE0E3E7),
    lineStrong = Color(0xFFC6CCD3),
    accent = Color(0xFF007A8C),
    accentInk = Color(0xFFFFFFFF),
    accentSoft = Color(0x1A007A8C),
    crit = Color(0xFFC42A3A),
    pb = Color(0xFF7634C4),
    ok = Color(0xFF11794A),
    slow = Color(0xFF8A6700),
    isDark = false,
)

/** Numerals only: every time, delta, speed and readout. Upright, tabular. */
val FiraCondensed = FontFamily(
    Font(R.font.fira_sans_condensed_regular, FontWeight.Normal),
    Font(R.font.fira_sans_condensed_semibold, FontWeight.SemiBold),
    Font(R.font.fira_sans_condensed_bold, FontWeight.Bold),
    Font(R.font.fira_sans_condensed_extrabold, FontWeight.ExtraBold),
)

/** The interface voice. */
val FiraSans = FontFamily(
    Font(R.font.fira_sans_regular, FontWeight.Normal),
    Font(R.font.fira_sans_medium, FontWeight.Medium),
    Font(R.font.fira_sans_semibold, FontWeight.SemiBold),
)

/**
 * Type roles from design.md: two voices. Fira Sans in sentence case for the interface,
 * Fira Sans Condensed (upright, tabular lining figures) for numbers. No uppercase except
 * the wordmark, no italics, normal tracking.
 */
object LbType {
    /** Times, deltas, speeds, counts. */
    fun timing(size: TextUnit, weight: FontWeight = FontWeight.SemiBold) = TextStyle(
        fontFamily = FiraCondensed,
        fontWeight = weight,
        fontSize = size,
        lineHeight = size * 1.15f,
        fontFeatureSettings = "tnum, lnum",
    )

    /** Page title (one per screen). */
    fun heading(size: TextUnit = 26.sp) = TextStyle(
        fontFamily = FiraSans,
        fontWeight = FontWeight.SemiBold,
        fontSize = size,
        lineHeight = size * 1.2f,
        letterSpacing = (-0.01).em,
    )

    /** Section heading. */
    val section = TextStyle(fontFamily = FiraSans, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, lineHeight = 24.sp)

    /** Field and column labels: 12 sp, medium, muted by the caller, sentence case. */
    val label = TextStyle(fontFamily = FiraSans, fontWeight = FontWeight.Medium, fontSize = 12.sp, lineHeight = 16.sp)
    val labelBold = label.copy(fontWeight = FontWeight.SemiBold)

    val body = TextStyle(fontFamily = FiraSans, fontWeight = FontWeight.Normal, fontSize = 15.sp, lineHeight = 22.sp)
    val bodySmall = TextStyle(fontFamily = FiraSans, fontWeight = FontWeight.Normal, fontSize = 13.sp, lineHeight = 19.sp)
    val bodyStrong = TextStyle(fontFamily = FiraSans, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 22.sp)
    val title = TextStyle(fontFamily = FiraSans, fontWeight = FontWeight.SemiBold, fontSize = 17.sp, lineHeight = 22.sp)

    /** Buttons, tabs, segmented controls. */
    val control = TextStyle(fontFamily = FiraSans, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 20.sp)

    /** Ids, coordinates, the pairing code. */
    val mono = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, lineHeight = 18.sp)

    /** LAPBOARD: the only uppercase text. */
    val wordmark = TextStyle(fontFamily = FiraCondensed, fontWeight = FontWeight.SemiBold, fontSize = 17.sp, letterSpacing = 0.14.em)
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
    // System bar icons follow the app's theme, not the system's (Settings → Theme can differ).
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        }
    }
    val scheme = if (dark) {
        darkColorScheme(
            primary = c.accent, onPrimary = c.accentInk, primaryContainer = c.panel2, onPrimaryContainer = c.fg,
            secondary = c.accent, onSecondary = c.accentInk, secondaryContainer = c.panel2, onSecondaryContainer = c.fg,
            background = c.bg, onBackground = c.fg, surface = c.panel, onSurface = c.fg,
            surfaceVariant = c.panel2, onSurfaceVariant = c.muted, outline = c.lineStrong, outlineVariant = c.line,
            error = c.crit, onError = c.bg, surfaceTint = Color.Transparent,
            surfaceContainerLowest = c.bg, surfaceContainerLow = c.panel, surfaceContainer = c.panel,
            surfaceContainerHigh = c.panel2, surfaceContainerHighest = c.panel2, inverseSurface = c.fg, inverseOnSurface = c.bg,
            scrim = Color(0xB3000000),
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
            scrim = Color(0x80121519),
        )
    }
    val type = Typography(
        bodyLarge = LbType.body, bodyMedium = LbType.bodySmall, bodySmall = LbType.bodySmall.copy(fontSize = 12.sp),
        titleLarge = LbType.heading(22.sp), titleMedium = LbType.title, titleSmall = LbType.bodyStrong,
        labelLarge = LbType.control, labelMedium = LbType.label, labelSmall = LbType.label,
        headlineSmall = LbType.heading(24.sp), headlineMedium = LbType.heading(28.sp), headlineLarge = LbType.heading(32.sp),
    )
    CompositionLocalProvider(LocalLb provides c) {
        MaterialTheme(colorScheme = scheme, typography = type, content = content)
    }
}
