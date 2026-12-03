package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.core.TimingPoint
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.core.TrackMode
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.SessionMeta
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class TrackAndSessionStoreTest {
    @get:Rule val tmp = TemporaryFolder()

    private val dist: (TimingPoint, TimingPoint) -> Double = { a, b -> Geo.haversine(a.lat, a.lon, b.lat, b.lon) }

    @Test fun trackJsonRoundTripInServerShape() {
        val d = TrackDefinition(
            TrackMode.CIRCUIT, null, TimingPoint(45.1093, -123.432089, 20.0, 92.0),
            listOf(TimingPoint(45.112, -123.44, 25.0, null)), version = 3,
        )
        val o = TrackJson.toJson(d, 1796300000)
        assertEquals("circuit", o.getString("mode"))
        assertTrue(o.isNull("start"))
        assertEquals(92, o.getJSONObject("finish").getInt("heading"))
        assertTrue(o.getJSONArray("splits").getJSONObject(0).isNull("heading"))
        assertEquals(1796300000, o.getLong("updatedAt"))
        val back = TrackJson.parse(o.toString())!!
        assertEquals(d.finish.lat, back.finish.lat, 1e-9)
        assertEquals(25.0, back.splits[0].radiusM, 1e-9)
        assertNull(back.splits[0].headingDeg)
        assertEquals(3, back.version)
        assertNull(TrackJson.parse("null"))
        assertNull(TrackJson.parse("{\"mode\":\"circuit\"}"))
    }

    @Test fun validationMatchesServerRules() {
        val f = TimingPoint(45.0, -123.0)
        assertNull(TrackJson.validate(TrackDefinition(TrackMode.CIRCUIT, null, f, emptyList()), dist))
        assertEquals("Point to point needs a start point.", TrackJson.validate(TrackDefinition(TrackMode.SEGMENT, null, f, emptyList()), dist))
        val close = TimingPoint(45.00005, -123.0) // ~5.5 m away
        assertTrue(TrackJson.validate(TrackDefinition(TrackMode.CIRCUIT, null, f, listOf(close)), dist)!!.contains("less than 10 m"))
        assertTrue(TrackJson.validate(TrackDefinition(TrackMode.CIRCUIT, null, f.copy(radiusM = 300.0), emptyList()), dist)!!.contains("radius"))
    }

    @Test fun sessionMetaParsesRecorderJson() {
        val m = SessionMeta(
            "Log-20261202-191636", "Log-20261202-191636 Willamina Loop - 13.28.937", 1796325396000, 1850.5, RecordMode.CIRCUIT,
            7, "Willamina Loop", 2, 808.937, true, false, listOf("Video stopped at 12:31"), "1.0.0",
        )
        val back = SessionFolders.parseMeta(SessionFolders.metaJson(m))
        assertEquals(m, back)
        // tolerant: minimal object, lowercase mode, missing fields
        val min = SessionFolders.parseMeta("{\"id\":\"Log-20261201-195733\",\"mode\":\"raw\"}")
        assertEquals(RecordMode.RAW, min.mode)
        assertEquals("Log-20261201-195733", min.base)
        assertNull(min.bestLapS)
    }

    @Test fun folderWithoutMetaIsDescribedFromNames() {
        val store = SessionFolders(tmp.newFolder("sessions"))
        val dir = File(store.root, "Log-20261202-191636").apply { mkdirs() }
        File(dir, "Log-20261202-191636 Willamina Loop - 13.28.937.csv").writeText("Time\n0\n")
        File(dir, "Log-20261202-191636 Willamina Loop - 13.28.937.mp4").writeBytes(ByteArray(10))
        val s = store.scan().single()
        assertEquals("Log-20261202-191636", s.id)
        assertEquals("Willamina Loop", s.trackName)
        assertEquals(808.937, s.bestLapS!!, 1e-9)
        assertTrue(s.hasVideo)
        assertEquals(10L, s.videoSize)
    }

    @Test fun editsOverrideMetaAndSurviveRescan() {
        val store = SessionFolders(tmp.newFolder("sessions"))
        val dir = File(store.root, "Log-20261202-191636").apply { mkdirs() }
        File(dir, SessionFolders.META).writeText(
            JSONObject().put("id", "Log-20261202-191636").put("base", "Log-20261202-191636 X").put("trackId", 4).put("trackName", "X").toString(),
        )
        File(dir, "Log-20261202-191636 X.csv").writeText("Time\n")
        store.writeEdits("Log-20261202-191636", SessionEdits(title = "Quali", trackId = 9, trackName = "Y", trackChanged = true))
        val s = store.scan().single()
        assertEquals("Quali", s.title)
        assertEquals(9L, s.trackId)
        assertEquals("Y", s.trackName)
        // a cached analysis with no title must not read back as the string "null"
        store.writeEdits("Log-20261202-191636", SessionEdits(trackId = null, trackName = null, trackChanged = true, bestLapS = 80.5, laps = 3))
        assertEquals(80.5, store.scan().single().bestLapS!!, 1e-9)
        assertEquals(3, store.scan().single().laps)
        val s2 = store.scan().single()
        assertNull(s2.trackId)
        assertNull(s2.trackName)
        assertNull(s2.title)
        assertTrue(store.delete("Log-20261202-191636"))
        assertTrue(store.scan().isEmpty())
    }

    @Test fun trackAddictLapNames() {
        assertEquals(808.937, SessionFolders.parseLap("13.28.937")!!, 1e-9)
        assertEquals(59.123, SessionFolders.parseLap("59.123")!!, 1e-9)
        assertNull(SessionFolders.parseLap("abc"))
    }

    @Test fun headerDefinitionReadsTrackAddictPoints() {
        val csv = """
            # RaceRender Data: TrackAddict 5.0
            # End Point: 45.109300, -123.432089 @ 92.0 deg
            # Split Point 2: 45.120000, -123.450000
            # Split Point 1: 45.110000, -123.440000 @ -1 deg
            Time,Latitude
        """.trimIndent()
        val d = SessionData.headerDefinition(csv.reader())!!
        assertEquals(TrackMode.CIRCUIT, d.mode)
        assertEquals(92.0, d.finish.headingDeg!!, 1e-9)
        assertEquals(2, d.splits.size)
        assertEquals(45.11, d.splits[0].lat, 1e-9)
        assertNull(d.splits[0].headingDeg)
        assertNull(SessionData.headerDefinition("Time,Lat\n".reader()))
    }

    @Test fun entityDisplayTrack() {
        val e = SessionFolders(tmp.newFolder("s")).let {
            SessionEntity("a", "a", "/", 0, 0.0, "RAW", null, null, null, 0, null, false, false, "w1\n\nw2", null, 0, null, 0, 0, null)
        }
        assertEquals("Drive", e.displayTrack)
        assertEquals(listOf("w1", "w2"), e.warningList)
        assertFalse(e.copy(mode = "CIRCUIT").displayTrack == "Drive")
        assertNotNull(e)
    }
}
