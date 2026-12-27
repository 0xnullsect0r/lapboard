package dev.nullsect0r.lapboard.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import dev.nullsect0r.lapboard.ui.theme.DarkColors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.pow

/** The app's palette is the aricummings.com brand (apps/web/vendor/brand/tokens.json) with Lapboard's accent pair. */
class BrandPaletteTest {
    private val tokens: Map<String, String> by lazy {
        val f = listOf("../../web/vendor/brand/tokens.json", "../web/vendor/brand/tokens.json", "apps/web/vendor/brand/tokens.json")
            .map(::File).first { it.exists() }
        val color = f.readText().substringAfter("\"color\"").substringAfter('{').substringBefore('}')
        Regex("\"([a-z0-9-]+)\":\\s*\"(#[0-9a-fA-F]{6})\"").findAll(color).associate { it.groupValues[1] to it.groupValues[2].lowercase() }
    }

    private fun hex(c: Color) = "#%06x".format(c.toArgb() and 0xFFFFFF)

    private fun lum(c: Color): Double {
        fun ch(v: Float) = if (v <= 0.03928f) v / 12.92 else ((v + 0.055) / 1.055).pow(2.4)
        return 0.2126 * ch(c.red) + 0.7152 * ch(c.green) + 0.0722 * ch(c.blue)
    }

    private fun contrast(a: Color, b: Color): Double {
        val (hi, lo) = listOf(lum(a), lum(b)).sortedDescending()
        return (hi + 0.05) / (lo + 0.05)
    }

    @Test fun matchesTheBrandTokens() {
        val c = DarkColors
        mapOf(
            "ink" to c.bg, "ink-2" to c.panel, "ink-3" to c.panel2, "bone" to c.fg, "paper" to c.muted, "label" to c.dim,
            "line" to c.line, "line-strong" to c.lineStrong, "danger" to c.crit,
            "accent-lapboard" to c.accent, "accent-lapboard-bright" to c.accentBright,
            "data-best" to c.pb, "data-usual" to c.ok, "data-slow" to c.slow,
        ).forEach { (token, colour) -> assertEquals(token, tokens.getValue(token), hex(colour)) }
        assertEquals(c.bg, c.accentInk)
    }

    @Test fun accentTextAndFillsAreReadable() {
        val c = DarkColors
        listOf(c.bg, c.panel, c.panel2).forEach { surface ->
            assertTrue("accent text on ${hex(surface)}", contrast(c.accentBright, surface) >= 4.5)
            assertTrue("body text on ${hex(surface)}", contrast(c.fg, surface) >= 4.5)
        }
        assertTrue("ink on an accent fill", contrast(c.accentInk, c.accent) >= 4.5)
    }
}
