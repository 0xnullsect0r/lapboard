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
    /** The track's best previous lap (map line, prediction / delta, sector colours); null = new track. */
    val reference: TrackReference? = null,
    /** The track's planned route (docs/spec/navigation.md); null = none (nav uses the best-lap line or the trail). */
    val route: dev.nullsect0r.lapboard.core.Route? = null,
    /** Settings → Demo drive ([DemoDrive]): simulated fixes, nothing kept, uploaded or streamed. */
    val demo: Boolean = false,
    /** With [demo]: drive this line instead of the demo circuit (Android Auto's test drive of a planned route). */
    val demoRoute: dev.nullsect0r.lapboard.core.Route? = null,
)

/** One point of a track line; [sector] is 1-based. */
data class LinePoint(val lat: Double, val lon: Double, val sector: Int)

/**
 * The best previous lap on a track, for the recording screen (docs/spec/recording-screen.md):
 * from a local session when the phone has one, else the server's `GET /api/device/tracks/:id/line`.
 */
data class TrackReference(
    /** The lap's driven line, split by sector. */
    val line: List<LinePoint>,
    /** Distance→time profile (with split distances when known) for prediction and deltas. */
    val lap: dev.nullsect0r.lapboard.core.ReferenceLapData?,
    /** Earlier complete sector times by sector, for purple / green / yellow. */
    val sectorHistory: Map<Int, List<Double>>,
    /** "phone" or "server". */
    val source: String,
    val lapTimeS: Double?,
)

/** A driven point while recording, with the lap and sector it was in (0 = out lap / not timed). */
data class DrivenPoint(val lat: Double, val lon: Double, val lap: Int, val sector: Int)

/** The driven line of the running session; the recorder appends, screens read [snapshot]. */
class DrivenLine {
    private val pts = ArrayList<DrivenPoint>()
    @Synchronized fun add(p: DrivenPoint) { pts += p; if (pts.size > 20_000) pts.subList(0, 2_000).clear() }
    @Synchronized fun snapshot(): List<DrivenPoint> = pts.toList()
    @Synchronized fun last(): DrivenPoint? = pts.lastOrNull()
}

/**
 * A completed sector with its colour against history (website rule: purple beats every earlier
 * time, green within 3 % of the median, yellow slower, muted with nothing to compare or a missed
 * split) and its delta against the timer's reference for that sector.
 */
data class SectorMark(val lap: Int, val sector: Int, val timeS: Double, val tone: dev.nullsect0r.lapboard.data.Tone,
                      val complete: Boolean, val deltaS: Double?, val atNanos: Long)

/** Sector colours of the current lap and the one before (for the 1 s fade on a new lap). */
data class SectorBoard(
    val lap: Int = 0,
    val done: Map<Int, SectorMark> = emptyMap(),
    val previous: Map<Int, SectorMark> = emptyMap(),
    val lapStartedAtNanos: Long = 0L,
    val last: SectorMark? = null,
)

/** Fused attitude (all modes): roll + = right side down, pitch + = nose up, degrees. */
data class AttitudeLive(val levelCaptured: Boolean, val rollDeg: Double?, val pitchDeg: Double?)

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
    // Additive (Phase 3 modes): live drag and trail state; null in the other modes.
    val drag: DragLive? = null,
    val trail: TrailLive? = null,
    // Additive (recording screen v2): attitude, smoothed G (lateral, longitudinal), session
    // distance, sector colours, and the driven line (drivenCount changes when it grows).
    val attitude: AttitudeLive? = null,
    val gForce: Pair<Float, Float>? = null,
    val distanceM: Double = 0.0,
    val sectors: SectorBoard = SectorBoard(),
    val driven: DrivenLine? = null,
    val drivenCount: Int = 0,
    // Additive (live telemetry): on for this recording (Settings → Live telemetry and paired), and
    // elapsedRealtimeNanos of the last batch the website accepted (0 = none yet).
    val liveOn: Boolean = false,
    val liveOkAtNanos: Long = 0L,
    // Additive (live video, docs/spec/live.md): the stream step being sent ("720p30", "audio" for
    // mic only, null for none) and elapsedRealtimeNanos of the last media post the website took.
    val liveMedia: String? = null,
    val liveMediaOkAtNanos: Long = 0L,
    // Additive (navigation): where the car is on the planned route (null without a route or a fix yet).
    val route: dev.nullsect0r.lapboard.core.RouteProgress? = null,
)

/** Drag mode: the timer's state, finished runs, and recent events (elapsedRealtimeNanos of arrival, newest last, max 20). */
data class DragLive(
    val state: dev.nullsect0r.lapboard.core.DragLiveState,
    val runs: List<dev.nullsect0r.lapboard.core.DragRun>,
    val events: List<Pair<Long, dev.nullsect0r.lapboard.core.DragEvent>> = emptyList(),
)

/** Trail mode: attitude, speed, altitude and the running summary. */
data class TrailLive(val state: dev.nullsect0r.lapboard.core.TrailState)

/** The CSV / upload name of a mode (`# Lapboard Mode:` and the upload body's `mode`). */
val RecordMode.wire: String get() = name.lowercase(java.util.Locale.ROOT)

/**
 * The definition a session is timed against in [mode]. Point to point with a circuit track
 * times runs from a standstill to the finish (no start point: a run starts on movement,
 * docs/spec/modes.md); circuit keeps the track's own definition; the other modes aren't lap-timed.
 */
fun timingDefinition(mode: RecordMode, def: dev.nullsect0r.lapboard.core.TrackDefinition?): dev.nullsect0r.lapboard.core.TrackDefinition? = when (mode) {
    RecordMode.SEGMENT -> def?.let {
        if (it.mode == dev.nullsect0r.lapboard.core.TrackMode.CIRCUIT) it.copy(mode = dev.nullsect0r.lapboard.core.TrackMode.SEGMENT, start = null) else it
    }
    RecordMode.CIRCUIT -> def
    else -> null
}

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
    // Additive (Phase 3 modes): drag runs (t0S in CSV seconds) and the trail summary.
    val dragRuns: List<dev.nullsect0r.lapboard.core.DragRun>? = null,
    val trail: dev.nullsect0r.lapboard.core.TrailSummary? = null,
    // Additive (all modes): max lean / pitch from the fused attitude.
    val attitude: dev.nullsect0r.lapboard.core.AttitudeSummary? = null,
)

/** Implemented by the recorder side. */
object Recorder {
    @Volatile private var impl: RecorderController? = null
    private val _current = kotlinx.coroutines.flow.MutableStateFlow<RecorderController?>(null)
    /**
     * The recorder once something (the phone's screens, the recording service) has created it; never creates
     * it. For readers that must not touch recording at all, such as the Android Auto screens.
     */
    val current: kotlinx.coroutines.flow.StateFlow<RecorderController?> = _current
    fun controller(context: Context): RecorderController =
        impl ?: synchronized(this) { impl ?: RecorderFactory.create(context.applicationContext).also { impl = it; _current.value = it } }
}

/** The recorder builder replaces this stub with the real factory in RecorderImpl.kt. */
internal object RecorderFactory {
    fun create(context: Context): RecorderController = createRecorder(context)
}
