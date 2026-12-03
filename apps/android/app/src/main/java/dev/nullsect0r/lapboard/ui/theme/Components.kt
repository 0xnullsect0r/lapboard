package dev.nullsect0r.lapboard.ui.theme

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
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
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Tone
import kotlinx.coroutines.delay
import kotlin.math.min
import kotlin.math.tan

/* ---------------------------------------------------------------- shapes */

/**
 * Parallelogram leaning like italic type (CSS skewX(-deg)), with rounded corners.
 * The racing slant from design.md: tags, sector chips, the primary button.
 */
class SlantShape(private val skewDeg: Float = 12f, private val radius: Dp = 5.dp) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        val off = size.height * tan(Math.toRadians(skewDeg.toDouble())).toFloat()
        val r = min(with(density) { radius.toPx() }, min(size.height / 2f, size.width / 4f))
        val pts = listOf(Offset(off, 0f), Offset(size.width, 0f), Offset(size.width - off, size.height), Offset(0f, size.height))
        val p = Path()
        for (i in pts.indices) {
            val prev = pts[(i + pts.size - 1) % pts.size]
            val cur = pts[i]
            val next = pts[(i + 1) % pts.size]
            val a = towards(cur, prev, r)
            val b = towards(cur, next, r)
            if (i == 0) p.moveTo(a.x, a.y) else p.lineTo(a.x, a.y)
            p.quadraticTo(cur.x, cur.y, b.x, b.y)
        }
        p.close()
        return Outline.Generic(p)
    }

    private fun towards(from: Offset, to: Offset, d: Float): Offset {
        val v = to - from
        val len = v.getDistance().coerceAtLeast(0.001f)
        return from + v * (d / len)
    }
}

val PanelShape = RoundedCornerShape(14.dp)

/* ---------------------------------------------------------------- colour helpers */

@Composable
fun Tone.color(): Color = when (this) {
    Tone.NEUTRAL -> Lb.c.fg
    Tone.MUTED -> Lb.c.muted
    Tone.ACCENT -> Lb.c.accent
    Tone.PB -> Lb.c.pb
    Tone.OK -> Lb.c.ok
    Tone.SLOW -> Lb.c.slow
    Tone.CRIT -> Lb.c.crit
}

/* ---------------------------------------------------------------- text bits */

@Composable
fun LabelText(text: String, modifier: Modifier = Modifier, color: Color = Lb.c.muted, style: TextStyle = LbType.label) =
    Text(text.uppercase(), modifier = modifier, color = color, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)

/** Cyan slanted bar + uppercase title: the panel header tag. */
@Composable
fun Tag(title: String, modifier: Modifier = Modifier, color: Color = Lb.c.accent) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(width = 7.dp, height = 15.dp).background(color, SlantShape(14f, 1.dp)))
        Spacer(Modifier.width(9.dp))
        Text(title.uppercase(), color = Lb.c.fg, style = LbType.labelBold.copy(fontSize = 13.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** 6dp checkered strip under a top bar at 12 % opacity. */
@Composable
fun CheckeredStrip(modifier: Modifier = Modifier) {
    val col = Lb.c.fg.copy(alpha = 0.12f)
    Canvas(modifier.fillMaxWidth().height(6.dp)) {
        val s = size.height / 2f
        var x = 0f
        var i = 0
        while (x < size.width) {
            drawRect(col, Offset(x, if (i % 2 == 0) 0f else s), Size(s, s))
            x += s
            i++
        }
    }
}

/** Screen title block: big italic heading, quiet subtitle, checkered strip. */
@Composable
fun ScreenHeader(title: String, subtitle: String? = null, modifier: Modifier = Modifier, actions: @Composable RowScope.() -> Unit = {}) {
    val cfg = androidx.compose.ui.platform.LocalConfiguration.current
    val compact = cfg.screenWidthDp > cfg.screenHeightDp
    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = if (compact) 6.dp else 14.dp), verticalAlignment = Alignment.CenterVertically) {
            if (compact) {
                // Landscape: one line so the content keeps the height.
                Row(Modifier.weight(1f), verticalAlignment = Alignment.Bottom) {
                    Text(title.uppercase(), color = Lb.c.fg, style = LbType.heading(26.sp), maxLines = 1)
                    if (subtitle != null) {
                        Spacer(Modifier.width(14.dp))
                        LabelText(subtitle, color = Lb.c.accent, modifier = Modifier.padding(bottom = 4.dp))
                    }
                }
            } else {
                Column(Modifier.weight(1f)) {
                    Text(title.uppercase(), color = Lb.c.fg, style = LbType.heading(34.sp), maxLines = 1)
                    if (subtitle != null) {
                        Spacer(Modifier.height(2.dp))
                        LabelText(subtitle, color = Lb.c.accent)
                    }
                }
            }
            actions()
        }
        Spacer(Modifier.height(if (compact) 6.dp else 12.dp))
        CheckeredStrip()
    }
}

/* ---------------------------------------------------------------- panels */

@Composable
fun Panel(
    modifier: Modifier = Modifier,
    tag: String? = null,
    note: String? = null,
    noteColor: Color = Lb.c.muted,
    bodyPadding: Dp = 18.dp,
    headerEnd: (@Composable RowScope.() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier.fillMaxWidth().clip(PanelShape).background(Lb.c.panel).border(1.dp, Lb.c.line, PanelShape)) {
        if (tag != null) {
            Row(Modifier.fillMaxWidth().padding(start = 18.dp, end = 14.dp, top = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Tag(tag, Modifier.weight(1f))
                if (note != null) LabelText(note, color = noteColor)
                headerEnd?.invoke(this)
            }
        }
        Column(Modifier.fillMaxWidth().padding(start = bodyPadding, end = bodyPadding, top = if (tag != null) 12.dp else bodyPadding, bottom = bodyPadding)) {
            content()
        }
    }
}

@Composable
fun Readout(label: String, value: String, modifier: Modifier = Modifier, sub: String? = null, valueColor: Color = Lb.c.fg, size: Int = 30) {
    Column(modifier) {
        LabelText(label)
        Text(value, color = valueColor, style = LbType.timing(size.sp), maxLines = 1)
        if (sub != null) Text(sub, color = Lb.c.muted, style = LbType.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun Divider(modifier: Modifier = Modifier, color: Color = Lb.c.line) = Box(modifier.fillMaxWidth().height(1.dp).background(color))

/* ---------------------------------------------------------------- sector chips */

/** Skewed chip filled with the sector colour, "S3" left, time right; striped at 60 % for a missed split. */
@Composable
fun SectorChip(sector: Int, time: String, tone: Tone, modifier: Modifier = Modifier, missed: Boolean = false, compact: Boolean = false) {
    val fill = if (tone == Tone.NEUTRAL || tone == Tone.MUTED) Lb.c.lineStrong else tone.color()
    val ink = if (tone == Tone.NEUTRAL || tone == Tone.MUTED) Lb.c.fg else Lb.c.onData
    val stripe = Lb.c.bg.copy(alpha = 0.35f)
    val shape = SlantShape(12f, 5.dp)
    Row(
        modifier
            .height(if (compact) 24.dp else 28.dp)
            .clip(shape)
            .drawBehind {
                drawRect(fill.copy(alpha = if (missed) 0.6f else 1f))
                if (missed) {
                    val step = 7.dp.toPx()
                    var x = -size.height
                    while (x < size.width) {
                        drawLine(stripe, Offset(x, size.height), Offset(x + size.height, 0f), strokeWidth = 2.dp.toPx())
                        x += step
                    }
                }
            }
            .padding(horizontal = if (compact) 9.dp else 11.dp)
            .semantics { contentDescription = "Sector $sector $time" + if (missed) ", missed split" else "" },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("S$sector", color = ink.copy(alpha = 0.75f), style = LbType.labelBold.copy(fontSize = 11.sp, letterSpacing = 0.04.sp))
        Spacer(Modifier.width(6.dp))
        Text(time, color = ink, style = LbType.timing(if (compact) 14.sp else 16.sp))
    }
}

/* ---------------------------------------------------------------- buttons */

@Composable
fun PrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    height: Dp = 52.dp,
    icon: ImageVector? = null,
    textSize: Int = 18,
) {
    val shape = SlantShape(8f, 8.dp)
    val c = Lb.c
    val src = remember { MutableInteractionSource() }
    val pressed by src.collectIsPressedAsState()
    Box(
        modifier
            .heightIn(min = height)
            .then(if (enabled) Modifier.shadow(if (pressed) 4.dp else 14.dp, shape, ambientColor = c.accent, spotColor = c.accent) else Modifier)
            .clip(shape)
            .background(if (enabled) (if (pressed) c.accent.copy(alpha = 0.85f) else c.accent) else c.panel2)
            .then(if (!enabled) Modifier.border(1.dp, c.line, shape) else Modifier)
            .clickable(enabled = enabled, interactionSource = src, indication = null, role = Role.Button, onClick = onClick)
            .padding(horizontal = 22.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) {
                Icon(icon, null, tint = if (enabled) c.accentInk else c.muted, modifier = Modifier.size((textSize + 4).dp))
                Spacer(Modifier.width(10.dp))
            }
            Text(
                text.uppercase(),
                color = if (enabled) c.accentInk else c.muted,
                style = LbType.heading(textSize.sp).copy(letterSpacing = 0.04.sp),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
fun GhostButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, icon: ImageVector? = null, color: Color? = null) {
    val c = Lb.c
    val src = remember { MutableInteractionSource() }
    val pressed by src.collectIsPressedAsState()
    val fg = when {
        !enabled -> c.dim
        pressed -> c.accent
        else -> color ?: c.fg
    }
    val shape = RoundedCornerShape(10.dp)
    Box(
        modifier
            .defaultMinSize(minHeight = 48.dp)
            .clip(shape)
            .border(1.dp, if (pressed) c.accent else c.lineStrong, shape)
            .clickable(enabled = enabled, interactionSource = src, indication = null, role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) {
                Icon(icon, null, tint = fg, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
            }
            Text(text.uppercase(), color = fg, style = LbType.labelBold.copy(fontSize = 14.sp, letterSpacing = 0.1.sp), maxLines = 1)
        }
    }
}

/** Destructive: red border; the first tap arms it ("Tap again to …") for 4 s, the second acts. */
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
    val shape = RoundedCornerShape(10.dp)
    Box(
        modifier
            .defaultMinSize(minHeight = 48.dp)
            .clip(shape)
            .background(if (armed) c.crit else Color.Transparent)
            .border(1.dp, c.crit, shape)
            .clickable(role = Role.Button) {
                if (armed) {
                    armed = false
                    onConfirm()
                } else armed = true
            }
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            (if (armed) armedText else text).uppercase(),
            color = if (armed) (if (c.isDark) c.bg else Color.White) else c.crit,
            style = LbType.labelBold.copy(fontSize = 14.sp, letterSpacing = 0.1.sp),
            maxLines = 1,
        )
    }
}

/** Filter / mode pill. */
@Composable
fun Pill(text: String, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, sub: String? = null) {
    val c = Lb.c
    val shape = RoundedCornerShape(50)
    Box(
        modifier
            .heightIn(min = 48.dp)
            .clickable(enabled = true, role = Role.Tab, onClick = onClick)
            .semantics { if (!enabled && sub != null) contentDescription = "$text, $sub" },
        contentAlignment = Alignment.Center,
    ) {
        Row(
            Modifier
                .height(36.dp)
                .clip(shape)
                .background(if (selected) c.accent else Color.Transparent)
                .border(1.dp, if (selected) c.accent else if (enabled) c.lineStrong else c.line, shape)
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text.uppercase(),
                color = when {
                    selected -> c.accentInk
                    enabled -> c.fg
                    else -> c.dim
                },
                style = LbType.labelBold.copy(fontSize = 13.sp, letterSpacing = 0.08.sp),
                maxLines = 1,
            )
            if (sub != null) {
                Spacer(Modifier.width(6.dp))
                Text(sub.uppercase(), color = if (selected) c.accentInk.copy(alpha = 0.7f) else c.dim, style = LbType.label.copy(fontSize = 10.sp), maxLines = 1)
            }
        }
    }
}

/** Upload / sync state: uppercase label, coloured dot, optional progress fill. */
@Composable
fun StateChip(text: String, tone: Tone, modifier: Modifier = Modifier, progress: Float? = null) {
    val col = tone.color()
    val shape = RoundedCornerShape(5.dp)
    val p by animateFloatAsState((progress ?: 0f).coerceIn(0f, 1f), tween(700), label = "chip")
    Row(
        modifier
            .height(24.dp)
            .clip(shape)
            .drawBehind {
                drawRect(col.copy(alpha = 0.10f))
                if (progress != null) drawRect(col.copy(alpha = 0.22f), size = Size(size.width * p, size.height))
            }
            .border(1.dp, col.copy(alpha = 0.45f), shape)
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(6.dp).background(col, CircleShape))
        Spacer(Modifier.width(6.dp))
        Text(text.uppercase(), color = col, style = LbType.labelBold.copy(fontSize = 11.sp, letterSpacing = 0.1.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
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

/** Input with its label above (never placeholder-only) and an inline error below. */
@Composable
fun LbTextField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    error: String? = null,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    textStyle: TextStyle = LbType.body,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    placeholder: String? = null,
    singleLine: Boolean = true,
) {
    val c = Lb.c
    Column(modifier) {
        LabelText(label, color = if (error != null) c.crit else c.muted)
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
            shape = RoundedCornerShape(8.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = c.accent, unfocusedBorderColor = c.lineStrong, errorBorderColor = c.crit,
                focusedTextColor = c.fg, unfocusedTextColor = c.fg, cursorColor = c.accent,
                focusedContainerColor = c.panel2, unfocusedContainerColor = c.panel2, errorContainerColor = c.panel2,
            ),
        )
        if (error != null) {
            Spacer(Modifier.height(6.dp))
            Text(error, color = c.crit, style = LbType.bodySmall)
        }
    }
}

/* ---------------------------------------------------------------- rows */

@Composable
fun SectionLabel(text: String, modifier: Modifier = Modifier) {
    Tag(text, modifier.padding(start = 20.dp, end = 20.dp, top = 22.dp, bottom = 8.dp))
}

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
            .padding(horizontal = 20.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, color = titleColor, style = LbType.bodyStrong)
            if (sub != null) Text(sub, color = Lb.c.muted, style = LbType.bodySmall)
        }
        if (trailing != null) {
            Spacer(Modifier.width(12.dp))
            trailing()
        }
    }
}

@Composable
fun ToggleRow(title: String, checked: Boolean, onChange: (Boolean) -> Unit, sub: String? = null, enabled: Boolean = true) {
    SettingRow(title, sub = sub, titleColor = if (enabled) Lb.c.fg else Lb.c.dim, onClick = if (enabled) ({ onChange(!checked) }) else null) {
        LbSwitch(checked, if (enabled) onChange else null, enabled)
    }
}

/** Dashed box with one sentence of what to do next. */
@Composable
fun EmptyState(text: String, modifier: Modifier = Modifier, action: String? = null, onAction: (() -> Unit)? = null) {
    val c = Lb.c
    Column(
        modifier
            .fillMaxWidth()
            .drawBehind {
                drawRoundRect(
                    c.lineStrong, style = Stroke(1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 8f))),
                    cornerRadius = CornerRadius(14.dp.toPx()),
                )
            }
            .padding(22.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(text, color = c.muted, style = LbType.body)
        if (action != null && onAction != null) GhostButton(action, onAction)
    }
}

/** Thin progress bar that eases (700 ms). */
@Composable
fun ProgressLine(fraction: Float, modifier: Modifier = Modifier, color: Color = Lb.c.accent) {
    val p by animateFloatAsState(fraction.coerceIn(0f, 1f), tween(700), label = "progress")
    val track = Lb.c.line
    Canvas(modifier.fillMaxWidth().height(4.dp)) {
        drawRoundRect(track, cornerRadius = CornerRadius(size.height / 2))
        drawRoundRect(color, size = Size(size.width * p, size.height), cornerRadius = CornerRadius(size.height / 2))
    }
}

/** A vertical slanted accent bar, used as a selection marker. */
@Composable
fun SlantMarker(color: Color, modifier: Modifier = Modifier) =
    Box(modifier.width(5.dp).fillMaxHeight().background(color, SlantShape(10f, 1.dp)))

/** Dashed-border helper for maps' placeholder boxes. */
fun Modifier.dashedBorder(color: Color, radius: Dp = 14.dp) = this.drawBehind {
    drawRoundRect(color, style = Stroke(1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 8f))), cornerRadius = CornerRadius(radius.toPx()))
}
