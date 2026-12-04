package dev.nullsect0r.lapboard.recorder.live

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Surface
import dev.nullsect0r.lapboard.core.live.H264
import dev.nullsect0r.lapboard.core.live.LiveQuality
import java.nio.ByteBuffer

private const val TAG = "LapboardLiveEnc"

private fun ByteBuffer.bytes(offset: Int, size: Int): ByteArray {
    val b = ByteArray(size)
    position(offset); limit(offset + size); get(b)
    return b
}

/**
 * The live stream's H.264 encoder (docs/spec/live.md): surface input at one ladder step, a
 * keyframe every second, no B-frames. Callbacks arrive on its own thread: [onFormat] once with
 * the SPS/PPS, then [onSample] per access unit (Annex-B bytes, µs on the camera clock, keyframe).
 */
internal class LiveVideoEncoder(
    val quality: LiveQuality,
    private val onFormat: (sps: ByteArray, pps: ByteArray) -> Unit,
    private val onSample: (annexB: ByteArray, ptsUs: Long, key: Boolean) -> Unit,
) {
    private val thread = HandlerThread("lapboard-live-venc").apply { start() }
    private val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
    val surface: Surface
    @Volatile private var released = false
    private var sentFormat = false
    private var lastKeyUs = 0L
    private var askedKeyUs = 0L

    init {
        val caps = codec.codecInfo.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC)
        val f = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, quality.width, quality.height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, quality.videoBps)
            setInteger(MediaFormat.KEY_FRAME_RATE, quality.fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
            if (Build.VERSION.SDK_INT >= 29) setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
            if (caps.encoderCapabilities.isBitrateModeSupported(MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR)) {
                setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR)
            }
            caps.profileLevels.filter { it.profile == MediaCodecInfo.CodecProfileLevel.AVCProfileHigh }.maxByOrNull { it.level }?.let {
                setInteger(MediaFormat.KEY_PROFILE, it.profile)
                setInteger(MediaFormat.KEY_LEVEL, it.level)
            }
            // a frame that doesn't change (car parked) still goes out often enough for viewers
            setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 100_000)
        }
        codec.setCallback(object : MediaCodec.Callback() {
            override fun onInputBufferAvailable(c: MediaCodec, index: Int) = Unit
            override fun onOutputBufferAvailable(c: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
                if (released) return
                try {
                    val buf = c.getOutputBuffer(index)
                    if (buf != null && info.size > 0) {
                        val data = buf.bytes(info.offset, info.size)
                        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                            if (!sentFormat) H264.parameterSets(data)?.let { (s, p) -> sentFormat = true; onFormat(s, p) }
                        } else {
                            val key = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
                            val t = info.presentationTimeUs
                            if (key) lastKeyUs = t
                            // the keyframe interval counts frames at KEY_FRAME_RATE; a camera running slower
                            // (low light, a 30 fps sensor) would stretch it: ask for one every second
                            else if (t - lastKeyUs >= 1_000_000 && t - askedKeyUs >= 1_000_000) {
                                askedKeyUs = t
                                runCatching { c.setParameters(android.os.Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) }) }
                            }
                            onSample(data, t, key)
                        }
                    }
                    c.releaseOutputBuffer(index, false)
                } catch (t: Throwable) {
                    if (!released) Log.w(TAG, "video out", t)
                }
            }
            override fun onOutputFormatChanged(c: MediaCodec, format: MediaFormat) {
                val sps = format.getByteBuffer("csd-0")?.let { H264.splitAnnexB(it.bytes(0, it.remaining())).firstOrNull() }
                val pps = format.getByteBuffer("csd-1")?.let { H264.splitAnnexB(it.bytes(0, it.remaining())).firstOrNull() }
                if (sps != null && pps != null && !sentFormat) { sentFormat = true; onFormat(sps, pps) }
            }
            override fun onError(c: MediaCodec, e: MediaCodec.CodecException) { Log.e(TAG, "video encoder", e) }
        }, Handler(thread.looper))
        codec.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        surface = codec.createInputSurface()
        codec.start()
        Log.i(TAG, "video encoder ${quality.label} ${codec.name}")
    }

    fun release() {
        if (released) return
        released = true
        runCatching { codec.stop() }
        runCatching { codec.release() }
        runCatching { surface.release() }
        thread.quitSafely()
    }
}

/**
 * The live mic: its own AudioRecord (CAMCORDER, like CameraX's recorder) into AAC-LC 48 kHz mono,
 * on its own thread. [onSample] gets raw AAC frames timed in µs on System.nanoTime's clock.
 */
internal class LiveAudioEncoder(
    private val onFormat: (asc: ByteArray) -> Unit,
    private val onSample: (aac: ByteArray, ptsUs: Long) -> Unit,
    private val onFailed: (String) -> Unit,
) {
    @Volatile private var running = true
    private val thread = Thread({ run() }, "lapboard-live-audio")

    fun start() = apply { thread.start() }

    fun stop() { running = false; thread.join(1500) }

    @SuppressLint("MissingPermission")
    private fun run() {
        var rec: AudioRecord? = null
        var codec: MediaCodec? = null
        try {
            val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            rec = AudioRecord(MediaRecorder.AudioSource.CAMCORDER, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, 8192) * 2)
            check(rec.state == AudioRecord.STATE_INITIALIZED) { "microphone unavailable" }
            val f = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, RATE, 1).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                setInteger(MediaFormat.KEY_BIT_RATE, dev.nullsect0r.lapboard.core.live.LiveQuality.AUDIO_BPS)
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384)
            }
            codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
            codec.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start()
            rec.startRecording()
            val info = MediaCodec.BufferInfo()
            var baseNs = -1L
            var samples = 0L
            var sentFormat = false
            while (running) {
                val idx = codec.dequeueInputBuffer(10_000)
                if (idx >= 0) {
                    val buf = codec.getInputBuffer(idx)!!
                    buf.clear()
                    val n = rec.read(buf, minOf(buf.capacity(), 4096))
                    if (n > 0) {
                        if (baseNs < 0) baseNs = System.nanoTime() - (n / 2) * 1_000_000_000L / RATE
                        val ptsUs = (baseNs + samples * 1_000_000_000L / RATE) / 1000
                        codec.queueInputBuffer(idx, 0, n, ptsUs, 0)
                        samples += n / 2
                    } else codec.queueInputBuffer(idx, 0, 0, 0, 0)
                }
                while (true) {
                    val out = codec.dequeueOutputBuffer(info, 0)
                    if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        codec.outputFormat.getByteBuffer("csd-0")?.let { if (!sentFormat) { sentFormat = true; onFormat(it.bytes(0, it.remaining())) } }
                        continue
                    }
                    if (out < 0) break
                    val ob = codec.getOutputBuffer(out)
                    if (ob != null && info.size > 0) {
                        val data = ob.bytes(info.offset, info.size)
                        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                            if (!sentFormat) { sentFormat = true; onFormat(data) }
                        } else onSample(data, info.presentationTimeUs)
                    }
                    codec.releaseOutputBuffer(out, false)
                }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "live mic", t)
            if (running) onFailed(t.message ?: t.javaClass.simpleName)
        } finally {
            runCatching { rec?.stop() }; runCatching { rec?.release() }
            runCatching { codec?.stop() }; runCatching { codec?.release() }
        }
    }

    companion object {
        const val RATE = 48_000
        /** One AAC-LC frame: 1024 samples. */
        const val FRAME_US = 1024L * 1_000_000L / RATE
    }
}
