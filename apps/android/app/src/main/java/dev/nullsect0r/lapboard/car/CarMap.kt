package dev.nullsect0r.lapboard.car

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import dev.nullsect0r.blindspot.car.auto.CarInput
import dev.nullsect0r.lapboard.nav.GeoLine
import dev.nullsect0r.lapboard.nav.MapCar
import dev.nullsect0r.lapboard.nav.styleJson
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapLibreMapOptions
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.expressions.Expression
import org.maplibre.android.style.layers.CircleLayer
import org.maplibre.android.style.layers.LineLayer
import org.maplibre.android.style.layers.Property
import org.maplibre.android.style.layers.PropertyFactory.circleColor
import org.maplibre.android.style.layers.PropertyFactory.circleRadius
import org.maplibre.android.style.layers.PropertyFactory.circleStrokeColor
import org.maplibre.android.style.layers.PropertyFactory.circleStrokeWidth
import org.maplibre.android.style.layers.PropertyFactory.iconAllowOverlap
import org.maplibre.android.style.layers.PropertyFactory.iconIgnorePlacement
import org.maplibre.android.style.layers.PropertyFactory.iconImage
import org.maplibre.android.style.layers.PropertyFactory.iconPitchAlignment
import org.maplibre.android.style.layers.PropertyFactory.iconRotate
import org.maplibre.android.style.layers.PropertyFactory.iconRotationAlignment
import org.maplibre.android.style.layers.PropertyFactory.lineCap
import org.maplibre.android.style.layers.PropertyFactory.lineColor
import org.maplibre.android.style.layers.PropertyFactory.lineJoin
import org.maplibre.android.style.layers.PropertyFactory.lineOpacity
import org.maplibre.android.style.layers.PropertyFactory.lineWidth
import org.maplibre.android.style.layers.PropertyFactory.textAllowOverlap
import org.maplibre.android.style.layers.PropertyFactory.textColor
import org.maplibre.android.style.layers.PropertyFactory.textField
import org.maplibre.android.style.layers.PropertyFactory.textFont
import org.maplibre.android.style.layers.PropertyFactory.textHaloColor
import org.maplibre.android.style.layers.PropertyFactory.textHaloWidth
import org.maplibre.android.style.layers.PropertyFactory.textSize
import org.maplibre.android.style.layers.SymbolLayer
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.LineString
import org.maplibre.geojson.Point
import kotlin.math.max

/** A coloured piece of the track line (a sector), colour as #RRGGBB. */
class TrackPiece(val lat: DoubleArray, val lon: DoubleArray, val color: String)

/** A labelled point on the map: start/finish, a sector line, a corner number. */
data class MapMark(val lat: Double, val lon: Double, val label: String, val kind: Kind) {
    enum class Kind { FINISH, SECTOR, CORNER }
}

/** What the car's map draws. Only map content and drive info: times stay in the templates (NF-2). */
data class CarScene(
    val car: MapCar? = null,
    /** Follow the car (true) or show [fit] whole (the track overview). */
    val follow: Boolean = true,
    val fit: List<Pair<Double, Double>> = emptyList(),
    val track: List<TrackPiece> = emptyList(),
    val ahead: GeoLine = GeoLine.EMPTY,
    val behind: GeoLine = GeoLine.EMPTY,
    val cameras: List<Pair<Double, Double>> = emptyList(),
    val dest: Pair<Double, Double>? = null,
    val marks: List<MapMark> = emptyList(),
    /** The user's zoom steps (the map action strip's + / −) on top of the automatic zoom. */
    val zoomSteps: Int = 0,
    /** Bumped by Recenter / Overview to move the camera now. */
    val recenter: Int = 0,
    /** The car is in day mode: the light map (Android Auto's quality rules: light by day, dark at night). */
    val day: Boolean = false,
)

private const val ROUTE_BLUE = "#2E9BFF"
private const val ROUTE_BEHIND = "#4A5F7A"
private const val CAMERA_AMBER = "#FFB020"

/**
 * Lapboard's street map on the car screen (MapLibre, Lapboard's dark style), hosted by Blindspot's
 * [dev.nullsect0r.blindspot.car.auto.CarMapSurface]: a TextureView (it draws into a virtual display), the
 * car's gestures through [input], the camera kept inside the [visible] area the car's cards leave free.
 */
@Composable
fun CarMap(scene: CarScene, visible: Rect?, input: CarInput) {
    val ctx = LocalContext.current
    var map by remember { mutableStateOf<MapLibreMap?>(null) }
    var style by remember { mutableStateOf<Style?>(null) }
    val view = remember {
        MapLibre.getInstance(ctx.applicationContext)
        val opts = MapLibreMapOptions.createFromAttributes(ctx).pixelRatio(ctx.resources.displayMetrics.density * CAR_SCALE).textureMode(true).attributionEnabled(false).logoEnabled(false).compassEnabled(false)
        MapView(ctx, opts).apply {
            onCreate(null)
            getMapAsync { m ->
                m.uiSettings.setAllGesturesEnabled(false) // the car's gestures arrive through the surface callback
                map = m
                input.map = m
            }
        }
    }
    // The style follows the car's day/night mode; every layer effect below re-runs on the new style.
    var styleDay by remember { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(map, scene.day) {
        val m = map ?: return@LaunchedEffect
        if (styleDay == scene.day) return@LaunchedEffect
        val day = scene.day
        style = null
        m.setStyle(Style.Builder().fromJson(styleJson(ctx, day))) { s -> addLayers(s, ctx.resources.displayMetrics.density * CAR_SCALE); styleDay = day; style = s }
    }
    DisposableEffect(Unit) {
        view.onStart(); view.onResume()
        onDispose { input.map = null; view.onPause(); view.onStop(); view.onDestroy() }
    }
    LaunchedEffect(style, scene.track) {
        val s = style ?: return@LaunchedEffect
        s.getSourceAs<GeoJsonSource>(SRC_TRACK)?.setGeoJson(FeatureCollection.fromFeatures(scene.track.filter { it.lat.size >= 2 }.map { p ->
            Feature.fromGeometry(LineString.fromLngLats(List(p.lat.size) { Point.fromLngLat(p.lon[it], p.lat[it]) })).also { it.addStringProperty("c", p.color) }
        }))
    }
    LaunchedEffect(style, scene.ahead, scene.behind) {
        val s = style ?: return@LaunchedEffect
        s.getSourceAs<GeoJsonSource>(SRC_AHEAD)?.setGeoJson(line(scene.ahead))
        s.getSourceAs<GeoJsonSource>(SRC_BEHIND)?.setGeoJson(line(scene.behind))
    }
    LaunchedEffect(style, scene.cameras, scene.dest, scene.marks) {
        val s = style ?: return@LaunchedEffect
        s.getSourceAs<GeoJsonSource>(SRC_POINTS)?.setGeoJson(FeatureCollection.fromFeatures(
            scene.cameras.map { point(it.first, it.second, "cam", "") } +
                listOfNotNull(scene.dest?.let { point(it.first, it.second, "dest", "") }) +
                scene.marks.map { point(it.lat, it.lon, it.kind.name.lowercase(), it.label) },
        ))
    }
    LaunchedEffect(style, scene.car) {
        val s = style ?: return@LaunchedEffect
        val c = scene.car
        s.getSourceAs<GeoJsonSource>(SRC_CAR)?.setGeoJson(
            if (c == null) FeatureCollection.fromFeatures(emptyList())
            else FeatureCollection.fromFeature(Feature.fromGeometry(Point.fromLngLat(c.lon, c.lat)).also { it.addNumberProperty("h", c.headingDeg ?: 0.0) }),
        )
    }
    // Camera: follow the car low in the free area, or fit the track; never while the driver has moved the map.
    LaunchedEffect(map, scene.car, scene.follow, scene.fit, scene.zoomSteps, scene.recenter, visible) {
        val m = map ?: return@LaunchedEffect
        if (input.userMoved) return@LaunchedEffect
        val w = view.width.takeIf { it > 0 } ?: return@LaunchedEffect
        val h = view.height
        val v = visible ?: Rect(0, 0, w, h)
        val left = v.left.toDouble(); val top = v.top.toDouble()
        val right = (w - v.right).coerceAtLeast(0).toDouble(); val bottom = (h - v.bottom).coerceAtLeast(0).toDouble()
        if (scene.follow) {
            val c = scene.car ?: return@LaunchedEffect
            val zoom = when {
                c.speedMps > 30 -> 15.0
                c.speedMps > 18 -> 15.6
                c.speedMps > 9 -> 16.2
                else -> 16.6
            } + scene.zoomSteps * 0.75
            // the car in the lower third of the free area
            val lift = (v.height() * 0.35).coerceAtLeast(0.0)
            val pos = CameraPosition.Builder().target(LatLng(c.lat, c.lon)).zoom(zoom.coerceIn(3.0, 19.0))
                .bearing(c.headingDeg?.takeIf { c.speedMps > 2 } ?: m.cameraPosition.bearing).tilt(0.0)
                .padding(left, top + lift, right, bottom).build()
            m.animateCamera(CameraUpdateFactory.newCameraPosition(pos), 900)
        } else {
            val pts = scene.fit.map { LatLng(it.first, it.second) }
            if (pts.size < 2) return@LaunchedEffect
            val pad = (24 * ctx.resources.displayMetrics.density).toInt()
            runCatching {
                m.moveCamera(CameraUpdateFactory.newLatLngBounds(LatLngBounds.Builder().includes(pts).build(),
                    left.toInt() + pad, top.toInt() + pad, right.toInt() + pad, bottom.toInt() + pad))
                if (scene.zoomSteps != 0) m.moveCamera(CameraUpdateFactory.zoomBy(scene.zoomSteps * 0.75))
            }
        }
    }
    AndroidView({ view }, Modifier.fillMaxSize())
}

/** The map is drawn larger on the car than on the phone (read at arm's length), as Blindspot's car map is. */
private const val CAR_SCALE = 1.45f

private const val SRC_TRACK = "car-track"
private const val SRC_AHEAD = "car-ahead"
private const val SRC_BEHIND = "car-behind"
private const val SRC_POINTS = "car-points"
private const val SRC_CAR = "car-car"

private fun line(l: GeoLine): FeatureCollection =
    if (l.size < 2) FeatureCollection.fromFeatures(emptyList())
    else FeatureCollection.fromFeature(Feature.fromGeometry(LineString.fromLngLats(List(l.size) { Point.fromLngLat(l.lon[it], l.lat[it]) })))

private fun point(lat: Double, lon: Double, kind: String, label: String) =
    Feature.fromGeometry(Point.fromLngLat(lon, lat)).also { it.addStringProperty("k", kind); it.addStringProperty("t", label) }

private fun addLayers(s: Style, d: Float) {
    for (id in listOf(SRC_TRACK, SRC_BEHIND, SRC_AHEAD, SRC_POINTS, SRC_CAR)) s.addSource(GeoJsonSource(id))
    val round = arrayOf(lineCap(Property.LINE_CAP_ROUND), lineJoin(Property.LINE_JOIN_ROUND))
    // track: a dark casing, then each sector in its colour (no fades: colours change at once)
    s.addLayer(LineLayer("car-track-casing", SRC_TRACK).withProperties(*round, lineColor("#05070B"), lineWidth(12f)))
    s.addLayer(LineLayer("car-track", SRC_TRACK).withProperties(*round, lineColor(Expression.get("c")), lineWidth(7f)))
    s.addLayer(LineLayer("car-behind", SRC_BEHIND).withProperties(*round, lineColor(ROUTE_BEHIND), lineWidth(7f), lineOpacity(0.9f)))
    s.addLayer(LineLayer("car-ahead", SRC_AHEAD).withProperties(*round, lineColor(ROUTE_BLUE), lineWidth(9f)))
    val k = Expression.get("k")
    s.addLayer(CircleLayer("car-dots", SRC_POINTS).withFilter(Expression.any(Expression.eq(k, "cam"), Expression.eq(k, "dest"))).withProperties(
        circleRadius(Expression.match(k, Expression.literal("cam"), Expression.literal(6f), Expression.literal(8f))),
        circleColor(Expression.match(k, Expression.literal("cam"), Expression.color(android.graphics.Color.parseColor(CAMERA_AMBER)), Expression.color(android.graphics.Color.parseColor("#FF5A5F")))),
        circleStrokeColor("#FFFFFF"), circleStrokeWidth(2f),
    ))
    // start/finish and sector lines as white / grey rings, corner numbers as labels
    s.addLayer(CircleLayer("car-lines", SRC_POINTS).withFilter(Expression.any(Expression.eq(k, "finish"), Expression.eq(k, "sector"))).withProperties(
        circleRadius(7f), circleColor("#05070B"),
        circleStrokeColor(Expression.match(k, Expression.literal("finish"), Expression.color(android.graphics.Color.WHITE), Expression.color(android.graphics.Color.parseColor("#8EA4BE")))),
        circleStrokeWidth(3f),
    ))
    s.addLayer(SymbolLayer("car-labels", SRC_POINTS).withFilter(Expression.eq(k, "corner")).withProperties(
        textField(Expression.get("t")), textFont(arrayOf("Noto Sans Bold")), textSize(15f), textColor("#F3F6FA"),
        textHaloColor("#05070B"), textHaloWidth(2f), textAllowOverlap(true),
    ))
    s.addImage("car-car", carBitmap(d))
    s.addLayer(SymbolLayer("car-car", SRC_CAR).withProperties(
        iconImage("car-car"), iconRotate(Expression.get("h")),
        iconRotationAlignment(Property.ICON_ROTATION_ALIGNMENT_MAP), iconPitchAlignment(Property.ICON_PITCH_ALIGNMENT_MAP),
        iconAllowOverlap(true), iconIgnorePlacement(true),
    ))
}

/** The car: Lapboard's blue chevron in a white-rimmed disc (as on the phone), a little larger for the car screen. */
private fun carBitmap(d: Float): Bitmap {
    val size = (44 * d).toInt()
    val b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    // MapLibre sizes an icon by the bitmap's density: it must be the map's, not the phone's (that drew it ~1/3 size)
    b.density = (160 * d).toInt()
    val c = Canvas(b)
    val p = Paint(Paint.ANTI_ALIAS_FLAG)
    val cx = size / 2f; val r = size * 0.36f
    p.color = 0x55000000; c.drawCircle(cx, cx + 2 * d, r + 3 * d, p)
    p.color = android.graphics.Color.WHITE; c.drawCircle(cx, cx, r, p)
    p.color = 0xFF0D2A4A.toInt(); c.drawCircle(cx, cx, r - 3 * d, p)
    val s = r * 0.78f
    val chev = Path().apply { moveTo(cx, cx - s); lineTo(cx + s * 0.72f, cx + s * 0.70f); lineTo(cx, cx + s * 0.30f); lineTo(cx - s * 0.72f, cx + s * 0.70f); close() }
    p.color = 0xFF2E9BFF.toInt(); c.drawPath(chev, p)
    p.style = Paint.Style.STROKE; p.strokeWidth = max(1f, 1.2f * d); p.color = 0xE6FFFFFF.toInt(); c.drawPath(chev, p)
    return b
}
