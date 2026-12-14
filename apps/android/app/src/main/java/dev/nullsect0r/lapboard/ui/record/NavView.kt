package dev.nullsect0r.lapboard.ui.record

import android.os.SystemClock
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.core.CornerAhead
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.Route
import dev.nullsect0r.lapboard.core.RouteCorner
import dev.nullsect0r.lapboard.core.RouteProgress
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.recorder.DrivenPoint
import dev.nullsect0r.lapboard.recorder.SectorBoard
import dev.nullsect0r.lapboard.recorder.TurnPhrases
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

// The nav view (docs/spec/navigation.md "Nav view"): heading-up, the car low in the pane, the
// planned route ahead in bright blue with a glow, side roads in slate, corner numbers, a Google-Maps
// style car, and the next-turn banner. Drawn as vectors (offline, no tiles) in the look of a BMW
// digital cluster: near-black, thin glowing blue, white condensed numerals.

/** The nav and cluster palette (navigation.md). */
internal object NavColors {
    val bg = Color(0xFF05070B)
    val bgLift = Color(0xFF0B1220)
    val side = Color(0xFF3A4A5E)
    val sideUnpaved = Color(0xFF2B3747)
    val ahead = Color(0xFF2E9BFF)
    val aheadCore = Color(0xFFA9DBFF)
    val behind = Color(0xFF4A5F7A)
    val frame = Color(0xFF3FB4FF)
    val label = Color(0xFF8EA4BE)
    val text = Color(0xFFF3F6FA)
    val panel = Color(0xFF0A1019)
    val panelEdge = Color(0xFF1C3350)
    val off = Color(0xFFFFB03A)
    /** Cameras on a Navigate route (the map's markers and the alert chip). */
    val camera = Color(0xFFFFB020)
    /** An opaque mix of [c] over the background: glows overlap without beading. */
    fun glow(c: Color, amount: Float) = lerp(bg, c, amount)
}

internal data class NavOptions(
    val lookaheadS: Int = 12,
    val tilt: Boolean = true,
    val cornerNumbers: Boolean = true,
    val turnBanner: Boolean = true,
    val sectorColours: Boolean = true,
)

/** Tilt of the map plane and the virtual camera's distance (× pane height). */
private const val TILT_DEG = 35.0
private const val CAMERA_H = 1.1
/** The car sits this far down the pane. */
internal const val CAR_Y = 0.78f
/** …and higher in a narrow pane, where the road name sits above the stop button / status strip. */
internal const val CAR_Y_LIFTED = 0.62f

/**
 * Heading-up camera with optional perspective: world metres (x east, y north) → pane pixels.
 * The car stays at ([w]/2, [h]·[CAR_Y]); [scale] is px per metre at the car's depth.
 */
internal class NavCamera(
    val w: Float, val h: Float, val carX: Double, val carY: Double, headingDeg: Double, val scale: Double, tilt: Boolean,
    carFrac: Float = CAR_Y,
) {
    private val hr = Math.toRadians(headingDeg)
    private val ch = cos(hr); private val sh = sin(hr)
    val cx = w / 2.0
    val cy = h * carFrac.toDouble()
    private val sa = if (tilt) sin(Math.toRadians(TILT_DEG)) else 0.0
    private val ca = if (tilt) cos(Math.toRadians(TILT_DEG)) else 1.0
    private val dist = h * CAMERA_H

    /** Depth factor (1 at the car, < 1 further ahead) of the last [project] call. */
    var k = 1.0; private set

    /** Pane position of a world point, or false when it's behind the camera. Result in [out]. */
    fun project(x: Double, y: Double, out: FloatArray): Boolean {
        val dx = x - carX; val dy = y - carY
        val u = (dx * ch - dy * sh) * scale   // right
        val d = (dx * sh + dy * ch) * scale   // forward
        val den = dist + d * sa
        if (den < dist * 0.15) return false
        k = dist / den
        out[0] = (cx + u * k).toFloat()
        out[1] = (cy - d * ca * k).toFloat()
        return true
    }

    companion object {
        /** Px per metre so [aheadM] metres ahead of the car reach [topPx] from the top of the pane. */
        fun scaleFor(h: Float, aheadM: Double, tilt: Boolean, topPx: Float, carFrac: Float = CAR_Y): Double {
            val a = h * carFrac - topPx
            if (!tilt) return a / aheadM
            val sa = sin(Math.toRadians(TILT_DEG)); val ca = cos(Math.toRadians(TILT_DEG))
            val dist = h * CAMERA_H
            val den = (dist * ca - a * sa).coerceAtLeast(dist * 0.2)
            return a * dist / den / aheadM
        }

        /** Metres ahead the view shows: max(150 m, speed × lookahead). */
        fun aheadM(speedMps: Double, lookaheadS: Int): Double = max(150.0, speedMps * lookaheadS)
    }
}

/** Smoothed camera state, eased each frame (no jumps). */
private class NavEase {
    var heading = Double.NaN
    var scale = Double.NaN
    var lastNanos = 0L
    var carX = Double.NaN
    var carY = Double.NaN

    fun step(now: Long, targetHeading: Double, targetScale: Double, x: Double, y: Double) {
        val dt = if (lastNanos == 0L) 1.0 else ((now - lastNanos) / 1e9).coerceIn(0.0, 1.0)
        lastNanos = now
        if (heading.isNaN()) { heading = targetHeading; scale = targetScale; carX = x; carY = y; return }
        val dh = ((targetHeading - heading + 540.0) % 360.0) - 180.0
        heading = (heading + dh * (1 - exp(-dt / 0.35)) + 360.0) % 360.0
        scale += (targetScale - scale) * (1 - exp(-dt / 1.2))
        // position: follow closely, but glide over a GPS jump
        val jump = sqrt((x - carX) * (x - carX) + (y - carY) * (y - carY))
        val a = if (jump > 60) 1.0 else 1 - exp(-dt / 0.12)
        carX += (x - carX) * a; carY += (y - carY) * a
    }
}

/**
 * The nav view. [route] is the planned route, or the best-lap line as a bare route ([planned] false),
 * or null (then the driven trail is drawn heading-up). [progress] is where the car is on it.
 * [bottomInsetStart] / [bottomInsetEnd] keep the road name clear of the stop button and status strip.
 */
@Composable
internal fun NavView(
    route: Route?,
    planned: Boolean,
    progress: RouteProgress?,
    sectors: RouteSectors?,
    driven: List<DrivenPoint>,
    fix: Fix?,
    board: SectorBoard,
    timing: Boolean,
    opts: NavOptions,
    units: Units,
    modifier: Modifier = Modifier,
    showRoadName: Boolean = true,
    showBanner: Boolean = true,
    bottomInsetStart: Dp = 0.dp,
    bottomInsetEnd: Dp = 0.dp,
    background: Boolean = true,
    /** Put the turn banner at the top right (side readouts are over the top left). */
    bannerEnd: Boolean = false,
    /** Not on track yet / Out lap / Off track: shown instead of "Join the route" / "Off route". */
    status: TrackStatus? = null,
) {
    var frame by remember { mutableLongStateOf(0L) }
    LaunchedEffect(Unit) {
        var last = 0L
        while (true) {
            withFrameNanos { t -> if (t - last >= 33_000_000L) { last = t; frame = t } } // ~30 fps
        }
    }
    val ease = remember { NavEase() }
    val tm = rememberTextMeasurer()
    val tagStyle = remember { RecorderType.timing.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold) }
    val on = progress != null && route != null && progress.onRoute && !progress.offRoute && !progress.searching
    val tracking = progress != null && route != null && !progress.offRoute && !progress.searching
    val trail = remember(driven.size) { driven }
    // timing points and sector starts on the route, once per route
    BoxWithConstraints(modifier.clipToBounds().semantics {
        contentDescription = when {
            route == null -> "Navigation, no route for this track"
            progress?.offRoute == true -> "Navigation, off route"
            else -> "Navigation" + (progress?.next?.firstOrNull()?.let { ", next: ${TurnPhrases.banner(it.corner)}" } ?: "")
        }
    }) {
        // the road name goes between the stop button and the status strip when there's room, else above them
        val lift = showRoadName && maxWidth - bottomInsetStart - bottomInsetEnd < 230.dp
        val carFrac = if (lift) CAR_Y_LIFTED else CAR_Y
        Canvas(Modifier.fillMaxSize()) {
            frame // redraw every frame
            if (background) drawNavBackground()
            val now = SystemClock.elapsedRealtimeNanos()
            val speed = fix?.speedMps ?: 0.0
            val since = fix?.let { ((now - it.tNanos) / 1e9).coerceIn(0.0, 1.5) } ?: 0.0
            val r = route ?: trail.takeIf { it.size >= 2 }?.let { RouteSectors.lineRoute(it.map { p -> dev.nullsect0r.lapboard.recorder.LinePoint(p.lat, p.lon, 1) }) }
            if (r == null || fix == null) return@Canvas
            // where the car is now: along the route between fixes when on it, else the fix moved on along its course
            val sNow = if (tracking) wrapS(r, progress!!.sM + (if (on) speed * since else 0.0), sectors?.let { r.closed } ?: r.closed) else Double.NaN
            val (tx, ty) = if (on) r.pointAt(sNow) else {
                val hd = fix.headingDeg?.takeIf { speed > 3 }
                val fx = r.xOf(fix.lon); val fy = r.yOf(fix.lat)
                if (hd != null) (fx + sin(Math.toRadians(hd)) * speed * since) to (fy + cos(Math.toRadians(hd)) * speed * since) else fx to fy
            }
            val hTarget = when {
                on -> r.headingAt(sNow + 10.0, 20.0)
                fix.headingDeg != null && speed > 3 -> fix.headingDeg!!
                tracking -> progress!!.routeHeadingDeg
                else -> if (ease.heading.isNaN()) 0.0 else ease.heading
            }
            // with the turn banner up, the look-ahead ends at its lower edge so the next corner shows below it
            val topPx = if (showBanner && opts.turnBanner && planned && on) size.height * 0.34f else size.height * 0.05f
            val sTarget = NavCamera.scaleFor(size.height, NavCamera.aheadM(speed, opts.lookaheadS), opts.tilt, topPx, carFrac)
            ease.step(now, hTarget, sTarget, tx, ty)
            val cam = NavCamera(size.width, size.height, ease.carX, ease.carY, ease.heading, ease.scale, opts.tilt, carFrac)
            val roadW = (7.0 * cam.scale).toFloat().coerceIn(1.5.dp.toPx(), 5.dp.toPx())
            val routeW = (12.0 * cam.scale).toFloat().coerceIn(7.dp.toPx(), 12.dp.toPx())
            val viewM = (size.height * 2.6 / cam.scale) // generous cull radius, metres

            if (planned) for (sr in r.sideRoads) drawPolyline(cam, sr.lat, sr.lon, r, viewM, roadW,
                if (sr.paved) NavColors.side else NavColors.sideUnpaved,
                if (sr.paved) null else PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 5.dp.toPx())))

            if (!tracking) {
                // no progress on the route: draw it all, plain (no ahead / behind)
                drawRouteRange(cam, r, 0.0, r.lengthM, viewM, routeW * 0.8f, listOf(NavColors.glow(NavColors.ahead, 0.18f) to 2.2f, NavColors.glow(NavColors.ahead, 0.55f) to 1f))
            } else {
                val loop = r.closed
                val ahead = max(800.0, viewM)
                // behind: from the lap (or run) start to the car
                val lapStart = sectors?.lapStartM ?: 0.0
                val drivenM = if (loop) ((sNow - lapStart) % r.lengthM + r.lengthM) % r.lengthM else sNow - lapStart
                if (drivenM > 0 && timing || drivenM > 0 && sectors == null) {
                    if (opts.sectorColours && sectors != null && sectors.starts.size > 1 && timing) {
                        // each sector's driven part: its colour once done this lap, greyed blue while being driven
                        val starts = sectors.starts
                        for ((k, st) in starts.withIndex()) {
                            val a = sectors.fromLapStart(st)
                            val b = if (k + 1 < starts.size) sectors.fromLapStart(starts[k + 1]).let { if (it <= a) r.lengthM else it } else if (loop) r.lengthM else r.lengthM - lapStart
                            val to = min(b, drivenM)
                            if (to <= a) continue
                            val done = board.done[k + 1]
                            val c = done?.let { toneColor(it.tone) } ?: NavColors.behind
                            drawRouteRange(cam, r, lapStart + a, lapStart + to, viewM, routeW * 0.8f, listOf(NavColors.glow(c, 0.25f) to 1.8f, c to 1f))
                        }
                    } else {
                        drawRouteRange(cam, r, lapStart, lapStart + drivenM, viewM, routeW * 0.8f, listOf(NavColors.glow(NavColors.behind, 0.35f) to 1.6f, NavColors.behind to 1f))
                    }
                }
                // ahead: bright blue with a glow
                val end = if (loop) sNow + ahead else min(r.lengthM, sNow + ahead)
                drawRouteRange(cam, r, sNow, end, viewM, routeW, listOf(
                    NavColors.glow(NavColors.ahead, 0.10f) to 3.6f,
                    NavColors.glow(NavColors.ahead, 0.20f) to 2.6f,
                    NavColors.glow(NavColors.ahead, 0.40f) to 1.8f,
                    NavColors.ahead to 1f,
                    lerp(NavColors.ahead, NavColors.aheadCore, 0.55f) to 0.32f,
                ))
            }
            // start/finish and split ticks
            sectors?.ticks?.forEach { t -> drawTick(cam, r, t, routeW) }
            // corner numbers
            if (planned && opts.cornerNumbers && status != TrackStatus.NOT_YET) {
                val nextN = progress?.next?.firstOrNull()?.corner?.n
                for (c in r.corners) {
                    if (tracking) {
                        var ds = c.distM - sNow
                        if (r.closed) { if (ds < -r.lengthM / 2) ds += r.lengthM; if (ds > r.lengthM / 2) ds -= r.lengthM }
                        if (ds < -30 || ds > viewM) continue
                    }
                    drawCornerTag(cam, r, c, tm.measure(c.n.toString(), tagStyle.copy(color = if (c.n == nextN && tracking) NavColors.bg else NavColors.text)),
                        c.n == nextN && tracking)
                }
            }
            // the car
            val acc = fix.accuracyM ?: 10.0
            drawCar(Offset(cam.cx.toFloat(), cam.cy.toFloat()), (acc * cam.scale).toFloat(), opts.tilt,
                if (tracking || fix.headingDeg == null || speed <= 3) 0f else ((fix.headingDeg!! - ease.heading).toFloat()))
        }

        val tick = frame // recompose the overlays with the frame (countdown)
        val next = progress?.next.orEmpty()
        if (showBanner && opts.turnBanner && planned && on && next.isNotEmpty()) {
            val speed = fix?.speedMps ?: 0.0
            val since = fix?.let { ((SystemClock.elapsedRealtimeNanos() - it.tNanos) / 1e9).coerceIn(0.0, 1.5) } ?: 0.0
            val end = bannerEnd && maxWidth < 700.dp // side readouts at the top left of a narrow pane
            val room = if (end) maxWidth.value - 190 else maxWidth.value - 24
            TurnBanner(next, speed, since, units, Modifier.align(if (end) Alignment.TopEnd else Alignment.TopCenter)
                .padding(top = 10.dp, end = if (end) 12.dp else 0.dp).widthIn(max = min(room, 440f).dp))
        }
        val statusLabel = status?.label
        if (statusLabel != null) {
            val top = if (showBanner && opts.turnBanner && planned && on && next.isNotEmpty()) 120.dp else 12.dp
            Pill(statusLabel, if (status == TrackStatus.OFF_TRACK) NavColors.off else NavColors.label, Modifier.align(Alignment.TopCenter).padding(top = top))
        } else if (route != null && progress != null && (progress.offRoute || progress.searching)) {
            Pill(if (progress.offRoute) "Off route" else "Join the route", if (progress.offRoute) NavColors.off else NavColors.label,
                Modifier.align(Alignment.TopCenter).padding(top = 12.dp))
        }
        if (route == null && showBanner) {
            Text("No route for this track", style = RecorderType.label, fontSize = 15.sp, color = NavColors.label,
                modifier = Modifier.align(Alignment.TopCenter).padding(top = 14.dp))
        }
        val road = progress?.takeIf { tracking && planned }?.roadName?.takeIf { it.isNotBlank() }
        if (showRoadName && road != null) {
            // a soft dark scrim under the name so side roads don't run through the letters
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(84.dp)
                .background(Brush.verticalGradient(listOf(Color.Transparent, NavColors.bg.copy(alpha = 0.8f)))))
            // between the stop button and the status strip when there's room; above them in a narrow pane
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                .padding(start = if (lift) 0.dp else bottomInsetStart, end = if (lift) 0.dp else bottomInsetEnd, bottom = if (lift) 70.dp else 18.dp),
                contentAlignment = Alignment.Center) {
                RoadName(TurnPhrases.displayRoad(road))
            }
        }
        @Suppress("UNUSED_EXPRESSION") tick
    }
}

private fun wrapS(r: Route, s: Double, loop: Boolean): Double =
    if (loop) ((s % r.lengthM) + r.lengthM) % r.lengthM else s.coerceIn(0.0, r.lengthM)

/** Near-black with a faint lift in the middle (radial vignette). */
internal fun DrawScope.drawNavBackground() {
    drawRect(NavColors.bg)
    drawRect(Brush.radialGradient(listOf(NavColors.bgLift.copy(alpha = 0.9f), NavColors.bg.copy(alpha = 0f)),
        center = Offset(size.width / 2, size.height * 0.6f), radius = max(size.width, size.height) * 0.75f))
}

/**
 * A polyline (lat/lon arrays) in chunks, each chunk's width scaled by its depth, so a tilted
 * road tapers into the distance. Colours are opaque, so the round-capped chunks join seamlessly.
 */
private fun DrawScope.drawPolyline(cam: NavCamera, lat: DoubleArray, lon: DoubleArray, r: Route, viewM: Double, width: Float, color: Color, effect: PathEffect?) {
    val n = lat.size
    // quick cull: skip roads entirely out of range
    var near = false
    var i = 0
    while (i < n) {
        val dx = r.xOf(lon[i]) - cam.carX; val dy = r.yOf(lat[i]) - cam.carY
        if (dx * dx + dy * dy < viewM * viewM) { near = true; break }
        i += max(1, n / 8)
    }
    if (!near) {
        val dx = r.xOf(lon[n - 1]) - cam.carX; val dy = r.yOf(lat[n - 1]) - cam.carY
        if (dx * dx + dy * dy >= viewM * viewM) return
    }
    val xs = DoubleArray(n) { r.xOf(lon[it]) }
    val ys = DoubleArray(n) { r.yOf(lat[it]) }
    drawChunks(cam, xs, ys, 0, n - 1, width, listOf(color to 1f), effect)
}

private val pt = FloatArray(2)

/** Draws points [from]..[to] of (xs, ys) as depth-scaled chunks, one pass per (colour, width factor) layer. */
private fun DrawScope.drawChunks(cam: NavCamera, xs: DoubleArray, ys: DoubleArray, from: Int, to: Int, width: Float,
                                 layers: List<Pair<Color, Float>>, effect: PathEffect? = null, head: Pair<Double, Double>? = null, tail: Pair<Double, Double>? = null) {
    // project once
    val cnt = to - from + 1 + (if (head != null) 1 else 0) + (if (tail != null) 1 else 0)
    if (cnt < 2) return
    val px = FloatArray(cnt); val py = FloatArray(cnt); val pk = FloatArray(cnt); val ok = BooleanArray(cnt)
    var j = 0
    fun put(x: Double, y: Double) {
        ok[j] = cam.project(x, y, pt)
        px[j] = pt[0]; py[j] = pt[1]; pk[j] = cam.k.toFloat(); j++
    }
    head?.let { put(it.first, it.second) }
    for (i in from..to) put(xs[i], ys[i])
    tail?.let { put(it.first, it.second) }
    val w = size.width; val h = size.height
    fun visible(a: Int) = ok[a] && px[a] > -w && px[a] < 2 * w && py[a] > -h && py[a] < 2 * h
    for ((color, f) in layers) {
        var a = 0
        while (a < cnt - 1) {
            // a chunk: up to 6 segments while visible
            if (!(visible(a) || visible(a + 1)) || !ok[a] || !ok[a + 1]) { a++; continue }
            val path = Path()
            path.moveTo(px[a], py[a])
            var b = a
            var kSum = 0f
            while (b < cnt - 1 && b - a < 6 && ok[b + 1]) { b++; path.lineTo(px[b], py[b]); kSum += pk[b] }
            val k = (kSum / (b - a)).coerceIn(0.25f, 1.6f)
            drawPath(path, color, style = Stroke(width * f * k, cap = StrokeCap.Round, join = StrokeJoin.Round, pathEffect = effect))
            a = b
        }
    }
}

/** The route between distances [s0] and [s1] (s1 may pass the end of a loop: it wraps). */
private fun DrawScope.drawRouteRange(cam: NavCamera, r: Route, s0: Double, s1: Double, viewM: Double, width: Float, layers: List<Pair<Color, Float>>) {
    if (s1 <= s0) return
    val l = r.lengthM
    if (r.closed && (s1 > l || s0 < 0)) {
        val a = ((s0 % l) + l) % l
        val span = s1 - s0
        if (a + span > l) {
            drawRouteRange(cam, r, a, l, viewM, width, layers)
            drawRouteRange(cam, r, 0.0, (a + span) - l, viewM, width, layers)
            return
        }
        drawRouteRange(cam, r, a, a + span, viewM, width, layers); return
    }
    val lo = s0.coerceIn(0.0, l); val hi = s1.coerceIn(0.0, l)
    if (hi <= lo) return
    // skip the parts far from the car: only the window that can be on screen
    val i0 = r.segmentAt(lo) + 1
    val i1 = r.segmentAt(hi)
    drawChunks(cam, r.x, r.y, i0, max(i0 - 1, i1), width, layers, head = r.pointAt(lo), tail = r.pointAt(hi))
}

/** A start/finish (white, bold) or split (pale) tick across the route. */
private fun DrawScope.drawTick(cam: NavCamera, r: Route, t: RouteTick, routeW: Float) {
    val (x, y) = r.pointAt(t.sM)
    val hd = Math.toRadians(r.headingAt(t.sM))
    val rx = cos(hd); val ry = -sin(hd) // right of the route direction, world metres
    val half = 14.0 / cam.scale.coerceAtLeast(1e-6) * (if (t.finish) 1.0 else 0.8) * (routeW / 14.dp.toPx())
    val half2 = max(half, (if (t.finish) 9.dp else 7.dp).toPx() / cam.scale)
    if (!cam.project(x - rx * half2, y - ry * half2, pt)) return
    val a = Offset(pt[0], pt[1]); val k = cam.k.toFloat()
    if (!cam.project(x + rx * half2, y + ry * half2, pt)) return
    val b = Offset(pt[0], pt[1])
    drawLine(NavColors.bg, a, b, ((if (t.finish) 7.dp else 5.dp).toPx() * k), StrokeCap.Butt)
    drawLine(if (t.finish) NavColors.text else Color(0xFFB9CCE2), a, b, ((if (t.finish) 3.5.dp else 2.5.dp).toPx() * k), StrokeCap.Butt)
}

/** A corner number in a small rounded tag beside the apex, on the outside of the corner. */
private fun DrawScope.drawCornerTag(cam: NavCamera, r: Route, c: RouteCorner, text: TextLayoutResult, next: Boolean) {
    val (x, y) = r.pointAt(c.distM)
    if (!cam.project(x, y, pt)) return
    val o = Offset(pt[0], pt[1]); val k = cam.k.toFloat().coerceIn(0.7f, 1.2f)
    if (o.x < -40 || o.x > size.width + 40 || o.y < -40 || o.y > size.height + 40) return
    val hd = Math.toRadians(r.headingAt(c.distM))
    val side = if (c.left) 1.0 else -1.0 // outside of a left corner is to the right
    if (!cam.project(x + cos(hd) * side * 10, y - sin(hd) * side * 10, pt)) return
    var nx = pt[0] - o.x; var ny = pt[1] - o.y
    val nl = sqrt(nx * nx + ny * ny).coerceAtLeast(1e-3f); nx /= nl; ny /= nl
    val tw = text.size.width.toFloat(); val th = text.size.height.toFloat()
    val padX = 6.dp.toPx(); val padY = 1.dp.toPx()
    val bw = max(tw + padX * 2, th + padY * 2); val bh = th + padY * 2
    val dist = 16.dp.toPx() + bw / 2
    val centre = Offset(o.x + nx * dist * k, o.y + ny * dist * k)
    // a thin leader from the apex to the tag
    drawLine(if (next) NavColors.ahead else NavColors.panelEdge, o, centre, 1.5.dp.toPx(), StrokeCap.Round)
    withTransform({ scale(k, k, centre) }) {
        val tl = Offset(centre.x - bw / 2, centre.y - bh / 2)
        val cr = androidx.compose.ui.geometry.CornerRadius(bh / 2)
        drawRoundRect(if (next) NavColors.ahead else NavColors.panel, tl, androidx.compose.ui.geometry.Size(bw, bh), cr)
        if (!next) drawRoundRect(NavColors.ahead.copy(alpha = 0.85f), tl, androidx.compose.ui.geometry.Size(bw, bh), cr, style = Stroke(1.2.dp.toPx()))
        drawText(text, topLeft = Offset(centre.x - tw / 2, centre.y - th / 2))
    }
}

/**
 * The car: a blue chevron in a white-rimmed disc with a soft accuracy halo (Google-Maps style).
 * [rotDeg] turns the chevron off straight-up (when the view follows the route but the car's
 * course differs); [tilt] lays it a little flat like the map.
 */
internal fun DrawScope.drawCar(c: Offset, haloPx: Float, tilt: Boolean, rotDeg: Float = 0f) {
    val halo = haloPx.coerceIn(24.dp.toPx(), 64.dp.toPx())
    drawCircle(Brush.radialGradient(listOf(NavColors.ahead.copy(alpha = 0.30f), NavColors.ahead.copy(alpha = 0.10f), Color.Transparent), c, halo), halo, c)
    val sy = if (tilt) 0.86f else 1f
    withTransform({ scale(1f, sy, c) }) {
        val r = 17.dp.toPx()
        drawCircle(Color.Black.copy(alpha = 0.45f), r + 3.dp.toPx(), c + Offset(0f, 2.dp.toPx()))
        drawCircle(Color.White, r, c)
        drawCircle(Color(0xFF0D2A4A), r - 3.dp.toPx(), c)
        withTransform({ rotate(rotDeg, c) }) {
            val s = r * 0.78f
            val p = Path().apply {
                moveTo(c.x, c.y - s)
                lineTo(c.x + s * 0.72f, c.y + s * 0.70f)
                lineTo(c.x, c.y + s * 0.30f)
                lineTo(c.x - s * 0.72f, c.y + s * 0.70f)
                close()
            }
            drawPath(p, Brush.verticalGradient(listOf(Color(0xFF7CC4FF), NavColors.ahead), c.y - s, c.y + s))
            drawPath(p, Color.White.copy(alpha = 0.9f), style = Stroke(1.2.dp.toPx(), join = StrokeJoin.Round))
        }
    }
}

// ------------------------------------------------------------------ banner

/** Two corners close together: the second is shown as "then …" under the first. */
internal fun thenCorner(next: List<CornerAhead>, speedMps: Double): CornerAhead? {
    val a = next.getOrNull(0) ?: return null
    val b = next.getOrNull(1) ?: return null
    val gap = b.apexToM - a.apexToM
    return b.takeIf { gap < max(200.0, speedMps * 5.0) }
}

/**
 * The next-turn banner: a bent arrow for the corner, the distance counting down ("now" inside
 * 30 m), the words and the corner number; a "then …" line when the next one follows closely.
 */
@Composable
internal fun TurnBanner(next: List<CornerAhead>, speedMps: Double, sinceFixS: Double, units: Units, modifier: Modifier = Modifier) {
    val a = next.first()
    val dist = (a.distanceToM - speedMps * sinceFixS).coerceAtLeast(0.0)
    val then = thenCorner(next, speedMps)
    val shape = RoundedCornerShape(12.dp)
    Column(modifier.width(androidx.compose.foundation.layout.IntrinsicSize.Max).clip(shape).background(NavColors.panel.copy(alpha = 0.92f)).border(1.dp, NavColors.panelEdge, shape)) {
        // a thin glowing line along the top edge
        Box(Modifier.fillMaxWidth().height(2.dp).background(Brush.horizontalGradient(listOf(Color.Transparent, NavColors.frame, Color.Transparent))))
        Row(Modifier.padding(start = 12.dp, end = 16.dp, top = 6.dp, bottom = if (then == null) 8.dp else 4.dp), verticalAlignment = Alignment.CenterVertically) {
            TurnGlyph(a.corner, Modifier.size(50.dp))
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f, fill = false)) {
                val words = TurnPhrases.countdown(dist, units)
                Text(words, style = RecorderType.timing, fontSize = 32.sp, color = NavColors.text, maxLines = 1)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    FitText(TurnPhrases.banner(a.corner), RecorderType.label, 18.sp, NavColors.text.copy(alpha = 0.92f), Modifier.weight(1f, fill = false))
                    Spacer(Modifier.width(8.dp))
                    CornerNumber(a.corner.n)
                }
            }
        }
        if (then != null) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(NavColors.panelEdge))
            Row(Modifier.padding(horizontal = 14.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("then", style = RecorderType.label, fontSize = 15.sp, color = NavColors.label)
                Spacer(Modifier.width(8.dp))
                TurnGlyph(then.corner, Modifier.size(22.dp), thin = true)
                Spacer(Modifier.width(6.dp))
                FitText(TurnPhrases.then(then.corner), RecorderType.label, 15.sp, NavColors.text.copy(alpha = 0.85f), Modifier.weight(1f, fill = false))
            }
        }
    }
}

@Composable
private fun CornerNumber(n: Int) {
    Box(Modifier.clip(RoundedCornerShape(50)).border(1.dp, NavColors.ahead, RoundedCornerShape(50)).padding(horizontal = 7.dp)) {
        Text("$n", style = RecorderType.timing, fontSize = 14.sp, color = NavColors.ahead)
    }
}

@Composable
internal fun Pill(text: String, color: Color, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(50)
    Row(modifier.clip(shape).background(NavColors.panel.copy(alpha = 0.94f)).border(1.dp, color.copy(alpha = 0.8f), shape)
        .padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).clip(RoundedCornerShape(50)).background(color))
        Spacer(Modifier.width(8.dp))
        Text(text, style = RecorderType.label.copy(fontWeight = FontWeight.SemiBold), fontSize = 16.sp, color = color)
    }
}

/** The current road, BMW style: white, regular weight, centred, with thin rules either side. */
@Composable
internal fun RoadName(name: String, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
        Box(Modifier.width(36.dp).height(1.dp).background(Brush.horizontalGradient(listOf(Color.Transparent, NavColors.frame.copy(alpha = 0.7f)))))
        FitText(name, RecorderType.label.copy(fontWeight = FontWeight.Normal), 19.sp, NavColors.text,
            Modifier.padding(horizontal = 12.dp).weight(1f, fill = false))
        Box(Modifier.width(36.dp).height(1.dp).background(Brush.horizontalGradient(listOf(NavColors.frame.copy(alpha = 0.7f), Color.Transparent))))
    }
}

/** Degrees a corner of [grade] turns, for the glyph. */
internal fun glyphAngle(grade: Int): Float = when (grade) {
    1 -> 170f; 2 -> 128f; 3 -> 95f; 4 -> 68f; 5 -> 42f; else -> 22f
}

/**
 * A bent arrow: a stem up from the bottom, bending left or right by the corner's grade (a hairpin
 * nearly doubles back), arrowhead at the end. Road turns ("onto") bend at a crisp right angle.
 */
@Composable
internal fun TurnGlyph(c: RouteCorner, modifier: Modifier, color: Color = NavColors.text, thin: Boolean = false) {
    // a gentle road turn bends at a crisp right angle; a tight one (sharp, hairpin) shows its real bend
    Canvas(modifier) { drawTurnGlyph(c.left, c.grade, c.onto != null && c.grade > 2, color, thin) }
}

internal fun DrawScope.drawTurnGlyph(left: Boolean, grade: Int, road: Boolean, color: Color, thin: Boolean = false) {
    val ang = if (road) 90f else glyphAngle(grade)
    val sgn = if (left) -1f else 1f
    // build in unit space: stem up from (0,0), arc of radius R turning by ang, then a tail
    val pts = ArrayList<Offset>()
    val stem = 1.0f
    val radius = if (road) 0.12f else (0.85f - ang / 260f).coerceAtLeast(0.32f)
    val tail = if (ang > 150) 0.55f else 0.7f
    pts += Offset(0f, 0f); pts += Offset(0f, -stem)
    var x = 0f; var y = -stem; var dir = 0.0 // 0 = up
    val steps = 18
    for (i in 1..steps) {
        val a0 = dir
        val da = Math.toRadians((ang / steps).toDouble()) * sgn
        // advance along an arc chord
        val chord = (radius * Math.toRadians((ang / steps).toDouble())).toFloat()
        dir = a0 + da
        x += (sin(dir) * chord).toFloat(); y -= (cos(dir) * chord).toFloat()
        pts += Offset(x, y)
    }
    x += (sin(dir) * tail).toFloat(); y -= (cos(dir) * tail).toFloat()
    pts += Offset(x, y)
    // fit into the box with room for the arrowhead
    val minX = pts.minOf { it.x }; val maxX = pts.maxOf { it.x }; val minY = pts.minOf { it.y }; val maxY = pts.maxOf { it.y }
    val pad = size.minDimension * 0.18f
    val sc = min((size.width - 2 * pad) / max(maxX - minX, 0.6f), (size.height - 2 * pad) / max(maxY - minY, 0.6f))
    val ox = size.width / 2 - (minX + maxX) / 2 * sc
    val oy = size.height / 2 - (minY + maxY) / 2 * sc
    val p = Path()
    pts.forEachIndexed { i, q -> val sx = ox + q.x * sc; val sy = oy + q.y * sc; if (i == 0) p.moveTo(sx, sy) else p.lineTo(sx, sy) }
    val sw = size.minDimension * (if (thin) 0.13f else 0.12f)
    // shorten the line under the arrowhead
    drawPath(p, color, style = Stroke(sw, cap = StrokeCap.Butt, join = StrokeJoin.Round))
    val end = Offset(ox + x * sc, oy + y * sc)
    val head = sw * 1.9f
    val fx = sin(dir).toFloat(); val fy = -cos(dir).toFloat()
    val tip = end + Offset(fx * head * 0.9f, fy * head * 0.9f)
    val l = end + Offset(-fy * head, fx * head)
    val r = end + Offset(fy * head, -fx * head)
    drawPath(Path().apply { moveTo(tip.x, tip.y); lineTo(l.x, l.y); lineTo(r.x, r.y); close() }, color)
}
