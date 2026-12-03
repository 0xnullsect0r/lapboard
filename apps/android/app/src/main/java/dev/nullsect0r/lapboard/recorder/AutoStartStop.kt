package dev.nullsect0r.lapboard.recorder

import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.Fix
import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.core.TimingPoint

/**
 * Auto start (docs/spec/modes.md "Auto start / stop"): while the Setup screen is armed, recording
 * starts once GPS speed is ≥ 10 mph (4.47 m/s) on [FIXES] consecutive fixes. Pure; one per arming.
 */
class AutoStartDetector {
    private var run = 0
    private var lastT = Long.MIN_VALUE
    var fired = false
        private set

    /** True exactly once: on the fix that completes the run of fast fixes. Repeated fixes (same time) are ignored. */
    fun onFix(fix: Fix): Boolean {
        if (fired || fix.tNanos <= lastT) return false
        lastT = fix.tNanos
        run = if (fix.speedMps >= SPEED_MPS) run + 1 else 0
        if (run >= FIXES) { fired = true; return true }
        return false
    }

    companion object {
        const val SPEED_MPS = 4.47
        const val FIXES = 2
        /** Modes that can be armed. */
        fun applies(mode: RecordMode) = mode == RecordMode.CIRCUIT || mode == RecordMode.SEGMENT
    }
}

/**
 * Auto stop, inside the recorder. Pure: feed it every timing event and fix; [onFix] says when to stop.
 * - Circuit: after at least one lap, speed < 1 m/s for 120 s within 100 m of the finish point.
 * - Segment: a run has finished (and no new one started), then speed < 1 m/s for 30 s.
 * - Drag, Trail, Raw: never.
 */
class AutoStopRule(private val mode: RecordMode) {
    private var laps = 0
    private var runDone = false
    private var slowSince: Long? = null
    var fired = false
        private set

    fun onEvent(e: TimingEvent) {
        when (e) {
            is TimingEvent.LapCompleted -> laps++
            is TimingEvent.RunFinished -> { runDone = true; slowSince = null }
            is TimingEvent.LapStarted -> if (mode == RecordMode.SEGMENT) { runDone = false; slowSince = null }
            is TimingEvent.SectorCompleted -> Unit
        }
    }

    /** [finish] = the track's finish point now (it can appear mid-session with tap-at-line). */
    fun onFix(fix: Fix, finish: TimingPoint?): Boolean {
        if (fired) return false
        val (armed, holdNanos) = when (mode) {
            RecordMode.CIRCUIT -> (laps >= 1 && finish != null &&
                Core.distanceM(fix.lat, fix.lon, finish.lat, finish.lon) <= CIRCUIT_RADIUS_M) to CIRCUIT_HOLD_NANOS
            RecordMode.SEGMENT -> runDone to SEGMENT_HOLD_NANOS
            else -> false to 0L
        }
        if (!armed || fix.speedMps >= STOPPED_MPS) { slowSince = null; return false }
        val since = slowSince ?: fix.tNanos.also { slowSince = it }
        if (fix.tNanos - since >= holdNanos) { fired = true; return true }
        return false
    }

    companion object {
        const val STOPPED_MPS = 1.0
        const val CIRCUIT_RADIUS_M = 100.0
        const val CIRCUIT_HOLD_NANOS = 120_000_000_000L
        const val SEGMENT_HOLD_NANOS = 30_000_000_000L
        const val NOTE = "Stopped automatically"
    }
}
