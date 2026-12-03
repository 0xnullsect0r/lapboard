# `:core` module API (Kotlin/JVM, no Android dependencies)

Package `dev.nullsect0r.lapboard.core`.

**The binding contract is `apps/android/core/src/main/kotlin/dev/nullsect0r/lapboard/core/Api.kt`:**
data classes plus the `Core` facade (`Core.liveTimer`, `Core.analyze`, `Core.referenceFrom`,
`Core.csvWriter`, `Core.readFixes`, `Core.exportGpx/Kml/Vbo`, `Core.sessionBaseName`,
`Core.distanceM`) and the `Timer` / `CsvWriter` interfaces. The class sketches below describe
behaviour; where they differ in shape from Api.kt (e.g. `LiveTimer` is `Core.liveTimer(...)`
returning `Timer`, `ReferenceLap` is `ReferenceLapData`), Api.kt wins.

Pure Kotlin so it's unit-testable on the JVM and shared
by the recorder (live) and the review screens (offline). The signatures in
`apps/android/core/src/main/kotlin/.../Api.kt` are the contract; implementations may add private
helpers but must not change public signatures without updating this file.

## Model (`model.kt`)

```kotlin
data class TimingPoint(val lat: Double, val lon: Double, val radiusM: Double = 20.0, val headingDeg: Double? = null)
enum class TrackMode { CIRCUIT, SEGMENT }
data class TrackDefinition(
    val mode: TrackMode, val start: TimingPoint?, val finish: TimingPoint,
    val splits: List<TimingPoint>, val version: Int = 1,
) { val sectorCount: Int get() = splits.size + 1
    fun layoutKey(): String /* "def:" + same format as the Python worker's definition_key */ }
data class Track(val id: Long?, val name: String, val definition: TrackDefinition?)

/** One GPS fix. tNanos = elapsedRealtimeNanos of the fix. speed m/s, heading deg (0 = N). */
data class Fix(val tNanos: Long, val lat: Double, val lon: Double, val altM: Double?,
               val speedMps: Double, val headingDeg: Double?, val accuracyM: Double?, val utcMillis: Long)
data class Imu(val tNanos: Long, val ax: Float, val ay: Float, val az: Float)  // m/s², device axes
data class Baro(val tNanos: Long, val hPa: Float)
```

## Live timing (`timing.kt`)

```kotlin
sealed interface TimingEvent {
  data class LapStarted(val lap: Int, val tNanos: Long) : TimingEvent
  data class LapCompleted(val lap: Int, val timeS: Double, val isSessionBest: Boolean) : TimingEvent
  data class SectorCompleted(val lap: Int, val sector: Int, val timeS: Double, val complete: Boolean) : TimingEvent
  data class RunFinished(val run: Int, val timeS: Double) : TimingEvent   // segment
}

data class LiveState(
  val lap: Int,                 // 0 = out lap
  val sector: Int,              // 1-based within lap, 0 = out lap
  val lapElapsedS: Double?,     // null on out lap
  val lastLapS: Double?, val bestLapS: Double?,
  val predictedLapS: Double?,   // needs a reference lap
  val deltaS: Double?,          // + = behind reference
  val lapDistanceM: Double,
)

class LiveTimer(definition: TrackDefinition, reference: ReferenceLap? = null) {
  /** Feed every fix in order. Returns the events this fix triggered (crossings are interpolated
   *  between this fix and the previous one, to the closest approach inside the radius). */
  fun onFix(fix: Fix): List<TimingEvent>
  val state: LiveState
  /** The best lap so far as a reference for later laps/sessions. */
  fun bestLapReference(): ReferenceLap?
}

/** Distance→time profile of one lap, for predicted lap and delta. */
class ReferenceLap(val distancesM: DoubleArray, val timesS: DoubleArray) {
  val lapTimeS: Double
  fun timeAt(distanceM: Double): Double
  companion object { fun fromFixes(fixes: List<Fix>, startNanos: Long, endNanos: Long): ReferenceLap }
}
```

Crossing rule (same as the worker, so web, video and app agree): a pass of a point is the moment
of closest approach while within `radiusM`, heading within ±45° when `headingDeg` is set, speed
≥ 3 m/s, and at least 8 s after the previous pass of that point. Live, the closest approach is
found on the straight segment between consecutive fixes (linear interpolation of position and
time); offline review uses the same function over all fixes.

## Offline analysis (`analysis.kt`)

```kotlin
data class LapResult(val num: Int, val startS: Double, val endS: Double?, val timeS: Double?)
data class SectorResult(val lap: Int, val sector: Int, val startS: Double, val endS: Double, val timeS: Double, val complete: Boolean)
data class SessionAnalysis(val laps: List<LapResult>, val sectors: List<SectorResult>, val bestLapS: Double?,
                           val distanceM: Double, val vmaxMps: Double)
object Analyzer { fun analyze(fixes: List<Fix>, definition: TrackDefinition?): SessionAnalysis }
```

## Files (`io.kt`)

```kotlin
data class CsvHeader(val appVersion: String, val androidVersion: String, val device: String,
                     val definition: TrackDefinition?)
/** Writes TrackAddict's RaceRender CSV: the header lines and the 21 columns TrackAddict uses
 *  (Time, UTC Time, Lap, Sector, Predicted Lap Time, Predicted vs Best Lap, GPS_Update, GPS_Delay,
 *  Latitude, Longitude, Altitude (m), Altitude (ft), Speed (MPH), Heading, Accuracy (m),
 *  Accel X, Accel Y, Accel Z, Brake (calculated), Barometric Pressure (PSI), Pressure Altitude (ft)). */
class RaceRenderCsvWriter(out: java.io.Writer, header: CsvHeader) : java.io.Closeable {
  fun row(r: CsvRow); fun flush(); override fun close()
}
data class CsvRow(val timeS: Double, val utcS: Double, val lap: Int, val sector: Int,
                  val predictedS: Double?, val predictedVsBestS: Double?, val gpsUpdate: Boolean,
                  val fix: Fix?, val accelG: Triple<Float, Float, Float>?, val brake: Boolean,
                  val pressurePsi: Float?, val pressureAltFt: Float?)
object RaceRenderCsvReader { fun readFixes(input: java.io.Reader): List<Fix> }
object Exporters {
  fun gpx(fixes: List<Fix>, name: String, out: java.io.Writer)
  fun kml(fixes: List<Fix>, name: String, out: java.io.Writer)
  fun vbo(fixes: List<Fix>, out: java.io.Writer)
}
object FileNames { fun sessionBase(startUtcMillis: Long, zone: java.time.ZoneId, track: String?, bestLapS: Double?): String }
```

## Geo (`geo.kt`)

`distanceM(lat1, lon1, lat2, lon2)` (haversine), `bearingDeg(...)`, `headingDiff(a, b)`, and a
`LocalProjection(lat0, lon0)` for metre-space math.

## Tests

- Synthetic: a 1 km circle driven at 25 m/s for 5 laps at 1 Hz with a finish and 3 splits →
  lap times within 0.05 s of 125.66 s; missed split (radius 5 m, path 20 m away) → that sector
  `complete=false`; heading 180° off → no laps.
- Golden (skipped when `~/TrackAddict` logs aren't present; never committed): read the Dec 2 CSV,
  build the definition from its header (radius 20), `Analyzer.analyze` gives laps 919.315 and
  808.937 ± 0.05 s and lap 1 split 4 incomplete. Replaying the same fixes through `LiveTimer`
  gives the same laps ± 0.1 s.
- CSV writer round-trip: write rows, read back with `RaceRenderCsvReader`, and the Python worker's
  `analyze()` accepts the file (checked in the integration step).

## Implementation notes (as built)

- **Time base.** `Analyzer` times (`LapResult.startS`, `SectorResult.*`) are seconds since the
  first fix. Fixes read from a CSV have `tNanos` = CSV `Time`, and the first CSV row is always a
  fix, so for a recorded session these are CSV/video times.
- **Offline path.** `Analyzer` follows the worker exactly: PCHIP (scipy's algorithm) through the
  fixes, visits found on a 20 Hz grid, closest approach refined to 2 ms. On the Dec 2 golden log
  it gives 919.316 / 808.936 s, identical to the worker.
- **Live passes** are reported when the car leaves the point's circle (the closest approach of the
  whole visit is only known then), so events arrive up to one fix after the car exits the radius;
  their times are the interpolated crossing times.
- **Speed floor** is 3 m/s as specified. The worker's `point_passes` compares the CSV speed column
  (mph for TrackAddict logs) with 3, i.e. ~1.3 m/s; the two only differ for crossings between 3 and
  6.7 mph.
- **Reference lap.** Prediction and delta use the reference passed to `Core.liveTimer` until the
  session sets a faster lap, then the session best. `bestLapReference()` is the session best only
  (null before the first completed lap).
- **Segment laps.** `LapResult.endS` of a finished run is its finish time (the worker reports the
  next run's start); circuit laps are unaffected.
- **CSV writer.** Rows before the first fix are dropped (readers treat the first row as a GPS fix);
  rows with `fix = null` repeat the last fix with `GPS_Update` 0. A segment definition also writes
  `# Start Point:`; `close()` appends `# Session End` like TrackAddict.
- **VBO** has no `sats` column (Android fixes don't carry a satellite count).
- **File names.** The lap is `m.ss.mmm` with unpadded minutes (TrackAddict's sub-10-minute format is
  unconfirmed); characters illegal in file names in the track name become `_`.

## Recording modes (`drag.kt`, `trail.kt`, segment start-on-movement)

Rules are in [modes.md](modes.md); this is the Kotlin surface (Api.kt is the contract).

```kotlin
Core.dragTimer(originNanos: Long? = null): DragTimer          // live; times = s since originNanos (first sample when null)
Core.analyzeDrag(fixes: List<Fix>, imu: List<Imu> = emptyList()): List<DragRun>  // offline; s since the first fix
Core.trailTracker(): TrailTracker
Core.readMode(reader): String                                  // "# Lapboard Mode:", else circuit (timing points) / raw

interface DragTimer { fun onFix(fix): List<DragEvent>; fun onImu(imu): List<DragEvent>; val state: DragLiveState; val runs: List<DragRun> }
data class DragRun(run, t0S, splits: Map<String, DragSplit>, speedSplits: Map<String, Double>, vmaxMps, distanceM)
data class DragSplit(timeS, speedMps)
DragEvent = Staged | Launched(run, t0S) | Split(run, key, timeS, speedMps) | SpeedSplit(run, key, timeS)
          | RunFinished(DragRun) | RunDiscarded(run, distanceM)
DragLiveState(phase: WAITING | STAGED | RUNNING, run, t0S, elapsedS, distanceM, speedMps, current: DragRun?, lastRun: DragRun?)

interface TrailTracker { fun onImu(imu); fun onFix(fix); val state: TrailState; fun summary(): TrailSummary; fun csvAccelG(): Triple<Float,Float,Float>? }
TrailSummary(maxPitchDeg, minPitchDeg, maxRollDeg, minRollDeg, climbM, descentM)
TrailState(levelCaptured, pitchDeg, rollDeg, speedMps, altM, summary)
CsvHeader(..., mode: String? = null)   // writes "# Lapboard Mode: <mode>" right after the RaceRender Data line
```

As built:
- **Drag** is one state machine for live and offline: `analyzeDrag` feeds the session through the
  same `DragTimer`, so phone and review agree exactly. Splits come from the speed knots
  `(t0, 0)` + every fix after t0, trapezoid distance, quadratic solve inside an interval; speed
  splits interpolate linearly between knots. A run's knots are rebuilt on every fix (≤ 60 s of
  fixes), so a late IMU onset can't leave stale splits. A staged car whose GPS speed rises past
  0.5 m/s is always a launch; creeping off counts as one and is discarded below 60 ft.
- **Drag IMU** samples are *linear* acceleration (gravity removed, m/s²) with `az` vertical (the
  recorder passes its car-frame lateral / longitudinal / vertical). While staged the resting bias
  is learned from the first 10 samples; an onset is the first sample of a stretch ≥ 0.1 s with
  `|a_h − bias| ≥ 0.15 g`. At the GPS launch, the first onset in `[t0_gps − 1 s, t0_gps]` wins.
  A 1 Hz GPS with no latency puts t0_gps at the last stationary fix, i.e. at or before the true
  launch, so the IMU only moves t0 when the fix times lag (typical of phone GPS).
- **Trail** IMU samples are the *raw* accelerometer (gravity included), device axes, m/s².
  Gravity is low-passed with τ = 0.5 s. Level = mean of the raw samples over the first 2 s with
  GPS speed < 0.5 m/s (or before the first fix); moving resets that window; with no such stretch
  in the first 30 s, the mean of everything so far. Mount frame: up = level reading, forward =
  device −Z (back camera) flattened onto the horizontal plane (device +Y when the phone lies
  flat), left = up × forward. `pitchDeg = atan2(g·fwd, √((g·left)² + (g·up)²))` (+ = nose up),
  `rollDeg = atan2(g·left, g·up)` (+ = right side down), the same signs as the worker's trail.py
  (modes.md's formula as written gives nose-up negative). Climb / descent: GPS altitude with a
  1 m dead band (a change counts once the altitude has moved 1 m from the last counted value),
  as trail.py.
- **Trail CSV columns.** The recorder's usual accel columns have gravity removed (as TrackAddict's
  do), which can't give attitude. In trail mode the recorder writes `csvAccelG()` instead: the
  raw accelerometer reading in g, device axes, gravity included (+1 g on the axis pointing up at
  rest), smoothed with τ = 0.1 s against aliasing at the 20 Hz row rate. That is what the
  worker's `trail.py` reads; it does its own levelling and forward-axis detection.
- **Segment start-on-movement** (`TrackMode.SEGMENT` with `start == null`, live and offline):
  armed by a stretch of fixes < 1 m/s spanning ≥ 2 s (first to last slow fix) while no run is
  timed; the run starts at the first following fix with speed ≥ 3 m/s, at that fix's time.
- **Mode line.** `Core.readFixes` and the header-definition readers skip it (it's a comment).

## Recording screen v2 (`timing.kt`, `attitude.kt`, `io.kt`)

Rules in [recording-screen.md](recording-screen.md); Api.kt is the contract.

```kotlin
ReferenceLapData(distancesM, timesS, splitDistancesM = DoubleArray(0))   // + splitTimesS, sectorTimesS
Core.referenceFrom(fixes, startNanos, endNanos, splitNanos: List<Long>)  // split distances from split times
Core.referenceFromLine(lat, lon, timesS, sectors, sectorCount)           // the server's track line
LiveState(..., sectorDeltaS: Double? = null, sectorRefS: Double? = null, sectorElapsedS: Double? = null, sectorDistanceM = 0.0)
TimingEvent.SectorCompleted(lap, sector, timeS, complete, deltaS: Double? = null, refS: Double? = null)
Core.attitudeFilter(): AttitudeFilter  // onAccel(t, ax, ay, az) m/s², onGyro(t, gx, gy, gz) rad/s, onFix(fix); state: AttitudeState
AttitudeState(levelCaptured, rollDeg, pitchDeg, summary: AttitudeSummary)
AttitudeSummary(maxRollDeg, minRollDeg, maxPitchDeg, minPitchDeg, levelWhileMoving = false)
CsvRow(..., rollDeg: Double? = null, pitchDeg: Double? = null)   // "Roll (deg)", "Pitch (deg)" after the 21 columns
Core.readAttitude(reader): AttitudeSummary?                       // max / min of those columns; null without them
```

As built:
- **Sector references.** The live timer keeps, per sector, a distance→time profile from the
  sector's start: this session's best complete time for the sector once it has one, else the
  initial reference lap's stretch for that sector (cut at its `splitDistancesM`; none when the
  reference doesn't carry one split distance per split). `sectorDeltaS` = time in the sector −
  profile time at the distance driven in it; `SectorCompleted.deltaS` = sector time − reference
  sector time (null for an incomplete sector or without a reference). A lap the timer finishes
  carries split distances when every split was passed in order.
- **Attitude filter.** Estimate = "up" in device axes. Gyro samples rotate it (bias = the gyro
  mean over the 2 s level capture when stationary); accelerometer samples (low-passed, τ 0.1 s)
  pull it towards gravity with τ 1 s (α ≈ 0.98 at 50 Hz), only when |a| is within 0.1 g of 1 g,
  the GPS longitudinal acceleration is under 0.1 g, and the car is under 3 m/s or the yaw rate
  (gyro about the estimated up) is under 2°/s; with no gyroscope the yaw test is skipped. The
  level is the mean accelerometer reading of the first 2 s; if a fix ≥ 0.5 m/s arrived in that
  window it is still used, `levelWhileMoving` is set and the recorder adds a session warning.
  Roll / pitch use the trail tracker's mount frame and signs (roll + = right side down, pitch +
  = nose up). Columns are written with one decimal, 0.0 before the level is captured.
