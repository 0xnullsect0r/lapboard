package dev.nullsect0r.lapboard.ui.session

import android.content.Intent
import android.net.Uri
import androidx.annotation.OptIn
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import dev.nullsect0r.lapboard.BuildConfig
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.SessionView
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.common.ReplayState
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.EmptyState
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.ProgressLine
import dev.nullsect0r.lapboard.ui.theme.StateChip
import dev.nullsect0r.lapboard.ui.theme.SurfaceShape
import dev.nullsect0r.lapboard.ui.theme.gutter
import kotlinx.coroutines.delay

/**
 * The server's overlay video, streamed with the device token (Range requests, so seeking works),
 * the scrub bar with lap markers and Jump to lap. It shares the replay position: it opens where
 * the map's scrubber is, and playing moves the scrubber (video seconds are CSV seconds).
 */
@OptIn(UnstableApi::class)
@kotlin.OptIn(ExperimentalLayoutApi::class)
@Composable
fun ServerVideoTab(v: SessionView, state: ReplayState, units: Units) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val api = repo.api()
    val c = Lb.c
    val url = v.video.url
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = gutter(), vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (url == null || api == null) {
            StateChip(VIDEO_LABEL_SHORT[v.video.status] ?: v.video.status, videoTone(v.video.status))
            val job = v.video.jobs.firstOrNull { it.kind == "render" && (it.status == "running" || it.status == "queued") }
            EmptyState(
                (VIDEO_MESSAGES[v.video.status] ?: "No overlay video yet.") + if (api == null) " Pair the phone to stream it." else "",
                action = "Open the session on the website",
                onAction = { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(repo.prefs.server + "/sessions/" + Uri.encode(v.meta.id)))) },
            )
            if (job != null && v.video.status == "rendering") {
                Text("Rendering ${(job.progress * 100).toInt()} %", color = c.muted, style = LbType.bodySmall)
                ProgressLine(job.progress.toFloat())
            }
            return@Column
        }
        val player = remember(url) {
            val http = DefaultHttpDataSource.Factory()
                .setUserAgent("Lapboard-Android/${BuildConfig.VERSION_NAME}")
                .setDefaultRequestProperties(api.authHeaders())
                .setAllowCrossProtocolRedirects(true)
            ExoPlayer.Builder(ctx).build().apply {
                setMediaSource(ProgressiveMediaSource.Factory(http).createMediaSource(MediaItem.fromUri(api.url(url))))
                prepare()
                if (state.t > 0) seekTo((state.t * 1000).toLong())
            }
        }
        DisposableEffect(player) { onDispose { player.release() } }
        var pos by remember { mutableDoubleStateOf(state.t) }
        var dur by remember { mutableDoubleStateOf(0.0) }
        var playing by remember { mutableStateOf(false) }
        var error by remember { mutableStateOf<String?>(null) }
        LaunchedEffect(player) {
            player.addListener(object : Player.Listener {
                override fun onIsPlayingChanged(isPlaying: Boolean) { playing = isPlaying }
                override fun onPlayerError(e: androidx.media3.common.PlaybackException) { error = e.errorCodeName }
            })
            while (true) {
                pos = player.currentPosition / 1000.0
                if (player.duration > 0) dur = player.duration / 1000.0
                if (playing) state.t = pos
                delay(if (playing) 50 else 200)
            }
        }
        // the map's scrubber moved (or a lap was tapped) while this tab is open
        LaunchedEffect(state.userMoves) { if (state.userMoves > 0 && kotlin.math.abs(state.t - pos) > 0.3) player.seekTo((state.t * 1000).toLong()) }
        val seek = { s: Double ->
            player.seekTo((s * 1000).toLong())
            state.seek(s)
        }
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(SurfaceShape).background(Color.Black)) {
            AndroidView({
                PlayerView(it).apply {
                    useController = false
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                    this.player = player
                }
            }, Modifier.fillMaxSize())
        }
        error?.let { Text("Couldn't play the video: $it", color = c.crit, style = LbType.bodySmall) }
        val laps = v.laps.filter { it.num > 0 }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(48.dp).clip(ControlShape).background(c.accent).clickable(onClickLabel = if (playing) "Pause" else "Play") { if (player.isPlaying) player.pause() else player.play() },
                contentAlignment = Alignment.Center,
            ) { Icon(if (playing) LbIcons.Pause else LbIcons.Play, if (playing) "Pause" else "Play", tint = c.accentInk, modifier = Modifier.size(20.dp)) }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                VideoScrub(pos, dur, laps.map { it.startT }, seek)
                Row {
                    Text(Fmt.clock(pos), color = c.fg, style = LbType.timing(15.sp))
                    Spacer(Modifier.weight(1f))
                    Text(Fmt.clock(dur), color = c.muted, style = LbType.timing(15.sp))
                }
            }
        }
        if (laps.isNotEmpty()) {
            Text("Jump to ${v.meta.lapWord.lowercase()}", color = c.fg, style = LbType.section)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                laps.forEach { l ->
                    Column(
                        Modifier.clip(ControlShape).background(c.panel).border(1.dp, c.lineStrong, ControlShape)
                            .clickable(onClickLabel = "Jump to ${v.meta.lapWord.lowercase()} ${l.num}") { seek(l.startT) }
                            .heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text("${v.meta.lapWord} ${l.num}", color = c.muted, style = LbType.label)
                        Text(Fmt.lap(l.timeS), color = if (l.timeS != null && l.timeS == v.best) c.pb else c.fg, style = LbType.timing(16.sp))
                    }
                }
            }
        }
        Text("The server's overlay render, streamed. The map's replay and this video share one position.", color = c.muted, style = LbType.bodySmall)
    }
}

private val VIDEO_LABEL_SHORT = mapOf(
    "none" to "No video", "waiting" to "Video waiting", "queued" to "Render queued", "rendering" to "Rendering",
    "ready" to "Video ready", "failed" to "Render failed", "needs_input" to "Needs a choice on the website",
)
private val VIDEO_MESSAGES = mapOf(
    "none" to "This recording has no video. Upload the .mp4 with it to get an overlay render.",
    "waiting" to "The video is uploaded. Auto-render is off, so start the render on the website.",
    "queued" to "Render queued. It starts as soon as the worker is free.",
    "rendering" to "Rendering the overlay…",
    "failed" to "The render failed. Retry it on the website.",
    "needs_input" to "This log has data fields Lapboard hasn't seen before. Choose how to show them on the website and the render starts.",
)

@Composable
private fun VideoScrub(pos: Double, dur: Double, laps: List<Double>, onSeek: (Double) -> Unit) {
    val c = Lb.c
    Canvas(
        Modifier.fillMaxWidth().height(32.dp)
            .pointerInput(dur) { detectTapGestures { if (dur > 0) onSeek(it.x / size.width * dur) } }
            .pointerInput(dur) { detectHorizontalDragGestures { ch, _ -> ch.consume(); if (dur > 0) onSeek((ch.position.x / size.width).coerceIn(0f, 1f) * dur) } },
    ) {
        val y = size.height / 2
        drawRoundRect(c.lineStrong, Offset(0f, y - 2.dp.toPx()), Size(size.width, 4.dp.toPx()), CornerRadius(2.dp.toPx()))
        if (dur > 0) {
            val px = (pos / dur).toFloat().coerceIn(0f, 1f) * size.width
            drawRect(c.accent, Offset(0f, y - 2.dp.toPx()), Size(px, 4.dp.toPx()))
            laps.forEach { t ->
                val x = (t / dur).toFloat() * size.width
                drawRect(c.muted, Offset(x - 1.dp.toPx(), y - 7.dp.toPx()), Size(2.dp.toPx(), 14.dp.toPx()))
            }
            drawCircle(c.accent, 8.dp.toPx(), Offset(px, y))
        }
    }
}
