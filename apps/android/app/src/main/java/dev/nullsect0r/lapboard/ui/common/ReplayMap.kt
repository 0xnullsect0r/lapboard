package dev.nullsect0r.lapboard.ui.common

import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Point
import android.graphics.RectF
import android.graphics.Typeface
import android.view.MotionEvent
import androidx.compose.foundation.Canvas as ComposeCanvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import dev.nullsect0r.lapboard.data.Replay
import dev.nullsect0r.lapboard.data.ReplayFrame
import dev.nullsect0r.lapboard.data.ReplayLine
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Segmented
import org.osmdroid.events.MapListener
import org.osmdroid.events.ScrollEvent
import org.osmdroid.events.ZoomEvent
import org.osmdroid.util.BoundingBox
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.CustomZoomButtonsController
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.Overlay
import kotlin.math.hypot

/** A corner number on the map: placed outside the bend by its outward vector (east, north). */
data class CornerPin(val n: Int, val lat: Double, val lon: Double, val outE: Double, val outN: Double)

/** Braking / slowest / exit markers of the zoomed corner; [other] = the comparison lap's (hollow, no label). */
data class MarkPin(val kind: Kind, val lat: Double, val lon: Double, val label: String, val other: Boolean = false) {
    enum class Kind { BRAKE, MIN, EXIT, ENTRY }
}

/**
 * The session map with the replay: satellite imagery, the lap's line coloured per segment on a dark
 * casing, the comparison lap dashed in the corner view, corner number tags, corner markers, and
 * the position marker (dot + heading chevron). The marker is a Compose layer over the map that
 * reads the replay position in its draw phase only, so playing never redraws the map or recomposes
 * the screen. Taps: a corner tag zooms to it, the line snaps the replay to that point.
 */
@Composable
fun ReplayMap(
    modifier: Modifier,
    line: ReplayLine,
    colors: IntArray,
    state: ReplayState,
    frameAt: (Double) -> ReplayFrame?,
    cmp: ReplayLine? = null,
    corners: List<CornerPin> = emptyList(),
    selected: Int? = null,
    focus: Pair<Double, Double>? = null,
    marks: List<MarkPin> = emptyList(),
    onCorner: (Int) -> Unit = {},
    onPick: (Int) -> Unit = {},
) {
    val ctx = LocalContext.current
    val density = ctx.resources.displayMetrics.density
    var satellite by remember { mutableStateOf(true) }
    // bumped whenever the map moves, so the marker layer re-projects
    var moved by remember { mutableIntStateOf(0) }
    val overlay = remember { LineOverlay(density) }
    val map = remember {
        MapSetup.init(ctx)
        MapView(ctx).apply {
            setTileSource(MapTiles.SATELLITE)
            setMultiTouchControls(true)
            zoomController.setVisibility(CustomZoomButtonsController.Visibility.NEVER)
            isTilesScaledToDpi = true
            minZoomLevel = 3.0
            maxZoomLevel = 20.0
            controller.setZoom(15.0)
            overlays.add(overlay)
            addMapListener(object : MapListener {
                override fun onScroll(event: ScrollEvent?): Boolean { moved++; return false }
                override fun onZoom(event: ZoomEvent?): Boolean { moved++; return false }
            })
        }
    }
    val pick by rememberUpdatedState(onPick)
    val corner by rememberUpdatedState(onCorner)
    overlay.line = line
    overlay.colors = colors
    overlay.cmp = if (focus != null) cmp else null
    overlay.corners = corners.filter { it.n != selected }
    overlay.marks = marks
    overlay.onPick = { pick(it) }
    overlay.onCorner = { corner(it) }
    LaunchedEffect(line, colors, cmp, corners, selected, marks, focus) { map.invalidate() }
    LaunchedEffect(satellite) { map.setTileSource(if (satellite) MapTiles.SATELLITE else MapTiles.STREET) }

    // fit: the whole lap, or the corner window
    LaunchedEffect(line.key, focus) {
        val pts = ArrayList<GeoPoint>()
        for (i in 0 until line.size) if (focus == null || (line.d[i] >= focus.first - 15 && line.d[i] <= focus.second + 15)) pts += GeoPoint(line.lat[i], line.lon[i])
        if (pts.size < 2) return@LaunchedEffect
        val fit = {
            runCatching {
                val bb = BoundingBox.fromGeoPointsSafe(pts)
                map.zoomToBoundingBox(bb, false, ((if (focus != null) 72 else 84) * density).toInt(), if (focus != null) 18.5 else 17.5, null)
            }
            moved++
        }
        if (map.width > 0) fit() else map.addOnFirstLayoutListener { _, _, _, _, _ -> fit() }
    }
    // follow: keep the marker centred while it moves
    LaunchedEffect(state) {
        snapshotFlow { if (state.follow) state.t else null }.collect { t ->
            if (t != null) frameAt(t)?.let { map.controller.setCenter(GeoPoint(it.lat, it.lon)) }
        }
    }
    DisposableEffect(Unit) {
        map.onResume()
        onDispose {
            map.onPause()
            map.onDetach()
        }
    }
    val c = Lb.c
    val markerFrame by rememberUpdatedState(frameAt)
    Box(modifier.clipToBounds()) {
        AndroidView({ map }, Modifier.fillMaxSize())
        // the replay marker, redrawn per frame without touching the map
        val p = remember { Point() }
        ComposeCanvas(Modifier.fillMaxSize()) {
            moved // re-project when the map moves
            val f = markerFrame(state.t) ?: return@ComposeCanvas
            val proj = map.projection ?: return@ComposeCanvas
            proj.toPixels(GeoPoint(f.lat, f.lon), p)
            val o = Offset(p.x.toFloat(), p.y.toFloat())
            rotate((f.heading - map.mapOrientation).toFloat(), o) {
                val tip = 17.dp.toPx()
                val w = 6.5.dp.toPx()
                val path = androidx.compose.ui.graphics.Path().apply {
                    moveTo(o.x, o.y - tip)
                    lineTo(o.x + w, o.y - tip + 10.dp.toPx())
                    lineTo(o.x - w, o.y - tip + 10.dp.toPx())
                    close()
                }
                drawPath(path, Color(0xFF05080A))
                drawPath(path, Color.White, style = androidx.compose.ui.graphics.drawscope.Stroke(1.5.dp.toPx()))
                drawPath(path, Color.White)
            }
            drawCircle(Color(0x99000000), 10.5.dp.toPx(), o)
            drawCircle(Color.White, 9.dp.toPx(), o)
            drawCircle(c.accent, 6.5.dp.toPx(), o)
        }
        Column(Modifier.align(Alignment.BottomStart).padding(start = 8.dp, bottom = 8.dp)) {
            MapRoundButton(LbIcons.Plus, "Zoom in") { map.controller.zoomIn() }
            Spacer(Modifier.height(6.dp))
            MapRoundButton(LbIcons.Minus, "Zoom out") { map.controller.zoomOut() }
        }
        Segmented(listOf("Satellite" to true, "Street" to false), satellite, { satellite = it }, Modifier.align(Alignment.TopStart).padding(8.dp), compact = true)
        Text(
            if (satellite) "© Esri, Maxar, Earthstar Geographics" else "© Esri, HERE, Garmin, © OpenStreetMap",
            color = Color.White.copy(alpha = 0.9f), style = LbType.bodySmall.copy(fontSize = 10.sp, lineHeight = 13.sp),
            modifier = Modifier.align(Alignment.BottomEnd).background(Color.Black.copy(alpha = 0.45f)).padding(horizontal = 5.dp, vertical = 1.dp),
        )
    }
}

/** The static layer: casing + coloured segments, comparison line, corner tags, corner markers. */
private class LineOverlay(private val density: Float) : Overlay() {
    var line: ReplayLine? = null
    var colors: IntArray = IntArray(0)
    var cmp: ReplayLine? = null
    var corners: List<CornerPin> = emptyList()
    var marks: List<MarkPin> = emptyList()
    var onPick: (Int) -> Unit = {}
    var onCorner: (Int) -> Unit = {}

    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER; typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD) }
    private val label = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.LEFT; typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD) }
    private val pt = Point()
    private var xs = FloatArray(0)
    private var ys = FloatArray(0)
    private val tagRects = HashMap<Int, RectF>()

    private fun project(map: MapView, l: ReplayLine) {
        if (xs.size != l.size) {
            xs = FloatArray(l.size)
            ys = FloatArray(l.size)
        }
        val proj = map.projection
        for (i in 0 until l.size) {
            proj.toPixels(GeoPoint(l.lat[i], l.lon[i]), pt)
            xs[i] = pt.x.toFloat()
            ys[i] = pt.y.toFloat()
        }
    }

    override fun draw(canvas: Canvas, map: MapView, shadow: Boolean) {
        if (shadow) return
        val l = line ?: return
        if (l.size < 2) return
        project(map, l)
        // casing in one path
        val casing = Path()
        casing.moveTo(xs[0], ys[0])
        for (i in 1 until l.size) casing.lineTo(xs[i], ys[i])
        stroke.pathEffect = null
        stroke.color = 0x8C05080A.toInt()
        stroke.strokeWidth = 9 * density
        canvas.drawPath(casing, stroke)
        // runs of one colour share a path
        stroke.strokeWidth = 5 * density
        stroke.strokeCap = Paint.Cap.BUTT
        var start = 0
        for (i in 1..colors.size) {
            if (i == colors.size || colors[i] != colors[start]) {
                val p = Path()
                p.moveTo(xs[start], ys[start])
                for (k in start + 1..minOf(i, l.size - 1)) p.lineTo(xs[k], ys[k])
                stroke.color = 0xFF000000.toInt() or colors[start]
                canvas.drawPath(p, stroke)
                start = i
            }
        }
        stroke.strokeCap = Paint.Cap.ROUND
        cmp?.let { c ->
            val proj = map.projection
            val p = Path()
            for (i in 0 until c.size) {
                proj.toPixels(GeoPoint(c.lat[i], c.lon[i]), pt)
                if (i == 0) p.moveTo(pt.x.toFloat(), pt.y.toFloat()) else p.lineTo(pt.x.toFloat(), pt.y.toFloat())
            }
            stroke.color = 0x8005080A.toInt()
            stroke.strokeWidth = 4 * density
            canvas.drawPath(p, stroke)
            stroke.color = 0xE6FFFFFF.toInt()
            stroke.strokeWidth = 2 * density
            stroke.pathEffect = DashPathEffect(floatArrayOf(5 * density, 6 * density), 0f)
            canvas.drawPath(p, stroke)
            stroke.pathEffect = null
        }
        drawMarks(canvas, map)
        drawCorners(canvas, map)
    }

    private fun drawMarks(canvas: Canvas, map: MapView) {
        val proj = map.projection
        for (m in marks.sortedBy { !it.other }) {
            proj.toPixels(GeoPoint(m.lat, m.lon), pt)
            val x = pt.x.toFloat()
            val y = pt.y.toFloat()
            val r = 7 * density
            if (m.other) {
                stroke.color = 0xFFFFFFFF.toInt()
                stroke.strokeWidth = 2 * density
                stroke.pathEffect = DashPathEffect(floatArrayOf(3 * density, 3 * density), 0f)
                canvas.drawCircle(x, y, r - 1 * density, stroke)
                stroke.pathEffect = null
                continue
            }
            fill.color = 0xB3000000.toInt()
            canvas.drawCircle(x, y, r + 1.5f * density, fill)
            fill.color = when (m.kind) {
                MarkPin.Kind.BRAKE -> 0xFFE2382D.toInt()
                MarkPin.Kind.MIN -> 0xFFFFFFFF.toInt()
                else -> 0xFF3DD68C.toInt()
            }
            canvas.drawCircle(x, y, r, fill)
            stroke.color = if (m.kind == MarkPin.Kind.MIN) 0xFF13161B.toInt() else 0xFFFFFFFF.toInt()
            stroke.strokeWidth = 2.5f * density
            canvas.drawCircle(x, y, r - 1.2f * density, stroke)
            if (m.label.isNotEmpty()) {
                label.textSize = 13 * density
                label.color = 0xFFE8EBEF.toInt()
                val w = label.measureText(m.label)
                val lx = x + r + 6 * density
                fill.color = 0xE00C0E11.toInt()
                canvas.drawRoundRect(lx - 5 * density, y - 10 * density, lx + w + 5 * density, y + 9 * density, 3 * density, 3 * density, fill)
                canvas.drawText(m.label, lx, y + 4.5f * density, label)
            }
        }
    }

    private fun drawCorners(canvas: Canvas, map: MapView) {
        val proj = map.projection
        tagRects.clear()
        val shown = ArrayList<RectF>()
        text.textSize = 13 * density
        for (c in corners) {
            proj.toPixels(GeoPoint(c.lat, c.lon), pt)
            val off = 20 * density
            val cx = pt.x + (c.outE * off).toFloat()
            val cy = pt.y - (c.outN * off).toFloat()
            val w = (if (c.n >= 10) 30 else 24) * density
            val h = 22 * density
            val r = RectF(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2)
            // zoomed out, tags that would overlap give way to the lower number
            if (shown.any { RectF.intersects(it, r) }) continue
            shown += r
            tagRects[c.n] = r
            fill.color = 0x8C000000.toInt()
            canvas.drawRoundRect(RectF(r.left - 1.5f * density, r.top - 1.5f * density, r.right + 1.5f * density, r.bottom + 1.5f * density), 5 * density, 5 * density, fill)
            fill.color = 0xFF13161B.toInt()
            canvas.drawRoundRect(r, 4 * density, 4 * density, fill)
            stroke.color = 0xD9E8EBEF.toInt()
            stroke.strokeWidth = 1.5f * density
            canvas.drawRoundRect(r, 4 * density, 4 * density, stroke)
            text.color = 0xFFE8EBEF.toInt()
            canvas.drawText(c.n.toString(), cx, cy + 4.6f * density, text)
        }
    }

    override fun onSingleTapConfirmed(e: MotionEvent, map: MapView): Boolean {
        // corner tags first (with a finger-sized margin)
        val pad = 10 * density
        tagRects.entries.firstOrNull { (_, r) -> e.x >= r.left - pad && e.x <= r.right + pad && e.y >= r.top - pad && e.y <= r.bottom + pad }?.let {
            onCorner(it.key)
            return true
        }
        val l = line ?: return false
        if (xs.size != l.size) return false
        var best = Double.MAX_VALUE
        var bi = -1
        for (i in 0 until l.size) {
            val d = hypot((xs[i] - e.x).toDouble(), (ys[i] - e.y).toDouble())
            if (d < best) {
                best = d
                bi = i
            }
        }
        if (bi >= 0 && best < 32 * density) {
            onPick(bi)
            return true
        }
        return false
    }
}

/** Corner pins on this lap's own line, halfway through each bend (the website's cornerPins). */
fun cornerPins(corners: List<dev.nullsect0r.lapboard.data.SessionView.Corner>, runs: List<dev.nullsect0r.lapboard.data.SessionView.CornerRun?>, line: ReplayLine): List<CornerPin> =
    corners.map { c ->
        val r = runs.getOrNull(c.n - 1)
        val (la, lo) = if (r != null) Replay.pointAt(line, (r.turnIn + r.turnOut) / 2) else c.lat to c.lon
        CornerPin(c.n, la, lo, c.outE, c.outN)
    }
