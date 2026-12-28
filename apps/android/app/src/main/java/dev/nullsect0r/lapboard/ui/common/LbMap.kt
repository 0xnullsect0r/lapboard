package dev.nullsect0r.lapboard.ui.common

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Point
import android.graphics.Typeface
import android.view.MotionEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.BuildConfig
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Segmented
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import org.osmdroid.config.Configuration
import org.osmdroid.tileprovider.tilesource.OnlineTileSourceBase
import org.osmdroid.util.BoundingBox
import org.osmdroid.util.GeoPoint
import org.osmdroid.util.MapTileIndex
import org.osmdroid.views.CustomZoomButtonsController
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.Overlay
import java.io.File
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/** Esri raster tiles; URL order is {z}/{y}/{x}. */
internal class EsriTiles(name: String, service: String, credit: String) : OnlineTileSourceBase(
    name, 0, 19, 256, "", arrayOf("https://server.arcgisonline.com/ArcGIS/rest/services/$service/MapServer/tile/"), credit,
) {
    override fun getTileURLString(index: Long): String =
        baseUrl + MapTileIndex.getZoom(index) + "/" + MapTileIndex.getY(index) + "/" + MapTileIndex.getX(index)
}

/** The tile sources every map uses: Esri World Imagery (the website's satellite layer) and Esri streets. */
internal object MapTiles {
    val SATELLITE = EsriTiles("EsriWorldImagery", "World_Imagery", "Esri, Maxar, Earthstar Geographics")
    val STREET = EsriTiles("EsriWorldStreet", "World_Street_Map", "Esri, HERE, Garmin, OpenStreetMap contributors")
}
private val SATELLITE = MapTiles.SATELLITE
private val STREET = MapTiles.STREET

/** A driven line: shaded by speed (cyan, darker = slower) or flat. */
class MapTrace(val lat: DoubleArray, val lon: DoubleArray, val speed: DoubleArray?, val color: Color, val widthDp: Float = 4f)

enum class PointKind { FINISH, START, SPLIT }

data class MapPoint(val lat: Double, val lon: Double, val radiusM: Double, val kind: PointKind, val label: String, val headingDeg: Double? = null, val selected: Boolean = false)

object MapSetup {
    @Volatile private var done = false
    fun init(ctx: Context) {
        if (done) return
        Configuration.getInstance().apply {
            userAgentValue = "Lapboard-Android/${BuildConfig.VERSION_NAME}"
            osmdroidBasePath = File(ctx.cacheDir, "osmdroid")
            osmdroidTileCache = File(ctx.cacheDir, "osmdroid/tiles")
        }
        done = true
    }
}

/**
 * Satellite map (Esri World Imagery, Street toggle) with driven lines, timing points and their
 * trigger radii, your position, and tap callbacks. +/− buttons for non-gesture zoom.
 */
@Composable
fun LbMap(
    modifier: Modifier = Modifier,
    traces: List<MapTrace> = emptyList(),
    points: List<MapPoint> = emptyList(),
    me: Pair<Double, Double>? = null,
    marker: Pair<Double, Double>? = null,
    fitKey: Any? = Unit,
    center: Pair<Double, Double>? = null,
    centerZoom: Double = 17.0,
    onTap: ((Double, Double) -> Unit)? = null,
    onTraceTap: ((trace: Int, index: Int) -> Unit)? = null,
) {
    val ctx = LocalContext.current
    val c = Lb.c
    var satellite by remember { mutableStateOf(true) }
    val overlay = remember { TraceOverlay(ctx.resources.displayMetrics.density) }
    val map = remember {
        MapSetup.init(ctx)
        MapView(ctx).apply {
            setTileSource(SATELLITE)
            setMultiTouchControls(true)
            zoomController.setVisibility(CustomZoomButtonsController.Visibility.NEVER)
            isTilesScaledToDpi = true
            minZoomLevel = 3.0
            maxZoomLevel = 20.0
            controller.setZoom(15.0)
            overlays.add(overlay)
        }
    }
    overlay.accent = c.accent.toArgb()
    overlay.panel = c.bg.toArgb()
    overlay.ink = Color.White.toArgb()
    overlay.traces = traces
    overlay.points = points
    overlay.me = me
    overlay.marker = marker
    overlay.onTap = onTap
    overlay.onTraceTap = onTraceTap
    LaunchedEffect(satellite) { map.setTileSource(if (satellite) SATELLITE else STREET) }
    LaunchedEffect(traces, points, me, marker) { map.invalidate() }
    LaunchedEffect(fitKey) {
        val geo = traces.flatMap { t -> t.lat.indices.map { GeoPoint(t.lat[it], t.lon[it]) } } + points.map { GeoPoint(it.lat, it.lon) }
        val fit = {
            when {
                center != null -> {
                    map.controller.setZoom(centerZoom)
                    map.controller.setCenter(GeoPoint(center.first, center.second))
                }
                geo.size >= 2 -> runCatching {
                    val bb = BoundingBox.fromGeoPointsSafe(geo)
                    val pad = (48 * ctx.resources.displayMetrics.density).toInt()
                    if (bb.latitudeSpan < 0.0005 && bb.longitudeSpanWithDateLine < 0.0005) {
                        map.controller.setZoom(18.0)
                        map.controller.setCenter(bb.centerWithDateLine)
                    } else map.zoomToBoundingBox(bb, false, pad)
                }
                geo.size == 1 -> {
                    map.controller.setZoom(17.0)
                    map.controller.setCenter(geo[0])
                }
                me != null -> {
                    map.controller.setZoom(16.0)
                    map.controller.setCenter(GeoPoint(me.first, me.second))
                }
            }
        }
        if (map.width > 0) fit() else map.addOnFirstLayoutListener { _, _, _, _, _ -> fit() }
    }
    DisposableEffect(Unit) {
        map.onResume()
        onDispose {
            map.onPause()
            map.onDetach()
        }
    }
    Box(modifier.clip(RoundedCornerShape(0.dp))) {
        AndroidView({ map }, Modifier.fillMaxSize())
        Column(Modifier.align(Alignment.TopEnd).padding(10.dp)) {
            MapButton(LbIcons.Plus, "Zoom in") { map.controller.zoomIn() }
            Spacer(Modifier.height(6.dp))
            MapButton(LbIcons.Minus, "Zoom out") { map.controller.zoomOut() }
        }
        Segmented(
            listOf("Satellite" to true, "Street" to false), satellite, { satellite = it },
            Modifier.align(Alignment.TopStart).padding(10.dp), compact = true,
        )
        Text(
            if (satellite) "Tiles © Esri — Esri, Maxar, Earthstar Geographics" else "Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap",
            color = Color.White.copy(alpha = 0.9f), style = LbType.bodySmall.copy(fontSize = 11.sp, lineHeight = 14.sp),
            modifier = Modifier.align(Alignment.BottomEnd).background(Color.Black.copy(alpha = 0.45f)).padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}

@Composable
internal fun MapRoundButton(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) = MapButton(icon, label, onClick)

@Composable
private fun MapButton(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) {
    val c = Lb.c
    Box(
        Modifier.size(48.dp).clip(ControlShape).background(c.panel).border(1.dp, c.lineStrong, ControlShape).clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, tint = c.fg) }
}

/** Draws traces, points, radii and position in one pass, and turns taps into callbacks. */
private class TraceOverlay(private val density: Float) : Overlay() {
    var traces: List<MapTrace> = emptyList()
    var points: List<MapPoint> = emptyList()
    var me: Pair<Double, Double>? = null
    var marker: Pair<Double, Double>? = null
    var onTap: ((Double, Double) -> Unit)? = null
    var onTraceTap: ((Int, Int) -> Unit)? = null
    var accent = 0
    var panel = 0
    var ink = 0

    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER; typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD) }
    private val p1 = Point()
    private val p2 = Point()

    override fun draw(canvas: Canvas, map: MapView, shadow: Boolean) {
        if (shadow) return
        val proj = map.projection
        for (t in traces) {
            if (t.lat.size < 2) continue
            line.strokeWidth = t.widthDp * density
            val sMin = t.speed?.minOrNull() ?: 0.0
            val sMax = t.speed?.maxOrNull() ?: 1.0
            // dark outline first so the line reads on bright imagery
            line.color = 0x99000000.toInt()
            line.strokeWidth = (t.widthDp + 2.5f) * density
            proj.toPixels(GeoPoint(t.lat[0], t.lon[0]), p1)
            for (i in 1 until t.lat.size) {
                proj.toPixels(GeoPoint(t.lat[i], t.lon[i]), p2)
                canvas.drawLine(p1.x.toFloat(), p1.y.toFloat(), p2.x.toFloat(), p2.y.toFloat(), line)
                p1.set(p2.x, p2.y)
            }
            line.strokeWidth = t.widthDp * density
            proj.toPixels(GeoPoint(t.lat[0], t.lon[0]), p1)
            for (i in 1 until t.lat.size) {
                proj.toPixels(GeoPoint(t.lat[i], t.lon[i]), p2)
                line.color = if (t.speed != null) speedColor(t.color.toArgb(), ((t.speed[i] - sMin) / (sMax - sMin).coerceAtLeast(0.1)).toFloat()) else t.color.toArgb()
                canvas.drawLine(p1.x.toFloat(), p1.y.toFloat(), p2.x.toFloat(), p2.y.toFloat(), line)
                p1.set(p2.x, p2.y)
            }
        }
        me?.let { (la, lo) ->
            proj.toPixels(GeoPoint(la, lo), p1)
            fill.color = ink
            canvas.drawCircle(p1.x.toFloat(), p1.y.toFloat(), 9 * density, fill)
            fill.color = accent
            canvas.drawCircle(p1.x.toFloat(), p1.y.toFloat(), 6.5f * density, fill)
        }
        for (p in points) drawPoint(canvas, map, p)
        marker?.let { (la, lo) ->
            proj.toPixels(GeoPoint(la, lo), p1)
            fill.color = ink
            canvas.drawCircle(p1.x.toFloat(), p1.y.toFloat(), 8 * density, fill)
            fill.color = 0xFF080B0F.toInt()
            canvas.drawCircle(p1.x.toFloat(), p1.y.toFloat(), 4.5f * density, fill)
        }
    }

    private fun drawPoint(canvas: Canvas, map: MapView, p: MapPoint) {
        val proj = map.projection
        proj.toPixels(GeoPoint(p.lat, p.lon), p1)
        val x = p1.x.toFloat()
        val y = p1.y.toFloat()
        val r = proj.metersToPixels(p.radiusM.toFloat(), p.lat, map.zoomLevelDouble)
        fill.color = (accent and 0x00FFFFFF) or (if (p.selected) 0x55000000 else 0x2E000000)
        canvas.drawCircle(x, y, r, fill)
        line.color = accent
        line.strokeWidth = (if (p.selected) 2.5f else 1.5f) * density
        canvas.drawCircle(x, y, r, line)
        p.headingDeg?.let { h ->
            val len = r.coerceAtLeast(26 * density) + 12 * density
            val a = Math.toRadians(h)
            val ex = x + (sin(a) * len).toFloat()
            val ey = y - (cos(a) * len).toFloat()
            line.color = ink
            line.strokeWidth = 2.5f * density
            canvas.drawLine(x, y, ex, ey, line)
            val back = 8 * density
            for (side in listOf(-1, 1)) {
                val aa = a + Math.PI + side * 0.5
                canvas.drawLine(ex, ey, ex + (sin(aa) * back).toFloat(), ey - (cos(aa) * back).toFloat(), line)
            }
        }
        when (p.kind) {
            PointKind.FINISH, PointKind.START -> {
                val s = 9 * density
                val q = s / 2
                fill.color = ink
                canvas.drawRect(x - s, y - s, x + s, y + s, fill)
                fill.color = 0xFF0B0F14.toInt()
                for (i in 0 until 4) for (j in 0 until 4) if ((i + j) % 2 == 1) canvas.drawRect(x - s + i * q, y - s + j * q, x - s + (i + 1) * q, y - s + (j + 1) * q, fill)
                line.color = if (p.selected) accent else 0xFF0B0F14.toInt()
                line.strokeWidth = (if (p.selected) 3f else 1.5f) * density
                canvas.drawRect(x - s, y - s, x + s, y + s, line)
                if (p.kind == PointKind.START) {
                    text.color = ink
                    text.textSize = 12 * density
                    canvas.drawText("START", x, y - s - 6 * density, text)
                }
            }
            PointKind.SPLIT -> {
                val rr = 12 * density
                fill.color = panel
                canvas.drawCircle(x, y, rr, fill)
                line.color = if (p.selected) ink else accent
                line.strokeWidth = (if (p.selected) 3f else 2f) * density
                canvas.drawCircle(x, y, rr, line)
                text.color = ink
                text.textSize = 12 * density
                canvas.drawText(p.label, x, y + 4.3f * density, text)
            }
        }
    }

    private fun speedColor(base: Int, f: Float): Int {
        // slow = dark teal, fast = the line colour brightened toward white
        val k = f.coerceIn(0f, 1f)
        fun ch(shift: Int) = (base shr shift) and 0xFF
        val lo = floatArrayOf(ch(16) * 0.28f, ch(8) * 0.40f, ch(0) * 0.48f)
        val hi = floatArrayOf(ch(16) + (255 - ch(16)) * 0.55f, ch(8) + (255 - ch(8)) * 0.55f, ch(0) + (255 - ch(0)) * 0.55f)
        val r = (lo[0] + (hi[0] - lo[0]) * k).toInt()
        val g = (lo[1] + (hi[1] - lo[1]) * k).toInt()
        val b = (lo[2] + (hi[2] - lo[2]) * k).toInt()
        return (0xFF shl 24) or (r shl 16) or (g shl 8) or b
    }

    override fun onSingleTapConfirmed(e: MotionEvent, map: MapView): Boolean {
        val proj = map.projection
        onTraceTap?.let { cb ->
            var best = Double.MAX_VALUE
            var bt = -1
            var bi = -1
            traces.forEachIndexed { ti, t ->
                for (i in t.lat.indices) {
                    proj.toPixels(GeoPoint(t.lat[i], t.lon[i]), p1)
                    val d = hypot((p1.x - e.x).toDouble(), (p1.y - e.y).toDouble())
                    if (d < best) {
                        best = d
                        bt = ti
                        bi = i
                    }
                }
            }
            if (bt >= 0 && best < 28 * density) {
                cb(bt, bi)
                return true
            }
        }
        onTap?.let { cb ->
            val g = proj.fromPixels(e.x.toInt(), e.y.toInt())
            cb(g.latitude, g.longitude)
            return true
        }
        return false
    }
}
