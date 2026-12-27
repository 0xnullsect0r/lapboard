package dev.nullsect0r.lapboard.ui.theme

import android.app.Activity
import androidx.compose.material3.MaterialTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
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
import androidx.compose.ui.unit.dp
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
    /** Fills, lines and markers you can act on (with [accentInk] text on a fill). */
    val accent: Color,
    /** Accent text, links, icons and selected marks: ≥ 4.5:1 on every surface. */
    val accentBright: Color,
    val accentInk: Color,
    val accentSoft: Color,
    val crit: Color,
    val pb: Color,
    val ok: Color,
    val slow: Color,
) {
    /** Text drawn on a data-colour fill (sector cells, banners): the page background, ≥ 4.5:1 on every fill. */
    val onData: Color get() = bg
}

/**
 * The aricummings.com brand tokens (packages/brand tokens.css, vendored in
 * apps/web/vendor/brand): the same ground, text and lines as every one of Ari's sites, with
 * Lapboard's darker-blue accent pair. Timing colours (pb / ok / slow) are the shared data tokens.
 * BrandPaletteTest keeps these in step with tokens.json.
 */
val DarkColors = LapboardColors(
    bg = Color(0xFF070907), // ink
    panel = Color(0xFF0D100D), // ink-2
    panel2 = Color(0xFF151914), // ink-3
    fg = Color(0xFFE2DAC2), // bone
    muted = Color(0xFFB2AC94), // paper
    dim = Color(0xFF8C8972), // label
    line = Color(0xFF262A22), // line
    lineStrong = Color(0xFF5F6357), // line-strong
    accent = Color(0xFF3C77E0), // accent-lapboard
    accentBright = Color(0xFF6E98EE), // accent-lapboard-bright
    accentInk = Color(0xFF070907), // ink on an accent fill
    accentSoft = Color(0x1F3C77E0),
    crit = Color(0xFFE5705C), // danger
    pb = Color(0xFFB57BFF), // data-best
    ok = Color(0xFF3DD68C), // data-usual
    slow = Color(0xFFF2C94C), // data-slow
)

/** The brand's mono (aricummings.com): the name, headings, labels, controls and every number. Tabular by design. */
val PlexMono = FontFamily(
    Font(R.font.plex_mono_regular, FontWeight.Normal),
    Font(R.font.plex_mono_medium, FontWeight.Medium),
    Font(R.font.plex_mono_semibold, FontWeight.SemiBold),
    Font(R.font.plex_mono_bold, FontWeight.Bold),
)

/** The brand's body voice. */
val PlexSans = FontFamily(
    Font(R.font.plex_sans_regular, FontWeight.Normal),
    Font(R.font.plex_sans_medium, FontWeight.Medium),
    Font(R.font.plex_sans_semibold, FontWeight.SemiBold),
)

/**
 * Type roles, the brand's two voices: IBM Plex Mono for the name, headings, labels, controls
 * and every number; IBM Plex Sans for body text. Sentence case, no uppercase except the
 * wordmark, no italics, normal tracking. (The recording screen keeps Fira Sans Condensed:
 * RecorderType.)
 */
object LbType {
    /** Times, deltas, speeds, counts. */
    fun timing(size: TextUnit, weight: FontWeight = FontWeight.SemiBold) = TextStyle(
        fontFamily = PlexMono,
        fontWeight = weight,
        fontSize = size,
        lineHeight = size * 1.15f,
        fontFeatureSettings = "tnum, lnum",
    )

    /** Page title (one per screen). */
    fun heading(size: TextUnit = 26.sp) = TextStyle(
        fontFamily = PlexMono,
        fontWeight = FontWeight.SemiBold,
        fontSize = size,
        lineHeight = size * 1.2f,
        letterSpacing = (-0.01).em,
    )

    /** Section heading. */
    val section = TextStyle(fontFamily = PlexMono, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, lineHeight = 24.sp)

    /** Field and column labels: 12 sp, medium, muted by the caller, sentence case. */
    val label = TextStyle(fontFamily = PlexMono, fontWeight = FontWeight.Medium, fontSize = 12.sp, lineHeight = 16.sp)
    val labelBold = label.copy(fontWeight = FontWeight.SemiBold)

    val body = TextStyle(fontFamily = PlexSans, fontWeight = FontWeight.Normal, fontSize = 15.sp, lineHeight = 22.sp)
    val bodySmall = TextStyle(fontFamily = PlexSans, fontWeight = FontWeight.Normal, fontSize = 13.sp, lineHeight = 19.sp)
    val bodyStrong = TextStyle(fontFamily = PlexSans, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 22.sp)
    val title = TextStyle(fontFamily = PlexMono, fontWeight = FontWeight.SemiBold, fontSize = 17.sp, lineHeight = 22.sp)

    /** Buttons, tabs, segmented controls. */
    val control = TextStyle(fontFamily = PlexMono, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 20.sp)

    /** Ids, coordinates, the pairing code. */
    val mono = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, lineHeight = 18.sp)

    /** LAPBOARD: the only uppercase text. */
    val wordmark = TextStyle(fontFamily = PlexMono, fontWeight = FontWeight.SemiBold, fontSize = 17.sp, letterSpacing = 0.14.em)
}

val LocalLb = staticCompositionLocalOf { DarkColors }

/** Shorthand: `Lb.c.accent`. */
object Lb {
    val c: LapboardColors @Composable get() = LocalLb.current
}

/**
 * The app is dark only (docs/spec/recording-screen.md): one palette, dark system bars. The
 * website keeps its light theme; the phone is used in a car, often at night.
 */
@Composable
fun LapboardTheme(content: @Composable () -> Unit) {
    val c = DarkColors
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = false
                isAppearanceLightNavigationBars = false
            }
        }
    }
    val scheme = darkColorScheme(
        primary = c.accent, onPrimary = c.accentInk, primaryContainer = c.panel2, onPrimaryContainer = c.fg,
        secondary = c.accent, onSecondary = c.accentInk, secondaryContainer = c.panel2, onSecondaryContainer = c.fg,
        background = c.bg, onBackground = c.fg, surface = c.panel, onSurface = c.fg,
        surfaceVariant = c.panel2, onSurfaceVariant = c.muted, outline = c.lineStrong, outlineVariant = c.line,
        error = c.crit, onError = c.bg, surfaceTint = Color.Transparent,
        surfaceContainerLowest = c.bg, surfaceContainerLow = c.panel, surfaceContainer = c.panel,
        surfaceContainerHigh = c.panel2, surfaceContainerHighest = c.panel2, inverseSurface = c.fg, inverseOnSurface = c.bg,
        scrim = Color(0xB3000000),
    )
    val type = Typography(
        bodyLarge = LbType.body, bodyMedium = LbType.bodySmall, bodySmall = LbType.bodySmall.copy(fontSize = 12.sp),
        titleLarge = LbType.heading(22.sp), titleMedium = LbType.title, titleSmall = LbType.bodyStrong,
        labelLarge = LbType.control, labelMedium = LbType.label, labelSmall = LbType.label,
        headlineSmall = LbType.heading(24.sp), headlineMedium = LbType.heading(28.sp), headlineLarge = LbType.heading(32.sp),
    )
    CompositionLocalProvider(LocalLb provides c) {
        MaterialTheme(colorScheme = scheme, typography = type, shapes = SquareShapes, content = content)
    }
}

/** Material's own components (menus, dialogs, sheets, fields) get the brand's square corners too. */
private val Square = RoundedCornerShape(0.dp)
private val SquareShapes = Shapes(extraSmall = Square, small = Square, medium = Square, large = Square, extraLarge = Square)
