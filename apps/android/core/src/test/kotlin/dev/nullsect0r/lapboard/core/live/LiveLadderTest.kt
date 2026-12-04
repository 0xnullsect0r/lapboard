package dev.nullsect0r.lapboard.core.live

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class LiveLadderTest {
    @Test
    fun `auto starts at 1080p60 and drops one step at a time in the owner's order`() {
        val l = LiveLadder(LiveChoice.AUTO, 60)
        assertEquals(LiveQuality.P1080_60, l.update(0, 0))
        assertEquals(LiveQuality.P720_60, l.update(1_000, 3_500))
        // still behind 2 s later: waits for the new step to settle
        assertEquals(LiveQuality.P720_60, l.update(3_000, 4_000))
        assertEquals(LiveQuality.P720_30, l.update(7_000, 4_000))
        assertEquals(LiveQuality.P480_30, l.update(13_000, 4_000))
        assertEquals(LiveQuality.P480_30, l.update(19_000, 9_000)) // bottom
    }

    @Test
    fun `steps back up after 60 s of a clear queue, one step per minute`() {
        val l = LiveLadder(LiveChoice.AUTO, 60)
        l.update(0, 0)
        l.update(1_000, 3_500) // 720p60
        var t = 1_000L
        // clear from 2 s on: up at 62 s
        while (t < 61_000) { t += 1_000; assertEquals(LiveQuality.P720_60, l.update(t, 100)) }
        assertEquals(LiveQuality.P1080_60, l.update(62_000, 100))
        // a backlog between clear and the drop line resets the clear timer but doesn't drop
        val l2 = LiveLadder(LiveChoice.AUTO, 60)
        l2.update(0, 5_000)
        for (s in 1..59) l2.update(s * 1_000L, 0)
        l2.update(60_000, 1_500)
        for (s in 61..100) assertEquals(LiveQuality.P720_60, l2.update(s * 1_000L, 0))
        assertEquals(LiveQuality.P1080_60, l2.update(121_000, 0))
    }

    @Test
    fun `a 30 fps camera gets the 30 fps ladder and fixed choices are capped`() {
        assertEquals(listOf(LiveQuality.P1080_30, LiveQuality.P720_30, LiveQuality.P480_30), LiveLadder.steps(30))
        assertEquals(LiveQuality.P1080_30, LiveLadder(LiveChoice.AUTO, 30).update(0, 0))
        assertEquals(LiveQuality.P720_30, LiveLadder(LiveChoice.P720_60, 30).update(0, 0))
        assertEquals(LiveQuality.P720_60, LiveLadder(LiveChoice.P720_60, 60).update(0, 0))
        assertTrue(LiveChoice.limitedBy30(LiveChoice.AUTO, localVideo = true, localFps = 30))
        assertTrue(LiveChoice.limitedBy30(LiveChoice.P1080_60, true, 30))
        assertFalse(LiveChoice.limitedBy30(LiveChoice.P720_30, true, 30))
        assertFalse(LiveChoice.limitedBy30(LiveChoice.AUTO, localVideo = false, localFps = 30))
        assertFalse(LiveChoice.limitedBy30(LiveChoice.AUTO, true, 60))
        assertEquals(60, LiveChoice.cameraFps(LiveChoice.AUTO, localVideo = false, localFps = 30))
        assertEquals(30, LiveChoice.cameraFps(LiveChoice.P720_30, localVideo = false, localFps = 60))
        assertEquals(30, LiveChoice.cameraFps(LiveChoice.AUTO, localVideo = true, localFps = 30))
    }

    @Test
    fun `fixed choices never change with the network`() {
        val l = LiveLadder(LiveChoice.P720_30, 60)
        for (s in 0..30) assertEquals(LiveQuality.P720_30, l.update(s * 1_000L, if (s % 2 == 0) 9_000 else 0))
        for (s in 31..200) assertEquals(LiveQuality.P720_30, l.update(s * 1_000L, 0))
    }

    @Test
    fun `heat caps at 480p30 when severe and turns video off when critical`() {
        val l = LiveLadder(LiveChoice.AUTO, 60)
        assertEquals(LiveQuality.P480_30, l.update(0, 0, LiveHeat.SEVERE))
        assertNull(l.update(1_000, 0, LiveHeat.CRITICAL))
        assertEquals(LiveQuality.P1080_60, l.update(2_000, 0, LiveHeat.NORMAL))
        // no stepping up while hot
        val l2 = LiveLadder(LiveChoice.AUTO, 60)
        l2.update(0, 5_000)
        for (s in 1..200) l2.update(s * 1_000L, 0, LiveHeat.SEVERE)
        assertEquals(LiveQuality.P720_60, l2.step)
    }

    @Test
    fun `bitrates fit mobile data`() {
        assertEquals(listOf(6.0, 3.5, 2.5, 1.2), LiveLadder.steps(60).map { it.videoBps / 1e6 })
        assertEquals(6.08, LiveChoice.mbps(LiveChoice.AUTO, 60, video = true, mic = true), 1e-9)
        assertEquals(0.08, LiveChoice.mbps(LiveChoice.AUTO, 60, video = false, mic = true), 1e-9)
        assertEquals(2.5, LiveChoice.mbps(LiveChoice.P720_60, 30, video = true, mic = false), 1e-9)
        assertEquals(LiveChoice.AUTO, LiveChoice.parse("bogus"))
        assertEquals(LiveChoice.P480_30, LiveChoice.parse("P480_30"))
        assertEquals(LiveQuality.P720_30, LiveQuality.byLabel("720p30"))
        assertTrue(LiveQuality.entries.all { it.width % 16 == 0 || it.height == 1080 })
    }

    @Test
    fun `media queue drops the oldest fragments past 3 s of backlog, never inits or the newest`() {
        val q = MediaQueue(3_000)
        q.add(MediaQueue.Init(1, byteArrayOf(1), "avc1", "720p30"))
        for (s in 1..6) q.add(MediaQueue.Frag(1, s, byteArrayOf(), 1_000))
        assertEquals(3_000, q.backlogMs())
        assertEquals(3, q.dropped)
        val first = q.take(10)
        assertTrue(first is MediaQueue.Init)
        val f = q.take(10) as MediaQueue.Frag
        assertEquals(4, f.seq)
        assertEquals(3_000, q.backlogMs()) // in flight counts
        q.done()
        assertEquals(2_000, q.backlogMs())
        // one huge fragment alone stays
        val q2 = MediaQueue(3_000)
        q2.add(MediaQueue.Frag(1, 1, byteArrayOf(), 5_000))
        assertEquals(1, q2.size())
        // a new init drops waiting fragments of older epochs
        q.add(MediaQueue.Init(2, byteArrayOf(2), "avc1", "480p30"))
        assertEquals(1, q.size())
        assertNull(MediaQueue().take(5))
    }

    @Test
    fun `link load maps drops, failures, waiting and busy time onto the ladder`() {
        assertEquals(LinkLoad.BEHIND_MS, LinkLoad.backlogFor(dropped = true, failed = false, waitingMs = 0, busyFraction = 0.1))
        assertEquals(LinkLoad.BEHIND_MS, LinkLoad.backlogFor(false, true, 0, 0.1))
        assertEquals(LinkLoad.BEHIND_MS, LinkLoad.backlogFor(false, false, 3_500, 0.9))
        assertEquals(LinkLoad.CLEAR_MS, LinkLoad.backlogFor(false, false, 0, 0.3))
        assertEquals(LinkLoad.BUSY_MS, LinkLoad.backlogFor(false, false, 0, 0.7))
        assertEquals(LinkLoad.BUSY_MS, LinkLoad.backlogFor(false, false, 1_000, 0.1))
        // behind drops a step, busy holds, clear for a minute climbs
        val l = LiveLadder(LiveChoice.AUTO, 30)
        l.update(0, LinkLoad.BEHIND_MS)
        for (s in 1..100) assertEquals(LiveQuality.P720_30, l.update(s * 1_000L, LinkLoad.BUSY_MS))
        for (s in 101..160) l.update(s * 1_000L, LinkLoad.CLEAR_MS)
        assertEquals(LiveQuality.P1080_30, l.update(161_000, LinkLoad.CLEAR_MS))
        assertEquals(0L, MediaQueue().waitingMs())
    }
}
