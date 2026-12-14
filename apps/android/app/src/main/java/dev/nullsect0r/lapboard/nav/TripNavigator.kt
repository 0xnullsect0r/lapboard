package dev.nullsect0r.lapboard.nav

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Bundle
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import dev.nullsect0r.lapboard.Prefs
import dev.nullsect0r.lapboard.core.Beeline
import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.Place
import dev.nullsect0r.lapboard.core.Polyline
import dev.nullsect0r.lapboard.core.EngineRoutes
import dev.nullsect0r.lapboard.core.TripProgress
import dev.nullsect0r.lapboard.core.TripRoute
import dev.nullsect0r.lapboard.core.TripSummary
import dev.nullsect0r.blindspot.core.avoid.OptionKind
import dev.nullsect0r.blindspot.core.geo.LatLon
import dev.nullsect0r.blindspot.core.nav.AlertLevel
import dev.nullsect0r.blindspot.core.nav.Alerter
import dev.nullsect0r.blindspot.core.nav.CameraAlert
import dev.nullsect0r.blindspot.core.nav.Navigator
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.recorder.RecorderController
import dev.nullsect0r.lapboard.recorder.RecordingPhase
import dev.nullsect0r.lapboard.recorder.SessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File
import java.util.Locale

/**
 * The Navigate trip (docs/spec/navigate.md): an overlay on a normal recording. It reads the
 * recorder's fixes and never writes to the recorder, so recording, GPS sampling, video and upload
 * are exactly as in Raw mode. It lives in the app process, which the recorder's foreground service
 * keeps alive, so guidance (and speech) carries on with the screen off or the app in the background.
 * Ends by itself when the recording stops; the trip is saved as sessions/<id>/trip.json.
 *
 * Guidance is Blindspot's [Navigator] (PLAN-ANDROID-AUTO.md part 1) on the route [NavEngine] planned:
 * on the phone with camera avoidance where a region is installed, else the online route. Camera
 * alerts (Settings → Navigation) come from Blindspot's [Alerter].
 */
object TripNavigator {
    enum class Phase { IDLE, ACTIVE, ARRIVED }

    data class State(
        val phase: Phase = Phase.IDLE,
        val start: Place? = null,
        val dest: Place? = null,
        val route: TripRoute? = null,
        /** The planned route behind [route] (engine, option, cameras). */
        val planned: PlannedRoute? = null,
        val progress: TripProgress? = null,
        /** The camera alert showing now (cleared after a few seconds). */
        val alert: CameraAlert? = null,
        /** A route request is in flight (first route, Retry or a reroute). */
        val routing: Boolean = false,
        val rerouting: Boolean = false,
        /** The last routing failure (then [beeline] guides). */
        val error: String? = null,
        val beeline: Beeline? = null,
        val reroutes: Int = 0,
        val voice: Boolean = true,
        val fix: Fix? = null,
    ) {
        val active: Boolean get() = phase != Phase.IDLE
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state

    /** Fixes, routing results and screen actions all run here, one at a time. */
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default.limitedParallelism(1))
    /** Bumped by every begin / end: a routing result for an older trip is dropped. */
    @Volatile private var gen = 0
    private var watch: Job? = null
    private var navigator: Navigator? = null
    private val alerter = Alerter()
    private var cameraAlerts = false
    private var metric = true
    private var lastFixNanos = 0L
    private var lastRerouteAt = 0L
    private var sessionId: String? = null
    private var startedAtUtc = 0L
    private var startedNanos = 0L
    private var drivenM = 0.0
    private var prevFix: Fix? = null
    private var voice: Voice? = null
    private lateinit var app: Context

    /** Starts guidance on top of the recording [controller] has just started. [route] may be null (routing failed: beeline). */
    @Synchronized
    fun begin(context: Context, controller: RecorderController, start: Place?, dest: Place, route: PlannedRoute?, error: String?) {
        app = context.applicationContext
        val prefs = Prefs(app)
        end(save = false)
        val g = ++gen
        navigator = route?.let { Navigator(it.engine, it.hits) }
        alerter.reset(); cameraAlerts = prefs.navCameraAlerts
        lastFixNanos = 0L; lastRerouteAt = 0L; sessionId = null; drivenM = 0.0; prevFix = null
        startedAtUtc = System.currentTimeMillis(); startedNanos = SystemClock.elapsedRealtimeNanos()
        _state.value = State(Phase.ACTIVE, start, dest, route?.trip, route, error = error, voice = prefs.navVoice)
        if (prefs.navVoice) voice = Voice(app)
        metric = prefs.units == Units.KMH
        watch = scope.launch {
            // the state may still hold the previous recording's end (STOPPED, its id) until this one starts
            var running = false
            controller.state.collect { st -> synchronized(this@TripNavigator) {
                if (g != gen) return@collect
                val live = st.phase == RecordingPhase.STARTING || st.phase == RecordingPhase.RECORDING
                if (live) running = true
                if (!running) return@collect
                if (live && st.sessionId != null && sessionId == null) { sessionId = st.sessionId; save() }
                if (st.phase == RecordingPhase.STOPPING || st.phase == RecordingPhase.STOPPED || st.phase == RecordingPhase.FAILED) {
                    end(save = true); return@collect
                }
                val fix = st.gps.lastFix ?: return@collect
                if (fix.tNanos == lastFixNanos) return@collect
                lastFixNanos = fix.tNanos
                onFix(fix)
            } }
        }
    }

    @Synchronized
    private fun onFix(fix: Fix) {
        // parked GPS wanders: only count distance while moving
        prevFix?.let { p -> Core.distanceM(p.lat, p.lon, fix.lat, fix.lon).takeIf { it < 500 && fix.speedMps > 1.0 }?.let { drivenM += it } }
        prevFix = fix
        val s = _state.value
        val dest = s.dest ?: return
        val nav = navigator
        val r = s.route
        val beeline = Beeline.between(fix.lat, fix.lon, dest.lat, dest.lon)
        if (nav == null || r == null) {
            // no route: straight line, and arrival by distance alone
            val arrived = beeline.distanceM < EngineRoutes.ARRIVE_M * 1.5
            _state.update { it.copy(fix = fix, beeline = beeline, phase = if (arrived) Phase.ARRIVED else it.phase) }
            if (arrived && s.phase == Phase.ACTIVE) arrive()
            return
        }
        val pos = LatLon(fix.lat, fix.lon)
        val np = nav.update(dev.nullsect0r.blindspot.core.nav.Fix(pos, fix.utcMillis, fix.accuracyM ?: 10.0, fix.speedMps, fix.headingDeg))
        val p = EngineRoutes.progress(np, r, pos)
        _state.update { it.copy(fix = fix, progress = p, beeline = beeline) }
        if (p.arrived && s.phase == Phase.ACTIVE) { arrive(); return }
        if (s.phase != Phase.ACTIVE) return
        if (p.offRoute && !s.routing && SystemClock.elapsedRealtime() - lastRerouteAt > REROUTE_GAP_MS) {
            reroute(fix)
            return
        }
        // Blindspot's prompts (Valhalla's, or Lapboard's own on online routes); never while off the route.
        np.speak?.takeIf { !p.offRoute && _state.value.voice }?.let { voice?.say(it) }
        if (cameraAlerts) {
            val unavoidable = s.planned?.plan?.unavoidable?.map { it.camera.id }?.toSet() ?: emptySet()
            alerter.onRoute(np.camerasAhead.map { it.first.camera to it.second }, unavoidable)?.let { onAlert(it) }
        }
    }

    private fun onAlert(a: CameraAlert) {
        _state.update { it.copy(alert = a) }
        if (_state.value.voice) voice?.say(cameraWords(a, metric))
        val g = gen
        scope.launch {
            kotlinx.coroutines.delay(ALERT_SHOW_MS)
            synchronized(this@TripNavigator) { if (g == gen && _state.value.alert === a) _state.update { it.copy(alert = null) } }
        }
    }

    /** "Camera in 400 metres" / "Camera ahead". */
    fun cameraWords(a: CameraAlert, metric: Boolean): String =
        if (a.level == AlertLevel.NEAR || a.distanceM < 60) "Camera ahead"
        else "Camera in " + dev.nullsect0r.lapboard.core.TripPhrases.spokenDistance(a.distanceM, metric)

    @Synchronized
    private fun arrive() {
        _state.update { it.copy(phase = Phase.ARRIVED) }
        if (_state.value.voice) voice?.say("You have arrived")
        save()
    }

    @Synchronized
    private fun reroute(fix: Fix) {
        lastRerouteAt = SystemClock.elapsedRealtime()
        val dest = _state.value.dest ?: return
        _state.update { it.copy(routing = true, rerouting = true) }
        if (_state.value.voice) voice?.say("Rerouting")
        val g = gen
        val kind = _state.value.planned?.kind ?: optionOf(Prefs(app).navRouteOption)
        scope.launch {
            val r = attempt {
                NavEngine.route(Prefs(app), fix.lat to fix.lon, dest.lat to dest.lon, kind, fix.headingDeg?.takeIf { fix.speedMps > 3 })
            }
            synchronized(this@TripNavigator) {
                if (g != gen) return@launch
                r.onSuccess { route ->
                    Log.i(TAG, "rerouted (${if (route.online) "online" else "device ${route.kind}"}): ${route.trip.size} points, ${route.trip.steps.size} steps, ${route.cameras} cameras")
                    navigator = Navigator(route.engine, route.hits)
                    _state.update { it.copy(route = route.trip, planned = route, routing = false, rerouting = false, error = null, reroutes = it.reroutes + 1, progress = null) }
                }.onFailure { e ->
                    Log.i(TAG, "reroute failed: ${e.message}")
                    _state.update { it.copy(routing = false, rerouting = false, error = e.message ?: "Rerouting failed") }
                }
            }
        }
    }

    /** Retry routing from where the car is (after a failure, or on demand). */
    fun retry() {
        scope.launch { retryNow() }
    }

    @Synchronized
    private fun retryNow() {
        if (!_state.value.active || _state.value.routing) return
        val fix = _state.value.fix
        val from = fix?.let { it.lat to it.lon } ?: _state.value.start?.let { it.lat to it.lon } ?: return
        val dest = _state.value.dest ?: return
        lastRerouteAt = SystemClock.elapsedRealtime()
        _state.update { it.copy(routing = true) }
        val g = gen
        val kind = _state.value.planned?.kind ?: optionOf(Prefs(app).navRouteOption)
        scope.launch {
            val r = attempt { NavEngine.route(Prefs(app), from, dest.lat to dest.lon, kind, fix?.headingDeg?.takeIf { fix.speedMps > 3 }) }
            synchronized(this@TripNavigator) {
                if (g != gen) return@launch
                r.onSuccess { route ->
                    navigator = Navigator(route.engine, route.hits)
                    _state.update { it.copy(route = route.trip, planned = route, routing = false, error = null, progress = null) }
                }.onFailure { e -> _state.update { it.copy(routing = false, error = e.message ?: "Routing failed") } }
            }
        }
    }

    @Synchronized
    fun setVoice(on: Boolean) {
        if (!_state.value.active) return
        Prefs(app).navVoice = on
        _state.update { it.copy(voice = on) }
        scope.launch {
            if (on && voice == null && _state.value.active) voice = Voice(app)
            if (!on) voice?.stop()
        }
    }

    /** Stops guidance (the recording carries on unless the screen stops it too). Safe from any thread. */
    @Synchronized
    fun end(save: Boolean = true) {
        if (!_state.value.active) return
        gen++
        if (save) save()
        watch?.cancel(); watch = null
        voice?.shutdown(); voice = null
        navigator = null
        _state.value = State()
    }

    /** Writes the trip next to the session's files. Phone only: never uploaded (docs/spec/navigate.md "Privacy"). */
    @Synchronized
    private fun save() {
        val id = sessionId ?: return
        val s = _state.value
        val dest = s.dest ?: return
        val r = s.route
        val start = s.start
        val first = prevFix
        val summary = TripSummary(
            startName = start?.name ?: "Current location",
            startLat = start?.lat ?: r?.lat?.firstOrNull() ?: first?.lat ?: Double.NaN,
            startLon = start?.lon ?: r?.lon?.firstOrNull() ?: first?.lon ?: Double.NaN,
            destName = dest.name, destLat = dest.lat, destLon = dest.lon,
            routeDistanceM = r?.distanceM ?: Double.NaN, routeDurationS = r?.durationS ?: Double.NaN,
            drivenDistanceM = drivenM, drivenDurationS = (SystemClock.elapsedRealtimeNanos() - startedNanos) / 1e9,
            arrived = s.phase == Phase.ARRIVED, reroutes = s.reroutes, startedAtUtcMillis = startedAtUtc,
            polyline6 = r?.let { Polyline.encode(it.lat, it.lon, 6) } ?: "",
            engine = s.planned?.let { if (it.online) "online" else "device" } ?: "",
            option = s.planned?.kind?.key() ?: "",
            cameras = s.planned?.cameras,
        )
        runCatching {
            val dir = SessionStore.dir(app, id)
            if (dir.isDirectory) File(dir, TRIP_FILE).writeText(summary.toJson())
        }.onFailure { Log.w(TAG, "trip.json", it) }
    }

    /** The trip saved with a session, if it was a Navigate drive. */
    fun savedTrip(dir: File): TripSummary? = File(dir, TRIP_FILE).takeIf { it.isFile }?.let { runCatching { TripSummary.parse(it.readText()) }.getOrNull() }

    const val TRIP_FILE = "trip.json"
    private const val REROUTE_GAP_MS = 12_000L
    private const val ALERT_SHOW_MS = 8_000L
    private const val TAG = "TripNavigator"

    /** Spoken prompts: navigation-guidance audio with transient may-duck focus (music dips; recording is untouched). */
    private class Voice(ctx: Context) {
        private val audio = ctx.getSystemService(AudioManager::class.java)
        private val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
        private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(attrs).build()
        @Volatile private var ready = false
        private var tts: TextToSpeech? = null

        init {
            tts = TextToSpeech(ctx) { status ->
                val t = tts ?: return@TextToSpeech
                if (status != TextToSpeech.SUCCESS) return@TextToSpeech
                val lang = t.setLanguage(Locale.getDefault())
                if (lang == TextToSpeech.LANG_MISSING_DATA || lang == TextToSpeech.LANG_NOT_SUPPORTED) t.setLanguage(Locale.US)
                t.setAudioAttributes(attrs)
                t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(id: String?) {}
                    override fun onDone(id: String?) { runCatching { audio.abandonAudioFocusRequest(focus) } }
                    @Deprecated("Deprecated in Java") override fun onError(id: String?) { runCatching { audio.abandonAudioFocusRequest(focus) } }
                })
                ready = true
            }
        }

        fun say(text: String) {
            val t = tts ?: return
            if (!ready) return
            audio.requestAudioFocus(focus)
            // a newer prompt replaces an older one still waiting (it's out of date by now)
            t.speak(text, TextToSpeech.QUEUE_FLUSH, Bundle(), "trip-${SystemClock.elapsedRealtime()}")
        }

        fun stop() { runCatching { tts?.stop(); audio.abandonAudioFocusRequest(focus) } }

        fun shutdown() { stop(); runCatching { tts?.shutdown() }; tts = null }
    }
}
