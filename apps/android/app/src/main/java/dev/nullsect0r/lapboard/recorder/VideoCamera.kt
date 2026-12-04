package dev.nullsect0r.lapboard.recorder

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.display.DisplayManager
import android.view.Display
import android.view.Surface
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.util.Range
import android.graphics.ImageFormat
import android.hardware.HardwareBuffer
import android.media.ImageReader
import android.util.Size
import androidx.camera.core.CameraEffect
import androidx.camera.core.CameraSelector
import androidx.camera.core.Preview
import androidx.camera.core.UseCaseGroup
import androidx.camera.core.resolutionselector.ResolutionStrategy
import dev.nullsect0r.lapboard.recorder.live.LiveGlProcessor
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.FallbackStrategy
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder as CxRecorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import java.io.File

/**
 * CameraX for the recorder: one camera session (back camera) bound to the recorder's own
 * lifecycle, so the preview shown by a screen and the video written by the service share it.
 * Everything here runs on the main thread.
 */
internal class VideoCamera(private val context: Context, private val listener: Listener) {
    interface Listener {
        /** [firstFrameNanos] = elapsedRealtimeNanos of the part's first frame. */
        fun onFirstFrame(part: Int, file: File, firstFrameNanos: Long)
        /** Video ended on its own (camera taken, storage full); data logging carries on. */
        fun onVideoStopped(reason: String)
        /** Every part is closed after [stop]. */
        fun onFinalized()
    }

    private val main = Handler(Looper.getMainLooper())
    private val exec = ContextCompat.getMainExecutor(context)
    private val owner = RecorderLifecycle()
    private var provider: ProcessCameraProvider? = null
    private var preview: Preview = buildPreview(false, null)
    /** The live stream's camera tap (docs/spec/live.md), bound as a Preview effect while set. */
    private var live: LiveGlProcessor? = null

    /** Preview: 16:9; for the live tap up to 1080p, and at [fps] when nothing else sets the camera's rate. */
    private fun buildPreview(forLive: Boolean, fps: Range<Int>?): Preview {
        val sel = ResolutionSelector.Builder().setAspectRatioStrategy(AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY)
        if (forLive) sel.setResolutionStrategy(ResolutionStrategy(Size(1920, 1080), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER))
        return Preview.Builder().setResolutionSelector(sel.build()).apply { if (fps != null) setTargetFrameRate(fps) }.build()
    }

    /** With the live tap bound and no screen showing: a GPU drain so the camera keeps feeding the tap. */
    private val sinkProvider = Preview.SurfaceProvider { req ->
        val r = ImageReader.newInstance(req.resolution.width, req.resolution.height, ImageFormat.PRIVATE, 2, HardwareBuffer.USAGE_GPU_COLOR_OUTPUT)
        r.setOnImageAvailableListener({ runCatching { it.acquireLatestImage()?.close() } }, main)
        req.provideSurface(r.surface, exec) { r.close() }
    }
    private var surface: Preview.SurfaceProvider? = null
    private var screenOwner: LifecycleOwner? = null
    private val screenObserver = LifecycleEventObserver { src, e ->
        if (e == Lifecycle.Event.ON_DESTROY && src === screenOwner) unbindPreview()
    }

    private var capture: VideoCapture<CxRecorder>? = null
    private var recording: Recording? = null
    private var cfg: VideoConfig? = null
    private var nextFile: ((Int) -> File)? = null
    private var part = 0
    private var stopping = false
    private var sawFrame = false
    private var switchTo1080 = false
    private var heatStop: String? = null

    val recordingVideo get() = recording != null

    private fun withProvider(block: (ProcessCameraProvider) -> Unit) {
        provider?.let { return block(it) }
        val f = ProcessCameraProvider.getInstance(context)
        f.addListener({
            runCatching { f.get() }.onSuccess { provider = it; block(it) }
                .onFailure { Log.e(TAG, "camera provider", it); listener.onVideoStopped("Camera unavailable: ${it.message}") }
        }, exec)
    }

    fun bindPreview(screen: LifecycleOwner, sp: Preview.SurfaceProvider) { main.post {
        screenOwner?.lifecycle?.removeObserver(screenObserver)
        screenOwner = screen
        screen.lifecycle.addObserver(screenObserver)
        surface = sp
        preview.surfaceProvider = sp
        live?.renderPreview = true
        if (capture == null && live == null) withProvider { p ->
            if (capture != null || live != null || surface == null) return@withProvider
            runCatching {
                p.unbindAll()
                p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview)
                owner.resume()
            }.onFailure { Log.w(TAG, "preview bind", it) }
        }
    } }

    fun unbindPreview() { main.post {
        screenOwner?.lifecycle?.removeObserver(screenObserver)
        screenOwner = null
        surface = null
        if (live != null) {
            live?.renderPreview = false
            preview.surfaceProvider = sinkProvider
            return@post
        }
        preview.surfaceProvider = null
        if (capture == null) {
            provider?.unbindAll()
            owner.pause()
        }
    } }

    /** Binds preview + video (+ the live tap when given) and starts writing part 1 from [fileFor]. */
    fun start(config: VideoConfig, fileFor: (Int) -> File, liveTap: LiveGlProcessor? = null) { main.post {
        cfg = config; nextFile = fileFor; part = 0; stopping = false; switchTo1080 = false; heatStop = null
        setLive(liveTap, null)
        withProvider { p ->
            runCatching {
                bindVideo(p, config)
                startPart()
            }.onFailure {
                Log.e(TAG, "video start", it)
                capture = null
                listener.onVideoStopped("Video couldn't start: ${it.message ?: it.javaClass.simpleName}")
            }
        }
    } }

    private fun bindVideo(p: ProcessCameraProvider, config: VideoConfig) {
        val info = CameraSelector.DEFAULT_BACK_CAMERA.filter(p.availableCameraInfos).firstOrNull()
            ?: error("This phone has no back camera")
        val q = if (config.resolution == VideoResolution.P2160) Quality.UHD else Quality.FHD
        val rec = CxRecorder.Builder()
            .setQualitySelector(QualitySelector.from(q, FallbackStrategy.lowerQualityOrHigherThan(q)))
            .build()
        val b = VideoCapture.Builder(rec)
        val fps = info.supportedFrameRateRanges.firstOrNull { it.lower == config.fps && it.upper == config.fps }
            ?: info.supportedFrameRateRanges.filter { it.upper == config.fps }.maxByOrNull { it.lower }
        if (fps != null) b.setTargetFrameRate(Range(fps.lower, fps.upper))
        if (config.stabilization && CxRecorder.getVideoCapabilities(info).isStabilizationSupported) {
            b.setVideoStabilizationEnabled(true)
        }
        // The camera runs in the service, which has no display: without this CameraX assumes the
        // phone's natural (portrait) rotation and tags every file as portrait, so players show the
        // landscape video sideways. The app records in landscape only.
        b.setTargetRotation(landscapeRotation())
        val vc = b.build()
        bind(p, vc)
        capture = vc
    }

    /** Binds the preview, [vc] when recording, and the live tap as a Preview effect when set. Then the right surface. */
    private fun bind(p: ProcessCameraProvider, vc: VideoCapture<CxRecorder>?) {
        p.unbindAll()
        val lv = live
        if (lv == null) {
            if (vc != null) p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, vc)
            else p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview)
        } else {
            val effect = object : CameraEffect(PREVIEW, lv.executor, lv, { t -> Log.e(TAG, "live effect", t) }) {}
            val group = UseCaseGroup.Builder().addUseCase(preview).apply { if (vc != null) addUseCase(vc) }.addEffect(effect).build()
            val cam = p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, group)
            lv.rotationDegrees = cam.cameraInfo.getSensorRotationDegrees(landscapeRotation())
            lv.renderPreview = surface != null
        }
        owner.resume()
        preview.surfaceProvider = surface ?: if (lv != null) sinkProvider else null
    }

    /** Sets the live tap and the matching Preview (rebuilt: the live one is 1080p, and at [fps] when it alone runs the camera). */
    private fun setLive(tap: LiveGlProcessor?, fps: Range<Int>?) {
        if (tap === live && fps == null) return
        preview.surfaceProvider = null
        live = tap
        preview = buildPreview(tap != null, fps)
    }

    private fun fpsRange(p: ProcessCameraProvider, want: Int): Range<Int>? {
        val info = CameraSelector.DEFAULT_BACK_CAMERA.filter(p.availableCameraInfos).firstOrNull() ?: return null
        return info.supportedFrameRateRanges.firstOrNull { it.lower == want && it.upper == want }
            ?: info.supportedFrameRateRanges.filter { it.upper == want }.maxByOrNull { it.lower }
    }

    /** Local video off, live video on: the camera runs for the live tap alone, at [fps]. */
    fun startLiveOnly(tap: LiveGlProcessor, fps: Int) { main.post {
        withProvider { p ->
            runCatching {
                setLive(tap, fpsRange(p, fps))
                bind(p, null)
            }.onFailure {
                Log.e(TAG, "live camera", it)
                listener.onVideoStopped("Live video couldn't start: ${it.message ?: it.javaClass.simpleName}")
            }
        }
    } }

    /** The live tap is done (stream stopped, heat, encoder failure): rebind without it. */
    fun dropLive() { main.post {
        if (live == null) return@post
        setLive(null, null)
        val p = provider ?: return@post
        runCatching {
            when {
                capture != null -> bind(p, capture)
                surface != null -> bind(p, null)
                else -> { p.unbindAll(); owner.pause() }
            }
        }.onFailure { Log.w(TAG, "drop live", it) }
    } }

    /**
     * Heat (SEVERE during 4K): close the current part and continue in 1080p in the next part,
     * the same way the 4 GB split continues in a new file. [onFirstFrame] reports the new part.
     */
    fun switchTo1080p() { main.post {
        val r = recording ?: return@post
        if (stopping || cfg?.resolution != VideoResolution.P2160) return@post
        switchTo1080 = true
        r.stop()
    } }

    /** Heat (CRITICAL): stop the video for good; [Listener.onVideoStopped] gets [reason]. Logging goes on. */
    fun stopVideo(reason: String) { main.post {
        if (stopping) return@post
        val r = recording
        heatStop = reason
        if (r != null) r.stop() else if (capture != null) { release(); listener.onVideoStopped(reason) }
    } }

    /** The display's rotation now, or landscape (ROTATION_90) if the display reads as portrait. */
    private fun landscapeRotation(): Int {
        val r = context.getSystemService(DisplayManager::class.java)?.getDisplay(Display.DEFAULT_DISPLAY)?.rotation
        return if (r == Surface.ROTATION_90 || r == Surface.ROTATION_270) r else Surface.ROTATION_90
    }

    @SuppressLint("MissingPermission")
    private fun startPart() {
        val vc = capture ?: return
        val c = cfg ?: return
        part++
        sawFrame = false
        vc.targetRotation = landscapeRotation()   // the phone may have been turned the other way round
        val file = nextFile!!(part)
        val opts = FileOutputOptions.Builder(file).setFileSizeLimit(SPLIT_BYTES).build()
        var pending = vc.output.prepareRecording(context, opts)
        if (c.audio && ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            pending = pending.withAudioEnabled()
        }
        val thisPart = part
        recording = pending.start(exec) { e -> onEvent(thisPart, file, e) }
    }

    private fun onEvent(p: Int, file: File, e: VideoRecordEvent) {
        when (e) {
            is VideoRecordEvent.Status -> if (!sawFrame && e.recordingStats.recordedDurationNanos > 0) {
                sawFrame = true
                val first = SystemClock.elapsedRealtimeNanos() - e.recordingStats.recordedDurationNanos
                listener.onFirstFrame(p, file, first)
            }
            is VideoRecordEvent.Finalize -> {
                recording = null
                val err = e.error
                when {
                    stopping -> finish()
                    err == VideoRecordEvent.Finalize.ERROR_FILE_SIZE_LIMIT_REACHED -> startPart()
                    heatStop != null -> {
                        listener.onVideoStopped(heatStop!!)
                        release()
                    }
                    switchTo1080 -> {
                        switchTo1080 = false
                        val c = cfg!!.copy(resolution = VideoResolution.P1080)
                        cfg = c
                        val p = provider
                        runCatching { bindVideo(p!!, c); startPart() }.onFailure {
                            Log.e(TAG, "1080p switch", it)
                            listener.onVideoStopped("Video couldn't switch to 1080p: ${it.message ?: it.javaClass.simpleName}")
                            release()
                        }
                    }
                    else -> {
                        listener.onVideoStopped(reason(err, e.cause))
                        release()
                    }
                }
            }
            else -> {}
        }
    }

    fun stop() { main.post {
        stopping = true
        if (live != null) setLive(null, null)
        val r = recording
        if (r == null) finish() else r.stop()
        // Finalize normally lands within a second; don't hang the stop if the encoder is stuck.
        main.postDelayed({ if (stopping && capture != null) finish() }, 6000)
    } }

    private fun finish() {
        if (capture == null && !stopping) return
        release()
        stopping = false
        listener.onFinalized()
    }

    private fun release() {
        capture = null
        recording = null
        val p = provider ?: return
        p.unbindAll()
        // local video ended mid-drive (heat, error): the live tap keeps the camera
        if (surface != null || live != null) {
            runCatching { bind(p, null) }
        } else owner.pause()
    }

    private fun reason(err: Int, cause: Throwable?) = when (err) {
        VideoRecordEvent.Finalize.ERROR_SOURCE_INACTIVE -> "camera taken by another app"
        VideoRecordEvent.Finalize.ERROR_INSUFFICIENT_STORAGE -> "storage full"
        VideoRecordEvent.Finalize.ERROR_ENCODING_FAILED -> "encoder failed"
        VideoRecordEvent.Finalize.ERROR_NO_VALID_DATA -> "no video data"
        else -> cause?.message ?: "error $err"
    }

    /** A LifecycleOwner the recorder controls, independent of any Activity. Main thread only. */
    private class RecorderLifecycle : LifecycleOwner {
        private val reg = LifecycleRegistry(this).apply { currentState = Lifecycle.State.CREATED }
        override val lifecycle: Lifecycle get() = reg
        fun resume() { reg.currentState = Lifecycle.State.RESUMED }
        fun pause() { reg.currentState = Lifecycle.State.CREATED }
    }

    companion object {
        private const val TAG = "LapboardVideo"
        /** Split before FAT32's 4 GiB limit (USB export, SD cards). */
        const val SPLIT_BYTES = 4_000_000_000L
    }
}
