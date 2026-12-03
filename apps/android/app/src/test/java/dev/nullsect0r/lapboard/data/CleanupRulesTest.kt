package dev.nullsect0r.lapboard.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CleanupRulesTest {
    private val day = 86_400_000L
    private val now = 100 * day
    private val server = "https://lapboard.example"

    /** A session [ageDays] old that the server fully confirmed a minute ago, with video rendered. */
    private fun s(id: String, ageDays: Double, video: Boolean = true) = SessionEntity(
        id = id, base = id, dir = "/x/$id", startedAt = now - (ageDays * day).toLong(), durationS = 600.0, mode = "CIRCUIT",
        trackId = 1, trackName = "T", title = null, laps = 3, bestLapS = 80.0, hasVideo = video, interrupted = false,
        warnings = "", csvName = "$id.csv", csvSize = 1000, videoName = if (video) "$id.mp4" else null, videoSize = if (video) 5000 else 0,
        totalSize = 6000, appVersion = "1", server = server, serverStatus = "ready", serverVideoStatus = if (video) "ready" else null,
        serverCsvComplete = true, serverVideoComplete = video, serverBestLapS = 80.0, serverCheckedAt = now - 60_000,
    )

    private fun ids(list: List<SessionEntity>, days: Int = 7) = CleanupRules.select(list, days, server, now).map { it.id }

    @Test fun deletesOnlyConfirmedAndOld() {
        val list = listOf(s("old", 8.0), s("young", 6.0), s("old-novideo", 30.0, video = false))
        assertEquals(listOf("old", "old-novideo"), ids(list))
        assertEquals(listOf("old-novideo"), ids(list, 29))
    }

    @Test fun neverWhenOff() {
        assertTrue(ids(listOf(s("a", 400.0)), 0).isEmpty())
    }

    @Test fun neverDeletesUnconfirmed() {
        val old = s("a", 60.0)
        val cases = mapOf(
            "not on server" to old.copy(serverStatus = null, serverCsvComplete = false, serverVideoComplete = false, serverVideoStatus = null),
            "still uploading" to old.copy(serverStatus = "uploading"),
            "failed on server" to old.copy(serverStatus = "failed"),
            "csv partial" to old.copy(serverCsvComplete = false),
            "video not rendered" to old.copy(serverVideoStatus = "rendering"),
            "video uploaded but not rendered" to old.copy(serverVideoStatus = null, serverVideoComplete = true),
            "video render failed" to old.copy(serverVideoStatus = "failed"),
            "state is stale" to old.copy(serverCheckedAt = now - 2 * 60 * 60_000L),
            "never checked" to old.copy(serverCheckedAt = 0),
            "other server" to old.copy(server = "https://other.example"),
            "no server known" to old.copy(server = null),
        )
        for ((why, e) in cases) assertFalse(why, CleanupRules.confirmed(e, server, now))
        assertTrue(ids(cases.values.toList(), 1).isEmpty())
        // unpaired phone (no server): nothing
        assertTrue(CleanupRules.select(listOf(old), 7, "", now).isEmpty())
    }

    @Test fun videoDeletedLocallyAfterRenderStillCounts() {
        // "Delete video after the render" already removed the MP4: hasVideo is false now
        val e = s("a", 10.0).copy(hasVideo = false, videoSize = 0, videoName = null)
        assertTrue(CleanupRules.confirmed(e, server, now))
    }
}
