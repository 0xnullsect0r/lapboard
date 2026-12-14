package dev.nullsect0r.lapboard.ui.record

import android.os.SystemClock
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.Route
import dev.nullsect0r.lapboard.core.TripPhrases
import dev.nullsect0r.lapboard.core.TripRoute
import dev.nullsect0r.lapboard.core.TripStep
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.nav.GeoLine
import dev.nullsect0r.lapboard.nav.MapCar
import dev.nullsect0r.lapboard.nav.NavMap
import dev.nullsect0r.lapboard.nav.TripNavigator
import dev.nullsect0r.lapboard.nav.tripDuration
import dev.nullsect0r.lapboard.recorder.RecorderController
import dev.nullsect0r.lapboard.recorder.RecordingState
import dev.nullsect0r.lapboard.recorder.TurnPhrases
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import kotlin.math.max
import kotlin.math.min

// Street-map views of the recording screen (docs/spec/navigate.md, navigation.md "Street map"):
// the Navigate trip pane, and the track nav on a real street map. Both put the route in the nav
// blue over every surrounding street (MapLibre, OSM vector tiles).

/** Splits a line at [s] metres: (driven, ahead). [cum] is metres along at each point. */
internal fun splitLine(lat: DoubleArray, lon: DoubleArray, cum: DoubleArray, s: Double): Pair<GeoLine, GeoLine> {
    val n = lat.size
    if (n < 2) return GeoLine.EMPTY to GeoLine(lat, lon)
    if (s <= 0) return GeoLine.EMPTY to GeoLine(lat, lon)
    if (s >= cum[n - 1]) return GeoLine(lat, lon) to GeoLine.EMPTY
    var i = 0
    while (i < n - 2 && cum[i + 1] <= s) i++
    val seg = cum[i + 1] - cum[i]
    val u = if (seg > 1e-9) (s - cum[i]) / seg else 0.0
    val mLat = lat[i] + (lat[i + 1] - lat[i]) * u
    val mLon = lon[i] + (lon[i + 1] - lon[i]) * u
    val bLat = DoubleArray(i + 2) { if (it <= i) lat[it] else mLat }
    val bLon = DoubleArray(i + 2) { if (it <= i) lon[it] else mLon }
    val aLat = DoubleArray(n - i) { if (it == 0) mLat else lat[i + it] }
    val aLon = DoubleArray(n - i) { if (it == 0) mLon else lon[i + it] }
    return GeoLine(bLat, bLon) to GeoLine(aLat, aLon)
}

/** A closed loop from [s] all the way round: the whole circuit is ahead (behind is empty). */
internal fun loopFrom(lat: DoubleArray, lon: DoubleArray, cum: DoubleArray, s: Double): GeoLine {
    val (b, a) = splitLine(lat, lon, cum, s)
    if (b.size == 0 || a.size == 0) return GeoLine(lat, lon)
    // a runs from s to the end (≈ the start), then b from the start back to s
    return GeoLine(a.lat + b.lat.copyOfRange(1, b.size), a.lon + b.lon.copyOfRange(1, b.size))
}

private fun Fix.toCar() = MapCar(lat, lon, headingDeg, speedMps)

/**
 * The track nav on a street map: the planned route (or best-lap line) in blue, the part of this
 * lap already driven in slate, every street around it, the car heading-up. Before reaching the
 * track (or on the out lap, or off it) the [status] label replaces the track-position info.
 */
@Composable
internal fun TrackStreetNav(
    nav: NavData, st: RecordingState, status: TrackStatus, opts: NavOptions, units: Units,
    insetStart: androidx.compose.ui.unit.Dp, insetEnd: androidx.compose.ui.unit.Dp, bannerEnd: Boolean,
) {
    val route: Route? = nav.route
    val fix = st.gps.lastFix
    val p = nav.progress
    val sKey = p?.takeIf { status.positional }?.sM?.let { (it / 5).toInt() } // re-split every 5 m
    val lines = remember(route, sKey) {
        if (route == null) GeoLine.EMPTY to GeoLine.EMPTY
        else if (sKey == null) GeoLine.EMPTY to GeoLine(route.lat, route.lon)
        // a circuit: the whole lap ahead in blue, from the car round to the car
        else if (route.closed) GeoLine.EMPTY to loopFrom(route.lat, route.lon, route.cumM, p.sM)
        else splitLine(route.lat, route.lon, route.cumM, p.sM)
    }
    BoxWithConstraints(Modifier.fillMaxSize().semantics { contentDescription = "Street map" + (status.label?.let { ", $it" } ?: "") }) {
        NavMap(
            Modifier.fillMaxSize(),
            ahead = lines.second, behind = lines.first,
            car = fix?.toCar(), follow = true, tilt = opts.tilt,
        )
        val next = p?.next.orEmpty()
        if (opts.turnBanner && nav.planned && status.positional && next.isNotEmpty()) {
            val since = fix?.let { ((SystemClock.elapsedRealtimeNanos() - it.tNanos) / 1e9).coerceIn(0.0, 1.5) } ?: 0.0
            val end = bannerEnd && maxWidth < 700.dp
            val room = if (end) maxWidth.value - 190 else maxWidth.value - 24
            TurnBanner(next, fix?.speedMps ?: 0.0, since, units, Modifier.align(if (end) Alignment.TopEnd else Alignment.TopCenter)
                .padding(top = 10.dp, end = if (end) 12.dp else 0.dp).widthIn(max = min(room, 440f).dp))
        }
        status.label?.let { label ->
            val top = if (opts.turnBanner && nav.planned && status.positional && next.isNotEmpty()) 120.dp else 12.dp
            Pill(label, if (status == TrackStatus.OFF_TRACK) NavColors.off else NavColors.label, Modifier.align(Alignment.TopCenter).padding(top = top))
        }
        // only with a track: a Raw drive has no track to have a route for
        if (route == null && st.config?.track != null) Pill("No route for this track", NavColors.label, Modifier.align(Alignment.TopCenter).padding(top = 12.dp))
        val road = p?.takeIf { status.positional && nav.planned }?.roadName?.takeIf { it.isNotBlank() }
        if (road != null) {
            val lift = maxWidth - insetStart - insetEnd < 230.dp
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                .padding(start = if (lift) 0.dp else insetStart, end = if (lift) 0.dp else insetEnd, bottom = if (lift) 70.dp else 18.dp),
                contentAlignment = Alignment.Center) {
                RoadName(TurnPhrases.displayRoad(road), Modifier.clip(RoundedCornerShape(8.dp)).background(NavColors.bg.copy(alpha = 0.7f)).padding(vertical = 4.dp))
            }
        }
    }
}

/**
 * The Navigate trip pane: the street map following the car, the next maneuver (glyph, distance,
 * words, road), arrival time, distance and time left, speed; rerouting / errors with Retry and
 * the straight-line fallback; arrival with Stop recording / Keep recording.
 */
@Composable
internal fun TripPane(st: RecordingState, controller: RecorderController, metric: Boolean, insetStart: androidx.compose.ui.unit.Dp) {
    val trip by TripNavigator.state.collectAsState()
    val units = if (metric) Units.KMH else Units.MPH
    val fix = st.gps.lastFix
    val r: TripRoute? = trip.route
    val p = trip.progress
    val sKey = p?.sM?.let { (it / 5).toInt() }
    val lines = remember(r, sKey) {
        if (r == null) GeoLine.EMPTY to GeoLine.EMPTY
        else if (p == null) GeoLine.EMPTY to GeoLine(r.lat, r.lon)
        else splitLine(r.lat, r.lon, r.cumM, p.sM)
    }
    val step: TripStep? = p?.stepIndex?.let { r?.steps?.getOrNull(it) }
    // cameras still ahead on the route (Blindspot's engine); none on routes planned without camera data
    val camerasAhead = remember(trip.planned, sKey) {
        val along = p?.sM ?: 0.0
        trip.planned?.hits?.filter { it.alongM > along - 30 }?.map { it.camera.lat to it.camera.lon } ?: emptyList()
    }
    BoxWithConstraints(Modifier.fillMaxSize().background(NavColors.bg)) {
        val narrow = maxWidth < 420.dp
        NavMap(
            Modifier.fillMaxSize(),
            ahead = lines.second, behind = lines.first,
            cameras = camerasAhead,
            car = fix?.toCar(), dest = trip.dest?.let { it.lat to it.lon },
            follow = true, tilt = true, carY = 0.7f,
        )
        Column(Modifier.align(Alignment.TopStart).fillMaxWidth().padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            when {
                r == null || trip.error != null && p == null -> BeelineBanner(trip, fix, units)
                step != null -> ManeuverBanner(step, p.toStepM, units)
                else -> {}
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Chip(Modifier.clickable(onClickLabel = if (trip.voice) "Mute spoken directions" else "Speak directions") { TripNavigator.setVoice(!trip.voice) }) {
                    Text(if (trip.voice) "Voice on" else "Voice off", color = if (trip.voice) NavColors.ahead else NavColors.label, fontSize = 15.sp)
                }
                Chip(Modifier.clickable(onClickLabel = "End navigation, keep recording") { TripNavigator.end() }) {
                    Text("End trip", color = NavColors.label, fontSize = 15.sp)
                }
                if (trip.routing) Chip {
                    CircularProgressIndicator(Modifier.size(14.dp), color = NavColors.ahead, strokeWidth = 2.dp)
                    Spacer(Modifier.width(8.dp))
                    Text(if (trip.rerouting) "Rerouting…" else "Finding a route…", color = NavColors.text, fontSize = 15.sp)
                } else if (p?.offRoute == true) Chip { Text("Off route", color = NavColors.off, fontSize = 15.sp, fontWeight = FontWeight.SemiBold) }
                trip.alert?.let { a ->
                    Chip(Modifier.semantics { contentDescription = "Camera ahead, ${Fmt.distance(a.distanceM, units)}" }) {
                        Text(if (a.distanceM < 60) "Camera" else "Camera ${Fmt.distance(a.distanceM, units)}", color = NavColors.camera, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                trip.error?.takeIf { !trip.routing }?.let { e ->
                    Chip(Modifier.clickable(onClickLabel = "Retry routing") { TripNavigator.retry() }) {
                        Text(e, color = NavColors.off, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 260.dp))
                        Spacer(Modifier.width(10.dp))
                        Text("Retry", color = NavColors.ahead, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
        // speed, always visible (top right)
        Column(Modifier.align(Alignment.TopEnd).padding(top = if (narrow) 120.dp else 12.dp, end = 12.dp)
            .clip(RoundedCornerShape(10.dp)).background(NavColors.panel.copy(alpha = 0.9f)).border(1.dp, NavColors.panelEdge, RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp, vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(fix?.let { speedText(it.speedMps, metric) } ?: "—", style = RecorderType.timing, fontSize = 34.sp, color = NavColors.text)
            Text(if (metric) "km/h" else "mph", style = RecorderType.label, fontSize = 12.sp, color = NavColors.label)
        }
        // arrival time, time and distance left: along the bottom, right of the stop button
        val left = p?.remainingM ?: trip.beeline?.distanceM
        if (left != null) {
            Row(Modifier.align(Alignment.BottomStart).padding(start = insetStart.coerceAtLeast(12.dp), bottom = 12.dp, end = 12.dp)
                .clip(RoundedCornerShape(10.dp)).background(NavColors.panel.copy(alpha = 0.92f)).border(1.dp, NavColors.panelEdge, RoundedCornerShape(10.dp))
                .heightIn(min = 52.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                p?.let {
                    val eta = LocalTime.now().plusSeconds(it.remainingS.toLong()).format(DateTimeFormatter.ofPattern("H:mm"))
                    Text(eta, style = RecorderType.timing, fontSize = 26.sp, color = NavColors.text)
                    Text(" arrival", style = RecorderType.label, fontSize = 13.sp, color = NavColors.label)
                    Spacer(Modifier.width(14.dp))
                    Text(tripDuration(it.remainingS), style = RecorderType.label, fontSize = 18.sp, color = NavColors.text, maxLines = 1)
                    Spacer(Modifier.width(14.dp))
                }
                Text(Fmt.distance(left, units), style = RecorderType.label, fontSize = 18.sp, color = NavColors.text, maxLines = 1)
            }
        }
        if (trip.phase == TripNavigator.Phase.ARRIVED) ArrivedCard(trip.dest?.name ?: "your destination", controller, Modifier.align(Alignment.Center))
    }
}

@Composable
private fun Chip(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Row(modifier.clip(RoundedCornerShape(50)).background(NavColors.panel.copy(alpha = 0.94f)).border(1.dp, NavColors.panelEdge, RoundedCornerShape(50))
        .heightIn(min = 36.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) { content() }
}

/** The next maneuver: glyph, distance counting down, the action and the road. */
@Composable
private fun ManeuverBanner(step: TripStep, distM: Double, units: Units) {
    val shape = RoundedCornerShape(12.dp)
    Column(Modifier.widthIn(max = 520.dp).clip(shape).background(NavColors.panel.copy(alpha = 0.94f)).border(1.dp, NavColors.panelEdge, shape)
        .semantics { contentDescription = "Next: ${TripPhrases.action(step)} ${TripPhrases.onto(step)} in ${Fmt.distance(distM, units)}" }) {
        Box(Modifier.fillMaxWidth().height(2.dp).background(Brush.horizontalGradient(listOf(Color.Transparent, NavColors.frame, Color.Transparent))))
        Row(Modifier.padding(start = 12.dp, end = 16.dp, top = 6.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Canvas(Modifier.size(54.dp)) { drawManeuver(step) }
            Spacer(Modifier.width(12.dp))
            Column {
                Text(if (distM < 30) "Now" else TurnPhrases.countdown(distM, units), style = RecorderType.timing, fontSize = 32.sp, color = NavColors.text, maxLines = 1)
                val onto = TripPhrases.onto(step)
                FitText(TripPhrases.action(step) + if (onto.isNotEmpty()) " onto $onto" else "", RecorderType.label, 18.sp, NavColors.text.copy(alpha = 0.92f), Modifier)
            }
        }
    }
}

/** No route: point at the destination in a straight line. */
@Composable
private fun BeelineBanner(trip: TripNavigator.State, fix: Fix?, units: Units) {
    val b = trip.beeline
    val shape = RoundedCornerShape(12.dp)
    Row(Modifier.widthIn(max = 520.dp).clip(shape).background(NavColors.panel.copy(alpha = 0.94f)).border(1.dp, NavColors.panelEdge, shape)
        .padding(start = 12.dp, end = 16.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        val rel = if (b != null && fix?.headingDeg != null && fix.speedMps > 2) (b.bearingDeg - fix.headingDeg!!).toFloat() else (b?.bearingDeg?.toFloat() ?: 0f)
        Canvas(Modifier.size(50.dp).rotate(rel)) { drawStraightArrow(NavColors.ahead) }
        Spacer(Modifier.width(12.dp))
        Column {
            Text(b?.let { Fmt.distance(it.distanceM, units) + " " + it.compass } ?: "Waiting for GPS", style = RecorderType.timing, fontSize = 28.sp, color = NavColors.text)
            Text("Straight line to ${trip.dest?.name ?: "the destination"}, no route", style = RecorderType.label, fontSize = 15.sp, color = NavColors.label,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun ArrivedCard(name: String, controller: RecorderController, modifier: Modifier) {
    val shape = RoundedCornerShape(14.dp)
    Column(modifier.widthIn(max = 420.dp).clip(shape).background(NavColors.panel.copy(alpha = 0.97f)).border(1.dp, NavColors.frame, shape).padding(18.dp),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Text("Arrived", style = RecorderType.timing, fontSize = 30.sp, color = NavColors.text)
        Text(name, style = RecorderType.label, fontSize = 17.sp, color = NavColors.label, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(14.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Stop recording", style = RecorderType.label.copy(fontWeight = FontWeight.SemiBold), fontSize = 17.sp, color = NavColors.bg,
                modifier = Modifier.clip(RoundedCornerShape(8.dp)).background(NavColors.ahead).clickable { controller.stop() }.padding(horizontal = 16.dp, vertical = 12.dp))
            Text("Keep recording", style = RecorderType.label.copy(fontWeight = FontWeight.SemiBold), fontSize = 17.sp, color = NavColors.text,
                modifier = Modifier.clip(RoundedCornerShape(8.dp)).border(1.dp, NavColors.panelEdge, RoundedCornerShape(8.dp)).clickable { TripNavigator.end() }
                    .padding(horizontal = 16.dp, vertical = 12.dp))
        }
    }
}

/** A maneuver glyph: the nav view's bent arrows for turns, plus straight, U-turn, roundabout and arrival. */
private fun DrawScope.drawManeuver(st: TripStep) {
    val c = NavColors.text
    val m = st.modifier
    val left = m.contains("left")
    when {
        st.type == "arrive" -> {
            val r = size.minDimension * 0.22f
            val o = Offset(size.width / 2, size.height * 0.42f)
            drawCircle(c, r, o, style = Stroke(size.minDimension * 0.1f))
            drawLine(c, Offset(o.x, o.y + r), Offset(o.x, size.height * 0.9f), size.minDimension * 0.1f, StrokeCap.Round)
        }
        st.type == "roundabout" || st.type == "rotary" || st.type == "exit roundabout" || st.type == "exit rotary" -> {
            val r = size.minDimension * 0.2f
            val o = Offset(size.width / 2, size.height * 0.45f)
            drawCircle(c, r, o, style = Stroke(size.minDimension * 0.09f))
            drawLine(c, Offset(o.x, o.y + r), Offset(o.x, size.height * 0.92f), size.minDimension * 0.11f, StrokeCap.Butt)
            st.exit?.let { /* exit number shown in words */ }
        }
        m == "uturn" -> drawTurnGlyph(left = true, grade = 1, road = false, color = c)
        m == "straight" || m.isBlank() || st.type == "depart" || st.type == "new name" || st.type == "continue" && !left && !m.contains("right") -> drawStraightArrow(c)
        m.startsWith("slight") -> drawTurnGlyph(left, grade = 5, road = false, color = c)
        m.startsWith("sharp") -> drawTurnGlyph(left, grade = 2, road = false, color = c)
        else -> drawTurnGlyph(left, grade = 3, road = true, color = c)
    }
}

private fun DrawScope.drawStraightArrow(c: Color) {
    val w = size.minDimension * 0.12f
    val x = size.width / 2
    drawLine(c, Offset(x, size.height * 0.88f), Offset(x, size.height * 0.3f), w, StrokeCap.Butt)
    val h = w * 1.9f
    drawPath(Path().apply { moveTo(x, size.height * 0.12f); lineTo(x + h, size.height * 0.12f + h * 1.1f); lineTo(x - h, size.height * 0.12f + h * 1.1f); close() }, c)
    @Suppress("UNUSED_VARIABLE") val unused = max(0, 0)
}
