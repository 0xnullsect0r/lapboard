package dev.nullsect0r.lapboard.ui.theme

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.SectorView
import dev.nullsect0r.lapboard.data.Tone
import kotlinx.coroutines.delay

/* ---------------------------------------------------------------- shapes and spacing */

/** The brand's square corners (0 radius, 1 dp borders) for controls, surfaces and sector cells. */
val ControlShape = RectangleShape
val SurfaceShape = RectangleShape
val CellShape = RectangleShape

/** Page gutter: 20 dp on phones, wider in landscape (pro-rules: adaptive gutters). */
@Composable
fun gutter(): Dp {
    val cfg = LocalConfiguration.current
    return if (cfg.screenWidthDp > cfg.screenHeightDp) 24.dp else 20.dp
}

@Composable
fun isLandscape(): Boolean = LocalConfiguration.current.let { it.screenWidthDp > it.screenHeightDp }

/* ---------------------------------------------------------------- colour helpers */

@Composable
fun Tone.color(): Color = when (this) {
    Tone.NEUTRAL -> Lb.c.fg
    Tone.MUTED -> Lb.c.muted
    Tone.ACCENT -> Lb.c.accentBright
    Tone.PB -> Lb.c.pb
    Tone.OK -> Lb.c.ok
    Tone.SLOW -> Lb.c.slow
    Tone.CRIT -> Lb.c.crit
}

/** What a sector colour means, in words (design.md: colour never alone). */
fun Tone.sectorWord(): String = when (this) {
    Tone.PB -> "session best"
    Tone.OK -> "usual"
    Tone.SLOW -> "slower"
    Tone.CRIT -> "slower"
    else -> "no reference"
}

/* ---------------------------------------------------------------- brand */

/** The mark (same as the launcher icon and the website favicon; 0xnullsect0r/nullsector-brand logos/lapboard): three slanted timing bars on the ink tile. */
@Composable
fun Logo(size: Dp = 22.dp, modifier: Modifier = Modifier) {
    Canvas(modifier.size(size)) {
        val k = this.size.width / 32f
        drawRoundRect(Color(0xFF070907), cornerRadius = androidx.compose.ui.geometry.CornerRadius(7f * k))
        fun bar(c: Long, vararg xy: Float) {
            val p = androidx.compose.ui.graphics.Path()
            p.moveTo(xy[0] * k, xy[1] * k)
            for (i in 2 until xy.size step 2) p.lineTo(xy[i] * k, xy[i + 1] * k)
            p.close()
            drawPath(p, Color(c))
        }
        bar(0xFF6E98EE, 9f, 6f, 15f, 6f, 10.5f, 26f, 4.5f, 26f)
        bar(0xFFE2DAC2, 18f, 6f, 24f, 6f, 19.5f, 26f, 13.5f, 26f)
        bar(0xFF3C77E0, 27f, 17f, 29.5f, 17f, 27.5f, 26f, 25f, 26f)
    }
}

@Composable
fun Wordmark(modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Logo()
        Spacer(Modifier.width(10.dp))
        Text("LAPBOARD", color = Lb.c.fg, style = LbType.wordmark)
    }
}

/* ---------------------------------------------------------------- text bits */

/** Field / column label: 12 sp, medium, muted, sentence case. */
@Composable
fun LabelText(text: String, modifier: Modifier = Modifier, color: Color = Lb.c.muted, style: TextStyle = LbType.label) =
    Text(text, modifier = modifier, color = color, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)

/**
 * Page title block: an optional back button, a muted eyebrow (context), the title in
 * sentence case, and a quiet meta line. Landscape keeps it to one line to save height.
 */
@Composable
fun PageHeader(
    title: String,
    modifier: Modifier = Modifier,
    eyebrow: String? = null,
    meta: String? = null,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
) {
    val compact = isLandscape()
    val g = gutter()
    Row(
        modifier.fillMaxWidth().padding(start = if (onBack != null) 4.dp else g, end = 8.dp, top = if (compact) 6.dp else 16.dp, bottom = if (compact) 6.dp else 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) {
            IconButton(onBack) { Icon(LbIcons.Back, "Back", tint = Lb.c.fg) }
            Spacer(Modifier.width(4.dp))
        }
        Column(Modifier.weight(1f)) {
            if (eyebrow != null && !compact) Text(eyebrow, color = Lb.c.muted, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (compact) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(title, color = Lb.c.fg, style = LbType.heading(20.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false).semantics { heading() })
                    val sub = listOfNotNull(eyebrow, meta).joinToString(" · ").ifEmpty { null }
                    if (sub != null) {
                        Spacer(Modifier.width(12.dp))
                        Text(sub, color = Lb.c.muted, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(bottom = 2.dp))
                    }
                }
            } else {
                Text(
                    title, color = Lb.c.fg, style = LbType.heading(if (onBack != null) 22.sp else 28.sp), maxLines = 2, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.semantics { heading() },
                )
                if (meta != null) {
                    Spacer(Modifier.height(2.dp))
                    Text(meta, color = Lb.c.muted, style = LbType.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        actions()
    }
}

/** Compatibility name for top-level screens: title and a meta line. */
@Composable
fun ScreenHeader(title: String, subtitle: String? = null, modifier: Modifier = Modifier, actions: @Composable RowScope.() -> Unit = {}) =
    PageHeader(title, modifier, meta = subtitle, actions = actions)

/* ---------------------------------------------------------------- structure */

/**
 * A titled section: heading, an optional muted note or control on the right, then the
 * content. No frame: hierarchy comes from type, space and hairlines.
 */
@Composable
fun Section(
    title: String?,
    modifier: Modifier = Modifier,
    note: String? = null,
    noteColor: Color = Lb.c.muted,
    padded: Boolean = true,
    trailing: (@Composable RowScope.() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val g = if (padded) gutter() else 0.dp
    Column(modifier.fillMaxWidth()) {
        if (title != null || note != null || trailing != null) {
            Row(Modifier.fillMaxWidth().padding(horizontal = g).heightIn(min = 32.dp), verticalAlignment = Alignment.CenterVertically) {
                if (title != null) Text(title, color = Lb.c.fg, style = LbType.section, modifier = Modifier.weight(1f).semantics { heading() })
                else Spacer(Modifier.weight(1f))
                if (note != null) Text(note, color = noteColor, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                trailing?.invoke(this)
            }
            Spacer(Modifier.height(8.dp))
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = g)) { content() }
    }
}

/** A framed surface, for things that are a surface: map, video, camera preview, inspector. */
@Composable
fun Frame(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.clip(SurfaceShape).background(Lb.c.panel).border(1.dp, Lb.c.line, SurfaceShape), content = content)
}

@Composable
fun Divider(modifier: Modifier = Modifier, color: Color = Lb.c.line) = Box(modifier.fillMaxWidth().height(1.dp).background(color))

@Composable
fun VDivider(modifier: Modifier = Modifier, color: Color = Lb.c.line) = Box(modifier.width(1.dp).fillMaxHeight().background(color))

/** A number with its label: label above, value in timing numerals, an optional one-line note. */
@Composable
fun Readout(label: String, value: String, modifier: Modifier = Modifier, sub: String? = null, valueColor: Color = Lb.c.fg, size: Int = 28) {
    Column(modifier.padding(end = 10.dp)) {
        LabelText(label)
        Spacer(Modifier.height(4.dp))
        FittedTiming(value, valueColor, size)
        if (sub != null) Text(sub, color = Lb.c.muted, style = LbType.bodySmall.copy(fontSize = 12.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * One line of timing numerals at [size] sp, made smaller just enough to fit the width instead of
 * being clipped: IBM Plex Mono's figures are 0.6 em wide, so "1:42.317" at 34 sp needs ~163 dp.
 */
@Composable
fun FittedTiming(value: String, color: Color, size: Int, modifier: Modifier = Modifier) {
    BoxWithConstraints(modifier) {
        val fontScale = androidx.compose.ui.platform.LocalDensity.current.fontScale
        val fit = if (constraints.hasBoundedWidth && value.isNotEmpty()) maxWidth.value / (value.length * MONO_ADVANCE_EM * fontScale) else Float.MAX_VALUE
        Text(value, color = color, style = LbType.timing(minOf(size.toFloat(), fit).sp), maxLines = 1, softWrap = false)
    }
}

/** IBM Plex Mono's advance width, in em. */
const val MONO_ADVANCE_EM = 0.6f

/** Readouts in one ruled strip (hairline above and below), like the web's board. */
@Composable
fun ReadoutStrip(modifier: Modifier = Modifier, topRule: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth().padding(horizontal = gutter())) {
        if (topRule) Divider()
        Column(Modifier.fillMaxWidth().padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp), content = content)
        Divider()
    }
}

/* ---------------------------------------------------------------- sectors */

/**
 * One lap as a timing-tower strip: each sector a flat cell whose width is its share of the
 * lap, purple / green / yellow against your history. Shows "S2" and the time when the cell
 * has room; a missed split is hatched at 60 %. Always describes itself in words.
 */
@Composable
fun SectorStrip(sectors: List<SectorView>, modifier: Modifier = Modifier, height: Dp = 24.dp) {
    val c = Lb.c
    if (sectors.isEmpty()) {
        Box(modifier.fillMaxWidth().height(height).border(1.dp, c.lineStrong, CellShape).semantics { contentDescription = "No sector times" })
        return
    }
    val total = sectors.sumOf { it.timeS }.coerceAtLeast(0.001)
    Row(modifier.fillMaxWidth().height(height), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        sectors.forEach { s ->
            val neutral = s.tone == Tone.NEUTRAL || s.tone == Tone.MUTED
            val fill = if (neutral) c.panel2 else s.tone.color()
            val ink = if (neutral) c.muted else c.onData
            val hatch = c.bg.copy(alpha = 0.35f)
            BoxWithConstraints(
                Modifier
                    .weight((s.timeS / total).toFloat().coerceAtLeast(0.02f))
                    .fillMaxHeight()
                    .clip(CellShape)
                    .drawBehind {
                        drawRect(fill.copy(alpha = if (s.complete) 1f else 0.6f))
                        if (!s.complete) {
                            val step = 8.dp.toPx()
                            var x = -size.height
                            while (x < size.width) {
                                drawLine(hatch, Offset(x, size.height), Offset(x + size.height, 0f), strokeWidth = 4.dp.toPx())
                                x += step
                            }
                        }
                        if (neutral) drawRoundRect(c.lineStrong, cornerRadius = CornerRadius(3.dp.toPx()), style = androidx.compose.ui.graphics.drawscope.Stroke(1.dp.toPx()))
                    }
                    .clearAndSetSemantics {
                        contentDescription = "Sector ${s.sector} ${Fmt.lap(s.timeS)}" + if (!s.complete) ", missed split" else ", ${s.tone.sectorWord()}"
                    },
                contentAlignment = Alignment.CenterStart,
            ) {
                val style = LbType.timing(12.sp).copy(color = ink)
                val w = maxWidth
                Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (w >= 28.dp) Text("S${s.sector}", style = style.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Bold), maxLines = 1, softWrap = false)
                    if (w >= 58.dp) {
                        Spacer(Modifier.weight(1f))
                        Text(sectorShort(s.timeS), style = style, maxLines = 1, softWrap = false)
                    }
                }
            }
        }
    }
}

/** Sector time with one decimal ("24.5", "2:26.3"). */
fun sectorShort(s: Double): String =
    if (s >= 60) "${(s / 60).toInt()}:${String.format(java.util.Locale.ROOT, "%04.1f", s % 60)}" else String.format(java.util.Locale.ROOT, "%.1f", s)

/* ---------------------------------------------------------------- buttons */

private val pressedOverlay = 0.14f

/** The one primary action on a screen: flat accent fill, sentence case. */
@Composable
fun PrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    height: Dp = 48.dp,
    icon: ImageVector? = null,
    large: Boolean = false,
) {
    val c = Lb.c
    Box(
        modifier
            .heightIn(min = height)
            .clip(ControlShape)
            .background(if (enabled) c.accent else c.panel2)
            .then(if (!enabled) Modifier.border(1.dp, c.line, ControlShape) else Modifier)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) {
                Icon(icon, null, tint = if (enabled) c.accentInk else c.dim, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
            }
            Text(
                text,
                color = if (enabled) c.accentInk else c.muted,
                style = if (large) LbType.control.copy(fontSize = 17.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold) else LbType.control.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Secondary action: bordered, on the panel colour. */
@Composable
fun GhostButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, icon: ImageVector? = null, color: Color? = null) {
    val c = Lb.c
    val fg = if (!enabled) c.dim else color ?: c.fg
    Box(
        modifier
            .defaultMinSize(minHeight = 48.dp)
            .clip(ControlShape)
            .background(c.panel)
            .border(1.dp, c.lineStrong, ControlShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) {
                Icon(icon, null, tint = fg, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
            }
            Text(text, color = fg, style = LbType.control, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** Destructive: red text on a bordered panel; the first tap arms it for 4 s, the second acts. */
@Composable
fun DangerButton(text: String, onConfirm: () -> Unit, modifier: Modifier = Modifier, armedText: String = "Tap again to confirm") {
    val c = Lb.c
    var armed by remember { mutableStateOf(false) }
    LaunchedEffect(armed) {
        if (armed) {
            delay(4000)
            armed = false
        }
    }
    Box(
        modifier
            .defaultMinSize(minHeight = 48.dp)
            .clip(ControlShape)
            .background(if (armed) c.crit.copy(alpha = 0.12f) else c.panel)
            .border(1.dp, if (armed) c.crit else c.lineStrong, ControlShape)
            .clickable(role = Role.Button) {
                if (armed) {
                    armed = false
                    onConfirm()
                } else armed = true
            }
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(if (armed) armedText else text, color = c.crit, style = LbType.control, maxLines = 1)
    }
}

/** Inline text action ("Change", "Allow"): accent, medium, with a 48 dp touch target. */
@Composable
fun TextAction(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, color: Color = Lb.c.accentBright, enabled: Boolean = true) {
    Box(
        modifier.heightIn(min = 48.dp).clip(ControlShape).clickable(enabled = enabled, role = Role.Button, onClick = onClick).padding(horizontal = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, color = if (enabled) color else Lb.c.dim, style = LbType.control, maxLines = 1)
    }
}

/**
 * A segmented control: one bordered row, hairlines between options, the chosen one on
 * the accent-soft fill with an accent edge. Replaces pills everywhere.
 */
@Composable
fun <T> Segmented(
    options: List<Pair<String, T>>,
    value: T,
    onPick: (T) -> Unit,
    modifier: Modifier = Modifier,
    enabled: (T) -> Boolean = { true },
    compact: Boolean = false,
    equalWidth: Boolean = false,
    /** Let long labels take two lines (centred) instead of clipping. */
    wrap: Boolean = false,
    /** With [equalWidth]: each option's share of the width (null = equal). */
    weights: List<Float>? = null,
) {
    val c = Lb.c
    Row(
        modifier
            .height(IntrinsicSize.Min)
            .heightIn(min = if (compact) 40.dp else 44.dp)
            .clip(ControlShape)
            .background(c.panel)
            .border(1.dp, c.lineStrong, ControlShape)
            .selectableGroup(),
    ) {
        options.forEachIndexed { i, (label, v) ->
            val on = v == value
            val ok = enabled(v)
            if (i > 0) VDivider(color = c.lineStrong)
            Box(
                Modifier
                    .then(if (equalWidth) Modifier.weight(weights?.getOrNull(i) ?: 1f) else Modifier)
                    .fillMaxHeight()
                    .heightIn(min = 48.dp)
                    .background(if (on) c.accentSoft else Color.Transparent)
                    .drawBehind { if (on) drawRect(c.accent, Offset(0f, size.height - 2.dp.toPx()), Size(size.width, 2.dp.toPx())) }
                    .selectable(on, enabled = ok, role = Role.RadioButton) { onPick(v) }
                    .padding(horizontal = if (wrap) 4.dp else if (compact) 12.dp else 16.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label, color = when {
                        !ok -> c.dim
                        on -> c.fg
                        else -> c.muted
                    },
                    style = LbType.control.copy(fontSize = if (wrap) 13.sp else if (compact) 14.sp else 15.sp, lineHeight = if (wrap) 16.sp else androidx.compose.ui.unit.TextUnit.Unspecified), maxLines = if (wrap) 2 else 1,
                    textAlign = if (wrap) androidx.compose.ui.text.style.TextAlign.Center else null,
                    modifier = if (wrap) Modifier.padding(vertical = 4.dp) else Modifier,
                )
            }
        }
    }
}

/**
 * A status word with a small shape, so a state never rests on colour alone:
 * round dot normally, a diamond for failures.
 */
@Composable
fun StateChip(text: String, tone: Tone, modifier: Modifier = Modifier, progress: Float? = null) {
    val col = if (tone == Tone.NEUTRAL) Lb.c.fg else tone.color()
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        val dot = if (tone == Tone.MUTED) Lb.c.dim else col
        if (tone == Tone.CRIT) Box(Modifier.size(7.dp).rotate(45f).background(dot, RoundedCornerShape(1.dp)))
        else Box(Modifier.size(7.dp).background(dot, CircleShape))
        Spacer(Modifier.width(7.dp))
        Text(text, color = col, style = LbType.label.copy(fontSize = 13.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (progress != null) {
            Spacer(Modifier.width(8.dp))
            ProgressLine(progress, Modifier.width(48.dp), color = col)
        }
    }
}

@Composable
fun LbSwitch(checked: Boolean, onCheckedChange: ((Boolean) -> Unit)?, enabled: Boolean = true) {
    val c = Lb.c
    Switch(
        checked, onCheckedChange, enabled = enabled,
        colors = SwitchDefaults.colors(
            checkedThumbColor = c.accentInk, checkedTrackColor = c.accent, checkedBorderColor = c.accent,
            uncheckedThumbColor = c.muted, uncheckedTrackColor = c.panel2, uncheckedBorderColor = c.lineStrong,
            disabledCheckedTrackColor = c.line, disabledUncheckedTrackColor = c.panel2, disabledUncheckedThumbColor = c.dim,
        ),
    )
}

/** Input with its label above (never placeholder-only) and an inline hint or error below. */
@Composable
fun LbTextField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    error: String? = null,
    hint: String? = null,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    textStyle: TextStyle = LbType.body.copy(fontSize = 16.sp),
    visualTransformation: VisualTransformation = VisualTransformation.None,
    placeholder: String? = null,
    singleLine: Boolean = true,
) {
    val c = Lb.c
    Column(modifier) {
        Text(label, color = if (error != null) c.crit else c.fg, style = LbType.label.copy(fontSize = 13.sp))
        Spacer(Modifier.height(6.dp))
        OutlinedTextField(
            value, onValueChange,
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
            singleLine = singleLine,
            isError = error != null,
            textStyle = textStyle.copy(color = c.fg),
            visualTransformation = visualTransformation,
            keyboardOptions = keyboardOptions,
            placeholder = placeholder?.let { { Text(it, style = textStyle, color = c.dim) } },
            shape = ControlShape,
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = c.accent, unfocusedBorderColor = c.lineStrong, errorBorderColor = c.crit,
                focusedTextColor = c.fg, unfocusedTextColor = c.fg, cursorColor = c.accent,
                focusedContainerColor = c.panel, unfocusedContainerColor = c.panel, errorContainerColor = c.panel,
            ),
        )
        if (error != null || hint != null) {
            Spacer(Modifier.height(6.dp))
            Text(error ?: hint!!, color = if (error != null) c.crit else c.muted, style = LbType.bodySmall)
        }
    }
}

/* ---------------------------------------------------------------- settings */

/**
 * A settings group (the web's Group): what it is and why, then the controls. Phones stack
 * them; landscape puts the title on the left like the website. Groups are separated by a hairline.
 */
@Composable
fun Group(title: String, description: String? = null, modifier: Modifier = Modifier, first: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val g = gutter()
    Column(modifier.fillMaxWidth()) {
        if (!first) Divider(Modifier.padding(horizontal = g))
        if (isLandscape()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = g, vertical = 20.dp)) {
                Column(Modifier.width(220.dp).padding(end = 24.dp)) { GroupHead(title, description) }
                Column(Modifier.weight(1f).widthIn(max = 640.dp), content = content)
            }
        } else {
            Column(Modifier.fillMaxWidth().padding(start = g, end = g, top = if (first) 4.dp else 20.dp, bottom = 12.dp)) {
                GroupHead(title, description)
                Spacer(Modifier.height(8.dp))
                content()
            }
        }
    }
}

@Composable
private fun GroupHead(title: String, description: String?) {
    Text(title, color = Lb.c.fg, style = LbType.section, modifier = Modifier.semantics { heading() })
    if (description != null) {
        Spacer(Modifier.height(2.dp))
        Text(description, color = Lb.c.muted, style = LbType.bodySmall)
    }
}

/** A row inside a group: title, optional sub line, trailing control. Rows share hairlines. */
@Composable
fun SettingRow(
    title: String,
    modifier: Modifier = Modifier,
    sub: String? = null,
    titleColor: Color = Lb.c.fg,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, color = titleColor, style = LbType.bodyStrong)
            if (sub != null) Text(sub, color = Lb.c.muted, style = LbType.bodySmall)
        }
        if (trailing != null) {
            Spacer(Modifier.width(16.dp))
            trailing()
        } else if (onClick != null) {
            Spacer(Modifier.width(12.dp))
            Icon(LbIcons.ChevronRight, null, tint = Lb.c.dim, modifier = Modifier.size(18.dp))
        }
    }
}

@Composable
fun ToggleRow(title: String, checked: Boolean, onChange: (Boolean) -> Unit, sub: String? = null, enabled: Boolean = true) {
    SettingRow(title, sub = sub, titleColor = if (enabled) Lb.c.fg else Lb.c.dim, onClick = if (enabled) ({ onChange(!checked) }) else null) {
        LbSwitch(checked, if (enabled) onChange else null, enabled)
    }
}

/** A label with a segmented control under it. */
@Composable
fun <T> ChoiceRow(title: String, options: List<Pair<String, T>>, value: T, sub: String? = null, fill: Boolean = false, onPick: (T) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
        Text(title, color = Lb.c.fg, style = LbType.bodyStrong)
        if (sub != null) Text(sub, color = Lb.c.muted, style = LbType.bodySmall)
        Spacer(Modifier.height(8.dp))
        if (fill) Segmented(options, value, onPick, Modifier.fillMaxWidth(), compact = true, equalWidth = true, wrap = true)
        else Segmented(options, value, onPick, compact = true)
    }
}

/** Older name for a group heading; kept for screens that only need a title. */
@Composable
fun SectionLabel(text: String, modifier: Modifier = Modifier) {
    Text(text, color = Lb.c.fg, style = LbType.section, modifier = modifier.padding(start = gutter(), end = gutter(), top = 24.dp, bottom = 4.dp).semantics { heading() })
}

/* ---------------------------------------------------------------- notes */

/** Nothing here yet: a quiet bordered note that says why, and the next step. */
@Composable
fun EmptyState(text: String, modifier: Modifier = Modifier, action: String? = null, onAction: (() -> Unit)? = null) {
    val c = Lb.c
    Column(
        modifier.fillMaxWidth().clip(ControlShape).background(c.panel).border(1.dp, c.line, ControlShape).padding(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(text, color = c.muted, style = LbType.body)
        if (action != null && onAction != null) GhostButton(action, onAction)
    }
}

/** An inline notice: icon in the tone colour, text in fg, optional action. Warnings, interruptions, tap-at-line. */
@Composable
fun Note(text: String, tone: Tone, modifier: Modifier = Modifier, icon: ImageVector = if (tone == Tone.CRIT) LbIcons.Alert else LbIcons.Warning, action: (@Composable () -> Unit)? = null) {
    val c = Lb.c
    val col = tone.color()
    Row(
        modifier.fillMaxWidth().clip(ControlShape).background(c.panel).border(1.dp, c.line, ControlShape)
            .drawBehind { drawRect(col, size = Size(3.dp.toPx(), size.height)) }
            .padding(start = 14.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
    ) {
        Icon(icon, null, tint = col, modifier = Modifier.size(18.dp).padding(top = 1.dp))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(text, color = c.fg, style = LbType.bodySmall)
            action?.invoke()
        }
    }
}

/** Thin progress bar that eases (700 ms; off with the system animator scale). */
@Composable
fun ProgressLine(fraction: Float, modifier: Modifier = Modifier, color: Color = Lb.c.accent) {
    val p by animateFloatAsState(fraction.coerceIn(0f, 1f), tween(700), label = "progress")
    val track = Lb.c.line
    Canvas(modifier.fillMaxWidth().height(4.dp)) {
        drawRoundRect(track, cornerRadius = CornerRadius(size.height / 2))
        clipRect(right = size.width * p, clipOp = ClipOp.Intersect) {
            drawRoundRect(color, cornerRadius = CornerRadius(size.height / 2))
        }
    }
}

/* ---------------------------------------------------------------- tabs */

/** Text tabs, sentence case; the active one in fg with a 2 dp accent underline. */
@Composable
fun LbTabs(tabs: List<String>, selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier, rule: Boolean = true) {
    val c = Lb.c
    Column(modifier) {
        Row(Modifier.fillMaxWidth().selectableGroup()) {
            tabs.forEachIndexed { i, t ->
                val on = i == selected
                Box(
                    Modifier.weight(1f).heightIn(min = 48.dp)
                        .selectable(on, role = Role.Tab) { onSelect(i) }
                        .drawBehind { if (on) drawRect(c.accent, Offset(12.dp.toPx(), size.height - 2.dp.toPx()), Size(size.width - 24.dp.toPx(), 2.dp.toPx())) },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(t, color = if (on) c.fg else c.muted, style = LbType.control.copy(fontWeight = if (on) androidx.compose.ui.text.font.FontWeight.SemiBold else androidx.compose.ui.text.font.FontWeight.Medium))
                }
            }
        }
        if (rule) Divider()
    }
}

/** Dialog text button: sentence case, 48 dp. */
@Composable
fun DialogAction(text: String, onClick: () -> Unit, color: Color = Lb.c.accentBright) = TextAction(text, onClick, color = color)
