package dev.nullsect0r.lapboard.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UploadChipTest {
    private fun chip(
        job: UploadJob? = null,
        status: String? = null,
        video: String? = null,
        csv: Boolean = false,
        vid: Boolean = false,
        wantVideo: Boolean = true,
        hasCsv: Boolean = true,
    ) = UploadChip.of(hasCsv, job, status, video, csv, vid, wantVideo)

    @Test fun onPhone() {
        val c = chip()
        assertEquals("On phone", c.label)
        assertTrue(c.canUpload)
        assertFalse(chip(hasCsv = false).canUpload)
    }

    @Test fun uploadingShowsPercent() {
        val c = chip(UploadJob(JobState.RUNNING, sent = 43, total = 100))
        assertEquals("Uploading 43 %", c.label)
        assertEquals(Tone.ACCENT, c.tone)
        assertEquals(0.43f, c.progress!!, 1e-4f)
        assertTrue(c.canCancel)
    }

    @Test fun waitingForWifiVsNetwork() {
        assertEquals("Waiting for Wi-Fi", chip(UploadJob(JobState.QUEUED, wifiOnly = true)).label)
        assertEquals("Waiting for network", chip(UploadJob(JobState.BLOCKED, wifiOnly = false)).label)
    }

    @Test fun failedCarriesTheReason() {
        val c = chip(UploadJob(JobState.FAILED, error = "HTTP 413"))
        assertEquals("Failed: HTTP 413", c.label)
        assertEquals(Tone.CRIT, c.tone)
        assertTrue(c.canUpload)
        // a failed old job doesn't hide a later complete upload
        assertEquals("Uploaded", chip(UploadJob(JobState.FAILED), status = "ready", video = "none", csv = true, vid = true).label)
    }

    @Test fun serverStates() {
        assertEquals("Partly uploaded", chip(status = "uploading", csv = true).label)
        assertEquals("Partly uploaded", chip(status = "ready", csv = true, vid = false).label)
        assertEquals("Uploaded", chip(status = "ready", csv = true, wantVideo = false).label)
        assertEquals("Analyzing on server", chip(status = "analyzing", csv = true, vid = true).label)
        assertEquals("Rendering on server", chip(status = "ready", video = "rendering", csv = true, vid = true).label)
        assertEquals("Video ready", chip(status = "ready", video = "ready", csv = true, vid = true).label)
        // a rendered video that the server dropped still counts as done
        assertEquals("Video ready", chip(status = "ready", video = "ready", csv = true, vid = false).label)
        assertEquals(Tone.CRIT, chip(status = "ready", video = "failed", csv = true, vid = true).tone)
    }
}
