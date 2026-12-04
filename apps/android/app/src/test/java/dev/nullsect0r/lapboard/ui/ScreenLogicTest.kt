package dev.nullsect0r.lapboard.ui

import dev.nullsect0r.lapboard.core.TrackMode
import dev.nullsect0r.lapboard.data.LapView
import dev.nullsect0r.lapboard.data.SessionEntity
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.data.TrackEntity
import dev.nullsect0r.lapboard.ui.pair.PairCode
import dev.nullsect0r.lapboard.ui.review.defaultPair
import dev.nullsect0r.lapboard.ui.sessions.SessionSort
import dev.nullsect0r.lapboard.ui.sessions.SessionsLogic
import dev.nullsect0r.lapboard.ui.setup.Check
import dev.nullsect0r.lapboard.ui.setup.Readiness
import dev.nullsect0r.lapboard.ui.setup.ReadinessRules
import dev.nullsect0r.lapboard.ui.summary.summaryTitle
import dev.nullsect0r.lapboard.ui.tracks.EditPoint
import dev.nullsect0r.lapboard.ui.tracks.TrackEditing
import dev.nullsect0r.lapboard.ui.tracks.TrackInfos
import dev.nullsect0r.lapboard.ui.tracks.syncChip
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenLogicTest {
    private val ready = Readiness(location = true, gpsFix = true, gpsAccuracyM = 4.0, gpsRateHz = 1.0, camera = true, mic = true, freeBytes = 54_000_000_000)

    @Test fun startButtonExplainsWhatsMissing() {
        assertNull(ReadinessRules.blocker(ready, video = true, audio = true))
        assertEquals("Allow location", ReadinessRules.blocker(ready.copy(location = false, gpsFix = false), true, true))
        assertEquals("Waiting for GPS", ReadinessRules.blocker(ready.copy(gpsFix = false), true, true))
        assertEquals("Allow camera", ReadinessRules.blocker(ready.copy(camera = false), true, true))
        assertNull(ReadinessRules.blocker(ready.copy(camera = false, mic = false), video = false, audio = true))
        assertEquals("Allow microphone", ReadinessRules.blocker(ready.copy(mic = false), true, true))
        assertEquals("Not enough storage", ReadinessRules.blocker(ready.copy(freeBytes = 1_000_000_000), true, true))
        assertEquals("Recorder unavailable", ReadinessRules.blocker(ready.copy(recorderAvailable = false), true, true))
    }

    @Test fun checklistRows() {
        val rows = ReadinessRules.rows(ready, video = true, audio = true)
        assertEquals("GPS ready · ±4 m · 1 Hz", rows.first { it.check == Check.GPS }.text)
        assertEquals(Tone.OK, rows.first { it.check == Check.GPS }.tone)
        assertEquals(Tone.SLOW, ReadinessRules.rows(ready.copy(gpsAccuracyM = 25.0), true, true).first { it.check == Check.GPS }.tone)
        assertFalse(ReadinessRules.rows(ready, video = false, audio = true).any { it.check == Check.CAMERA || it.check == Check.MIC })
        assertEquals(Tone.SLOW, ReadinessRules.rows(ready.copy(freeBytes = 3_000_000_000), true, true).first { it.check == Check.STORAGE }.tone)
        assertEquals(Tone.SLOW, ReadinessRules.rows(ready.copy(batteryPct = 10), true, true).first { it.check == Check.BATTERY }.tone)
        assertEquals(Tone.OK, ReadinessRules.rows(ready.copy(batteryPct = 10, charging = true), true, true).first { it.check == Check.BATTERY }.tone)
        assertEquals(Tone.SLOW, ReadinessRules.rows(ready.copy(thermal = 3), true, true).first { it.check == Check.HEAT }.tone)
        // optional rows never block
        assertTrue(ReadinessRules.rows(ready.copy(notifications = false), true, true).first { it.check == Check.NOTIFICATIONS }.let { !it.required && it.fix == "Allow" })
    }

    private fun s(id: String, track: String?, best: Double?, at: Long) =
        SessionEntity(id, id, "/", at, 60.0, "CIRCUIT", null, track, null, 1, best, false, false, "", "$id.csv", 1, null, 0, 1, null)

    @Test fun sessionsFilterAndSort() {
        val list = listOf(s("a", "Willamina Loop", 810.0, 1), s("b", "Ridge", 95.0, 3), s("c", "Willamina Loop", 808.9, 2), s("d", null, null, 4))
        assertEquals(listOf("All", "No track", "Ridge", "Willamina Loop"), SessionsLogic.trackFilters(list))
        assertEquals(listOf("d", "b", "c", "a"), SessionsLogic.apply(list, "All", SessionSort.NEWEST).map { it.id })
        assertEquals(listOf("b", "c", "a", "d"), SessionsLogic.apply(list, "All", SessionSort.FASTEST).map { it.id })
        assertEquals(listOf("c", "a"), SessionsLogic.apply(list, "Willamina Loop", SessionSort.FASTEST).map { it.id })
    }

    @Test fun pairingInput() {
        assertEquals("ABCD2345", PairCode.clean("abcd-2345xyz"))
        assertEquals("https://lapboard.nullsect0r.dev/signup", PairCode.signupUrl("https://lapboard.nullsect0r.dev"))
        val unverified = dev.nullsect0r.lapboard.ApiError(403, "Email not verified", "Email not verified", "email_unverified")
        assertEquals("Verify your email first (check your inbox), then try again", PairCode.error(unverified, "lapboard.nullsect0r.dev"))
        assertEquals(true, PairCode.error(dev.nullsect0r.lapboard.ApiError(410, "expired"), "h").startsWith("That code didn't work"))
        assertEquals("Couldn't reach h: timeout.", PairCode.error(java.io.IOException("timeout"), "h"))
    }

    @Test fun summaryTitles() {
        assertEquals("Willamina Loop · 13:28.937", summaryTitle("Willamina Loop", 808.937))
        assertEquals("Drive saved", summaryTitle("Willamina Loop", null))
    }

    @Test fun defaultComparisonIsBestThenNext() {
        fun lap(n: Int, t: Double?) = LapView(n, 0.0, null, t, Tone.NEUTRAL, false, emptyList())
        assertEquals(3 to 1, defaultPair(listOf(lap(0, null), lap(1, 101.0), lap(2, 105.0), lap(3, 99.0))))
        assertEquals(null to null, defaultPair(listOf(lap(0, null))))
    }

    @Test fun trackEditorBuildsValidDefinitions() {
        val f = EditPoint(45.0, -123.0)
        val (d, err) = TrackEditing.build(TrackMode.CIRCUIT, EditPoint(), f, listOf(EditPoint(45.01, -123.0)), 2)
        assertNull(err)
        assertEquals(2, d!!.sectorCount)
        assertEquals("Place split 2, or remove it.", TrackEditing.build(TrackMode.CIRCUIT, EditPoint(), f, listOf(EditPoint(45.01, -123.0), EditPoint()), 1).second)
        assertEquals("Place the start point.", TrackEditing.build(TrackMode.SEGMENT, EditPoint(), f, emptyList(), 1).second)
        assertEquals("Place the start/finish point.", TrackEditing.build(TrackMode.CIRCUIT, EditPoint(), EditPoint(), emptyList(), 1).second)
    }

    private fun t(id: Long, name: String, def: String?, serverId: Long? = id, dirty: Boolean = false, conflict: String? = null) =
        TrackEntity(id, serverId, name, def, 1, false, dirty, 0, conflict)

    @Test fun nearestTrackWithin2km() {
        val near = t(1, "Near", """{"mode":"circuit","finish":{"lat":45.0,"lon":-123.0,"radius":20}}""")
        val far = t(2, "Far", """{"mode":"circuit","finish":{"lat":45.1,"lon":-123.0,"radius":20}}""")
        val bare = t(3, "Bare", null)
        val infos = TrackInfos.build(listOf(far, bare, near), listOf(s("x", "Near", 80.0, 1)), 45.005, -123.0)
        assertEquals(listOf("Near", "Far", "Bare"), infos.map { it.track.name })
        assertEquals("Near", TrackInfos.nearest(infos)!!.track.name)
        assertEquals(80.0, infos[0].bestLapS!!, 1e-9)
        assertEquals("1 sector · best 1:20.000", TrackInfos.describe(infos[0]))
        assertEquals("No timing points", TrackInfos.describe(infos[2]))
        assertNull(TrackInfos.nearest(TrackInfos.build(listOf(far), emptyList(), 45.005, -123.0)))
    }

    @Test fun trackSyncChips() {
        assertEquals("Synced" to Tone.OK, syncChip(t(1, "a", null)))
        assertEquals("Not synced" to Tone.SLOW, syncChip(t(1, "a", null, serverId = null)))
        assertEquals("Not synced" to Tone.SLOW, syncChip(t(1, "a", null, dirty = true)))
        assertEquals("Changed on the website" to Tone.CRIT, syncChip(t(1, "a", null, conflict = "{}")))
    }
}
