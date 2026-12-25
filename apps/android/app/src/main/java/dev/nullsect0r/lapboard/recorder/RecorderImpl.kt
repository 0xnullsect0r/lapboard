package dev.nullsect0r.lapboard.recorder

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import dev.nullsect0r.lapboard.BuildConfig
import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.CsvHeader
import dev.nullsect0r.lapboard.core.CsvRow
import dev.nullsect0r.lapboard.core.CsvWriter
import dev.nullsect0r.lapboard.core.DragEvent
import dev.nullsect0r.lapboard.core.DragTimer
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.Imu
import dev.nullsect0r.lapboard.core.TrailTracker
import dev.nullsect0r.lapboard.core.LiveState
import dev.nullsect0r.lapboard.core.Timer
import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStreamWriter

internal fun createRecorder(context: Context): RecorderController = RecorderEngine(context.applicationContext)

/** The running recorder, for the service and the volume-key hook (null until first use). */
internal object RecorderHolder {
    @Volatile var engine: RecorderEngine? = null
}

/**
 * The recorder. GPS, sensors, timing and the CSV all run on one data thread; CameraX runs on the
 * main thread and reports back. Time base: CSV time 0 is the first video frame (or the moment
 * recording started when video is off); every row's time is elapsedRealtimeNanos − t0.
 *
 * Rows: one every 50 ms (20 Hz) plus one at each fix's own measurement time (GPS_Update = 1).
 * Fixes arrive late (the chip reports them 0.1–0.7 s after it measured them), so rows wait in a
 * 1.5 s buffer and are written in time order; that keeps GPS rows at their true time instead of
 * their arrival time.
 */
internal class RecorderEngine(private val app: Context) : RecorderController, VideoCamera.Listener {
    private val _state = MutableStateFlow(RecordingState())
    override val state: StateFlow<RecordingState> = _state.asStateFlow()

    private val thread = HandlerThread("lapboard-recorder").apply { start() }
    private val h = Handler(thread.looper)
    private val camera = VideoCamera(app, this)
    private val sensors = SensorHub(app)
    private val power = app.getSystemService(PowerManager::class.java)

    // Data thread only below.
    private var source: LocationSource? = null
    private var watching = false
    private var lastFixNanos = 0L
    private var rateHz: Double? = null
    private var s: Session? = null

    @Volatile var service: RecordingService? = null

    init {
        RecorderHolder.engine = this
        h.post { runCatching { SessionStore.recoverInterrupted(app) }.onFailure { Log.w(TAG, "recover", it) } }
    }

    private class Session(
        val config: RecordingConfig,
        val id: String,
        val dir: File,
        var base: String,
        val startUtcMillis: Long,
        val startNanos: Long,
        val header: CsvHeader,
        val writer: CsvWriter,
    ) {
        var t0: Long? = null
        var timer: Timer? = null
        var definition: TrackDefinition? = timingDefinition(config.mode, config.track?.definition)
        var markedFinish: TimingPoint? = null
        val recentFixes = ArrayDeque<Fix>()
        /** Every fix of the session (capped), so a tap-at-line segment can replay from its start. */
        val allFixes = ArrayList<Fix>()
        var drag: DragTimer? = null
        var trail: TrailTracker? = null
        val dragEvents = ArrayList<Pair<Long, DragEvent>>()
        val pending = ArrayList<PendingRow>()
        var lastWrittenT = -1.0
        var lastWrittenFix: Fix? = null
        var rowLap = 0; var rowSector = 0; var rowPred: Double? = null; var rowPredVsBest: Double? = null
        var rows = 0L
        var laps = 0
        var best: Double? = null
        var live: LiveState = LiveState.IDLE
        val events = ArrayList<Pair<Long, TimingEvent>>()
        val warnings = ArrayList<String>()
        val videoFiles = ArrayList<Pair<String, Double>>() // file name, CSV time of its first frame
        var videoOn = false
        var nextTick = 0L
        var lastSecond = 0L
        var lastMeta = 0L
        var stopping = false
        // Phase 5: alerts, auto stop, heat (see Alerts.kt, AutoStartStop.kt, Heat.kt)
        var alerts: Alerts? = null
        var autoStop: AutoStopRule? = null
        var video4k = config.video.resolution == VideoResolution.P2160
        var heatStopped = false
        // Recording screen v2: the track's best previous lap (when it fits this mode's timing),
        // sector colours, the driven line and the distance so far.
        val reference: TrackReference? = config.reference?.takeIf { timingDefinition(config.mode, config.track?.definition) == config.track?.definition }
        var board = SectorBoard()
        val sectorTimes = HashMap<Int, MutableList<Double>>()
        val driven = DrivenLine()
        var drivenCount = 0
        var distanceM = 0.0
        var distFix: Fix? = null
        /** Live telemetry to the website (null when off or not paired). */
        var sender: LiveSender? = null
        /** Live camera / mic to the website (null when Livestream, Live video and Live mic leave nothing to stream). */
        var streamer: dev.nullsect0r.lapboard.recorder.live.LiveStreamer? = null
        /** Follows the car along the planned route (null without one). Circuit routes wrap at the finish. */
        val follower: dev.nullsect0r.lapboard.core.RouteFollower? = config.route?.let { r ->
            dev.nullsect0r.lapboard.core.RouteFollower(r, loop = config.track?.definition?.mode == TrackMode.CIRCUIT && config.mode != RecordMode.SEGMENT || r.closed)
        }
        var routeProgress: dev.nullsect0r.lapboard.core.RouteProgress? = null
    }

    private class PendingRow(val tNanos: Long, val fix: Fix?, val accel: Triple<Float, Float, Float>?, val brake: Boolean,
                             val psi: Float?, val altFt: Float?, val lap: Int, val sector: Int, val pred: Double?, val predVsBest: Double?,
                             val roll: Double?, val pitch: Double?)

    // ---------------------------------------------------------------- controller API

    override fun watchGps(enabled: Boolean) { h.post { watching = enabled; updateSource() } }

    override fun start(config: RecordingConfig) {
        val cur = _state.value.phase
        if (cur == RecordingPhase.STARTING || cur == RecordingPhase.RECORDING || cur == RecordingPhase.STOPPING) return
        _state.update {
            RecordingState(phase = RecordingPhase.STARTING, config = config, gps = it.gps, storageFreeBytes = it.storageFreeBytes)
        }
        h.post { openSession(config) }
    }

    override fun stop() {
        val cur = _state.value.phase
        if (cur != RecordingPhase.STARTING && cur != RecordingPhase.RECORDING) return
        _state.update { it.copy(phase = RecordingPhase.STOPPING) }
        h.post {
            val ss = s ?: return@post
            if (ss.stopping) return@post
            ss.stopping = true
            if (ss.videoOn) camera.stop() else finishSession()
        }
    }

    override fun markStartFinish() { h.post { doMarkStartFinish() } }

    override fun bindPreview(owner: LifecycleOwner, surfaceProvider: androidx.camera.core.Preview.SurfaceProvider) {
        camera.bindPreview(owner, surfaceProvider)
    }

    override fun unbindPreview() { camera.unbindPreview() }

    /** Volume-key toggle: stops a running recording, or starts one with [config] (if given). */
    fun toggle(config: () -> RecordingConfig?): Boolean {
        return when (_state.value.phase) {
            RecordingPhase.RECORDING, RecordingPhase.STARTING -> { stop(); true }
            RecordingPhase.STOPPING -> true
            else -> config()?.let { start(it); true } ?: false
        }
    }

    // ---------------------------------------------------------------- session lifecycle (data thread)

    private fun openSession(config: RecordingConfig) {
        try {
            val startUtc = System.currentTimeMillis()
            val startNanos = SystemClock.elapsedRealtimeNanos()
            val id = SessionStore.sessionId(startUtc)
            // A demo drive writes to the cache and is deleted when it stops (never a session).
            val dir = (if (config.demo) File(app.cacheDir, "demo/$id") else SessionStore.dir(app, id)).apply { mkdirs() }
            val trackName = config.track?.name
            val base = SessionStore.baseName(startUtc, trackName, null)
            val header = CsvHeader(BuildConfig.VERSION_NAME, Build.VERSION.RELEASE, deviceName(),
                timingDefinition(config.mode, config.track?.definition), mode = config.mode.wire)
            val out = OutputStreamWriter(FileOutputStream(File(dir, "$base.csv")), Charsets.UTF_8).buffered(64 * 1024)
            val ss = Session(config, id, dir, base, startUtc, startNanos, header, openCsvWriter(out, header))
            s = ss
            ss.definition?.let { d ->
                ss.timer = runCatching { Core.liveTimer(d, ss.reference?.lap) }.getOrElse {
                    ss.warnings += "Live lap timing isn't available in this build"; null
                }
            }
            when (config.mode) {
                RecordMode.DRAG -> ss.drag = Core.dragTimer(startNanos)
                RecordMode.TRAIL -> ss.trail = Core.trailTracker()
                else -> Unit
            }
            sensors.onSample = if (ss.drag != null || ss.trail != null) { t, ax, ay, az, lx, ly, lz -> onSample(t, ax, ay, az, lx, ly, lz) } else null
            writeMeta(ss, recording = true)
            openPhase5(ss)
            // liveId = the id this session uploads as (the server keeps "Log-YYYYMMDD-HHMMSS" of the base name)
            if (config.demo) ss.warnings += DemoDrive.NOTE
            if (!config.demo) ss.sender = runCatching {
                LiveSender.create(app, LiveMeta(id, startUtc, config.mode.wire, config.track?.id, trackName)) { t ->
                    _state.update { st -> if (st.sessionId == id) st.copy(liveOkAtNanos = t) else st }
                }
            }.onFailure { Log.w(TAG, "live", it) }.getOrNull()

            // Live camera / mic (docs/spec/live.md): only with Livestream on and the permissions given.
            val prefs = dev.nullsect0r.lapboard.Prefs(app)
            val liveVideo = ss.sender != null && prefs.liveVideo && granted(android.Manifest.permission.CAMERA)
            val liveMic = ss.sender != null && prefs.liveMic && granted(android.Manifest.permission.RECORD_AUDIO)
            val liveChoice = prefs.liveQuality
            val liveFps = dev.nullsect0r.lapboard.core.live.LiveChoice.cameraFps(liveChoice, config.video.enabled, config.video.fps)
            if (liveVideo || liveMic) ss.streamer = runCatching {
                val api = dev.nullsect0r.lapboard.Api(prefs.server, prefs.token)
                dev.nullsect0r.lapboard.recorder.live.LiveStreamer(
                    post = { q, body -> api.liveMedia(id, q, body) },
                    choice = liveChoice, cameraFps = liveFps, wantVideo = liveVideo, wantMic = liveMic,
                ).also { it.onVideoGone = { camera.dropLive() } }
            }.onFailure { Log.w(TAG, "live media", it) }.getOrNull()

            // Foreground service first: it must be running before camera/location in the background.
            // Not for a demo drive: no GPS, camera or mic, and it only runs while the screen is in front.
            if (!config.demo) {
                val types = RecordingService.Types(video = config.video.enabled || ss.streamer?.processor != null,
                    audio = (config.video.enabled && config.video.audio) || (ss.streamer != null && liveMic))
                ContextCompat.startForegroundService(app, RecordingService.startIntent(app, types))
            } else {
                source?.stop(); source = null // the readiness GPS gives way to the simulated car
            }

            updateSource()
            if (s == null) return // GPS failed to start
            sensors.start(h)
            ss.streamer?.let { st -> runCatching { st.start() }.onFailure { Log.w(TAG, "live media start", it); ss.streamer = null } }
            val tap = ss.streamer?.processor
            if (config.video.enabled) {
                ss.videoOn = true
                camera.start(config.video, { part -> File(dir, videoName(ss.base, part)) }, tap)
                // No first frame in 12 s: log without video rather than lose the drive.
                h.postDelayed({ if (s === ss && ss.t0 == null) { ss.t0 = ss.startNanos; ss.warnings += "Video didn't start; logging data only" } }, 12_000)
            } else {
                ss.t0 = startNanos
                if (tap != null) camera.startLiveOnly(tap, liveFps)
            }
            _state.update {
                it.copy(phase = RecordingPhase.RECORDING, sessionId = id, videoActive = false, warnings = ss.warnings.toList(), error = null,
                    liveOn = ss.sender != null)
            }
            ss.nextTick = SystemClock.uptimeMillis() + TICK_MS
            h.postAtTime(tick, ss.nextTick)
        } catch (e: Throwable) {
            Log.e(TAG, "start failed", e)
            fail(e.message ?: e.javaClass.simpleName)
        }
    }

    private fun fail(msg: String) {
        val ss = s
        s = null
        h.removeCallbacks(tick)
        sensors.stop()
        sensors.onSample = null
        ss?.alerts?.shutdown()
        if (ss != null) endLive(ss)
        if (ss?.config?.demo == true) { source?.stop(); source = null }
        if (ss != null) {
            runCatching { ss.writer.close() }
            if (ss.videoOn) camera.stop()
            if (ss.config.demo || (ss.rows == 0L && ss.videoFiles.isEmpty())) runCatching { ss.dir.deleteRecursively() }
            else runCatching { writeMeta(ss, recording = false) }
        }
        updateSource()
        _state.update { it.copy(phase = RecordingPhase.FAILED, error = msg) }
        service?.finish()
    }

    /** Called by RecordingService when it couldn't go foreground. */
    fun onServiceFailed(msg: String) { h.post { if (s != null) fail(msg) } }

    private fun finishSession() {
        val ss = s ?: return
        h.removeCallbacks(tick)
        sensors.stop()
        sensors.onSample = null
        ss.alerts?.shutdown()
        endLive(ss)
        drain(Long.MAX_VALUE, ss)
        if (sensors.attitude().summary.levelWhileMoving) ss.warnings += LEVEL_WHILE_MOVING
        runCatching { ss.writer.flush(); ss.writer.close() }
        val end = SystemClock.elapsedRealtimeNanos()
        s = null
        if (ss.config.demo) {
            // Nothing kept: drop the files, put the real GPS back (if the Record tab is watching).
            source?.stop(); source = null
            updateSource()
            runCatching { ss.dir.deleteRecursively() }
            val dur = ss.t0?.let { (end - it) / 1e9 } ?: 0.0
            _state.update { it.copy(phase = RecordingPhase.STOPPED, sessionId = ss.id, videoActive = false, warnings = ss.warnings.toList(), elapsedS = dur) }
            service?.finish()
            return
        }
        updateSource()

        // Final name carries the best lap: "Log-20261202-191636 Willamina Loop - 13.28.937".
        val trackName = ss.config.track?.name
        val newBase = SessionStore.baseName(ss.startUtcMillis, trackName, ss.best)
        if (ss.markedFinish != null) rewriteHeader(ss)
        if (newBase != ss.base) {
            val renamed = File(ss.dir, "${ss.base}.csv").renameTo(File(ss.dir, "$newBase.csv"))
            if (renamed) {
                val parts = ss.videoFiles.mapIndexed { i, (name, t) ->
                    val to = videoName(newBase, i + 1)
                    if (File(ss.dir, name).renameTo(File(ss.dir, to))) to to t else name to t
                }
                ss.videoFiles.clear(); ss.videoFiles.addAll(parts)
                ss.base = newBase
            }
        }
        val dur = ss.t0?.let { (end - it) / 1e9 } ?: 0.0
        runCatching { writeMeta(ss, recording = false, durationS = dur) }.onFailure { Log.e(TAG, "meta", it) }
        _state.update {
            it.copy(phase = RecordingPhase.STOPPED, sessionId = ss.id, videoActive = false, warnings = ss.warnings.toList(), elapsedS = dur)
        }
        service?.finish()
    }

    /** Tap-at-line sessions: put the finish point into the CSV header so the server times laps too. */
    private fun rewriteHeader(ss: Session) {
        val csv = File(ss.dir, "${ss.base}.csv")
        val tmp = File(ss.dir, "${ss.base}.csv.tmp")
        runCatching {
            val head = csvHeaderText(ss.header.copy(definition = ss.definition))
            tmp.bufferedWriter().use { w ->
                w.write(head)
                csv.bufferedReader().useLines { lines ->
                    lines.dropWhile { it.startsWith("#") || it.startsWith("\"") }.forEach { w.write(it); w.write("\n") }
                }
            }
            if (!tmp.renameTo(csv)) tmp.delete()
        }.onFailure { tmp.delete(); Log.w(TAG, "header rewrite", it) }
    }

    private fun writeMeta(ss: Session, recording: Boolean, durationS: Double? = null) {
        val dur = durationS ?: ss.t0?.let { (SystemClock.elapsedRealtimeNanos() - it) / 1e9 } ?: 0.0
        val hasVideo = ss.videoFiles.any { File(ss.dir, it.first).length() > 0 }
        // drag runs are timed from the recording start; the CSV counts from t0 (first video frame)
        val shift = (ss.startNanos - (ss.t0 ?: ss.startNanos)) / 1e9
        val runs = ss.drag?.runs?.map { it.copy(t0S = it.t0S + shift) }
        val meta = SessionMeta(
            id = ss.id, base = ss.base, startedAtUtcMillis = ss.startUtcMillis, durationS = dur,
            mode = ss.config.mode, trackId = ss.config.track?.id, trackName = ss.config.track?.name,
            laps = runs?.size ?: ss.laps, bestLapS = ss.best, hasVideo = hasVideo, interrupted = false,
            warnings = ss.warnings.toList(), appVersion = BuildConfig.VERSION_NAME,
            dragRuns = runs, trail = ss.trail?.summary(),
            attitude = sensors.attitude().summary.takeIf { it.maxRollDeg != null || it.maxPitchDeg != null },
        )
        val files = JSONArray()
        ss.videoFiles.forEach { (f, t) -> files.put(JSONObject().put("file", f).put("startS", t)) }
        SessionStore.writeMeta(ss.dir, meta, mapOf(
            "recording" to recording,
            "csvFile" to "${ss.base}.csv",
            "videoFiles" to files,
            "finish" to (ss.markedFinish?.let { definitionJson(ss.definition) }),
        ))
    }

    // ---------------------------------------------------------------- location

    private fun updateSource() {
        val want = watching || s != null
        if (want && source == null) {
            val cfg = s?.config
            val src = if (cfg?.demo == true) (cfg.demoRoute?.let { DemoDrive.along(it) } ?: DemoDrive.source(app))
                else LocationSourceOverride.factory?.invoke(app) ?: GpsLocationSource(app)
            try {
                src.start(thread.looper) { onFix(it) }
                source = src
            } catch (e: SecurityException) {
                if (s != null) fail("Location permission is off. Allow precise location to record.")
            } catch (e: Throwable) {
                if (s != null) fail("GPS unavailable: ${e.message}")
            }
        } else if (!want && source != null) {
            source?.stop(); source = null
        }
    }

    private fun onFix(fix: Fix) {
        val now = SystemClock.elapsedRealtimeNanos()
        if (lastFixNanos != 0L) {
            val dt = (fix.tNanos - lastFixNanos) / 1e9
            if (dt > 0.02 && dt < 5) rateHz = rateHz?.let { it * 0.8 + 0.2 / dt } ?: (1 / dt)
        }
        lastFixNanos = fix.tNanos
        val gps = GpsStatus(true, fix.accuracyM, rateHz, fix)
        val ss = s
        if (ss == null) { _state.update { it.copy(gps = gps) }; return }

        sensors.onFix(fix)
        ss.distFix?.let { a -> ss.distanceM += Core.distanceM(a.lat, a.lon, fix.lat, fix.lon) }
        ss.distFix = fix
        ss.recentFixes.addLast(fix)
        while (ss.recentFixes.size > 4) ss.recentFixes.removeFirst()
        if (ss.config.mode == RecordMode.SEGMENT && ss.allFixes.size < MAX_REPLAY_FIXES) ss.allFixes += fix
        ss.timer?.let { t ->
            val evs = runCatching { t.onFix(fix) }.getOrElse { Log.w(TAG, "timer", it); emptyList() }
            onEvents(ss, evs, now)
            ss.live = t.state
        }
        ss.drag?.let { d ->
            val evs = runCatching { d.onFix(fix) }.getOrElse { Log.w(TAG, "drag", it); emptyList() }
            evs.forEach { e ->
                ss.dragEvents += now to e
                ss.sender?.onEvent(LiveBatch.dragEvent(e))
                // Phase 5 alerts: a beep (and the time, if spoken) per distance split and at 0-60
                when (e) {
                    is DragEvent.Split -> Alerts.dragSplit(e.key, e.timeS, e.speedMps)
                    is DragEvent.SpeedSplit -> if (e.key == "0-60mph") Alerts.dragSplit(e.key, e.timeS, null)
                    else -> Unit
                }
            }
            while (ss.dragEvents.size > 20) ss.dragEvents.removeAt(0)
        }
        ss.trail?.let { runCatching { it.onFix(fix) } }
        ss.sender?.let { snd ->
            val roll = if (ss.trail != null) ss.trail?.state?.rollDeg else sensors.attitude().rollDeg
            snd.onFix(LiveBatch.point(fix, roll))
        }
        ss.follower?.let { f ->
            val p = runCatching { f.onFix(fix) }.onFailure { Log.w(TAG, "route", it) }.getOrNull()
            ss.routeProgress = p
            if (p != null) ss.alerts?.onRoute(p, fix.speedMps)
        }
        queueRow(ss, fix.tNanos, fix)
        // the driven line for the map: a point every 3 m, tagged with the lap and sector
        val lastPt = ss.driven.last()
        if (lastPt == null || Core.distanceM(lastPt.lat, lastPt.lon, fix.lat, fix.lon) >= 3.0) {
            ss.driven.add(DrivenPoint(fix.lat, fix.lon, ss.live.lap, ss.live.sector))
            ss.drivenCount++
        }
        _state.update {
            it.copy(gps = gps, live = ss.live, recentEvents = ss.events.toList(),
                drag = ss.drag?.let { d -> DragLive(d.state, d.runs, ss.dragEvents.toList()) },
                trail = ss.trail?.let { tr -> TrailLive(tr.state) } ?: it.trail,
                distanceM = ss.distanceM, sectors = ss.board, driven = ss.driven, drivenCount = ss.drivenCount,
                route = ss.routeProgress)
        }
        if (ss.autoStop?.onFix(fix, ss.definition?.finish) == true) autoStopNow(ss)
    }

    /** Accelerometer samples (data thread) for the drag and trail engines. */
    private fun onSample(t: Long, ax: Float, ay: Float, az: Float, lx: Float, ly: Float, lz: Float) {
        val ss = s ?: return
        ss.drag?.let { d -> runCatching { d.onImu(Imu(t, lx, ly, lz)) } }
        ss.trail?.let { tr -> runCatching { tr.onImu(Imu(t, ax, ay, az)) } }
    }

    private fun onEvents(ss: Session, evs: List<TimingEvent>, now: Long) {
        for (e in evs) {
            val done = when (e) {
                is TimingEvent.LapCompleted -> e.timeS
                is TimingEvent.RunFinished -> e.timeS
                else -> null
            }
            if (done != null) {
                ss.laps++
                if (ss.best == null || done < ss.best!!) ss.best = done
            }
            ss.board = SectorRules.onEvent(ss.board, e, now, ss.reference?.sectorHistory.orEmpty(), ss.sectorTimes)
            ss.sender?.onEvent(LiveBatch.timingEvent(e,
                tone = if (e is TimingEvent.SectorCompleted) ss.board.last?.tone else null,
                best = done != null && ss.best == done))
            ss.events += now to e
            ss.alerts?.onEvent(e)
            ss.autoStop?.onEvent(e)
        }
        while (ss.events.size > 20) ss.events.removeAt(0)
    }

    private fun doMarkStartFinish() {
        val ss = s ?: return
        if (ss.markedFinish != null) return
        val fix = ss.recentFixes.lastOrNull() ?: run {
            _state.update { it.copy(warnings = it.warnings + "No GPS fix yet: tap again when GPS is ready") }
            return
        }
        val tp = TimingPoint(fix.lat, fix.lon, 20.0, fix.headingDeg?.takeIf { fix.speedMps >= 3.0 })
        val segment = ss.config.mode == RecordMode.SEGMENT
        // Point to point: the mark is the finish and runs start on movement, so replay the whole
        // session (the run being driven started long before the line). Circuit: replay the
        // approach so the timer sees this pass as the start of lap 1.
        val def = TrackDefinition(if (segment) TrackMode.SEGMENT else TrackMode.CIRCUIT, null, tp, emptyList())
        ss.markedFinish = tp
        ss.definition = def
        ss.timer = runCatching { Core.liveTimer(def, null) }.getOrNull()
        ss.timer?.let { t ->
            val now = SystemClock.elapsedRealtimeNanos()
            (if (segment) ss.allFixes else ss.recentFixes).forEach { f -> onEvents(ss, runCatching { t.onFix(f) }.getOrDefault(emptyList()), now) }
            ss.live = t.state
        }
        _state.update { st ->
            val cfg = st.config?.let { c -> c.copy(track = c.track?.copy(definition = def), tapAtLine = false) }
            st.copy(markedFinish = tp, config = cfg, live = ss.live, recentEvents = ss.events.toList(),
                warnings = st.warnings.filterNot { it.startsWith("No GPS fix yet") })
        }
        runCatching { writeMeta(ss, recording = true) }
    }

    // ---------------------------------------------------------------- rows

    private fun queueRow(ss: Session, tNanos: Long, fix: Fix?) {
        val live = ss.live
        val pred = live.predictedLapS
        // Trail: the accel columns carry the phone-frame reading with gravity (TrailTracker.csvAccelG),
        // which the worker's trail.py levels itself; the other modes write the car-frame G-forces.
        val accel = ss.trail?.csvAccelG() ?: sensors.accelG()
        val att = sensors.attitude()
        ss.pending += PendingRow(
            tNanos, fix, accel, sensors.braking(), sensors.pressurePsi(), sensors.pressureAltFt(),
            live.lap, live.sector, pred, if (pred != null && live.bestLapS != null) pred - live.bestLapS!! else null,
            att.rollDeg, att.pitchDeg,
        )
    }

    /** Writes buffered rows older than [beforeNanos], in time order. */
    private fun drain(beforeNanos: Long, ss: Session) {
        val t0 = ss.t0 ?: return
        if (ss.pending.isEmpty()) return
        ss.pending.sortBy { it.tNanos }
        var n = 0
        for (r in ss.pending) {
            if (r.tNanos >= beforeNanos) break
            n++
            if (r.fix != null) {
                ss.lastWrittenFix = r.fix
                ss.rowLap = r.lap; ss.rowSector = r.sector; ss.rowPred = r.pred; ss.rowPredVsBest = r.predVsBest
            }
            val t = (r.tNanos - t0) / 1e9
            if (t < 0) continue
            val tt = if (t <= ss.lastWrittenT) ss.lastWrittenT + 0.001 else t
            val first = ss.rows == 0L
            val fix = ss.lastWrittenFix
            ss.writer.row(CsvRow(
                timeS = tt,
                utcS = (ss.startUtcMillis + (r.tNanos - ss.startNanos) / 1_000_000L) / 1000.0,
                lap = ss.rowLap, sector = ss.rowSector,
                predictedS = ss.rowPred, predictedVsBestS = ss.rowPredVsBest,
                gpsUpdate = fix != null && (r.fix != null || first),
                fix = fix, accelG = r.accel, brake = r.brake, pressurePsi = r.psi, pressureAltFt = r.altFt,
                rollDeg = r.roll, pitchDeg = r.pitch,
            ))
            ss.lastWrittenT = tt
            ss.rows++
        }
        if (n > 0) ss.pending.subList(0, n).clear()
    }

    private val tick = object : Runnable {
        override fun run() {
            val ss = s ?: return
            val now = SystemClock.elapsedRealtimeNanos()
            queueRow(ss, now, null)
            drain(now - BUFFER_NANOS, ss)

            val t0 = ss.t0
            val elapsed = if (t0 != null) (now - t0) / 1e9 else 0.0
            val sec = now / 1_000_000_000L
            if (sec != ss.lastSecond) {
                ss.lastSecond = sec
                runCatching { ss.writer.flush() }.onFailure { fail("Can't write the log: ${it.message}"); return }
                val free = runCatching { StatFs(ss.dir.path).availableBytes }.getOrNull()
                val thermal = runCatching { power.currentThermalStatus }.getOrDefault(0)
                val stale = lastFixNanos != 0L && now - lastFixNanos > 3_000_000_000L
                _state.update {
                    it.copy(storageFreeBytes = free, thermalStatus = thermal,
                        gps = if (stale) it.gps.copy(hasFix = false) else it.gps)
                }
                service?.update(elapsed, ss.live, ss.config.mode)
                ss.sender?.let { snd -> runCatching { snd.tick(liveSnapshot(ss)) }.onFailure { Log.w(TAG, "live", it) } }
                ss.streamer?.let { st ->
                    runCatching { st.tick(thermal) }.onFailure { Log.w(TAG, "live media", it) }
                    val label = st.label
                    val okAt = st.lastOkNanos
                    _state.update { s0 -> if (s0.liveMedia != label || s0.liveMediaOkAtNanos != okAt) s0.copy(liveMedia = label, liveMediaOkAtNanos = okAt) else s0 }
                }
                checkHeat(ss, thermal, elapsed)
                if (now - ss.lastMeta > 10_000_000_000L) {
                    ss.lastMeta = now
                    runCatching { writeMeta(ss, recording = true) }
                }
            }
            // UI at 10 Hz is plenty; values change in place.
            if (ss.rows % 2 == 0L || t0 == null) {
                val trail = ss.trail?.let { TrailLive(it.state) }
                val att = sensors.attitude()
                val g = sensors.accelG()
                _state.update {
                    it.copy(elapsedS = elapsed, videoActive = ss.videoOn && t0 != null && ss.videoFiles.isNotEmpty(),
                        trail = trail ?: it.trail,
                        attitude = AttitudeLive(att.levelCaptured, att.rollDeg, att.pitchDeg),
                        gForce = g?.let { (lat, lon, _) -> lat to lon })
                }
            }
            ss.nextTick += TICK_MS
            val up = SystemClock.uptimeMillis()
            if (ss.nextTick < up) ss.nextTick = up + 1 // fell behind (GC, busy CPU): skip, don't burst
            h.postAtTime(this, ss.nextTick)
        }
    }

    // ---------------------------------------------------------------- live telemetry (data thread)

    /** The timer's state (only when laps are timed) and, in trail mode, the pitch. */
    private fun liveSnapshot(ss: Session) = LiveSnapshot(
        live = if (ss.timer != null) ss.live else null,
        pitchDeg = ss.trail?.state?.pitchDeg,
    )

    /** The last batch (`ended: true`); live is best effort, so nothing here can fail the stop. */
    private fun endLive(ss: Session) {
        ss.streamer?.let { st ->
            ss.streamer = null
            runCatching { st.stop() }.onFailure { Log.w(TAG, "live media end", it) }
            camera.dropLive()
        }
        val snd = ss.sender ?: return
        ss.sender = null
        runCatching { snd.finish(liveSnapshot(ss)) }.onFailure { Log.w(TAG, "live end", it) }
    }

    // ---------------------------------------------------------------- camera callbacks (main thread)

    override fun onFirstFrame(part: Int, file: File, firstFrameNanos: Long) {
        h.post {
            val ss = s ?: return@post
            if (ss.t0 == null) ss.t0 = firstFrameNanos
            val t = (firstFrameNanos - ss.t0!!) / 1e9
            ss.videoFiles += file.name to t
            _state.update { it.copy(videoActive = true) }
        }
    }

    override fun onVideoStopped(reason: String) {
        h.post {
            val ss = s ?: return@post
            ss.videoOn = false
            val at = ss.t0?.let { SessionStore.clock((SystemClock.elapsedRealtimeNanos() - it) / 1e9) }
            ss.warnings += if (at != null && ss.videoFiles.isNotEmpty()) "Video stopped at $at ($reason)" else "No video: $reason"
            if (ss.t0 == null) ss.t0 = ss.startNanos
            _state.update { it.copy(videoActive = false, warnings = ss.warnings.toList()) }
            if (ss.stopping) finishSession()
        }
    }

    override fun onFinalized() { h.post { finishSession() } }

    // ---------------------------------------------------------------- Phase 5 hooks (data thread)

    private fun openPhase5(ss: Session) {
        ss.alerts = runCatching { Alerts.start(app) }.onFailure { Log.w(TAG, "alerts", it) }.getOrNull()
        if (dev.nullsect0r.lapboard.Prefs(app).autoStop) ss.autoStop = AutoStopRule(ss.config.mode)
    }

    /** Auto stop fired: a plain note (not a warning) in the session, then a normal stop. */
    private fun autoStopNow(ss: Session) {
        Log.i(TAG, "auto stop")
        ss.warnings += AutoStopRule.NOTE
        _state.update { it.copy(warnings = ss.warnings.toList()) }
        stop()
    }

    private fun checkHeat(ss: Session, thermal: Int, elapsedS: Double) {
        if (ss.stopping) return
        when (HeatPolicy.decide(thermal, ss.videoOn && !ss.heatStopped, ss.video4k)) {
            HeatPolicy.Action.NONE -> Unit
            HeatPolicy.Action.TO_1080P -> {
                Log.w(TAG, "thermal $thermal: switching to 1080p")
                ss.video4k = false
                ss.warnings += HeatPolicy.switchedWarning(SessionStore.clock(elapsedS))
                _state.update { it.copy(warnings = ss.warnings.toList()) }
                camera.switchTo1080p()
            }
            HeatPolicy.Action.STOP_VIDEO -> {
                Log.w(TAG, "thermal $thermal: stopping video")
                ss.video4k = false
                ss.heatStopped = true // onVideoStopped then adds "Video stopped at 12:31 (phone too hot)"
                camera.stopVideo(HeatPolicy.STOP_REASON)
            }
        }
    }

    private fun granted(p: String) = ContextCompat.checkSelfPermission(app, p) == android.content.pm.PackageManager.PERMISSION_GRANTED

    private fun deviceName(): String {
        val m = Build.MANUFACTURER.replaceFirstChar { it.uppercase() }
        return if (Build.MODEL.startsWith(m, ignoreCase = true)) Build.MODEL else "$m ${Build.MODEL}"
    }

    companion object {
        private const val TAG = "LapboardRecorder"
        private const val TICK_MS = 50L
        private const val BUFFER_NANOS = 1_500_000_000L
        /** ~3 h at 1 Hz / 1 h at 5 Hz: enough to replay a point-to-point session after a tap-at-line mark. */
        private const val MAX_REPLAY_FIXES = 20_000
        /** Session note when the car was already moving as the lean / pitch level was captured. */
        const val LEVEL_WHILE_MOVING = "Lean and pitch were levelled while moving, so they may be off by a few degrees"
        fun videoName(base: String, part: Int) = if (part <= 1) "$base.mp4" else "$base-$part.mp4"
    }
}
