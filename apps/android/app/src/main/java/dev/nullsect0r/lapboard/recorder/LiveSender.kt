package dev.nullsect0r.lapboard.recorder

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.SystemClock
import android.util.Log
import dev.nullsect0r.lapboard.Api
import dev.nullsect0r.lapboard.core.DragEvent
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.LiveState
import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.data.Tone
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToLong

/** One fix of a live batch: `[utcMs, lat, lon, speedMps, headingDeg|null, rollDeg|null]`. Roll + = right side down. */
internal data class LivePoint(val utcMs: Long, val lat: Double, val lon: Double, val speedMps: Double, val headingDeg: Double?, val rollDeg: Double?)

/** A timing event as the website takes it (docs/spec/live.md). */
internal sealed interface LiveEvent {
    data class Lap(val lap: Int, val timeS: Double, val best: Boolean) : LiveEvent
    /** [colour]: `pb` / `green` / `yellow`, or null with nothing to compare against. */
    data class Sector(val lap: Int, val sector: Int, val timeS: Double, val colour: String?) : LiveEvent
    data class Drag(val run: Int, val key: String, val timeS: Double, val speedMps: Double?) : LiveEvent
}

/** What stays the same for every batch of one recording. */
internal data class LiveMeta(val liveId: String, val startedAt: Long, val mode: String, val trackId: Long?, val trackName: String?)

/** The live part of a batch: the timer's state (null outside circuit / point to point) and trail pitch. */
internal data class LiveSnapshot(val live: LiveState?, val pitchDeg: Double? = null)

/** Builds the `POST /api/device/live` body. Pure, for tests. */
internal object LiveBatch {
    /** Per batch, as the spec says (the server allows 60). */
    const val MAX_POINTS = 25
    const val MAX_EVENTS = 20

    /** At most [max] fixes, evenly spread over [pts] and always keeping the newest. */
    fun capPoints(pts: List<LivePoint>, max: Int = MAX_POINTS): List<LivePoint> {
        if (pts.size <= max) return pts
        if (max <= 0) return emptyList()
        if (max == 1) return listOf(pts.last())
        val n = pts.size - 1
        return List(max) { i -> pts[(i.toLong() * n / (max - 1)).toInt()] }
    }

    /** The phone's sector tone as the website's colour word. */
    fun colour(tone: Tone?): String? = when (tone) {
        Tone.PB -> "pb"
        Tone.OK -> "green"
        Tone.SLOW -> "yellow"
        else -> null
    }

    /**
     * A timing event for the website, or null for ones it doesn't show (lap started). [tone]: the
     * sector's colour (SectorRules); [best]: a point-to-point run was the best so far.
     */
    fun timingEvent(e: TimingEvent, tone: Tone? = null, best: Boolean = false): LiveEvent? = when (e) {
        is TimingEvent.LapCompleted -> LiveEvent.Lap(e.lap, e.timeS, e.isSessionBest)
        is TimingEvent.RunFinished -> LiveEvent.Lap(e.run, e.timeS, best)
        is TimingEvent.SectorCompleted -> LiveEvent.Sector(e.lap, e.sector, e.timeS, if (e.complete) colour(tone) else null)
        is TimingEvent.LapStarted -> null
    }

    /** Drag splits for the website's run list; other drag events aren't sent. */
    fun dragEvent(e: DragEvent): LiveEvent? = when (e) {
        is DragEvent.Split -> LiveEvent.Drag(e.run, e.key, e.timeS, e.speedMps)
        is DragEvent.SpeedSplit -> LiveEvent.Drag(e.run, e.key, e.timeS, null)
        else -> null
    }

    fun point(f: Fix, rollDeg: Double?): LivePoint = LivePoint(f.utcMillis, f.lat, f.lon, f.speedMps, f.headingDeg, rollDeg)

    fun build(meta: LiveMeta, seq: Long, points: List<LivePoint>, snap: LiveSnapshot, events: List<LiveEvent>, ended: Boolean): JSONObject {
        val o = JSONObject()
            .put("liveId", meta.liveId)
            .put("seq", seq)
            .put("startedAt", meta.startedAt)
            .put("mode", meta.mode)
            .put("trackId", meta.trackId ?: JSONObject.NULL)
            .put("trackName", meta.trackName?.take(120) ?: JSONObject.NULL)
        val pts = JSONArray()
        capPoints(points).forEach { pts.put(pointJson(it)) }
        o.put("points", pts)
        o.put("state", stateJson(snap, events.take(MAX_EVENTS)))
        o.put("ended", ended)
        return o
    }

    private fun pointJson(p: LivePoint) = JSONArray()
        .put(p.utcMs.coerceAtLeast(0))
        .put(r(p.lat.coerceIn(-90.0, 90.0), 7))
        .put(r(p.lon.coerceIn(-180.0, 180.0), 7))
        .put(r((if (p.speedMps.isFinite()) p.speedMps else 0.0).coerceIn(0.0, 200.0), 2))
        .put(fin(p.headingDeg)?.let { r(it.coerceIn(-360.0, 720.0), 1) } ?: JSONObject.NULL)
        .put(fin(p.rollDeg)?.let { r(it.coerceIn(-90.0, 90.0), 1) } ?: JSONObject.NULL)

    private fun stateJson(snap: LiveSnapshot, events: List<LiveEvent>): JSONObject {
        val s = JSONObject()
        val l = snap.live
        fun opt(k: String, v: Double?) { s.put(k, fin(v)?.let { r(it, 3) } ?: JSONObject.NULL) }
        s.put("lap", l?.lap?.coerceIn(0, 100_000) ?: JSONObject.NULL)
        s.put("sector", l?.sector?.coerceIn(0, 64) ?: JSONObject.NULL)
        opt("lapElapsedS", l?.lapElapsedS)
        opt("lastLapS", l?.lastLapS)
        opt("bestLapS", l?.bestLapS)
        opt("predictedS", l?.predictedLapS)
        opt("deltaS", l?.deltaS)
        opt("sectorDeltaS", l?.sectorDeltaS)
        fin(snap.pitchDeg)?.let { s.put("pitchDeg", r(it, 1)) }
        val evs = JSONArray()
        events.forEach { evs.put(eventJson(it)) }
        s.put("events", evs)
        return s
    }

    private fun eventJson(e: LiveEvent): JSONObject = when (e) {
        is LiveEvent.Lap -> JSONObject().put("type", "lap").put("lap", e.lap).put("timeS", r(e.timeS.coerceAtLeast(0.0), 3)).put("best", e.best)
        is LiveEvent.Sector -> JSONObject().put("type", "sector").put("lap", e.lap).put("sector", e.sector.coerceIn(1, 64))
            .put("timeS", r(e.timeS.coerceAtLeast(0.0), 3)).apply { e.colour?.let { put("colour", it) } }
        is LiveEvent.Drag -> JSONObject().put("type", "drag").put("run", e.run).put("key", e.key)
            .put("timeS", r(e.timeS.coerceAtLeast(0.0), 3)).apply { fin(e.speedMps)?.let { put("speedMps", r(it.coerceIn(0.0, 200.0), 2)) } }
    }

    private fun fin(v: Double?) = v?.takeIf { it.isFinite() }
    private fun r(v: Double, places: Int): Double {
        val k = Math.pow(10.0, places.toDouble())
        return (v * k).roundToLong() / k
    }
}

/**
 * Live telemetry (docs/spec/live.md): collects fixes and timing events on the recorder's data
 * thread and, once a second, posts them as one batch on a background coroutine. Best effort: a
 * 3 s timeout, no retries, nothing queued, and nothing here can stop or slow the recording.
 *
 * While a post is still in flight the next second's fixes and events wait for the following
 * tick (one batch at a time keeps them in order); with no network they're dropped.
 */
internal class LiveSender(
    private val meta: LiveMeta,
    private val send: suspend (String) -> Boolean,
    private val online: () -> Boolean,
    /** Called (from a background thread) with elapsedRealtimeNanos after each accepted batch. */
    private val onOk: (Long) -> Unit,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
) {
    private val points = ArrayList<LivePoint>()
    private val events = ArrayList<LiveEvent>()
    private var seq = 0L
    private var ended = false
    private val inFlight = AtomicBoolean(false)

    // Data thread only.
    fun onFix(p: LivePoint) {
        if (ended) return
        points += p
        if (points.size > MAX_HELD_POINTS) points.subList(0, points.size - MAX_HELD_POINTS).clear()
    }

    fun onEvent(e: LiveEvent?) {
        if (ended || e == null) return
        events += e
        if (events.size > RESEND_EVENTS) events.subList(0, events.size - RESEND_EVENTS).clear()
    }

    /** Once a second while recording. */
    fun tick(snap: LiveSnapshot) {
        if (ended || inFlight.get()) return
        post(snap, false)
    }

    /** The recording stopped: the last batch, `ended: true` (sent even if one is still in flight). */
    fun finish(snap: LiveSnapshot) {
        if (ended) return
        post(snap, true)
        ended = true
    }

    /** The next batch's body, taking what's waiting (for tests and [post]). */
    fun nextBatch(snap: LiveSnapshot, end: Boolean): JSONObject {
        // The newest events go in every batch, so one lost to a dropped batch arrives with the
        // next; the server ignores ones it already has (same type, lap/run and sector/split).
        val evs = events.toList()
        val body = LiveBatch.build(meta, seq++, points.toList(), snap, evs, end)
        points.clear()
        return body
    }

    private fun post(snap: LiveSnapshot, end: Boolean) {
        if (!runCatching(online).getOrDefault(false)) {
            // offline: drop this second's fixes (the upload brings it all later); events are resent
            points.clear()
            if (!end) return
        }
        val body = nextBatch(snap, end).toString()
        inFlight.set(true)
        scope.launch {
            try {
                if (send(body)) onOk(SystemClock.elapsedRealtimeNanos())
            } catch (t: Throwable) {
                Log.d(TAG, "live batch dropped: ${t.message}")
            } finally {
                inFlight.set(false)
            }
        }
    }

    companion object {
        private const val TAG = "LapboardLive"
        /** Held between ticks while a slow post finishes (then capped to 25 when sent). */
        private const val MAX_HELD_POINTS = 250
        /** Events repeated in every batch until newer ones push them out (≤ LiveBatch.MAX_EVENTS). */
        const val RESEND_EVENTS = 10
        /** The status strip's "Live" is green when a batch got through in the last 5 s. */
        const val OK_WINDOW_NANOS = 5_000_000_000L

        fun indicatorOk(lastOkNanos: Long, nowNanos: Long): Boolean = lastOkNanos > 0 && nowNanos - lastOkNanos in 0..OK_WINDOW_NANOS

        /** A sender for this recording, or null when Settings → Live telemetry is off or the phone isn't paired. */
        fun create(app: Context, meta: LiveMeta, onOk: (Long) -> Unit): LiveSender? {
            val prefs = dev.nullsect0r.lapboard.Prefs(app)
            if (!prefs.liveTelemetry || !prefs.paired) return null
            val api = Api(prefs.server, prefs.token)
            val cm = app.getSystemService(ConnectivityManager::class.java)
            return LiveSender(meta, send = { body -> api.liveBatch(body) }, online = {
                val caps = cm?.getNetworkCapabilities(cm.activeNetwork)
                caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
            }, onOk = onOk)
        }
    }
}
