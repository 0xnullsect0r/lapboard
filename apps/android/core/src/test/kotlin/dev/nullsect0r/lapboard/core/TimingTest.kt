package dev.nullsect0r.lapboard.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class TimingTest {
    private val c = Circle()

    /** Finish at the top, splits at 90/180/270 degrees. */
    private fun circuit(finishHeading: Double? = null, split2: TimingPoint = c.point(180.0)) = TrackDefinition(
        TrackMode.CIRCUIT, null, c.point(0.0, headingDeg = finishHeading), listOf(c.point(90.0), split2, c.point(270.0)),
    )

    // 20° before the finish, then 5 laps and a bit
    private val fixes = c.fixes(startDeg = -20.0, durationS = 5 * c.lapS + 20)

    private fun replay(d: TrackDefinition, fx: List<Fix> = fixes, ref: ReferenceLapData? = null): Pair<Timer, List<TimingEvent>> {
        val timer = Core.liveTimer(d, ref)
        return timer to fx.flatMap { timer.onFix(it) }
    }

    @Test
    fun `circle laps offline`() {
        val a = Core.analyze(fixes, circuit())
        val timed = a.laps.filter { it.timeS != null }
        assertEquals(5, timed.size)
        timed.forEach { assertEquals(125.66, it.timeS!!, 0.05) }
        assertEquals(0, a.laps.first().num)
        assertEquals(20, a.sectors.size)
        assertTrue(a.sectors.all { it.complete })
        a.sectors.forEach { assertEquals(125.66 / 4, it.timeS, 0.05) }
        assertEquals(timed.minOf { it.timeS!! }, a.bestLapS)
        assertEquals(25.0, a.vmaxMps, 0.01)
        assertEquals(25.0 * (5 * c.lapS + 20), a.distanceM, 30.0)
    }

    @Test
    fun `circle laps live`() {
        val (timer, ev) = replay(circuit())
        val laps = ev.filterIsInstance<TimingEvent.LapCompleted>()
        assertEquals(5, laps.size)
        laps.forEach { assertEquals(125.66, it.timeS, 0.05) }
        assertTrue(laps.first().isSessionBest)
        assertEquals(6, ev.filterIsInstance<TimingEvent.LapStarted>().size)
        val sectors = ev.filterIsInstance<TimingEvent.SectorCompleted>()
        assertEquals(20, sectors.size)
        assertTrue(sectors.all { it.complete })
        assertEquals(listOf(1, 2, 3, 4), sectors.take(4).map { it.sector })
        // the lap-1 start is interpolated between fixes, ~0.8 s after the first fix
        val start = ev.filterIsInstance<TimingEvent.LapStarted>().first()
        assertEquals(5.0 + 20.0 / 360 * c.lapS, start.tNanos / 1e9, 0.05)

        val s = timer.state
        assertEquals(6, s.lap)
        assertNotNull(s.lapElapsedS)
        assertEquals(laps.minOf { it.timeS }, s.bestLapS)
        // later laps are timed against the session best: delta ≈ 0, prediction ≈ lap time
        assertEquals(0.0, s.deltaS!!, 0.1)
        assertEquals(125.66, s.predictedLapS!!, 0.1)
        assertEquals(s.lapElapsedS!! * 25.0, s.lapDistanceM, 2.0)
        val ref = timer.bestLapReference()!!
        assertEquals(laps.minOf { it.timeS }, ref.lapTimeS, 1e-9)
        // synthetic metres use 111.32 km per degree, haversine the mean Earth radius: 0.1 % apart
        assertEquals(2 * Math.PI * 500, ref.distancesM.last(), 8.0)
    }

    @Test
    fun `provided reference drives delta from the first lap`() {
        // reference 5 s slower than this car over the same lap
        val slow = Circle(speedMps = c.lapS * 25.0 / (c.lapS + 5))
        val ref = Core.referenceFrom(slow.fixes(0.0, slow.lapS + 2), 5_000_000_000L, 5_000_000_000L + (slow.lapS * 1e9).toLong())
        assertEquals(slow.lapS, ref.lapTimeS, 1e-6)
        val half = fixes.takeWhile { (it.tNanos - 5_000_000_000L) / 1e9 < 20.0 / 360 * c.lapS + c.lapS / 2 }
        val (timer, _) = replay(circuit(), half, ref)
        val s = timer.state
        assertEquals(1, s.lap)
        assertEquals(-2.5, s.deltaS!!, 0.2)
        // half a lap 2.5 s up on a reference 5 s slower: predicted = reference + delta
        assertEquals(c.lapS + 2.5, s.predictedLapS!!, 0.3)
        assertNull(timer.bestLapReference())
        assertEquals(ref.lapTimeS / 2, Core.referenceTimeAt(ref, ref.distancesM.last() / 2), 0.05)
    }

    /** A reference over the same circle, [slowerBy] s slower per lap, with its split distances. */
    private fun slowReference(slowerBy: Double): ReferenceLapData {
        val slow = Circle(speedMps = c.lapS * 25.0 / (c.lapS + slowerBy))
        val t0 = 5_000_000_000L
        val splits = listOf(1, 2, 3).map { t0 + (slow.lapS * it / 4 * 1e9).toLong() }
        return Core.referenceFrom(slow.fixes(0.0, slow.lapS + 2), t0, t0 + (slow.lapS * 1e9).toLong(), splits)
    }

    @Test
    fun `reference carries split distances and sector times`() {
        val ref = slowReference(4.0)
        val quarter = ref.distancesM.last() / 4
        assertEquals(3, ref.splitDistancesM.size)
        ref.splitDistancesM.forEachIndexed { i, d -> assertEquals(quarter * (i + 1), d, 2.0) }
        assertEquals(4, ref.sectorTimesS.size)
        ref.sectorTimesS.forEach { assertEquals((c.lapS + 4) / 4, it, 0.05) }
        assertEquals(ref.lapTimeS, ref.sectorTimesS.sum(), 1e-6)
        // without split times there are no sector times
        assertEquals(0, ReferenceLapData(ref.distancesM, ref.timesS).sectorTimesS.size)
    }

    @Test
    fun `live sector delta by distance against the reference's sectors`() {
        val ref = slowReference(4.0) // each sector 1 s slower than this car
        // into lap 1 by 1.5 sectors: half-way through sector 2
        val upTo = 5.0 + 20.0 / 360 * c.lapS + c.lapS * 1.5 / 4
        val (timer, ev) = replay(circuit(), fixes.takeWhile { it.tNanos / 1e9 <= upTo }, ref)
        val s1 = ev.filterIsInstance<TimingEvent.SectorCompleted>().single()
        assertEquals(1, s1.sector)
        assertEquals(-1.0, s1.deltaS!!, 0.1)
        assertEquals((c.lapS + 4) / 4, s1.refS!!, 0.05)
        val st = timer.state
        assertEquals(2, st.sector)
        assertEquals(-0.5, st.sectorDeltaS!!, 0.15)
        assertEquals((c.lapS + 4) / 4, st.sectorRefS!!, 0.05)
        assertEquals(st.sectorElapsedS!! * 25.0, st.sectorDistanceM, 3.0)
    }

    @Test
    fun `sector delta uses this session's best sector once it has one`() {
        // a lap at 25 m/s, then one at 20 m/s: lap 2's sectors are behind lap 1's
        val fx = ArrayList<Fix>()
        var ang = -20.0
        for (i in 0..(2.0 * c.lapS).toInt()) {
            val lapsDone = (ang + 20.0) / 360.0
            val v = if (lapsDone < 20.0 / 360 + 1.0) 25.0 else 20.0
            val (lat, lon) = c.at(ang)
            fx += Fix(5_000_000_000L + i * 1_000_000_000L, lat, lon, 100.0, v, (ang + 90.0).mod(360.0), 3.0, 0L)
            ang += Math.toDegrees(v / c.radiusM)
            if (ang > -20.0 + 360.0 * 1.6 + 20.0) break
        }
        val (timer, ev) = replay(circuit(), fx, ref = null)
        val sectors = ev.filterIsInstance<TimingEvent.SectorCompleted>()
        // lap 1 had nothing to compare with
        assertTrue(sectors.filter { it.lap == 1 }.all { it.deltaS == null })
        val lap2s1 = sectors.single { it.lap == 2 && it.sector == 1 }
        // 785 m at 20 instead of 25 m/s: 7.85 s slower
        assertEquals(c.lapS / 4 * 25.0 / 20.0 - c.lapS / 4, lap2s1.deltaS!!, 0.3)
        assertTrue(timer.state.sectorDeltaS!! > 0)
        // the reference from lap 1 knows its splits
        assertEquals(3, timer.bestLapReference()!!.splitDistancesM.size)
    }

    @Test
    fun `no reference, no sector delta`() {
        val upTo = 5.0 + 20.0 / 360 * c.lapS + c.lapS * 0.6
        val (timer, ev) = replay(circuit(), fixes.takeWhile { it.tNanos / 1e9 <= upTo })
        assertNull(timer.state.sectorDeltaS)
        assertNull(timer.state.sectorRefS)
        assertTrue(ev.filterIsInstance<TimingEvent.SectorCompleted>().all { it.deltaS == null })
    }

    @Test
    fun `reference from a line with sectors`() {
        val pts = c.fixes(0.0, c.lapS, hz = 1.0)
        val lat = pts.map { it.lat }.toDoubleArray()
        val lon = pts.map { it.lon }.toDoubleArray()
        val t = pts.map { (it.tNanos - pts[0].tNanos) / 1e9 }.toDoubleArray()
        val sec = IntArray(pts.size) { (1 + (t[it] / (c.lapS / 4)).toInt()).coerceAtMost(4) }
        val ref = Core.referenceFromLine(lat, lon, t, sec, 4)!!
        assertEquals(3, ref.splitDistancesM.size)
        ref.splitDistancesM.forEachIndexed { i, d -> assertEquals(25.0 * c.lapS * (i + 1) / 4, d, 15.0) }
        // sectors out of order: only the lap reference
        val bad = sec.copyOf().also { it[10] = 3 }
        assertEquals(0, Core.referenceFromLine(lat, lon, t, bad, 4)!!.splitDistancesM.size)
        assertNull(Core.referenceFromLine(doubleArrayOf(1.0), doubleArrayOf(1.0), doubleArrayOf(0.0), intArrayOf(1), 1))
    }

    @Test
    fun `missed split makes the spanning sector incomplete`() {
        val d = circuit(split2 = c.point(180.0, radiusM = 5.0, offsetM = 20.0))
        val a = Core.analyze(fixes, d)
        assertEquals(5, a.laps.count { it.timeS != null })
        val lap1 = a.sectors.filter { it.lap == 1 }
        assertEquals(listOf(1, 2, 4), lap1.map { it.sector })
        assertFalse(lap1.single { it.sector == 2 }.complete)
        assertTrue(lap1.single { it.sector == 1 }.complete)
        assertTrue(lap1.single { it.sector == 4 }.complete)

        val (_, ev) = replay(d)
        val live = ev.filterIsInstance<TimingEvent.SectorCompleted>().filter { it.lap == 1 }
        assertEquals(listOf(1, 2, 4), live.map { it.sector })
        assertEquals(listOf(true, false, true), live.map { it.complete })
    }

    @Test
    fun `finish heading 180 degrees off gives no laps`() {
        val d = circuit(finishHeading = 270.0) // travel at the top is 90 (east)
        val a = Core.analyze(fixes, d)
        assertEquals(listOf(0), a.laps.map { it.num })
        assertTrue(a.sectors.isEmpty())
        assertNull(a.bestLapS)
        val (timer, ev) = replay(d)
        assertTrue(ev.isEmpty())
        assertEquals(0, timer.state.lap)

        // the right heading (within 45°) times normally
        assertEquals(5, Core.analyze(fixes, circuit(finishHeading = 120.0)).laps.count { it.timeS != null })
    }

    @Test
    fun `slow passes and repeat passes are ignored`() {
        val crawl = Circle(radiusM = 30.0, speedMps = 2.0) // 2 m/s: under the speed floor
        val d = TrackDefinition(TrackMode.CIRCUIT, null, crawl.point(0.0), emptyList())
        assertNull(Core.analyze(crawl.fixes(-20.0, 400.0), d).bestLapS)
        // a 30 m-radius circle at 25 m/s laps in 7.5 s: every other pass falls inside the 8 s gap
        val tight = Circle(radiusM = 30.0)
        val laps = Core.analyze(tight.fixes(-40.0, 60.0, hz = 10.0), TrackDefinition(TrackMode.CIRCUIT, null, tight.point(0.0), emptyList()))
            .laps.mapNotNull { it.timeS }
        assertTrue(laps.isNotEmpty())
        assertTrue(laps.all { it >= MIN_GAP_S })
    }

    @Test
    fun `segment runs`() {
        val d = TrackDefinition(TrackMode.SEGMENT, c.point(0.0), c.point(180.0), listOf(c.point(90.0)))
        val a = Core.analyze(fixes, d)
        val runs = a.laps.filter { it.timeS != null }
        assertEquals(5, runs.size)
        runs.forEach { assertEquals(c.lapS / 2, it.timeS!!, 0.05) }
        runs.forEach { assertEquals(it.startS + it.timeS!!, it.endS!!, 1e-9) }
        assertEquals(10, a.sectors.size)
        assertTrue(a.sectors.all { it.complete && it.sector in 1..2 })

        val (timer, ev) = replay(d)
        val fin = ev.filterIsInstance<TimingEvent.RunFinished>()
        assertEquals(5, fin.size)
        fin.forEach { assertEquals(c.lapS / 2, it.timeS, 0.05) }
        assertTrue(ev.none { it is TimingEvent.LapCompleted })
        assertEquals(10, ev.filterIsInstance<TimingEvent.SectorCompleted>().size)
        // the fixes end just past the start (-20° + 5 laps + 20 s): run 6 is under way
        assertEquals(6, timer.state.lap)
        assertEquals(1, timer.state.sector)
        assertNotNull(timer.state.lapElapsedS)
        assertEquals(c.lapS / 2, timer.state.lastLapS!!, 0.05)
    }

    @Test
    fun `layout key matches the worker format`() {
        val d = TrackDefinition(TrackMode.CIRCUIT, null, TimingPoint(45.1093, -123.432089), listOf(TimingPoint(45.146349, -123.464804)))
        assertEquals("def:circuit||45.10930,-123.43209|45.14635,-123.46480", d.layoutKey())
    }

    @Test
    fun geo() {
        // one degree of latitude ≈ 111.2 km
        assertEquals(111_195.0, Core.distanceM(45.0, -123.0, 46.0, -123.0), 5.0)
        assertEquals(90.0, bearingDeg(0.0, 0.0, 0.0, 1.0), 1e-9)
        assertEquals(20.0, headingDiff(350.0, 10.0), 1e-9)
        assertEquals(0.0, lerpHeading(350.0, 10.0, 0.5), 1e-9)
    }
}
