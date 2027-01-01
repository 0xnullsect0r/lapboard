package dev.nullsect0r.lapboard.ui.record

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.recorder.DrivenPoint
import dev.nullsect0r.lapboard.recorder.LinePoint
import dev.nullsect0r.lapboard.recorder.SectorBoard
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

// The recording screen's main map (docs/spec/recording-screen.md): a vector drawing of the track's
// best previous lap on the dark background, no tiles (no network while driving). The line is split
// by sector: grey until driven this lap, then purple / green / yellow; the sector being driven is
// in the foreground colour with the car dot. A new track draws as you go.

private val C = RecorderColors

/** Sectors not yet driven on this lap. Lighter than the hairline colours so the shape reads at a glance. */
internal val MAP_GREY = Color(0xFF465060)

/** How one sector of the reference line is drawn right now. */
internal data class SectorPaint(
    val color: Color,
    val widthDp: Float,
    /** The previous lap's colour fading out over 1 s after a new lap (null = none). */
    val fade: Color? = null,
    val fadeAlpha: Float = 0f,
    val current: Boolean = false,
)

internal fun toneColor(t: Tone): Color = when (t) {
    Tone.PB -> C.pb
    Tone.OK -> C.ok
    Tone.SLOW -> C.slow
    else -> C.muted // done, but nothing to compare with (or a missed split)
}

/**
 * Paint for [sector] of the line: the current sector (while a lap is timed) in the foreground
 * colour; sectors done on this lap in their colour (or plain muted with colours off); the rest
 * grey, with last lap's colour fading out for 1 s after the lap changed.
 */
internal fun sectorPaint(sector: Int, timing: Boolean, liveSector: Int, board: SectorBoard, colours: Boolean, nowNanos: Long): SectorPaint {
    if (timing && sector == liveSector) return SectorPaint(C.fg, 6f, current = true)
    val done = board.done[sector]
    if (timing && done != null) return SectorPaint(if (colours) toneColor(done.tone) else C.muted, 5f)
    val since = (nowNanos - board.lapStartedAtNanos) / 1e9
    val prev = board.previous[sector]
    if (prev != null && board.lapStartedAtNanos > 0 && since in 0.0..1.0) {
        return SectorPaint(MAP_GREY, 4f, if (colours) toneColor(prev.tone) else C.muted, (1.0 - since).toFloat())
    }
    return SectorPaint(MAP_GREY, 4f)
}

/** Equirectangular projection fitted to a box, north-up or rotated so [headingDeg] points up. */
internal class MapProjection(
    points: List<Pair<Double, Double>>, // (lat, lon)
    private val w: Float, private val h: Float, private val pad: Float,
    headingDeg: Double?, minSpanM: Double = 150.0,
) {
    private val lat0 = points.map { it.first }.average()
    private val kx = cos(Math.toRadians(lat0)) * 111_320.0
    private val ky = 111_320.0
    private val cx: Double
    private val cy: Double
    private val scale: Double
    private val rot = Math.toRadians(headingDeg ?: 0.0)

    init {
        val xs = points.map { it.second * kx }
        val ys = points.map { it.first * ky }
        var minX = xs.min(); var maxX = xs.max(); var minY = ys.min(); var maxY = ys.max()
        if (maxX - minX < minSpanM) { val c = (maxX + minX) / 2; minX = c - minSpanM / 2; maxX = c + minSpanM / 2 }
        if (maxY - minY < minSpanM) { val c = (maxY + minY) / 2; minY = c - minSpanM / 2; maxY = c + minSpanM / 2 }
        cx = (minX + maxX) / 2; cy = (minY + maxY) / 2
        val aw = (w - 2 * pad).coerceAtLeast(1f); val ah = (h - 2 * pad).coerceAtLeast(1f)
        scale = if (headingDeg == null) {
            min(aw / (maxX - minX), ah / (maxY - minY))
        } else {
            // rotating: fit the circle around the centre so no heading clips the track
            val r = xs.indices.maxOf { hypot(xs[it] - cx, ys[it] - cy) }.coerceAtLeast(minSpanM / 2)
            min(aw, ah) / 2 / r
        }
    }

    fun at(lat: Double, lon: Double): Offset {
        val x = lon * kx - cx
        val y = lat * ky - cy
        // screen y grows downwards; heading-up turns the map by −heading
        val rx = x * cos(rot) - y * sin(rot)
        val ry = x * sin(rot) + y * cos(rot)
        return Offset((w / 2 + rx * scale).toFloat(), (h / 2 - ry * scale).toFloat())
    }

    /** Screen angle (radians, 0 = up, clockwise) of a compass heading. */
    fun screenAngle(headingDeg: Double): Double = Math.toRadians(headingDeg) - rot
}

/** Index of the line point nearest to [p] and its distance in metres (approximate). */
internal fun nearestIndex(lat: List<Double>, lon: List<Double>, p: TimingPoint): Pair<Int, Double> {
    var best = -1; var bestD = Double.MAX_VALUE
    val k = cos(Math.toRadians(p.lat))
    for (i in lat.indices) {
        val dy = (lat[i] - p.lat) * 111_320.0
        val dx = (lon[i] - p.lon) * 111_320.0 * k
        val d = dx * dx + dy * dy
        if (d < bestD) { bestD = d; best = i }
    }
    return best to sqrt(bestD)
}

/**
 * The map. [line] = reference lap split by sector (null or empty: draw [driven] as you go);
 * [def] gives the start/finish and split ticks; [car] = (lat, lon, heading).
 */
@Composable
internal fun TrackMap(
    line: List<LinePoint>?,
    driven: List<DrivenPoint>,
    def: TrackDefinition?,
    board: SectorBoard,
    timing: Boolean,
    liveSector: Int,
    car: Triple<Double, Double, Double?>?,
    headingUp: Boolean,
    colours: Boolean,
    nowNanos: Long,
    modifier: Modifier = Modifier,
) {
    val hasLine = !line.isNullOrEmpty() && line.size >= 2
    Box(modifier.semantics { contentDescription = if (hasLine) "Track map, sector $liveSector" else "Track map, drawing as you drive" }) {
        if (!hasLine && driven.size < 2) {
            // below the centre: the car's dot is drawn at the centre until there is a line
            Text("The map draws as you drive", style = RecorderType.label, fontSize = 17.sp, color = C.muted,
                modifier = Modifier.align(Alignment.Center).padding(top = 64.dp))
        }
        Canvas(Modifier.fillMaxSize()) {
            val pts: List<Pair<Double, Double>> = if (hasLine) line!!.map { it.lat to it.lon } else driven.map { it.lat to it.lon }
            if (pts.isEmpty()) return@Canvas
            val fitPts = buildList {
                addAll(pts)
                if (!hasLine) car?.let { add(it.first to it.second) }
            }
            val heading = if (headingUp) car?.third ?: 0.0 else null
            val proj = MapProjection(fitPts, size.width, size.height, 28.dp.toPx(), heading)
            fun stroke(wDp: Float) = Stroke(wDp.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)

            if (hasLine) {
                val l = line!!
                // one path per sector run, each joined to the next sector's first point so there are no gaps
                val runs = ArrayList<Pair<Int, Path>>()
                var i = 0
                while (i < l.size) {
                    val s = l[i].sector
                    val path = Path()
                    val o = proj.at(l[i].lat, l[i].lon)
                    path.moveTo(o.x, o.y)
                    var j = i + 1
                    while (j < l.size && l[j].sector == s) { val q = proj.at(l[j].lat, l[j].lon); path.lineTo(q.x, q.y); j++ }
                    if (j < l.size) { val q = proj.at(l[j].lat, l[j].lon); path.lineTo(q.x, q.y) }
                    runs += s to path
                    i = j
                }
                val paints = runs.map { (s, _) -> sectorPaint(s, timing, liveSector, board, colours, nowNanos) }
                // grey first, then fading last-lap colours, then this lap's colours, then the current sector on top
                runs.forEachIndexed { k, (_, p) -> if (paints[k].color == MAP_GREY) drawPath(p, MAP_GREY, style = stroke(paints[k].widthDp)) }
                runs.forEachIndexed { k, (_, p) -> paints[k].fade?.let { drawPath(p, it.copy(alpha = paints[k].fadeAlpha), style = stroke(5f)) } }
                runs.forEachIndexed { k, (_, p) -> if (paints[k].color != MAP_GREY && !paints[k].current) drawPath(p, paints[k].color, style = stroke(paints[k].widthDp)) }
                runs.forEachIndexed { k, (_, p) -> if (paints[k].current) drawPath(p, paints[k].color, style = stroke(paints[k].widthDp)) }
            } else {
                val path = Path()
                driven.forEachIndexed { k, d -> val o = proj.at(d.lat, d.lon); if (k == 0) path.moveTo(o.x, o.y) else path.lineTo(o.x, o.y) }
                drawPath(path, C.fg, style = stroke(4f))
            }

            // start/finish and split ticks, perpendicular to the line
            if (def != null) {
                val lat = pts.map { it.first }
                val lon = pts.map { it.second }
                def.splits.forEach { sp -> tick(proj, lat, lon, sp, finish = false) }
                def.start?.let { tick(proj, lat, lon, it, finish = false) }
                tick(proj, lat, lon, def.finish, finish = true)
            }

            car?.let { (la, lo, hd) ->
                val o = proj.at(la, lo)
                if (hd != null) {
                    val a = proj.screenAngle(hd)
                    val len = 22.dp.toPx()
                    drawLine(C.fg, o, Offset(o.x + (sin(a) * len).toFloat(), o.y - (cos(a) * len).toFloat()), 3.dp.toPx(), StrokeCap.Round)
                }
                drawCircle(C.bg, 10.dp.toPx(), o)
                drawCircle(C.fg, 7.dp.toPx(), o)
            }
        }
    }
}

/** A short tick across the line at a timing point: start/finish bold in the foreground colour, splits thinner. */
private fun DrawScope.tick(proj: MapProjection, lat: List<Double>, lon: List<Double>, p: TimingPoint, finish: Boolean) {
    if (lat.size < 2) return
    val (i, d) = nearestIndex(lat, lon, p)
    if (i < 0 || d > 80.0) return // the point isn't on the drawn line (yet)
    val a = proj.at(lat[max(0, i - 1)], lon[max(0, i - 1)])
    val b = proj.at(lat[min(lat.size - 1, i + 1)], lon[min(lat.size - 1, i + 1)])
    val dx = b.x - a.x; val dy = b.y - a.y
    val n = sqrt(dx * dx + dy * dy).takeIf { it > 1e-3 } ?: return
    val nx = -dy / n; val ny = dx / n
    val c = proj.at(lat[i], lon[i])
    val half = (if (finish) 15.dp else 11.dp).toPx()
    val from = Offset(c.x - nx * half, c.y - ny * half)
    val to = Offset(c.x + nx * half, c.y + ny * half)
    drawLine(C.bg, from, to, (if (finish) 7.dp else 5.dp).toPx(), StrokeCap.Butt)
    drawLine(if (finish) C.fg else C.muted, from, to, (if (finish) 4.dp else 2.5.dp).toPx(), StrokeCap.Butt)
}
