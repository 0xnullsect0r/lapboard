package dev.nullsect0r.lapboard.ui

import dev.nullsect0r.lapboard.core.live.LiveChoice
import dev.nullsect0r.lapboard.ui.setup.Check
import dev.nullsect0r.lapboard.ui.setup.LiveSetup
import dev.nullsect0r.lapboard.ui.setup.Readiness
import dev.nullsect0r.lapboard.ui.setup.ReadinessRules
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveSetupTest {
    private val auto = LiveSetup(on = true, video = true, choice = LiveChoice.AUTO, mic = true)

    @Test fun `notes show the data use, the 30 fps limit, or ask to pair`() {
        assertEquals("Pair this phone with your website first.", auto.note(paired = false, localVideo = true, localFps = 60))
        assertNull(auto.copy(on = false).note(true, true, 60))
        assertEquals("Live video up to 6.1 Mbps of mobile data, about 2.7 GB an hour.", auto.note(true, localVideo = true, localFps = 60))
        assertEquals(LiveSetup.LIMITED_30, auto.note(true, localVideo = true, localFps = 30))
        // with local video off the camera runs at the stream's 60 fps: no limit
        assertEquals("Live video up to 6.1 Mbps of mobile data, about 2.7 GB an hour.", auto.note(true, localVideo = false, localFps = 30))
        assertEquals("Live video about 2.6 Mbps of mobile data, about 1.2 GB an hour.", auto.copy(choice = LiveChoice.P720_30).note(true, true, 30))
        assertEquals("Live mic about 80 kbps of mobile data, about 36 MB an hour.", auto.copy(video = false).note(true, true, 30))
        assertEquals("Map, timing and events only: about 1 KB/s.", auto.copy(video = false, mic = false).note(true, true, 30))
    }

    @Test fun `sub-switches only count while livestream is on`() {
        assertFalse(auto.copy(on = false).needsCamera)
        assertFalse(auto.copy(on = false).needsMic)
        assertTrue(auto.needsCamera && auto.needsMic)
        assertEquals(listOf("Auto", "1080p60", "720p60", "720p30", "480p30"), LiveSetup.CHOICES.map { it.first })
    }

    @Test fun `live video and mic need their permissions even with local video off`() {
        val r = Readiness(location = true, gpsFix = true, camera = false, mic = false)
        assertNull(ReadinessRules.blocker(r, video = false, audio = true))
        assertEquals("Allow camera", ReadinessRules.blocker(r, video = false, audio = true, liveCamera = true))
        assertEquals("Allow microphone", ReadinessRules.blocker(r.copy(camera = true), video = false, audio = false, liveMic = true))
        val rows = ReadinessRules.rows(r, video = false, audio = false, liveCamera = true, liveMic = true)
        assertEquals("Camera permission needed for live video", rows.first { it.check == Check.CAMERA }.text)
        assertEquals("Microphone permission needed for the live mic", rows.first { it.check == Check.MIC }.text)
    }
}
