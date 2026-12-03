package dev.nullsect0r.lapboard.core

// Public contract of :core (docs/spec/core-api.md). Implementations live in the other files of
// this package; signatures here change only together with the spec.

import java.io.Closeable
import java.io.Reader
import java.io.Writer
import java.time.ZoneId

data class TimingPoint(val lat: Double, val lon: Double, val radiusM: Double = 20.0, val headingDeg: Double? = null)

enum class TrackMode { CIRCUIT, SEGMENT }

data class TrackDefinition(
    val mode: TrackMode,
    val start: TimingPoint?,
    val finish: TimingPoint,
    val splits: List<TimingPoint>,
    val version: Int = 1,
) {
    val sectorCount: Int get() = splits.size + 1
    fun layoutKey(): String = Layout.key(this)
}

data class Track(val id: Long?, val name: String, val definition: TrackDefinition?)

/** One GPS fix. tNanos = elapsedRealtimeNanos of the fix; speed m/s; heading degrees, 0 = north. */
data class Fix(
    val tNanos: Long,
    val lat: Double,
    val lon: Double,
    val altM: Double?,
    val speedMps: Double,
    val headingDeg: Double?,
    val accuracyM: Double?,
    val utcMillis: Long,
)

data class Imu(val tNanos: Long, val ax: Float, val ay: Float, val az: Float)
data class Baro(val tNanos: Long, val hPa: Float)

sealed interface TimingEvent {
    data class LapStarted(val lap: Int, val tNanos: Long) : TimingEvent
    data class LapCompleted(val lap: Int, val timeS: Double, val isSessionBest: Boolean) : TimingEvent
    data class SectorCompleted(val lap: Int, val sector: Int, val timeS: Double, val complete: Boolean) : TimingEvent
    data class RunFinished(val run: Int, val timeS: Double) : TimingEvent
}

data class LiveState(
    val lap: Int,
    val sector: Int,
    val lapElapsedS: Double?,
    val lastLapS: Double?,
    val bestLapS: Double?,
    val predictedLapS: Double?,
    val deltaS: Double?,
    val lapDistanceM: Double,
) {
    companion object { val IDLE = LiveState(0, 0, null, null, null, null, null, 0.0) }
}

data class LapResult(val num: Int, val startS: Double, val endS: Double?, val timeS: Double?)
data class SectorResult(val lap: Int, val sector: Int, val startS: Double, val endS: Double, val timeS: Double, val complete: Boolean)
data class SessionAnalysis(
    val laps: List<LapResult>,
    val sectors: List<SectorResult>,
    val bestLapS: Double?,
    val distanceM: Double,
    val vmaxMps: Double,
)

/** [mode]: `circuit` / `segment` / `drag` / `trail` / `raw`, written as `# Lapboard Mode:` (null = no line). */
data class CsvHeader(
    val appVersion: String,
    val androidVersion: String,
    val device: String,
    val definition: TrackDefinition?,
    val mode: String? = null,
)

data class CsvRow(
    val timeS: Double,
    val utcS: Double,
    val lap: Int,
    val sector: Int,
    val predictedS: Double?,
    val predictedVsBestS: Double?,
    val gpsUpdate: Boolean,
    val fix: Fix?,
    val accelG: Triple<Float, Float, Float>?,
    val brake: Boolean,
    val pressurePsi: Float?,
    val pressureAltFt: Float?,
)

/** Stable id for a set of timing points; matches the Python worker's definition_key. */
object Layout {
    fun key(d: TrackDefinition): String {
        fun r5(p: TimingPoint?) = if (p == null) "-" else String.format(java.util.Locale.ROOT, "%.5f,%.5f", p.lat, p.lon)
        val mode = if (d.mode == TrackMode.SEGMENT) "segment" else "circuit"
        val parts = mutableListOf(mode, if (d.mode == TrackMode.SEGMENT) r5(d.start) else "", r5(d.finish))
        parts += d.splits.map { r5(it) }
        return "def:" + parts.joinToString("|")
    }
}

/** Live lap timing; see timing.kt. */
interface Timer {
    fun onFix(fix: Fix): List<TimingEvent>
    val state: LiveState
    fun bestLapReference(): ReferenceLapData?
}

/** Distance→time profile of one lap (predicted lap and delta). */
data class ReferenceLapData(val distancesM: DoubleArray, val timesS: DoubleArray) {
    val lapTimeS: Double get() = timesS.lastOrNull() ?: 0.0
}

// ---------------------------------------------------------------- drag (drag.kt)

/** A distance split: time from launch and the speed at that moment (trap speed). */
data class DragSplit(val timeS: Double, val speedMps: Double)

/**
 * One drag run. [t0S] = launch time in the timer's seconds (see [Core.dragTimer]); [splits] keys
 * `60ft`, `330ft`, `eighth`, `1000ft`, `quarter`; [speedSplits] keys `0-30mph`, `0-60mph`,
 * `0-100kmh`, `0-100mph` (time from launch) and `60-130mph` (time from 60 to 130 mph). Splits
 * that weren't reached are absent.
 */
data class DragRun(
    val run: Int,
    val t0S: Double,
    val splits: Map<String, DragSplit>,
    val speedSplits: Map<String, Double>,
    val vmaxMps: Double,
    val distanceM: Double,
)

/** WAITING: moving or not yet stopped for 1 s. STAGED: ready to launch. RUNNING: a run is timed. */
enum class DragPhase { WAITING, STAGED, RUNNING }

data class DragLiveState(
    val phase: DragPhase,
    /** Number the current (or next) run will get. */
    val run: Int,
    val t0S: Double?,
    /** Seconds from launch to the latest fix (RUNNING only). */
    val elapsedS: Double?,
    val distanceM: Double,
    val speedMps: Double,
    /** The run being timed, splits so far (RUNNING only). */
    val current: DragRun?,
    val lastRun: DragRun?,
)

sealed interface DragEvent {
    data class Staged(val tS: Double) : DragEvent
    data class Launched(val run: Int, val t0S: Double) : DragEvent
    data class Split(val run: Int, val key: String, val timeS: Double, val speedMps: Double) : DragEvent
    data class SpeedSplit(val run: Int, val key: String, val timeS: Double) : DragEvent
    data class RunFinished(val result: DragRun) : DragEvent
    /** Ended before 60 ft: not a run. */
    data class RunDiscarded(val run: Int, val distanceM: Double) : DragEvent
}

/**
 * Live drag timing (rules in docs/spec/modes.md). Feed fixes and, optionally, IMU samples in time
 * order. IMU samples for drag are **linear** acceleration (gravity removed) in m/s² with `az`
 * vertical, so `ax`/`ay` span the horizontal plane (the recorder's car frame: lateral,
 * longitudinal, vertical).
 */
interface DragTimer {
    fun onFix(fix: Fix): List<DragEvent>
    fun onImu(imu: Imu): List<DragEvent>
    val state: DragLiveState
    /** Finished runs (60 ft or more), oldest first. */
    val runs: List<DragRun>
}

// ---------------------------------------------------------------- trail (trail.kt)

/** Session summary of a trail drive. Angles in degrees; null until the level is captured. */
data class TrailSummary(
    val maxPitchDeg: Double?,
    val minPitchDeg: Double?,
    val maxRollDeg: Double?,
    val minRollDeg: Double?,
    val climbM: Double,
    val descentM: Double,
)

/** Pitch + = nose up, roll + = right side down, both relative to the captured level mount. */
data class TrailState(
    val levelCaptured: Boolean,
    val pitchDeg: Double?,
    val rollDeg: Double?,
    val speedMps: Double,
    val altM: Double?,
    val summary: TrailSummary,
)

/**
 * Trail attitude. IMU samples here are the **raw** accelerometer (gravity included), device axes,
 * m/s². Fixes give speed (for the stationary test) and altitude (climb / descent).
 */
interface TrailTracker {
    fun onImu(imu: Imu)
    fun onFix(fix: Fix)
    val state: TrailState
    fun summary(): TrailSummary
    /**
     * The filtered gravity reading in g on (rearward, left, up) of the level mount, for a trail
     * CSV's Accel X / Y / Z, so pitch = atan2(−X, √(Y²+Z²)) and roll = atan2(Y, Z). Null until level.
     */
    fun mountAccelG(): Triple<Float, Float, Float>?
}

interface CsvWriter : Closeable {
    fun row(r: CsvRow)
    fun flush()
}

/** Entry points implemented in timing.kt / analysis.kt / io.kt. */
object Core {
    fun liveTimer(definition: TrackDefinition, reference: ReferenceLapData? = null): Timer = newLiveTimer(definition, reference)
    fun analyze(fixes: List<Fix>, definition: TrackDefinition?): SessionAnalysis = analyzeSession(fixes, definition)
    fun referenceFrom(fixes: List<Fix>, startNanos: Long, endNanos: Long): ReferenceLapData = buildReference(fixes, startNanos, endNanos)
    fun referenceTimeAt(ref: ReferenceLapData, distanceM: Double): Double = refTimeAt(ref, distanceM)
    fun csvWriter(out: Writer, header: CsvHeader): CsvWriter = newCsvWriter(out, header)
    fun readFixes(input: Reader): List<Fix> = readRaceRenderFixes(input)
    fun exportGpx(fixes: List<Fix>, name: String, out: Writer) = writeGpx(fixes, name, out)
    fun exportKml(fixes: List<Fix>, name: String, out: Writer) = writeKml(fixes, name, out)
    fun exportVbo(fixes: List<Fix>, out: Writer) = writeVbo(fixes, out)
    fun sessionBaseName(startUtcMillis: Long, zone: ZoneId, track: String?, bestLapS: Double?): String =
        baseName(startUtcMillis, zone, track, bestLapS)
    fun distanceM(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double = haversine(lat1, lon1, lat2, lon2)

    /** Live drag timer; times are seconds since [originNanos] (the first sample when null). */
    fun dragTimer(originNanos: Long? = null): DragTimer = newDragTimer(originNanos)
    /** Drag runs of a session (times since the first fix); same rules as [dragTimer]. */
    fun analyzeDrag(fixes: List<Fix>, imu: List<Imu> = emptyList()): List<DragRun> = analyzeDragSession(fixes, imu)
    fun trailTracker(): TrailTracker = newTrailTracker()
    /** Pitch and roll (degrees) from a trail CSV's Accel X / Y / Z (see [TrailTracker.mountAccelG]). */
    fun trailAngles(x: Double, y: Double, z: Double): Pair<Double, Double> = trailAnglesOf(x, y, z)
    /** The CSV's `# Lapboard Mode:`, else `circuit` when the header has timing points, else `raw`. */
    fun readMode(input: Reader): String = readRaceRenderMode(input)
}
