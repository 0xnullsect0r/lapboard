package dev.nullsect0r.lapboard.recorder

import dev.nullsect0r.lapboard.core.DragEvent
import dev.nullsect0r.lapboard.core.DragRun
import dev.nullsect0r.lapboard.core.LiveState
import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.data.Tone
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveBatchTest {
    private val meta = LiveMeta("Log-20261203-171500", 1_796_330_100_000L, "circuit", 1L, "Willamina Loop")
    private fun pts(n: Int) = List(n) { LivePoint(1_000_000L + it * 100L, 45.1 + it * 1e-5, -123.4, 20.0 + it, 90.0, if (it % 2 == 0) 12.5 else null) }
    private val live = LiveState(3, 2, 312.4, 808.9, 808.9, 806.2, -2.7, 4000.0, sectorDeltaS = -0.42)

    @Test fun pointsCappedEvenlyKeepingTheNewest() {
        val all = pts(100)
        val c = LiveBatch.capPoints(all)
        assertEquals(25, c.size)
        assertEquals(all.first(), c.first())
        assertEquals(all.last(), c.last())
        assertTrue(c.zipWithNext().all { (a, b) -> b.utcMs > a.utcMs })
        assertEquals(10, LiveBatch.capPoints(pts(10)).size)
        assertEquals(listOf(all.last()), LiveBatch.capPoints(all, 1))
    }

    @Test fun batchMatchesTheServerShape() {
        val o = LiveBatch.build(meta, 42, pts(3), LiveSnapshot(live), listOf(
            LiveEvent.Lap(2, 808.9, true), LiveEvent.Sector(3, 1, 141.2, "pb"), LiveEvent.Drag(1, "quarter", 13.2, 46.3),
        ), ended = false)
        assertEquals("Log-20261203-171500", o.getString("liveId"))
        assertEquals(42L, o.getLong("seq"))
        assertEquals(1_796_330_100_000L, o.getLong("startedAt"))
        assertEquals("circuit", o.getString("mode"))
        assertEquals(1L, o.getLong("trackId"))
        assertEquals("Willamina Loop", o.getString("trackName"))
        assertFalse(o.getBoolean("ended"))
        val p0 = o.getJSONArray("points").getJSONArray(0)
        assertEquals(6, p0.length())
        assertEquals(1_000_000L, p0.getLong(0))
        assertEquals(12.5, p0.getDouble(5), 0.0) // roll + = right side down, as recorded
        assertTrue(o.getJSONArray("points").getJSONArray(1).isNull(5))
        val s = o.getJSONObject("state")
        assertEquals(3, s.getInt("lap")); assertEquals(2, s.getInt("sector"))
        assertEquals(806.2, s.getDouble("predictedS"), 1e-9)
        assertEquals(-0.42, s.getDouble("sectorDeltaS"), 1e-9)
        assertFalse(s.has("pitchDeg"))
        val ev = s.getJSONArray("events")
        assertEquals("""{"type":"lap","lap":2,"timeS":808.9,"best":true}""", ev.getJSONObject(0).toString().let(::sorted))
        assertEquals("pb", ev.getJSONObject(1).getString("colour"))
        assertEquals("quarter", ev.getJSONObject(2).getString("key"))
        assertEquals(46.3, ev.getJSONObject(2).getDouble("speedMps"), 1e-9)
    }

    /** Key order of org.json isn't stable: compare as the same object. */
    private fun sorted(json: String): String {
        val o = JSONObject(json)
        return """{"type":"${o.getString("type")}","lap":${o.getInt("lap")},"timeS":${o.getDouble("timeS")},"best":${o.getBoolean("best")}}"""
    }

    @Test fun untimedModesSendNullsAndTrailPitch() {
        val o = LiveBatch.build(meta.copy(mode = "trail", trackId = null, trackName = null), 0,
            listOf(LivePoint(5L, 45.0, -123.0, 250.0, Double.NaN, 120.0)), LiveSnapshot(null, pitchDeg = 7.25), emptyList(), false)
        assertTrue(o.isNull("trackId")); assertTrue(o.isNull("trackName"))
        val s = o.getJSONObject("state")
        assertTrue(s.isNull("lap")); assertTrue(s.isNull("bestLapS"))
        assertEquals(7.3, s.getDouble("pitchDeg"), 1e-9)
        val p = o.getJSONArray("points").getJSONArray(0)
        assertEquals(200.0, p.getDouble(3), 0.0) // clamped to the server's range
        assertTrue(p.isNull(4))                   // NaN heading → null
        assertEquals(90.0, p.getDouble(5), 0.0)
        o.toString() // no NaN anywhere: serialises
    }

    @Test fun timingEventsMapToTheWebsitesWords() {
        assertEquals(LiveEvent.Lap(2, 808.9, true), LiveBatch.timingEvent(TimingEvent.LapCompleted(2, 808.9, true)))
        assertEquals(LiveEvent.Lap(4, 45.1, true), LiveBatch.timingEvent(TimingEvent.RunFinished(4, 45.1), best = true))
        assertNull(LiveBatch.timingEvent(TimingEvent.LapStarted(3, 0L)))
        val sec = TimingEvent.SectorCompleted(3, 1, 141.2, complete = true)
        assertEquals("pb", (LiveBatch.timingEvent(sec, Tone.PB) as LiveEvent.Sector).colour)
        assertEquals("green", (LiveBatch.timingEvent(sec, Tone.OK) as LiveEvent.Sector).colour)
        assertEquals("yellow", (LiveBatch.timingEvent(sec, Tone.SLOW) as LiveEvent.Sector).colour)
        assertNull((LiveBatch.timingEvent(sec, Tone.MUTED) as LiveEvent.Sector).colour)
        assertNull((LiveBatch.timingEvent(sec.copy(complete = false), Tone.PB) as LiveEvent.Sector).colour)
        // the colour key is left out when there's nothing to compare against
        val o = LiveBatch.build(meta, 0, emptyList(), LiveSnapshot(live), listOf(LiveBatch.timingEvent(sec, Tone.MUTED)!!), false)
        assertFalse(o.getJSONObject("state").getJSONArray("events").getJSONObject(0).has("colour"))
    }

    @Test fun dragEventsAreSplitsOnly() {
        assertEquals(LiveEvent.Drag(1, "60ft", 2.1, 17.0), LiveBatch.dragEvent(DragEvent.Split(1, "60ft", 2.1, 17.0)))
        assertEquals(LiveEvent.Drag(1, "0-60mph", 4.1, null), LiveBatch.dragEvent(DragEvent.SpeedSplit(1, "0-60mph", 4.1)))
        assertNull(LiveBatch.dragEvent(DragEvent.Staged(1.0)))
        assertNull(LiveBatch.dragEvent(DragEvent.Launched(1, 1.0)))
        assertNull(LiveBatch.dragEvent(DragEvent.RunFinished(DragRun(1, 0.0, emptyMap(), emptyMap(), 40.0, 402.0))))
    }

    private fun sender(sent: MutableList<JSONObject>, online: Boolean = true, ok: Boolean = true) =
        LiveSender(meta, send = { b -> sent += JSONObject(b); ok }, online = { online }, onOk = {}, scope = CoroutineScope(Dispatchers.Unconfined))

    @Test fun seqIncreasesAndEachBatchTakesOnlyNewFixes() {
        val sent = ArrayList<JSONObject>()
        val s = sender(sent)
        pts(3).forEach(s::onFix)
        s.onEvent(LiveEvent.Lap(1, 90.0, true))
        s.tick(LiveSnapshot(live))
        pts(2).forEach(s::onFix)
        s.tick(LiveSnapshot(live))
        s.tick(LiveSnapshot(live))
        assertEquals(listOf(0L, 1L, 2L), sent.map { it.getLong("seq") })
        assertEquals(listOf(3, 2, 0), sent.map { it.getJSONArray("points").length() })
        // events repeat in every batch (a dropped batch loses none); the server keeps one copy
        assertEquals(listOf(1, 1, 1), sent.map { it.getJSONObject("state").getJSONArray("events").length() })
        assertTrue(sent.none { it.getBoolean("ended") })
    }

    @Test fun finishSendsEndedOnceAndNothingAfter() {
        val sent = ArrayList<JSONObject>()
        val s = sender(sent)
        s.tick(LiveSnapshot(live))
        pts(1).forEach(s::onFix)
        s.finish(LiveSnapshot(live))
        s.finish(LiveSnapshot(live))
        s.onFix(pts(1)[0]); s.tick(LiveSnapshot(live))
        assertEquals(2, sent.size)
        assertTrue(sent.last().getBoolean("ended"))
        assertEquals(1L, sent.last().getLong("seq"))
        assertEquals(1, sent.last().getJSONArray("points").length())
    }

    @Test fun onlyTheNewestEventsAreRepeated() {
        val sent = ArrayList<JSONObject>()
        val s = sender(sent)
        repeat(25) { s.onEvent(LiveEvent.Sector(1, 1, it.toDouble(), null)) }
        s.tick(LiveSnapshot(live)); s.tick(LiveSnapshot(live))
        assertEquals(listOf(LiveSender.RESEND_EVENTS, LiveSender.RESEND_EVENTS), sent.map { it.getJSONObject("state").getJSONArray("events").length() })
        assertEquals(15.0, sent[1].getJSONObject("state").getJSONArray("events").getJSONObject(0).getDouble("timeS"), 0.0)
    }

    @Test fun anEventFromAnOfflineSecondGoesOutWithTheNextBatch() {
        val sent = ArrayList<JSONObject>()
        var up = false
        val s = LiveSender(meta, send = { b -> sent += JSONObject(b); true }, online = { up }, onOk = {}, scope = CoroutineScope(Dispatchers.Unconfined))
        s.onEvent(LiveEvent.Lap(1, 90.0, true))
        s.tick(LiveSnapshot(live))
        assertTrue(sent.isEmpty())
        up = true
        s.tick(LiveSnapshot(live))
        assertEquals(1, sent.single().getJSONObject("state").getJSONArray("events").length())
    }

    @Test fun offlineDropsBatchesButStillEnds() {
        val sent = ArrayList<JSONObject>()
        val s = sender(sent, online = false)
        pts(5).forEach(s::onFix)
        s.onEvent(LiveEvent.Lap(1, 90.0, true))
        s.tick(LiveSnapshot(live))
        assertTrue(sent.isEmpty())
        s.finish(LiveSnapshot(live))
        assertEquals(1, sent.size)
        assertTrue(sent[0].getBoolean("ended"))
        assertEquals(0, sent[0].getJSONArray("points").length()) // the offline fixes were dropped, not queued
    }

    @Test fun failedPostIsDroppedNotRetried() {
        val sent = ArrayList<JSONObject>()
        val s = LiveSender(meta, send = { b -> sent += JSONObject(b); throw java.io.IOException("timeout") }, online = { true }, onOk = {},
            scope = CoroutineScope(Dispatchers.Unconfined))
        pts(4).forEach(s::onFix)
        s.tick(LiveSnapshot(live))
        s.tick(LiveSnapshot(live))
        assertEquals(2, sent.size)
        assertEquals(0, sent[1].getJSONArray("points").length())
    }

    @Test fun indicator() {
        val s = 1_000_000_000L
        assertFalse(LiveSender.indicatorOk(0L, 10 * s))
        assertTrue(LiveSender.indicatorOk(10 * s, 14 * s))
        assertTrue(LiveSender.indicatorOk(10 * s, 15 * s))
        assertFalse(LiveSender.indicatorOk(10 * s, 15 * s + 1))
    }
}
