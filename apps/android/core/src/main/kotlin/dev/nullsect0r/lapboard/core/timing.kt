package dev.nullsect0r.lapboard.core

import kotlin.math.roundToLong
import kotlin.math.sqrt

// Timing rules shared by live and offline timing. They mirror the Python worker
// (apps/worker/lapboard_worker/overlay.py: point_passes / apply_definition) so the app, the
// website and the overlay video agree on every lap.

/** A pass is rejected when the car's heading is further than this from the point's heading. */
internal const val HEADING_TOLERANCE_DEG = 45.0

/** One visit of a point can't trigger twice: passes closer together than this are dropped. */
internal const val MIN_GAP_S = 8.0

/** Passes slower than this (pit lane, parking) don't count. */
internal const val MIN_SPEED_MPS = 3.0

/** Kinds of timing point. Declaration order is the tie-break for simultaneous passes and matches
 *  the worker's ("F" < "S" < "X"), so a segment whose start and finish coincide closes the old run
 *  before opening the next. */
internal enum class PointKind { FINISH, START, SPLIT }

/** A pass of a timing point. [split] is the 1-based split number for [PointKind.SPLIT], else 0.
 *  [odoM] is the odometer at the pass (live timing only). */
internal data class Pass(val t: Double, val kind: PointKind, val split: Int, val odoM: Double = 0.0)

internal val passOrder: Comparator<Pass> = compareBy<Pass>({ it.t }, { it.kind.ordinal }, { it.split })

/** A change of (lap, sector) at time t; the worker's `sector_marks`. */
internal data class Mark(val t: Double, val lap: Int, val sector: Int)

/** The timing points of a definition with their kinds. */
internal fun timingPoints(d: TrackDefinition): List<Triple<TimingPoint, PointKind, Int>> = buildList {
    add(Triple(d.finish, PointKind.FINISH, 0))
    if (d.mode == TrackMode.SEGMENT && d.start != null) add(Triple(d.start, PointKind.START, 0))
    d.splits.forEachIndexed { i, sp -> add(Triple(sp, PointKind.SPLIT, i + 1)) }
}

/** Whether a closest approach counts as a pass (heading and speed rules; the gap rule is separate). */
internal fun passAccepted(p: TimingPoint, headingDeg: Double?, speedMps: Double): Boolean {
    val want = p.headingDeg
    if (want != null && (headingDeg == null || headingDiff(headingDeg, want) > HEADING_TOLERANCE_DEG)) return false
    return speedMps >= MIN_SPEED_MPS
}

/**
 * Turns time-ordered passes into laps, sectors and events: the state machine of the worker's
 * `apply_definition`. Circuit: every finish pass ends a lap and starts the next (lap 0 = out lap).
 * Segment: a start pass opens a run, a finish pass closes it. A split only counts when it moves
 * the sector forward; skipping a split makes the sector that spans it incomplete.
 */
internal class LapSequencer(private val mode: TrackMode, private val nSplits: Int) {
    private val nSectors = nSplits + 1
    val marks = mutableListOf(Mark(0.0, 0, 0))
    val lapStarts = linkedMapOf(0 to 0.0)
    val lapTimes = linkedMapOf<Int, Double>()

    var lap = 0
        private set
    var sector = 0
        private set
    var bestS: Double? = null
        private set
    var lastS: Double? = null
        private set
    private var running = false

    /** True while a lap (circuit, lap ≥ 1) or a run (segment) is being timed. */
    val timing: Boolean get() = if (mode == TrackMode.SEGMENT) running else lap >= 1
    val lapStartS: Double get() = lapStarts[lap] ?: 0.0

    /** Feeds one pass; [toNanos] maps pass time to elapsedRealtimeNanos for LapStarted. */
    fun onPass(p: Pass, toNanos: (Double) -> Long = { (it * 1e9).roundToLong() }): List<TimingEvent> {
        val ev = mutableListOf<TimingEvent>()
        val t = p.t
        fun sectorDone(next: Int) {
            ev += TimingEvent.SectorCompleted(lap, sector, t - marks.last().t, complete = next == sector + 1)
        }
        fun lapDone(): Double {
            val time = t - lapStartS
            lapTimes[lap] = time
            lastS = time
            return time
        }
        fun startLap() {
            lap += 1
            sector = 1
            lapStarts[lap] = t
            marks += Mark(t, lap, 1)
            ev += TimingEvent.LapStarted(lap, toNanos(t))
        }
        when (mode) {
            TrackMode.SEGMENT -> when (p.kind) {
                PointKind.START -> if (!running) {
                    running = true
                    startLap()
                }
                PointKind.SPLIT -> if (running && p.split + 1 > sector) advanceSector(p, ::sectorDone)
                PointKind.FINISH -> if (running) {
                    sectorDone(nSectors + 1)
                    val time = lapDone()
                    bestS = minOf(bestS ?: time, time)
                    running = false
                    // closes the run's last sector; the idle stretch after it isn't a lap
                    marks += Mark(t, lap, nSplits + 2)
                    ev += TimingEvent.RunFinished(lap, time)
                }
            }
            TrackMode.CIRCUIT -> when (p.kind) {
                PointKind.FINISH -> {
                    if (lap >= 1) {
                        sectorDone(nSectors + 1)
                        val time = lapDone()
                        val best = bestS == null || time < bestS!!
                        if (best) bestS = time
                        ev += TimingEvent.LapCompleted(lap, time, best)
                    }
                    startLap()
                }
                PointKind.SPLIT -> if (lap >= 1 && p.split + 1 > sector) advanceSector(p, ::sectorDone)
                PointKind.START -> Unit
            }
        }
        return ev
    }

    private fun advanceSector(p: Pass, sectorDone: (Int) -> Unit) {
        sectorDone(p.split + 1)
        sector = p.split + 1
        marks += Mark(p.t, lap, sector)
    }
}

/** Segment with no start point: a run starts on movement (docs/spec/modes.md). */
internal const val MOVE_STILL_MPS = 1.0
internal const val MOVE_STILL_S = 2.0
internal const val MOVE_GO_MPS = 3.0

/**
 * Start-on-movement for segment definitions without a start point: the first fix with speed
 * ≥ 3 m/s after at least 2 s at < 1 m/s (2 s from the first to the last slow fix of a stretch).
 * Only arms while no run is being timed; the start is at that fix's time.
 */
internal class MovementStart {
    private var slowFrom: Double? = null
    private var armed = false

    /** Feeds one fix (time t s, speed v); returns true when a run starts at t. */
    fun onFix(t: Double, v: Double, timing: Boolean): Boolean {
        if (timing) { slowFrom = null; armed = false; return false }
        if (v < MOVE_STILL_MPS) {
            val from = slowFrom ?: t.also { slowFrom = it }
            if (t - from >= MOVE_STILL_S - 1e-9) armed = true
            return false
        }
        slowFrom = null
        if (armed && v >= MOVE_GO_MPS) { armed = false; return true }
        return false
    }
}

internal fun startsOnMovement(d: TrackDefinition) = d.mode == TrackMode.SEGMENT && d.start == null

/**
 * Watches one timing point on the live fix stream. A visit is a run of straight fix-to-fix
 * segments that touch the point's circle; its pass is the closest approach over the visit,
 * reported once the car leaves the circle again.
 */
private class PointWatcher(val point: TimingPoint, val kind: PointKind, val split: Int) {
    private val proj = LocalProjection(point.lat, point.lon)
    private var inVisit = false
    private var bestD = Double.MAX_VALUE
    private var bestT = 0.0
    private var bestHeading: Double? = null
    private var bestSpeed = 0.0
    private var bestOdo = 0.0
    private var lastPassT = Double.NEGATIVE_INFINITY

    /** Segment from fix a (time ta, odometer odoA) to fix b; segLenM is its length. */
    fun onSegment(a: Fix, b: Fix, ta: Double, tb: Double, odoA: Double, segLenM: Double): Pass? {
        val ax = proj.x(a.lon); val ay = proj.y(a.lat)
        val dx = proj.x(b.lon) - ax; val dy = proj.y(b.lat) - ay
        val len2 = dx * dx + dy * dy
        val u = if (len2 <= 1e-12) 0.0 else (-(ax * dx + ay * dy) / len2).coerceIn(0.0, 1.0)
        val cx = ax + u * dx; val cy = ay + u * dy
        val d = sqrt(cx * cx + cy * cy)
        if (d <= point.radiusM) {
            if (!inVisit) {
                inVisit = true
                bestD = Double.MAX_VALUE
            }
            if (d < bestD) {
                bestD = d
                bestT = ta + u * (tb - ta)
                bestSpeed = a.speedMps + u * (b.speedMps - a.speedMps)
                bestOdo = odoA + u * segLenM
                bestHeading = when {
                    a.headingDeg != null && b.headingDeg != null -> lerpHeading(a.headingDeg, b.headingDeg, u)
                    len2 > 0.25 -> bearingDeg(a.lat, a.lon, b.lat, b.lon)
                    else -> a.headingDeg ?: b.headingDeg
                }
            }
        }
        if (!inVisit || proj.dist(b.lat, b.lon) <= point.radiusM) return null
        // left the circle: the visit is over
        inVisit = false
        if (!passAccepted(point, bestHeading, bestSpeed) || bestT - lastPassT < MIN_GAP_S) return null
        lastPassT = bestT
        return Pass(bestT, kind, split, bestOdo)
    }
}

/**
 * Live lap timer. Feed every GPS fix in order; crossings are interpolated on the straight segment
 * between consecutive fixes. Times inside are seconds since the first fix.
 *
 * Predicted lap and delta come from a distance→time reference: the [initialReference] until the
 * session sets a faster lap, then the session best.
 */
internal class LiveTimer(private val definition: TrackDefinition, initialReference: ReferenceLapData?) : Timer {
    private val watchers = timingPoints(definition).map { (p, k, i) -> PointWatcher(p, k, i) }
    private val seq = LapSequencer(definition.mode, definition.splits.size)
    private val movement = if (startsOnMovement(definition)) MovementStart() else null
    private val nSectors = definition.sectorCount

    private var t0Nanos = 0L
    private var prev: Fix? = null
    private var prevT = 0.0
    private var odoM = 0.0

    private var lapStartOdo = 0.0
    /** (time, odometer) of the fixes since the current lap started, for its reference profile. */
    private val lapTrace = ArrayList<Pair<Double, Double>>()
    /** Lap distance at each split passed in order on the current lap. */
    private val lapSplitOdo = ArrayList<Double>()
    private var sessionBestRef: ReferenceLapData? = null
    private var reference: ReferenceLapData? = initialReference?.takeIf { it.timesS.size >= 2 }

    // Per-sector references (distance from the sector's start → time from its start), index = sector − 1:
    // this session's best for the sector, else the initial reference lap's.
    private val initialSectorRefs: Array<ReferenceLapData?> = sectorProfiles(reference, nSectors)
    private val sessionSectorRefs = arrayOfNulls<ReferenceLapData>(nSectors)
    private var sectorStartT = 0.0
    private var sectorStartOdo = 0.0

    override var state: LiveState = LiveState.IDLE
        private set

    override fun bestLapReference(): ReferenceLapData? = sessionBestRef

    private fun sectorRef(sector: Int): ReferenceLapData? =
        if (sector in 1..nSectors) sessionSectorRefs[sector - 1] ?: initialSectorRefs[sector - 1] else null

    override fun onFix(fix: Fix): List<TimingEvent> {
        val a = prev
        if (a == null) {
            t0Nanos = fix.tNanos
            prev = fix
            prevT = 0.0
            lapTrace += 0.0 to 0.0
            movement?.onFix(0.0, fix.speedMps, seq.timing)
            state = snapshot(0.0)
            return emptyList()
        }
        val t = (fix.tNanos - t0Nanos) / 1e9
        if (t <= prevT) return emptyList() // duplicate or out-of-order fix
        val seg = haversine(a.lat, a.lon, fix.lat, fix.lon)
        val found = watchers.mapNotNull { it.onSegment(a, fix, prevT, t, odoM, seg) }.toMutableList()
        odoM += seg
        // a finish found on this segment closes the run before movement can open the next one
        val timingAfterPasses = if (found.any { it.kind == PointKind.FINISH }) false else seq.timing
        if (movement?.onFix(t, fix.speedMps, timingAfterPasses) == true) found += Pass(t, PointKind.START, 0, odoM)
        val passes = found.sortedWith(passOrder)
        prev = fix
        prevT = t

        val events = mutableListOf<TimingEvent>()
        for (p in passes) {
            val wasLap = seq.lap
            val wasSector = seq.sector
            val raw = seq.onPass(p) { t0Nanos + (it * 1e9).roundToLong() }
            if (raw.isEmpty()) continue
            val ev = raw.map { e -> if (e is TimingEvent.SectorCompleted) onSectorDone(e, p) else e }
            ev.filterIsInstance<TimingEvent.LapCompleted>().forEach { onLapDone(p, it.timeS) }
            ev.filterIsInstance<TimingEvent.RunFinished>().forEach { onLapDone(p, it.timeS) }
            if (seq.lap != wasLap) {
                // a new lap / run started at this pass
                // fixes already past the crossing (the pass is reported on leaving the circle) belong to it
                lapStartOdo = p.odoM
                lapSplitOdo.clear()
                val carried = lapTrace.filter { it.first > p.t }
                lapTrace.clear()
                lapTrace += p.t to p.odoM
                lapTrace += carried
            } else if (seq.sector == wasSector + 1 && lapSplitOdo.size == wasSector - 1) {
                lapSplitOdo += p.odoM - lapStartOdo
            }
            if (seq.lap != wasLap || seq.sector != wasSector) {
                sectorStartT = p.t
                sectorStartOdo = p.odoM
            }
            events += ev
        }
        lapTrace += t to odoM
        state = snapshot(t)
        return events
    }

    /** Adds the delta against the sector's reference, then keeps the sector as this session's best when it is. */
    private fun onSectorDone(e: TimingEvent.SectorCompleted, end: Pass): TimingEvent.SectorCompleted {
        if (!e.complete || e.sector !in 1..nSectors) return e
        val ref = sectorRef(e.sector)
        val out = e.copy(deltaS = ref?.let { e.timeS - it.lapTimeS }, refS = ref?.lapTimeS)
        val startT = end.t - e.timeS
        val pts = buildList {
            add(startT to sectorStartOdo)
            lapTrace.filter { it.first > startT && it.first < end.t }.forEach { add(it) }
            add(end.t to end.odoM)
        }
        val profile = ReferenceLapData(
            DoubleArray(pts.size) { (pts[it].second - sectorStartOdo).coerceAtLeast(0.0) },
            DoubleArray(pts.size) { pts[it].first - startT },
        )
        val best = sessionSectorRefs[e.sector - 1]
        if (best == null || e.timeS < best.lapTimeS) sessionSectorRefs[e.sector - 1] = profile
        return out
    }

    /** Records the finished lap's profile and promotes it to the reference when it's the fastest. */
    private fun onLapDone(end: Pass, timeS: Double) {
        val startT = end.t - timeS
        val pts = buildList {
            add(startT to lapStartOdo)
            lapTrace.filter { it.first > startT && it.first < end.t }.forEach { add(it) }
            add(end.t to end.odoM)
        }
        val ref = ReferenceLapData(
            DoubleArray(pts.size) { pts[it].second - lapStartOdo },
            DoubleArray(pts.size) { pts[it].first - startT },
            if (lapSplitOdo.size == definition.splits.size) lapSplitOdo.toDoubleArray() else DoubleArray(0),
        )
        if (sessionBestRef == null || timeS < sessionBestRef!!.lapTimeS) sessionBestRef = ref
        val cur = reference
        if (cur == null || timeS < cur.lapTimeS) reference = ref
    }

    private fun snapshot(t: Double): LiveState {
        // out lap (circuit) or between runs (segment): lap stays at the last run number
        if (!seq.timing) return LiveState(seq.lap, 0, null, seq.lastS, seq.bestS, null, null, 0.0)
        val elapsed = t - seq.lapStartS
        val dist = odoM - lapStartOdo
        val ref = reference
        val delta = ref?.let { elapsed - refTimeAt(it, dist) }
        val secRef = sectorRef(seq.sector)
        val secElapsed = t - sectorStartT
        val secDist = odoM - sectorStartOdo
        return LiveState(
            lap = seq.lap,
            sector = seq.sector,
            lapElapsedS = elapsed,
            lastLapS = seq.lastS,
            bestLapS = seq.bestS,
            predictedLapS = delta?.let { ref.lapTimeS + it },
            deltaS = delta,
            lapDistanceM = dist,
            sectorDeltaS = secRef?.let { secElapsed - refTimeAt(it, secDist) },
            sectorRefS = secRef?.lapTimeS,
            sectorElapsedS = secElapsed,
            sectorDistanceM = secDist,
        )
    }
}

/**
 * Splits a lap reference into per-sector profiles (distance and time from each sector's start).
 * All slots empty when the reference doesn't carry one split distance per split.
 */
internal fun sectorProfiles(ref: ReferenceLapData?, nSectors: Int): Array<ReferenceLapData?> {
    val out = arrayOfNulls<ReferenceLapData>(nSectors)
    if (ref == null || ref.timesS.size < 2 || ref.splitDistancesM.size != nSectors - 1) return out
    val d = ref.distancesM
    val bounds = doubleArrayOf(0.0) + ref.splitDistancesM + d.last()
    for (k in 0 until nSectors) {
        val a = bounds[k]
        val b = bounds[k + 1]
        if (b <= a) continue
        val ta = refTimeAt(ref, a)
        val dist = arrayListOf(0.0)
        val time = arrayListOf(0.0)
        for (i in d.indices) if (d[i] > a && d[i] < b) { dist += d[i] - a; time += ref.timesS[i] - ta }
        dist += b - a; time += refTimeAt(ref, b) - ta
        out[k] = ReferenceLapData(dist.toDoubleArray(), time.toDoubleArray())
    }
    return out
}

internal fun newLiveTimer(definition: TrackDefinition, reference: ReferenceLapData?): Timer = LiveTimer(definition, reference)

/** Distance→time profile of the fixes between two instants (positions interpolated at both ends). */
internal fun buildReference(fixes: List<Fix>, startNanos: Long, endNanos: Long, splitNanos: List<Long> = emptyList()): ReferenceLapData {
    require(endNanos > startNanos) { "reference end must be after its start" }
    val sorted = fixes.sortedBy { it.tNanos }
    fun at(tn: Long): Pair<Double, Double> {
        val i = sorted.indexOfFirst { it.tNanos >= tn }
        return when {
            sorted.isEmpty() -> 0.0 to 0.0
            i <= 0 -> sorted.first().lat to sorted.first().lon
            else -> {
                val a = sorted[i - 1]; val b = sorted[i]
                val u = (tn - a.tNanos).toDouble() / (b.tNanos - a.tNanos)
                (a.lat + u * (b.lat - a.lat)) to (a.lon + u * (b.lon - a.lon))
            }
        }
    }
    val pts = buildList {
        add(Triple(startNanos, at(startNanos).first, at(startNanos).second))
        sorted.filter { it.tNanos in (startNanos + 1) until endNanos }.forEach { add(Triple(it.tNanos, it.lat, it.lon)) }
        add(Triple(endNanos, at(endNanos).first, at(endNanos).second))
    }
    val dist = DoubleArray(pts.size)
    for (k in 1 until pts.size) {
        dist[k] = dist[k - 1] + haversine(pts[k - 1].second, pts[k - 1].third, pts[k].second, pts[k].third)
    }
    val times = DoubleArray(pts.size) { (pts[it].first - startNanos) / 1e9 }
    // lap distance at each split time: the time→distance profile read the other way
    val splits = DoubleArray(splitNanos.size) { k ->
        val ts = (splitNanos[k] - startNanos) / 1e9
        when {
            ts <= 0 -> 0.0
            ts >= times.last() -> dist.last()
            else -> {
                var i = 1
                while (i < times.size - 1 && times[i] < ts) i++
                val span = times[i] - times[i - 1]
                if (span <= 0) dist[i] else dist[i - 1] + (ts - times[i - 1]) / span * (dist[i] - dist[i - 1])
            }
        }
    }
    return ReferenceLapData(dist, times, splits)
}

/**
 * Reference from a line with a time per point (from the lap's start) and the sector of each point
 * (the server's track line): distance is summed along the points; a split sits between the two
 * points where the sector number steps up. Split distances are left empty unless the sectors step
 * through 1..[sectorCount] in order. Null when there's no usable line.
 */
internal fun lineReference(lat: DoubleArray, lon: DoubleArray, timesS: DoubleArray, sectors: IntArray, sectorCount: Int): ReferenceLapData? {
    val n = minOf(lat.size, lon.size, timesS.size)
    if (n < 2) return null
    val dist = DoubleArray(n)
    for (i in 1 until n) dist[i] = dist[i - 1] + haversine(lat[i - 1], lon[i - 1], lat[i], lon[i])
    val times = DoubleArray(n) { timesS[it] - timesS[0] }
    for (i in 1 until n) if (times[i] < times[i - 1]) return null
    if (times.last() <= 0) return null
    val splits = ArrayList<Double>()
    var ok = sectors.size >= n && sectors[0] == 1
    if (ok) {
        var cur = 1
        for (i in 1 until n) {
            val s = sectors[i]
            if (s == cur) continue
            if (s != cur + 1) { ok = false; break }
            splits += (dist[i - 1] + dist[i]) / 2
            cur = s
        }
        ok = ok && splits.size == sectorCount - 1
    }
    return ReferenceLapData(dist, times, if (ok) splits.toDoubleArray() else DoubleArray(0))
}

/** Reference time at a lap distance: linear between profile points, clamped to the lap's ends. */
internal fun refTimeAt(ref: ReferenceLapData, distanceM: Double): Double {
    val d = ref.distancesM
    val t = ref.timesS
    if (d.isEmpty()) return 0.0
    if (distanceM <= d[0]) return t[0]
    if (distanceM >= d[d.size - 1]) return t[t.size - 1]
    // first index with d[i] >= distanceM
    var lo = 0
    var hi = d.size - 1
    while (lo < hi) {
        val mid = (lo + hi) ushr 1
        if (d[mid] < distanceM) lo = mid + 1 else hi = mid
    }
    val span = d[lo] - d[lo - 1]
    if (span <= 0) return t[lo]
    return t[lo - 1] + (distanceM - d[lo - 1]) / span * (t[lo] - t[lo - 1])
}
