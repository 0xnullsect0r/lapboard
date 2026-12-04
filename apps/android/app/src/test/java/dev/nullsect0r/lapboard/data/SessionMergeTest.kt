package dev.nullsect0r.lapboard.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionMergeTest {
    private fun local(id: String, started: Long, track: String? = "Ridge", best: Double? = null, title: String? = null) = SessionEntity(
        id = id, base = "$id $track", dir = "/x/$id", startedAt = started, durationS = 300.0, mode = "CIRCUIT", trackId = null, trackName = track,
        title = title, laps = 2, bestLapS = best, hasVideo = false, interrupted = false, warnings = "", csvName = "$id.csv", csvSize = 10,
        videoName = null, videoSize = 0, totalSize = 10, appVersion = null,
    )

    private fun server(id: String, started: Long?, track: String? = "Ridge", best: Double? = null, status: String = "ready", csv: Pair<Long, Long> = 10L to 10L, notes: String = "", title: String? = null) =
        ServerListItem(
            id = id, title = title ?: "$id $track", notes = notes, status = status, videoStatus = "none", bestLapS = best, trackId = 1, track = track, car = "Miata",
            laps = 3, startedAt = started, createdAt = 1, mode = "circuit", durationS = 290.0, distanceM = 5000.0, vmaxMps = 30.0, theoreticalS = best?.minus(0.5),
            files = mapOf("csv" to csv),
        )

    @Test fun sameIdIsOneRowWithTheRightSource() {
        val items = SessionMerge.merge(
            local = listOf(local("Log-a", 1_000_000), local("Log-b", 2_000_000), local("Log-c", 3_000_000)),
            server = listOf(server("Log-b", 2000, best = 80.0), server("Log-c", 3000, status = "uploading", csv = 10L to 4L), server("Log-d", 4000, best = 79.0, track = "Laptop Loop")),
            jobs = emptyMap(),
        )
        assertEquals(4, items.size)
        val by = items.associateBy { it.id }
        assertEquals(Source.PHONE, by.getValue("Log-a").source)
        assertEquals(Source.BOTH, by.getValue("Log-b").source)
        assertEquals(Source.UPLOADING, by.getValue("Log-c").source)
        assertEquals(Source.SERVER, by.getValue("Log-d").source)
        // the server's numbers win once it has analysed the session
        assertEquals(80.0, by.getValue("Log-b").bestLapS!!, 0.0)
        assertEquals(3, by.getValue("Log-b").laps)
        assertEquals(79.5, by.getValue("Log-b").theoreticalS!!, 0.0)
        // a server-only session: dates from its unix seconds, its track and car
        val d = by.getValue("Log-d")
        assertNull(d.local)
        assertEquals(4_000_000L, d.startedAtMs)
        assertEquals("Laptop Loop", d.track)
        assertEquals("Miata", d.car)
        assertTrue(d.onServer)
    }

    @Test fun anUploadJobInFlightShowsUploading() {
        val items = SessionMerge.merge(listOf(local("Log-a", 1)), emptyList(), mapOf("Log-a" to UploadJob(JobState.RUNNING, 5, 10)))
        assertEquals(Source.UPLOADING, items.single().source)
        val waiting = SessionMerge.merge(listOf(local("Log-a", 1)), listOf(server("Log-a", 1)), mapOf("Log-a" to UploadJob(JobState.QUEUED)))
        assertEquals(Source.UPLOADING, waiting.single().source)
        val done = SessionMerge.merge(listOf(local("Log-a", 1)), listOf(server("Log-a", 1)), mapOf("Log-a" to UploadJob(JobState.SUCCEEDED)))
        assertEquals(Source.BOTH, done.single().source)
    }

    @Test fun phoneTitleWinsAndLogNamesFallBack() {
        val items = SessionMerge.merge(listOf(local("Log-a", 1, title = "Renamed"), local("Log-b", 2)), listOf(server("Log-b", 2, title = "Log-b Ridge")))
        val by = items.associateBy { it.id }
        assertEquals("Renamed", by.getValue("Log-a").title)
        assertEquals("Ridge", by.getValue("Log-b").title)
    }

    @Test fun filtersAndSortMatchTheWebsite() {
        val items = SessionMerge.merge(
            local = listOf(local("Log-a", 1_000, best = 90.0), local("Log-b", 2_000, track = null)),
            server = listOf(server("Log-c", 3, best = 85.0, notes = "Wet tyres"), server("Log-d", 4, best = null, track = "Hill")),
        )
        assertEquals(listOf("All", "Hill", "No track", "Ridge"), SessionMerge.trackFilters(items))
        assertEquals(listOf("Log-d", "Log-c", "Log-b", "Log-a"), SessionMerge.apply(items, SessionMerge.ALL, "", ListSort.NEWEST).map { it.id })
        // fastest lap first, sessions without a lap last (newest first among them)
        assertEquals(listOf("Log-c", "Log-a", "Log-d", "Log-b"), SessionMerge.apply(items, SessionMerge.ALL, "", ListSort.FASTEST).map { it.id })
        assertEquals(listOf("Log-c", "Log-a"), SessionMerge.apply(items, "Ridge", "", ListSort.FASTEST).map { it.id })
        // search: title or notes, any case
        assertEquals(listOf("Log-c"), SessionMerge.apply(items, SessionMerge.ALL, "wet", ListSort.NEWEST).map { it.id })
        assertEquals(listOf("Log-d"), SessionMerge.apply(items, SessionMerge.ALL, "HILL", ListSort.NEWEST).map { it.id })
        assertTrue(SessionMerge.apply(items, SessionMerge.ALL, "nothing", ListSort.NEWEST).isEmpty())
    }
}
