package dev.nullsect0r.lapboard.ui.record

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalTime
import java.util.Locale

// The cluster view (docs/spec/navigation.md "Cluster view"): a full-width composition in the look of
// BMW's digital cluster. Thin glowing blue arcs frame a central nav map; the wings carry big white
// condensed timing numbers on thin rules instead of dials (no speedometer, no rev counter); the road
// name and the clock run along the bottom line.

/** One wing number: a small label over a big numeral that sits on a thin rule. */
@Composable
private fun WingNumber(c: Cell, big: Boolean, alignEnd: Boolean, modifier: Modifier = Modifier) {
    val align = if (alignEnd) Alignment.End else Alignment.Start
    Column(modifier, horizontalAlignment = align) {
        Text(c.label, style = RecorderType.label, fontSize = if (big) 17.sp else 15.sp, color = NavColors.label, maxLines = 1)
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = if (alignEnd) Arrangement.End else Arrangement.Start) {
            FitText(c.value, RecorderType.timing, if (big) 74.sp else 46.sp, if (c.color == RecorderColors.fg) NavColors.text else c.color,
                Modifier.weight(1f, fill = false))
            if (c.unit != null) Text(c.unit, style = RecorderType.label, fontSize = 15.sp, color = NavColors.label,
                modifier = Modifier.padding(start = 6.dp, bottom = if (big) 14.dp else 9.dp))
        }
        Rule(alignEnd, Modifier.fillMaxWidth().height(if (big) 2.dp else 1.dp))
    }
}

/** A thin rule that glows at the inner end and fades out toward the edge of the screen. */
@Composable
private fun Rule(innerAtEnd: Boolean, modifier: Modifier) {
    val cs = listOf(Color.Transparent, NavColors.frame.copy(alpha = 0.55f), NavColors.frame)
    Box(modifier.background(Brush.horizontalGradient(if (innerAtEnd) cs else cs.reversed())))
}

@Composable
private fun Wing(cells: List<Cell>, alignEnd: Boolean, modifier: Modifier) {
    Column(modifier.semantics(mergeDescendants = true) { contentDescription = cells.joinToString(", ") { "${it.label} ${it.value}" } },
        verticalArrangement = Arrangement.Center, horizontalAlignment = if (alignEnd) Alignment.End else Alignment.Start) {
        cells.getOrNull(0)?.let { WingNumber(it, true, alignEnd, Modifier.fillMaxWidth()) }
        Spacer(Modifier.height(18.dp))
        cells.getOrNull(1)?.let { WingNumber(it, false, alignEnd, Modifier.fillMaxWidth(0.82f)) }
    }
}

/**
 * The cluster. [left] and [right] are the wings' two cells each; [nav] draws the centre map
 * (without its own road name); [road] is the current road name ("" = none).
 * [bottomInsetStart] / [bottomInsetEnd] keep the bottom line clear of the stop button and status strip.
 */
@Composable
internal fun ClusterView(
    left: List<Cell>,
    right: List<Cell>,
    road: String,
    modifier: Modifier = Modifier,
    bottomInsetStart: Dp = 0.dp,
    bottomInsetEnd: Dp = 0.dp,
    nav: @Composable (Modifier) -> Unit,
) {
    BoxWithConstraints(modifier.background(NavColors.bg)) {
        val w = maxWidth
        val wing = w * 0.27f
        Canvas(Modifier.fillMaxSize()) { drawNavBackground() }
        // centre: the nav map between the arcs, fading out at its sides into the frame
        Box(Modifier.fillMaxHeight().width(w - wing * 2 + 40.dp).offset(x = wing - 20.dp).padding(bottom = 44.dp)) {
            // the map itself fades out toward the arcs and the top (a mask, so the background shows through)
            nav(Modifier.fillMaxSize()
                .graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)
                .drawWithContent {
                    drawContent()
                    drawRect(Brush.horizontalGradient(0f to Color.Transparent, 0.12f to Color.Black, 0.88f to Color.Black, 1f to Color.Transparent), blendMode = BlendMode.DstIn)
                    drawRect(Brush.verticalGradient(0f to Color.Transparent, 0.08f to Color.Black, 0.9f to Color.Black, 1f to Color.Transparent), blendMode = BlendMode.DstIn)
                })
        }
        Canvas(Modifier.fillMaxSize()) { drawClusterFrame(wing.toPx()) }
        Row(Modifier.fillMaxSize().padding(bottom = 56.dp, top = 18.dp)) {
            Wing(left, alignEnd = true, modifier = Modifier.width(wing).fillMaxHeight().padding(start = 26.dp, end = 34.dp))
            Spacer(Modifier.weight(1f))
            Wing(right, alignEnd = false, modifier = Modifier.width(wing).fillMaxHeight().padding(start = 34.dp, end = 26.dp))
        }
        // the bottom line: road name and clock, centred, between the stop button and the status strip
        Row(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(start = bottomInsetStart, end = bottomInsetEnd, bottom = 16.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
            Box(Modifier.weight(1f).height(1.dp).background(Brush.horizontalGradient(listOf(Color.Transparent, NavColors.frame.copy(alpha = 0.6f)))))
            if (road.isNotBlank()) {
                Text(road, style = RecorderType.label.copy(fontWeight = FontWeight.Normal), fontSize = 19.sp, color = NavColors.text,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 14.dp))
                Box(Modifier.width(1.dp).height(16.dp).background(NavColors.label.copy(alpha = 0.6f)))
            }
            val t = LocalTime.now()
            Text("%d:%02d".format(Locale.ROOT, t.hour, t.minute), style = RecorderType.timing.copy(fontWeight = FontWeight.SemiBold), fontSize = 19.sp,
                color = NavColors.text, modifier = Modifier.padding(horizontal = 14.dp))
            Box(Modifier.weight(1f).height(1.dp).background(Brush.horizontalGradient(listOf(NavColors.frame.copy(alpha = 0.6f), Color.Transparent))))
        }
    }
}

/**
 * The frame: two tall arcs facing each other around the map, each doubled by a dim inner arc, and
 * the wings' outer arcs, all thin, glowing and fading out at their ends.
 */
private fun DrawScope.drawClusterFrame(wingPx: Float) {
    val h = size.height
    val w = size.width
    val top = h * 0.05f; val bottom = h * 0.86f
    fun arc(x: Float, bulge: Float, t: Float, b: Float, alpha: Float, width: Float) {
        val mid = (t + b) / 2
        val p = Path().apply {
            moveTo(x, t)
            quadraticTo(x + bulge * 2f, mid, x, b)
        }
        val brush = Brush.verticalGradient(
            0f to Color.Transparent, 0.18f to NavColors.frame.copy(alpha = alpha * 0.8f), 0.5f to NavColors.frame.copy(alpha = alpha),
            0.82f to NavColors.frame.copy(alpha = alpha * 0.8f), 1f to Color.Transparent, startY = t, endY = b)
        // glow, then the line
        drawPath(p, brush, alpha = 0.18f, style = Stroke(width * 6f, cap = StrokeCap.Round))
        drawPath(p, brush, alpha = 0.35f, style = Stroke(width * 2.6f, cap = StrokeCap.Round))
        drawPath(p, brush, style = Stroke(width, cap = StrokeCap.Round))
    }
    val lw = 1.6.dp.toPx()
    val bulge = 26.dp.toPx()
    // around the map: "(" on the left, ")" on the right
    arc(wingPx + bulge * 0.4f, -bulge, top, bottom, 1f, lw)
    arc(w - wingPx - bulge * 0.4f, bulge, top, bottom, 1f, lw)
    // dim inner doubles
    arc(wingPx + bulge * 0.4f + 9.dp.toPx(), -bulge * 0.85f, top + h * 0.07f, bottom - h * 0.07f, 0.45f, 1.dp.toPx())
    arc(w - wingPx - bulge * 0.4f - 9.dp.toPx(), bulge * 0.85f, top + h * 0.07f, bottom - h * 0.07f, 0.45f, 1.dp.toPx())
    // the wings' outer edges: shallow arcs near the screen sides
    arc(14.dp.toPx() + bulge * 0.6f, -bulge * 0.6f, h * 0.14f, h * 0.80f, 0.35f, 1.dp.toPx())
    arc(w - 14.dp.toPx() - bulge * 0.6f, bulge * 0.6f, h * 0.14f, h * 0.80f, 0.35f, 1.dp.toPx())
    // a faint top hairline over the centre
    drawLine(Brush.horizontalGradient(listOf(Color.Transparent, NavColors.frame.copy(alpha = 0.35f), Color.Transparent), wingPx, w - wingPx),
        Offset(wingPx + 40.dp.toPx(), 2.dp.toPx()), Offset(w - wingPx - 40.dp.toPx(), 2.dp.toPx()), 1.dp.toPx())
}
