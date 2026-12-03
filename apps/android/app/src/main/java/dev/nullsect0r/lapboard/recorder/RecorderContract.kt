package dev.nullsect0r.lapboard.recorder

// Contract between the recorder (service, sensors, camera, files) and the app screens.
// Owned jointly: change only with both sides in mind (docs/spec/android.md).

import android.content.Context
import androidx.lifecycle.LifecycleOwner
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.LiveState
import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.core.Track
import kotlinx.coroutines.flow.StateFlow

enum class RecordMode { CIRCUIT, SEGMENT, DRAG, TRAIL, RAW }

enum class VideoResolution { P1080, P2160 }

data class VideoConfig(
    val enabled: Boolean = true,
    val resolution: VideoResolution = VideoResolution.P1080,
    val fps: Int = 30,
    val stabilization: Boolean = true,
    val audio: Boolean = true,
)

data class RecordingConfig(
    val mode: RecordMode,
    /** Track with its definition (null definition = log only, or tap-at-line when tapAtLine). */
    val track: Track?,
    val video: VideoConfig,
    /** Circuit with no definition: show "MARK START/FINISH" and create the finish point on tap. */
    val tapAtLine: Boolean = false,
    /** Best lap from the server for this track, for the delta bar before the session has its own. */
    val referenceLapS: Double? = null,
)

data class GpsStatus(val hasFix: Boolean, val accuracyM: Double?, val rateHz: Double?, val lastFix: Fix?)

enum class RecordingPhase { IDLE, STARTING, RECORDING, STOPPING, STOPPED, FAILED }

data class RecordingState(
    val phase: RecordingPhase = RecordingPhase.IDLE,
    val config: RecordingConfig? = null,
    val elapsedS: Double = 0.0,
    val live: LiveState = LiveState.IDLE,
    val gps: GpsStatus = GpsStatus(false, null, null, null),
    /** Most recent timing events, newest last (max 20), for sector toasts and lap banners. */
    val recentEvents: List<Pair<Long, TimingEvent>> = emptyList(),
    val videoActive: Boolean = false,
    val sessionId: String? = null,
    val warnings: List<String> = emptyList(),
    val error: String? = null,
    // Additive (recorder): free bytes where the session is written, PowerManager thermal status
    // (THERMAL_STATUS_*; >= SEVERE = warn), and the finish point set by MARK START/FINISH in
    // tap-at-line mode, for the app to save to the track (config.track.definition is updated too).
    val storageFreeBytes: Long? = null,
    val thermalStatus: Int = 0,
    val markedFinish: dev.nullsect0r.lapboard.core.TimingPoint? = null,
)

interface RecorderController {
    /** Live state while recording; GPS status is also updated while idle once [watchGps] is on. */
    val state: StateFlow<RecordingState>
    fun watchGps(enabled: Boolean)
    fun start(config: RecordingConfig)
    fun stop()
    fun markStartFinish()
    /** Show the camera in a PreviewView owned by the screen (setup thumbnail or recording view). */
    fun bindPreview(owner: LifecycleOwner, surfaceProvider: androidx.camera.core.Preview.SurfaceProvider)
    fun unbindPreview()
}

/** Written by the recorder as sessions/<id>/session.json; read by the app's session list. */
data class SessionMeta(
    val id: String,                 // "Log-YYYYMMDD-HHMMSS" — the folder holds <base>.csv / <base>.mp4
    val base: String,               // full TrackAddict-style base name
    val startedAtUtcMillis: Long,
    val durationS: Double,
    val mode: RecordMode,
    val trackId: Long?,
    val trackName: String?,
    val laps: Int,
    val bestLapS: Double?,
    val hasVideo: Boolean,
    val interrupted: Boolean,
    val warnings: List<String>,
    val appVersion: String,
)

/** Implemented by the recorder side. */
object Recorder {
    @Volatile private var impl: RecorderController? = null
    fun controller(context: Context): RecorderController =
        impl ?: synchronized(this) { impl ?: RecorderFactory.create(context.applicationContext).also { impl = it } }
}

/** The recorder builder replaces this stub with the real factory in RecorderImpl.kt. */
internal object RecorderFactory {
    fun create(context: Context): RecorderController = createRecorder(context)
}
