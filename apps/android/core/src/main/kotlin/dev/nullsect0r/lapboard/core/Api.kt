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
    /**
     * [deltaS]: this sector's time minus its reference (this session's best for the sector, else
     * the initial reference lap's); null for an incomplete sector or with no reference.
     * [refS]: that reference time.
     */
    data class SectorCompleted(
        val lap: Int,
        val sector: Int,
        val timeS: Double,
        val complete: Boolean,
        val deltaS: Double? = null,
        val refS: Double? = null,
    ) : TimingEvent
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
    /** Live delta of the current sector by distance against its reference (+ = behind); null without one. */
    val sectorDeltaS: Double? = null,
    /** Reference time of the current sector (this session's best, else the initial reference's). */
    val sectorRefS: Double? = null,
    /** Time and distance since the current sector started (null / 0 when no lap is being timed). */
    val sectorElapsedS: Double? = null,
    val sectorDistanceM: Double = 0.0,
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
    /** Fused attitude for the "Roll (deg)" / "Pitch (deg)" columns (written as 0.0 when null). */
    val rollDeg: Double? = null,
    val pitchDeg: Double? = null,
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

/**
 * Distance→time profile of one lap (predicted lap and delta). [splitDistancesM]: lap distance at
 * each split, in order (one per split of the definition), for per-sector references; empty when
 * unknown (then sector deltas wait for the session's own sector times).
 */
data class ReferenceLapData(
    val distancesM: DoubleArray,
    val timesS: DoubleArray,
    val splitDistancesM: DoubleArray = DoubleArray(0),
) {
    val lapTimeS: Double get() = timesS.lastOrNull() ?: 0.0
    /** Time at each split (same order as [splitDistancesM]). */
    val splitTimesS: DoubleArray get() = DoubleArray(splitDistancesM.size) { refTimeAt(this, splitDistancesM[it]) }
    /** Sector times (splits + 1 values) when the split distances are known, else empty. */
    val sectorTimesS: DoubleArray get() {
        if (splitDistancesM.isEmpty()) return DoubleArray(0)
        val ends = splitTimesS + lapTimeS
        return DoubleArray(ends.size) { ends[it] - if (it == 0) 0.0 else ends[it - 1] }
    }
}

// ---------------------------------------------------------------- attitude (attitude.kt)

/**
 * Max / min fused attitude of a session, degrees, null until the level is captured.
 * Roll + = right side down (lean right), pitch + = nose up. [levelWhileMoving]: the car was
 * moving when the level was captured (the first 2 s were used anyway), so angles may be offset.
 */
data class AttitudeSummary(
    val maxRollDeg: Double?,
    val minRollDeg: Double?,
    val maxPitchDeg: Double?,
    val minPitchDeg: Double?,
    val levelWhileMoving: Boolean = false,
)

data class AttitudeState(
    val levelCaptured: Boolean,
    val rollDeg: Double?,
    val pitchDeg: Double?,
    val summary: AttitudeSummary,
)

/**
 * Roll (bank / lean) and pitch from the accelerometer and gyroscope: a complementary filter
 * (gyro for short-term changes, the low-passed accelerometer's gravity direction as the long-term
 * reference, only trusted when |a| is within 0.1 g of 1 g and the car is slow or not turning),
 * relative to the mount captured while stationary at the start. Feed samples in time order.
 * Accelerometer: raw m/s², device axes, gravity included. Gyroscope: rad/s, device axes.
 */
interface AttitudeFilter {
    fun onAccel(tNanos: Long, ax: Float, ay: Float, az: Float)
    fun onGyro(tNanos: Long, gx: Float, gy: Float, gz: Float)
    /** GPS speed gates the accelerometer and the stationary level capture. */
    fun onFix(fix: Fix)
    val state: AttitudeState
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
     * What a trail CSV carries in Accel X / Y / Z: the accelerometer reading in g, device axes,
     * gravity included (+1 g on the axis pointing up at rest), smoothed with τ = 0.1 s against
     * aliasing at the 20 Hz row rate. The worker's trail.py levels and orients it itself. Null
     * before the first sample.
     */
    fun csvAccelG(): Triple<Float, Float, Float>?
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
    /** As [referenceFrom], with the lap distance at each split time ([splitNanos], in order) for sector references. */
    fun referenceFrom(fixes: List<Fix>, startNanos: Long, endNanos: Long, splitNanos: List<Long>): ReferenceLapData =
        buildReference(fixes, startNanos, endNanos, splitNanos)
    /** Reference from a line with a time per point and the sector each point is in (the server's track line). */
    fun referenceFromLine(lat: DoubleArray, lon: DoubleArray, timesS: DoubleArray, sectors: IntArray, sectorCount: Int): ReferenceLapData? =
        lineReference(lat, lon, timesS, sectors, sectorCount)
    fun attitudeFilter(): AttitudeFilter = newAttitudeFilter()
    /** Max / min of a CSV's "Roll (deg)" / "Pitch (deg)" columns; null for files without them. */
    fun readAttitude(input: Reader): AttitudeSummary? = readRaceRenderAttitude(input)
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
    /** The CSV's `# Lapboard Mode:`, else `circuit` when the header has timing points, else `raw`. */
    fun readMode(input: Reader): String = readRaceRenderMode(input)
}
