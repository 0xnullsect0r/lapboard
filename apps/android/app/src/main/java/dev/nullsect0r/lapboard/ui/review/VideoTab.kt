package dev.nullsect0r.lapboard.ui.review

import android.content.Intent
import android.net.Uri
import androidx.annotation.OptIn
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.OverlayModel
import dev.nullsect0r.lapboard.data.SessionData
import dev.nullsect0r.lapboard.data.SessionEntity
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import kotlinx.coroutines.delay
import java.io.File

@OptIn(UnstableApi::class)
@Composable
fun VideoTab(s: SessionEntity, data: SessionData?, units: Units, server: String, seekTo: Double?) {
    val ctx = LocalContext.current
    val video = s.videoName?.let { File(s.dir, it) }?.takeIf { it.isFile }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (video == null) {
            EmptyState(
                if (s.hasVideo) "The video file is missing." else "No video on the phone for this session" +
                    (if (s.serverVideoStatus == "ready") ". The server's overlay video is ready." else "."),
                action = if (s.serverVideoStatus == "ready") "Open server render" else null,
                onAction = { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(server + "/sessions/" + Uri.encode(s.id)))) },
            )
            return@Column
        }
        val player = remember(video) {
            ExoPlayer.Builder(ctx).build().apply {
                setMediaItem(MediaItem.fromUri(Uri.fromFile(video)))
                prepare()
            }
        }
        DisposableEffect(player) { onDispose { player.release() } }
        var pos by remember { mutableDoubleStateOf(0.0) }
        var dur by remember { mutableDoubleStateOf(0.0) }
        var playing by remember { mutableStateOf(false) }
        LaunchedEffect(seekTo) { seekTo?.let { player.seekTo((it * 1000).toLong()) } }
        LaunchedEffect(player) {
            player.addListener(object : Player.Listener {
                override fun onIsPlayingChanged(isPlaying: Boolean) { playing = isPlaying }
            })
            while (true) {
                pos = player.currentPosition / 1000.0
                if (player.duration > 0) dur = player.duration / 1000.0
                delay(if (playing) 50 else 200)
            }
        }
        val model = remember(data) { data?.let { OverlayModel(it) } }
        val frame = model?.at(pos)

        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(10.dp)).background(Color.Black)) {
            AndroidView({
                PlayerView(it).apply {
                    useController = false
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                    this.player = player
                }
            }, Modifier.fillMaxSize())
            if (frame != null) {
                // Live-drawn overlay, same channels as the server render.
                Column(Modifier.align(Alignment.BottomStart).padding(10.dp).background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(8.dp)).padding(horizontal = 10.dp, vertical = 2.dp)) {
                    Row(verticalAlignment = Alignment.Bottom) {
                        Text(Fmt.speed(frame.speedMps, units), color = Color.White, style = LbType.timing(40.sp))
                        Spacer(Modifier.width(4.dp))
                        Text(Fmt.speedUnit(units).uppercase(), color = Color.White.copy(alpha = 0.75f), style = LbType.labelBold, modifier = Modifier.padding(bottom = 6.dp))
                    }
                }
                Column(Modifier.align(Alignment.TopStart).padding(10.dp).background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(8.dp)).padding(horizontal = 10.dp, vertical = 6.dp)) {
                    Text(if ((frame.lap ?: 0) > 0) "LAP ${frame.lap}" else "OUT LAP", color = Color.White.copy(alpha = 0.8f), style = LbType.labelBold)
                    Text(Fmt.lapTenths(frame.lapElapsedS), color = Color.White, style = LbType.timing(28.sp))
                    frame.deltaS?.let { d ->
                        Text(Fmt.delta(d), color = if (d > 0) Lb.c.crit else Lb.c.ok, style = LbType.timing(22.sp))
                    }
                }
                model.best?.let { best ->
                    MiniMap(best.lat, best.lon, frame.lat, frame.lon, Modifier.align(Alignment.BottomEnd).padding(10.dp).size(84.dp))
                }
            }
        }
        // Transport + scrub bar with lap markers.
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(48.dp).clip(RoundedCornerShape(10.dp)).background(Lb.c.accent).clickable { if (player.isPlaying) player.pause() else player.play() },
                contentAlignment = Alignment.Center,
            ) { Icon(if (playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, if (playing) "Pause" else "Play", tint = Lb.c.accentInk) }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Scrub(pos, dur, data?.laps?.filter { it.num > 0 }?.map { it.startS }.orEmpty()) { player.seekTo((it * 1000).toLong()) }
                Row {
                    Text(Fmt.clock(pos), color = Lb.c.fg, style = LbType.timing(15.sp))
                    Spacer(Modifier.weight(1f))
                    Text(Fmt.clock(dur), color = Lb.c.muted, style = LbType.timing(15.sp))
                }
            }
        }
        if (data != null && data.laps.any { it.num > 0 }) {
            LabelText("Jump to lap")
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                data.laps.filter { it.num > 0 }.take(8).forEach { l ->
                    Text(
                        "L${l.num}", color = if (l.isBest) Lb.c.pb else Lb.c.fg, style = LbType.timing(18.sp),
                        modifier = Modifier.clip(RoundedCornerShape(8.dp)).border(1.dp, Lb.c.lineStrong, RoundedCornerShape(8.dp))
                            .clickable { player.seekTo((l.startS * 1000).toLong()) }.padding(horizontal = 12.dp, vertical = 10.dp),
                    )
                }
            }
        }
        if (s.serverVideoStatus == "ready") {
            GhostButton("Open server render", { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(server + "/sessions/" + Uri.encode(s.id)))) }, Modifier.fillMaxWidth())
            Text("Opens the overlay video on the website (you need to be signed in there).", color = Lb.c.muted, style = LbType.bodySmall)
        }
    }
}

@Composable
private fun Scrub(pos: Double, dur: Double, laps: List<Double>, onSeek: (Double) -> Unit) {
    val c = Lb.c
    Canvas(
        Modifier.fillMaxWidth().height(32.dp)
            .pointerInput(dur) { detectTapGestures { if (dur > 0) onSeek(it.x / size.width * dur) } }
            .pointerInput(dur) { detectDragGestures { ch, _ -> if (dur > 0) onSeek((ch.position.x / size.width).coerceIn(0f, 1f) * dur) } },
    ) {
        val y = size.height / 2
        drawRect(c.line, Offset(0f, y - 2.dp.toPx()), Size(size.width, 4.dp.toPx()))
        if (dur > 0) {
            val px = (pos / dur).toFloat().coerceIn(0f, 1f) * size.width
            drawRect(c.accent, Offset(0f, y - 2.dp.toPx()), Size(px, 4.dp.toPx()))
            laps.forEach { t ->
                val x = (t / dur).toFloat() * size.width
                drawRect(c.fg, Offset(x - 1.dp.toPx(), y - 8.dp.toPx()), Size(2.dp.toPx(), 16.dp.toPx()))
            }
            drawCircle(c.accent, 8.dp.toPx(), Offset(px, y))
        }
    }
}

@Composable
fun MiniMap(lat: DoubleArray, lon: DoubleArray, curLat: Double?, curLon: Double?, modifier: Modifier = Modifier) {
    val accent = Lb.c.accent
    Canvas(modifier.clip(RoundedCornerShape(8.dp)).background(Color.Black.copy(alpha = 0.45f)).padding(8.dp)) {
        if (lat.size < 2) return@Canvas
        val la0 = lat.min()
        val la1 = lat.max()
        val lo0 = lon.min()
        val lo1 = lon.max()
        val k = Math.cos(Math.toRadians((la0 + la1) / 2))
        val spanX = ((lo1 - lo0) * k).coerceAtLeast(1e-9)
        val spanY = (la1 - la0).coerceAtLeast(1e-9)
        val s = minOf(size.width / spanX, size.height / spanY)
        val ox = (size.width - spanX * s) / 2
        val oy = (size.height - spanY * s) / 2
        fun px(la: Double, lo: Double) = Offset((ox + (lo - lo0) * k * s).toFloat(), (oy + (la1 - la) * s).toFloat())
        val p = Path()
        for (i in lat.indices) px(lat[i], lon[i]).let { if (i == 0) p.moveTo(it.x, it.y) else p.lineTo(it.x, it.y) }
        drawPath(p, Color.White.copy(alpha = 0.85f), style = Stroke(2.dp.toPx()))
        if (curLat != null && curLon != null) drawCircle(accent, 4.dp.toPx(), px(curLat, curLon))
    }
}
