package dev.nullsect0r.lapboard.recorder.live

import android.os.Handler
import android.os.HandlerThread
import android.os.Process
import android.os.SystemClock
import android.util.Log
import dev.nullsect0r.lapboard.core.live.AudioTrack
import dev.nullsect0r.lapboard.core.live.Fmp4Muxer
import dev.nullsect0r.lapboard.core.live.Fragment
import dev.nullsect0r.lapboard.core.live.Fragmenter
import dev.nullsect0r.lapboard.core.live.H264
import dev.nullsect0r.lapboard.core.live.LiveChoice
import dev.nullsect0r.lapboard.core.live.LiveHeat
import dev.nullsect0r.lapboard.core.live.LiveLadder
import dev.nullsect0r.lapboard.core.live.LinkLoad
import dev.nullsect0r.lapboard.core.live.LiveQuality
import dev.nullsect0r.lapboard.core.live.MediaQueue
import dev.nullsect0r.lapboard.core.live.VideoTrack
import java.io.IOException
import java.net.URLEncoder
import kotlin.math.abs

/**
 * Live camera and mic to the website (docs/spec/live.md, "Live video and audio"). Owns the
 * encoders, a mux thread (fragmenter + fMP4 muxer), the upload queue and a sender thread, and
 * follows the quality ladder once a second. Nothing here touches the recording: every failure
 * ends in a log line and a quieter stream.
 *
 * [post] sends one piece (query string, bytes) and returns the HTTP status (throws on network
 * errors); it runs on the sender thread and must time out on its own.
 */
internal class LiveStreamer(
    private val post: (query: String, body: ByteArray) -> Int,
    choice: LiveChoice,
    cameraFps: Int,
    wantVideo: Boolean,
    private val wantMic: Boolean,
) {
    /** The camera tap for VideoCamera (null when only the mic streams). */
    val processor: LiveGlProcessor? = if (wantVideo) LiveGlProcessor() else null
    private val ladder = LiveLadder(choice, cameraFps)
    private val queue = MediaQueue()
    private val muxThread = HandlerThread("lapboard-live-mux", Process.THREAD_PRIORITY_BACKGROUND).apply { start() }
    private val mux = Handler(muxThread.looper)
    @Volatile private var running = true
    private val sender = Thread({ sendLoop() }, "lapboard-live-send")

    /** The step being streamed ("720p30"), "audio" for mic only, or null. Read by the recorder for the status strip. */
    @Volatile var label: String? = null
        private set
    /** elapsedRealtimeNanos of the last accepted post (0 = none yet). */
    @Volatile var lastOkNanos = 0L
        private set
    /** Called (mux thread) when live video stops for good (heat CRITICAL, encoder failure): the camera can drop the tap. */
    var onVideoGone: (() -> Unit)? = null

    // Mux thread only below.
    private var video: LiveVideoEncoder? = null
    private var quality: LiveQuality? = null
    private var videoWanted = wantVideo
    private var videoGone = false
    private var audioWanted = wantMic
    private var videoGen = 0
    private var videoFmt: VideoTrack? = null
    private var audioFmt: AudioTrack? = null
    private var muxer: Fmp4Muxer? = null
    private var fragmenter: Fragmenter? = null
    private var epoch = 0
    private var seq = 0
    private var waitingKey = true
    private val originNs = System.nanoTime()
    /** Camera clock → System.nanoTime: 0 when the camera uses the monotonic clock, else realtime − monotonic. */
    private var cameraOffsetNs: Long? = null
    private var audio: LiveAudioEncoder? = null
    // tick() only (recorder data thread)
    private var lastDropped = 0
    private var lastFailures = 0
    private var lastBusyMs = 0L
    private var lastTickMs = 0L
    /** Milliseconds the sender has spent posting (sender thread writes). */
    @Volatile private var busyMs = 0L
    /** Failed posts so far (sender thread writes). */
    @Volatile private var failures = 0

    fun start() {
        sender.start()
        mux.post {
            if (wantMic) audio = LiveAudioEncoder(
                onFormat = { asc -> mux.post { audioFmt = AudioTrack(LiveAudioEncoder.RATE, 1, asc); tryInit() } },
                onSample = { b, us -> mux.post { onAudio(b, us) } },
                onFailed = { why -> mux.post { Log.w(TAG, "live mic stopped: $why"); audioWanted = false; restartEpoch() } },
            ).start()
            if (videoWanted) applyQuality(ladder.update(SystemClock.elapsedRealtime(), 0)) else tryInit()
        }
    }

    /** Once a second from the recorder's data thread. [thermal] = PowerManager thermal status. */
    fun tick(thermal: Int) {
        if (!running) return
        val heat = when {
            thermal >= 4 -> LiveHeat.CRITICAL
            thermal >= 3 -> LiveHeat.SEVERE
            else -> LiveHeat.NORMAL
        }
        // The queue never holds more than 3 s (it drops the oldest), so a second in which it had to
        // drop, or a post failed, is what "falling behind" looks like to the ladder.
        val dropped = queue.dropped
        val failed = failures
        val busy = busyMs
        val now = SystemClock.elapsedRealtime()
        val busyFraction = if (lastTickMs > 0) (busy - lastBusyMs).toDouble() / (now - lastTickMs).coerceAtLeast(1) else 0.0
        val backlog = LinkLoad.backlogFor(dropped > lastDropped, failed > lastFailures, queue.waitingMs(), busyFraction)
        lastDropped = dropped; lastFailures = failed; lastBusyMs = busy; lastTickMs = now
        mux.post {
            if (!videoWanted || videoGone) return@post
            val q = ladder.update(SystemClock.elapsedRealtime(), backlog, heat)
            if (q != quality) {
                Log.i(TAG, "live video ${quality?.label} → ${q?.label ?: "off"} (backlog $backlog ms, thermal $thermal)")
                applyQuality(q)
            }
        }
    }

    fun stop() {
        if (!running) return
        running = false
        queue.clear()
        mux.post {
            processor?.setEncoder(null, 0, 0, 0) { video?.release(); video = null }
            processor?.release()
            audio?.let { a -> Thread { a.stop() }.start() }
            audio = null
            muxThread.quitSafely()
        }
        sender.interrupt()
        label = null
    }

    // ---------------------------------------------------------------- mux thread

    private fun applyQuality(q: LiveQuality?) {
        val old = video
        video = null
        quality = q
        videoGen++
        val gen = videoGen
        if (q == null) {
            videoWanted = false
            videoGone = true
            processor?.setEncoder(null, 0, 0, 0) { old?.release() }
            onVideoGone?.invoke()
            restartEpoch()
            return
        }
        val enc = runCatching {
            LiveVideoEncoder(q,
                onFormat = { s, p -> mux.post { if (gen == videoGen) { videoFmt = VideoTrack(q.width, q.height, s, p); tryInit() } } },
                onSample = { b, us, key -> mux.post { if (gen == videoGen) onVideo(b, us, key) } })
        }.onFailure { Log.e(TAG, "live video encoder", it) }.getOrNull()
        if (enc == null) {
            processor?.setEncoder(null, 0, 0, 0) { old?.release() }
            videoWanted = false; videoGone = true
            onVideoGone?.invoke()
            restartEpoch()
            return
        }
        video = enc
        // the old encoder is released only after the GL thread has stopped drawing into it
        processor?.setEncoder(enc.surface, q.width, q.height, q.fps) { old?.release() }
        restartEpoch()
    }

    /** Throw away the current muxer: the next init (a new epoch) waits for the formats it needs. */
    private fun restartEpoch() {
        muxer = null
        fragmenter = null
        if (videoWanted) videoFmt = null
        waitingKey = true
        label = null
        tryInit()
    }

    private fun tryInit() {
        if (muxer != null || !running) return
        if (!videoWanted && !audioWanted) return
        if (videoWanted && videoFmt == null) return
        if (audioWanted && audioFmt == null) return
        val m = Fmp4Muxer(if (videoWanted) videoFmt else null, if (audioWanted) audioFmt else null)
        muxer = m
        fragmenter = Fragmenter(hasVideo = videoWanted)
        epoch++
        seq = 0
        waitingKey = videoWanted
        val l = if (videoWanted) quality?.label ?: "audio" else "audio"
        label = l
        queue.add(MediaQueue.Init(epoch, m.init(), m.codecs, l))
    }

    private fun toStreamUs(monoNs: Long) = (monoNs - originNs) / 1000

    private fun onVideo(annexB: ByteArray, cameraUs: Long, key: Boolean) {
        val f = fragmenter ?: return
        if (muxer == null) return
        if (waitingKey && !key) return
        val camNs = cameraUs * 1000
        val off = cameraOffsetNs ?: run {
            // which clock does this camera stamp frames with? the one it's closest to now
            val mono = System.nanoTime(); val real = SystemClock.elapsedRealtimeNanos()
            (if (abs(camNs - real) < abs(camNs - mono)) real - mono else 0L).also { cameraOffsetNs = it }
        }
        val us = toStreamUs(camNs - off)
        if (us < 0) return
        waitingKey = false
        f.addVideo(H264.toAvcc(annexB), us, key).forEach(::emit)
    }

    private fun onAudio(aac: ByteArray, monoUs: Long) {
        val f = fragmenter ?: return
        if (muxer == null || !audioWanted) return
        if (videoWanted && waitingKey) return // fragments start with video
        val us = toStreamUs(monoUs * 1000)
        if (us < 0) return
        f.addAudio(aac, us, LiveAudioEncoder.FRAME_US).forEach(::emit)
    }

    private fun emit(fr: Fragment) {
        val m = muxer ?: return
        seq++
        queue.add(MediaQueue.Frag(epoch, seq, m.fragment(seq, fr.video, fr.audio), (fr.durationUs / 1000).coerceAtLeast(1)))
    }

    // ---------------------------------------------------------------- sender thread

    private fun sendLoop() {
        Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
        var lastInit: MediaQueue.Init? = null
        var initStale = false
        while (running) {
            val item = try { queue.take(1000) } catch (_: InterruptedException) { break } ?: continue
            val t0 = SystemClock.elapsedRealtime()
            try {
                when (item) {
                    is MediaQueue.Init -> {
                        lastInit = item
                        initStale = !ok(send(item))
                    }
                    is MediaQueue.Frag -> {
                        val init = lastInit
                        if (init == null || init.epoch != item.epoch) continue
                        if (initStale) initStale = !ok(send(init))
                        var st = send(item)
                        if (st == 409) { initStale = !ok(send(init)); st = send(item) }
                        if (ok(st)) lastOkNanos = SystemClock.elapsedRealtimeNanos()
                    }
                }
            } catch (e: IOException) {
                // network trouble: the server may have missed anything, so the init goes again first
                initStale = true
                failures++
                Log.d(TAG, "live media post: ${e.message}")
            } catch (_: InterruptedException) {
                break
            } catch (t: Throwable) {
                initStale = true
                Log.w(TAG, "live media post", t)
            } finally {
                busyMs += SystemClock.elapsedRealtime() - t0
                queue.done()
            }
        }
    }

    private fun ok(status: Int) = status in 200..299

    private fun send(i: MediaQueue.Item): Int = when (i) {
        is MediaQueue.Init -> post("kind=init&epoch=${i.epoch}&codecs=${enc(i.codecs)}&quality=${enc(i.quality)}", i.bytes)
        is MediaQueue.Frag -> post("kind=frag&epoch=${i.epoch}&seq=${i.seq}&dur=${i.durMs}", i.bytes)
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    /** For the status strip: dropped fragments so far. */
    val dropped get() = queue.dropped

    companion object {
        private const val TAG = "LapboardLive"

    }
}
