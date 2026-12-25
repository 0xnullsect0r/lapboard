package dev.nullsect0r.lapboard.nav

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.nullsect0r.lapboard.Prefs
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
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
import org.maplibre.android.style.layers.PropertyFactory.lineBlur
import org.maplibre.android.style.layers.PropertyFactory.lineCap
import org.maplibre.android.style.layers.PropertyFactory.lineColor
import org.maplibre.android.style.layers.PropertyFactory.lineJoin
import org.maplibre.android.style.layers.PropertyFactory.lineOpacity
import org.maplibre.android.style.layers.PropertyFactory.lineWidth
import org.maplibre.android.style.layers.SymbolLayer
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.LineString
import org.maplibre.geojson.Point
import kotlin.math.max

/** A line to draw: lat / lon arrays. */
class GeoLine(val lat: DoubleArray, val lon: DoubleArray) {
    val size get() = lat.size
    companion object {
        val EMPTY = GeoLine(DoubleArray(0), DoubleArray(0))
    }
}

/** Where the car is and which way it points. */
data class MapCar(val lat: Double, val lon: Double, val headingDeg: Double?, val speedMps: Double)

/** The route blue (the nav view's, navigation.md) and the driven part's slate. */
private const val ROUTE_BLUE = "#2E9BFF"
private const val ROUTE_CORE = "#A9DBFF"
private const val ROUTE_GLOW = "#0E3A66"
private const val ROUTE_BEHIND = "#4A5F7A"

/**
 * The street map (docs/spec/navigate.md "Map"): MapLibre Native drawing OSM vector tiles in
 * Lapboard's own dark style ([NavServers.tiles], OpenMapTiles schema, PMTiles works too), with
 * the route ahead in blue, the driven part in slate, the destination and the car.
 *
 * [follow]: heading-up behind the car (tilted when [tilt]), zoom by speed, no gestures (a swipe
 * goes to the pane underneath). Otherwise north-up, gestures on, fitted to [fitKey]'s content,
 * and [onTap] gets taps (drop a pin).
 */
@Composable
fun NavMap(
    modifier: Modifier = Modifier,
    ahead: GeoLine = GeoLine.EMPTY,
    behind: GeoLine = GeoLine.EMPTY,
    car: MapCar? = null,
    dest: Pair<Double, Double>? = null,
    start: Pair<Double, Double>? = null,
    /** Speed / licence-plate cameras on the route (Blindspot's engine), lat to lon. */
    cameras: List<Pair<Double, Double>> = emptyList(),
    follow: Boolean = false,
    tilt: Boolean = true,
    /** Where the car sits in follow mode, as a fraction of the height from the top. */
    carY: Float = 0.72f,
    fitKey: Any? = Unit,
    onTap: ((Double, Double) -> Unit)? = null,
    showAttribution: Boolean = true,
) {
    val ctx = LocalContext.current
    val density = LocalDensity.current.density
    val owner = LocalLifecycleOwner.current
    var map by remember { mutableStateOf<MapLibreMap?>(null) }
    var style by remember { mutableStateOf<Style?>(null) }
    val tap by rememberUpdatedState(onTap)
    val view = remember {
        MapLibre.getInstance(ctx.applicationContext)
        // in a scrolling screen a SurfaceView ignores Compose's clipping: draw to a TextureView there;
        // the in-car (follow) maps keep the cheaper SurfaceView
        val opts = org.maplibre.android.maps.MapLibreMapOptions.createFromAttributes(ctx).textureMode(!follow)
        MapView(ctx, opts).apply {
            onCreate(null)
            getMapAsync { m ->
                m.uiSettings.isLogoEnabled = false
                m.uiSettings.isAttributionEnabled = false // shown as text below, always visible
                m.uiSettings.isCompassEnabled = false
                m.addOnMapClickListener { ll -> tap?.let { it(ll.latitude, ll.longitude); true } ?: false }
                m.setStyle(Style.Builder().fromJson(styleJson(ctx))) { s ->
                    addOverlays(s, ctx)
                    style = s
                }
                map = m
            }
        }
    }
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e ->
            when (e) {
                Lifecycle.Event.ON_START -> view.onStart()
                Lifecycle.Event.ON_RESUME -> view.onResume()
                Lifecycle.Event.ON_PAUSE -> view.onPause()
                Lifecycle.Event.ON_STOP -> view.onStop()
                else -> {}
            }
        }
        owner.lifecycle.addObserver(obs)
        if (owner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) view.onStart()
        if (owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) view.onResume()
        onDispose {
            owner.lifecycle.removeObserver(obs)
            view.onPause(); view.onStop(); view.onDestroy()
        }
    }
    LaunchedEffect(map, follow) {
        map?.uiSettings?.apply {
            setAllGesturesEnabled(!follow)
            isRotateGesturesEnabled = false
            isTiltGesturesEnabled = false
        }
    }
    // data
    LaunchedEffect(style, ahead, behind) {
        val s = style ?: return@LaunchedEffect
        s.getSourceAs<GeoJsonSource>(SRC_AHEAD)?.setGeoJson(lineFeature(ahead))
        s.getSourceAs<GeoJsonSource>(SRC_BEHIND)?.setGeoJson(lineFeature(behind))
    }
    LaunchedEffect(style, dest, start) {
        val s = style ?: return@LaunchedEffect
        val pts = listOfNotNull(dest?.let { pointFeature(it.first, it.second, "dest") }, start?.let { pointFeature(it.first, it.second, "start") })
        s.getSourceAs<GeoJsonSource>(SRC_PINS)?.setGeoJson(FeatureCollection.fromFeatures(pts))
    }
    LaunchedEffect(style, cameras) {
        val s = style ?: return@LaunchedEffect
        s.getSourceAs<GeoJsonSource>(SRC_CAMS)?.setGeoJson(FeatureCollection.fromFeatures(cameras.map { pointFeature(it.first, it.second, "cam") }))
    }
    LaunchedEffect(style, car) {
        val s = style ?: return@LaunchedEffect
        val c = car
        val f = if (c == null) FeatureCollection.fromFeatures(emptyList())
        else FeatureCollection.fromFeature(Feature.fromGeometry(Point.fromLngLat(c.lon, c.lat)).also { it.addNumberProperty("h", c.headingDeg ?: 0.0) })
        s.getSourceAs<GeoJsonSource>(SRC_CAR)?.setGeoJson(f)
    }
    // camera
    LaunchedEffect(map, follow, car, tilt) {
        val m = map ?: return@LaunchedEffect
        val c = car ?: return@LaunchedEffect
        if (!follow) return@LaunchedEffect
        val h = view.height.takeIf { it > 0 } ?: return@LaunchedEffect
        // car low in the pane: pad the top so the centre sits at carY
        val top = ((carY - 0.5f) * 2 * h).coerceAtLeast(0f).toDouble()
        val zoom = when {
            c.speedMps > 30 -> 15.2
            c.speedMps > 18 -> 15.8
            c.speedMps > 9 -> 16.4
            else -> 17.0
        }
        val pos = CameraPosition.Builder()
            .target(LatLng(c.lat, c.lon))
            .zoom(zoom)
            .bearing(c.headingDeg?.takeIf { c.speedMps > 2 } ?: m.cameraPosition.bearing)
            .tilt(if (tilt) 50.0 else 0.0)
            .padding(0.0, top, 0.0, 0.0)
            .build()
        m.animateCamera(CameraUpdateFactory.newCameraPosition(pos), 900)
    }
    LaunchedEffect(map, fitKey, follow) {
        val m = map ?: return@LaunchedEffect
        if (follow) return@LaunchedEffect
        val pts = ArrayList<LatLng>()
        for (i in ahead.lat.indices) pts += LatLng(ahead.lat[i], ahead.lon[i])
        dest?.let { pts += LatLng(it.first, it.second) }
        start?.let { pts += LatLng(it.first, it.second) }
        car?.let { pts += LatLng(it.lat, it.lon) }
        val pad = (56 * density).toInt()
        fun fit() {
            when {
                pts.size >= 2 -> runCatching {
                    m.moveCamera(CameraUpdateFactory.newLatLngBounds(LatLngBounds.Builder().includes(pts).build(), pad))
                    if (m.cameraPosition.zoom > 17) m.moveCamera(CameraUpdateFactory.zoomTo(17.0))
                }
                pts.size == 1 -> m.moveCamera(CameraUpdateFactory.newCameraPosition(CameraPosition.Builder().target(pts[0]).zoom(14.5).bearing(0.0).tilt(0.0).build()))
                else -> {}
            }
        }
        if (view.width > 0) fit() else view.post { fit() }
    }
    Box(modifier) {
        AndroidView({ view }, Modifier.fillMaxSize())
        if (showAttribution) Text(
            ATTRIBUTION, color = Color.White.copy(alpha = 0.75f), fontSize = 10.sp, lineHeight = 12.sp,
            modifier = Modifier.align(Alignment.BottomEnd).background(Color.Black.copy(alpha = 0.45f)).padding(horizontal = 5.dp, vertical = 1.dp),
        )
    }
}

const val ATTRIBUTION = "© OpenMapTiles © OpenStreetMap contributors"

private const val SRC_AHEAD = "lb-ahead"
private const val SRC_BEHIND = "lb-behind"
private const val SRC_PINS = "lb-pins"
private const val SRC_CAR = "lb-car"
private const val SRC_CAMS = "lb-cams"
/** Cameras on the route: amber with a dark rim, clear of the route blue and the red destination. */
private const val CAMERA_AMBER = "#FFB020"

/** The bundled style with the configured tiles and fonts filled in. */
internal fun styleJson(ctx: Context, day: Boolean = false): String {
    val p = Prefs(ctx)
    // the day style is the car's day mode (Android Auto's quality rules want light maps by day); the phone stays dark
    val raw = ctx.assets.open(if (day) "map/lapboard-day.json" else "map/lapboard-dark.json").bufferedReader().use { it.readText() }
    return raw.replace("{{TILES}}", NavServers.tiles(p).jsonSafe()).replace("{{GLYPHS}}", NavServers.glyphs(p).jsonSafe())
}

private fun String.jsonSafe() = replace("\\", "").replace("\"", "")

private fun lineFeature(l: GeoLine): FeatureCollection =
    if (l.size < 2) FeatureCollection.fromFeatures(emptyList())
    else FeatureCollection.fromFeature(Feature.fromGeometry(LineString.fromLngLats(List(l.size) { Point.fromLngLat(l.lon[it], l.lat[it]) })))

private fun pointFeature(lat: Double, lon: Double, kind: String) =
    Feature.fromGeometry(Point.fromLngLat(lon, lat)).also { it.addStringProperty("k", kind) }

/** Route, pins and car layers over the street style (the route under the road labels would hide it: on top). */
private fun addOverlays(s: Style, ctx: Context) {
    val d = ctx.resources.displayMetrics.density
    s.addSource(GeoJsonSource(SRC_BEHIND))
    s.addSource(GeoJsonSource(SRC_AHEAD))
    s.addSource(GeoJsonSource(SRC_PINS))
    s.addSource(GeoJsonSource(SRC_CAR))
    s.addSource(GeoJsonSource(SRC_CAMS))
    val round = arrayOf(lineCap(Property.LINE_CAP_ROUND), lineJoin(Property.LINE_JOIN_ROUND))
    s.addLayer(LineLayer("lb-behind", SRC_BEHIND).withProperties(*round, lineColor(ROUTE_BEHIND), lineWidth(6f), lineOpacity(0.9f)))
    s.addLayer(LineLayer("lb-ahead-glow", SRC_AHEAD).withProperties(*round, lineColor(ROUTE_GLOW), lineWidth(16f), lineBlur(6f), lineOpacity(0.9f)))
    s.addLayer(LineLayer("lb-ahead", SRC_AHEAD).withProperties(*round, lineColor(ROUTE_BLUE), lineWidth(8f)))
    s.addLayer(LineLayer("lb-ahead-core", SRC_AHEAD).withProperties(*round, lineColor(ROUTE_CORE), lineWidth(2.2f), lineOpacity(0.7f)))
    s.addLayer(CircleLayer("lb-cams", SRC_CAMS).withProperties(
        circleRadius(5.5f), circleColor(CAMERA_AMBER), circleStrokeColor("#1A1300"), circleStrokeWidth(2f),
    ))
    s.addLayer(CircleLayer("lb-pins", SRC_PINS).withProperties(
        circleRadius(7f), circleColor(Expr.pinColor()), circleStrokeColor("#FFFFFF"), circleStrokeWidth(2.5f),
    ))
    s.addImage("lb-car", carBitmap(d))
    s.addLayer(SymbolLayer("lb-car", SRC_CAR).withProperties(
        iconImage("lb-car"), iconRotate(org.maplibre.android.style.expressions.Expression.get("h")),
        iconRotationAlignment(Property.ICON_ROTATION_ALIGNMENT_MAP), iconPitchAlignment(Property.ICON_PITCH_ALIGNMENT_MAP),
        iconAllowOverlap(true), iconIgnorePlacement(true),
    ))
}

private object Expr {
    fun pinColor() = org.maplibre.android.style.expressions.Expression.match(
        org.maplibre.android.style.expressions.Expression.get("k"),
        org.maplibre.android.style.expressions.Expression.literal("start"), org.maplibre.android.style.expressions.Expression.color(android.graphics.Color.parseColor("#8EA4BE")),
        org.maplibre.android.style.expressions.Expression.color(android.graphics.Color.parseColor("#FF5A5F")),
    )
}

/** The nav view's car: a blue chevron in a white-rimmed disc, pointing up (north before rotation). */
private fun carBitmap(d: Float): Bitmap {
    val size = (44 * d).toInt()
    val b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val c = Canvas(b)
    val p = Paint(Paint.ANTI_ALIAS_FLAG)
    val cx = size / 2f; val r = size * 0.36f
    p.color = 0x55000000; c.drawCircle(cx, cx + 2 * d, r + 3 * d, p)
    p.color = android.graphics.Color.WHITE; c.drawCircle(cx, cx, r, p)
    p.color = 0xFF0D2A4A.toInt(); c.drawCircle(cx, cx, r - 3 * d, p)
    val s = r * 0.78f
    val chev = Path().apply {
        moveTo(cx, cx - s); lineTo(cx + s * 0.72f, cx + s * 0.70f); lineTo(cx, cx + s * 0.30f); lineTo(cx - s * 0.72f, cx + s * 0.70f); close()
    }
    p.color = 0xFF2E9BFF.toInt(); c.drawPath(chev, p)
    p.style = Paint.Style.STROKE; p.strokeWidth = max(1f, 1.2f * d); p.color = 0xE6FFFFFF.toInt(); c.drawPath(chev, p)
    return b
}
