package dev.nullsect0r.lapboard.recorder

import dev.nullsect0r.lapboard.core.CornerAhead
import dev.nullsect0r.lapboard.core.RouteCorner
import dev.nullsect0r.lapboard.core.RouteProgress
import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.data.Units
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TurnCallsTest {
    private fun corner(n: Int, distM: Double, dir: String = "L", grade: Int = 2, onto: String? = null) =
        RouteCorner(n, distM, distM - 30, distM + 30, dir, grade, 0.0, 0.0, onto)

    private val corners = listOf(
        corner(1, 1000.0, "L", 2),
        corner(2, 2000.0, "R", 1),
        corner(3, 2060.0, "R", 2),          // 60 m after corner 2: merges at speed
        corner(4, 3000.0, "L", 4, onto = "Red Prairie Rd"),
        corner(5, 4000.0, "R", 3),
    )

    /** Progress at [s] metres along a straight route with the corners above. */
    private fun at(s: Double, on: Boolean = true, off: Boolean = false): RouteProgress {
        val next = corners.filter { it.distM > s }.take(3).map { CornerAhead(it, (it.startM - s).coerceAtLeast(0.0), it.distM - s) }
        return RouteProgress(s, if (on) 3.0 else 80.0, on, off, "Rock Creek Rd", next, s / 5000, 5000 - s, 0.0)
    }

    @Test fun phrases() {
        assertEquals("Sharp left", TurnPhrases.banner(corner(1, 0.0, "L", 2)))
        assertEquals("Hairpin right", TurnPhrases.banner(corner(1, 0.0, "R", 1)))
        assertEquals("Easy left", TurnPhrases.banner(corner(1, 0.0, "L", 5)))
        assertEquals("Slight right", TurnPhrases.banner(corner(1, 0.0, "R", 6)))
        assertEquals("Left onto Red Prairie Rd", TurnPhrases.banner(corner(1, 0.0, "L", 6, "Red Prairie Road")))
        assertEquals("Left onto SW Rock Creek Rd", TurnPhrases.banner(corner(1, 0.0, "L", 6, "Southwest Rock Creek Road")))
        assertEquals("Hairpin right onto Salmon River Hwy", TurnPhrases.banner(corner(1, 0.0, "R", 1, "Salmon River Highway")))
        // spoken: names said in full
        assertEquals("Left onto Red Prairie Road", TurnPhrases.spokenCorner(corner(1, 0.0, "L", 6, "Red Prairie Rd")))
        assertEquals("Southwest Rock Creek Road", TurnPhrases.spokenRoad("SW Rock Creek Rd"))
        assertEquals("Highway 18", TurnPhrases.spokenRoad("Hwy 18"))
        assertEquals("Three left into two right", TurnPhrases.merged(corner(1, 0.0, "L", 3), corner(2, 0.0, "R", 2)))
        assertEquals("Hairpin left into four right", TurnPhrases.merged(corner(1, 0.0, "L", 1), corner(2, 0.0, "R", 4)))
        assertEquals("Left onto Harmony Road, then sharp right", TurnPhrases.merged(corner(1, 0.0, "L", 6, "Harmony Rd"), corner(2, 0.0, "R", 2)))
    }

    @Test fun distances() {
        // feet rounded to 50, metres to 25, nothing when it's right there
        assertEquals("400", TurnPhrases.distance(122.0, Units.MPH))
        assertEquals("450", TurnPhrases.distance(130.0, Units.MPH))
        assertNull(TurnPhrases.distance(20.0, Units.MPH))
        assertEquals("125", TurnPhrases.distance(130.0, Units.KMH))
        assertNull(TurnPhrases.distance(20.0, Units.KMH))
        assertEquals("Sharp left, 400", TurnPhrases.call(corner(1, 0.0), 122.0, Units.MPH))
        // banner countdown
        assertEquals("now", TurnPhrases.countdown(25.0, Units.MPH))
        assertEquals("400 ft", TurnPhrases.countdown(122.0, Units.MPH))
        assertEquals("0.6 mi", TurnPhrases.countdown(1000.0, Units.MPH))
        assertEquals("120 m", TurnPhrases.countdown(122.0, Units.KMH))
        assertEquals("1.5 km", TurnPhrases.countdown(1500.0, Units.KMH))
    }

    @Test fun callsEachCornerOnceAtTheLead() {
        val c = TurnCaller(5, Units.MPH)
        val v = 20.0 // m/s: 5 s = 100 m before the corner's start
        val said = ArrayList<Pair<Double, String>>()
        var s = 0.0
        while (s < 4500) { c.onProgress(at(s), v)?.let { said += s to it }; s += v }
        // corner 1 starts at 970: called once, about 100 m before
        val first = said.first()
        assertTrue("called at ${first.first}", first.first in 860.0..880.0)
        assertTrue(first.second, first.second.startsWith("Sharp left, "))
        // corners 2 and 3 are 3 s apart at 20 m/s: one merged call
        assertTrue(said.any { it.second.startsWith("Hairpin right into two right") })
        assertTrue(said.none { it.second.startsWith("Sharp right") })
        assertTrue(said.any { it.second.startsWith("Left onto Red Prairie Road") })
        assertTrue(said.any { it.second.startsWith("Tight right") })
        assertEquals(4, said.size)
    }

    @Test fun easyBendsAboveTheGradeStayQuiet() {
        val c = TurnCaller(5, Units.MPH, maxGrade = 3)
        val said = ArrayList<String>()
        var s = 0.0
        while (s < 4500) { c.onProgress(at(s), 20.0)?.let { said += it }; s += 20.0 }
        // corner 4 is a grade 4 but turns onto another road: still said; the rest are grade 1–3
        assertTrue(said.any { it.startsWith("Left onto Red Prairie Road") })
        assertEquals(4, said.size)
        val strict = TurnCaller(5, Units.MPH, maxGrade = 1)
        val few = ArrayList<String>()
        s = 0.0
        while (s < 4500) { strict.onProgress(at(s), 20.0)?.let { few += it }; s += 20.0 }
        // the hairpin alone (its grade-2 neighbour is too easy to merge in), and the road turn
        assertEquals(listOf("Hairpin right", "Left onto Red Prairie Road"), few.map { it.substringBefore(",") })
    }

    @Test fun waitingCallsGoStale() {
        // corner 1 starts at 970 m; at 20 m/s, 1.5 s = 30 m
        assertTrue(!TurnCaller.isStale(1, at(900.0), 20.0))      // 70 m = 3.5 s: still worth saying
        assertTrue(TurnCaller.isStale(1, at(945.0), 20.0))       // 25 m = 1.25 s: too late
        assertTrue(TurnCaller.isStale(1, at(980.0), 20.0))       // inside the corner, past its start
        assertTrue(TurnCaller.isStale(1, at(1200.0), 20.0))      // passed (no longer ahead)
        assertTrue(!TurnCaller.isStale(1, at(945.0), 10.0))      // 25 m at 10 m/s = 2.5 s: fine
        assertTrue(TurnCaller.isStale(1, at(900.0, on = false, off = true), 20.0))
        assertTrue(!TurnCaller.isStale(1, null, 20.0))           // nothing to judge by: say it

        // a lap call is being said; the turn call queued behind it comes up too late and is dropped
        val planner = AlertPlanner(AlertSettings(false, false, true, false, Units.MPH, speakTurns = true, callLeadS = 5))
        val q = SpeechQueue()
        planner.onEvent(TimingEvent.LapCompleted(1, 88.9, true)).filterIsInstance<AlertAction.Say>().forEach(q::add)
        val turn = planner.onRoute(at(880.0), 20.0).filterIsInstance<AlertAction.Say>().single()
        assertEquals(1, turn.corner)
        q.add(turn)
        planner.onEvent(TimingEvent.SectorCompleted(2, 1, 30.0, true)).filterIsInstance<AlertAction.Say>().forEach(q::add)
        assertEquals("Lap 1, 1 28 point 9", q.next { false }!!.text) // first in, first said
        // by the time the lap call ends the car is 20 m from corner 1: the call is skipped, the rest still said
        val now = at(950.0)
        val after = q.next { c -> TurnCaller.isStale(c, now, 20.0) }
        assertTrue(after == null || after.corner == null)
        assertEquals(0, q.size)
        // in time: said
        val q2 = SpeechQueue()
        q2.add(turn)
        assertEquals(turn, q2.next { c -> TurnCaller.isStale(c, at(890.0), 20.0) })
    }

    @Test fun slowSpeedStillCallsAt60m() {
        val c = TurnCaller(5, Units.KMH)
        var firstAt: Double? = null
        var s = 0.0
        while (s < 1000 && firstAt == null) { if (c.onProgress(at(s), 5.0) != null) firstAt = s; s += 5.0 }
        // 5 m/s × 5 s = 25 m, but never under 60 m: the call comes 60 m before corner 1's start (970)
        assertEquals(910.0, firstAt!!, 5.0)
    }

    @Test fun silentOffRouteAndTooLate() {
        val c = TurnCaller(5, Units.MPH)
        assertNull(c.onProgress(at(900.0, on = false, off = true), 20.0))
        // joining the route inside the corner: nothing said for it
        assertNull(c.onProgress(at(1000.0 - 5), 20.0))
    }

    @Test fun loopsCallAgainNextLap() {
        val c = TurnCaller(5, Units.MPH)
        assertTrue(c.onProgress(at(880.0), 20.0) != null)
        assertNull(c.onProgress(at(890.0), 20.0))
        // a lap later (the same corner far ahead again, then close)
        c.onProgress(RouteProgress(0.0, 3.0, true, false, "", listOf(CornerAhead(corners[0], 970.0, 1000.0)), 0.0, 0.0, 0.0), 20.0)
        assertTrue(c.onProgress(at(880.0), 20.0) != null)
    }

    @Test fun plannerQueuesTurnCallsOnlyWhenOn() {
        val off = AlertPlanner(AlertSettings(false, false, true, false))
        assertTrue(off.onRoute(at(880.0), 20.0).isEmpty())
        val on = AlertPlanner(AlertSettings(false, false, true, false, Units.MPH, speakTurns = true, callLeadS = 5))
        // a lap call first, then the turn call: Alerts speaks them in order (QUEUE_ADD), so the turn waits
        val lap = on.onEvent(TimingEvent.LapCompleted(1, 88.9, true))
        val turn = on.onRoute(at(880.0), 20.0)
        assertEquals(listOf(AlertAction.Say("Lap 1, 1 28 point 9")), lap)
        assertEquals(1, turn.size)
        assertTrue(AlertSettings(false, false, false, false, speakTurns = true).any)
    }
}
