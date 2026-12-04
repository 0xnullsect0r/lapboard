package dev.nullsect0r.lapboard

import androidx.test.core.app.ApplicationProvider
import com.google.zxing.BinaryBitmap
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import dev.nullsect0r.lapboard.data.JobState
import dev.nullsect0r.lapboard.data.ServerListItem
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.data.UploadChip
import dev.nullsect0r.lapboard.data.UploadJob
import dev.nullsect0r.lapboard.ui.sessions.SessionsLogic
import dev.nullsect0r.lapboard.ui.share.Qr
import dev.nullsect0r.lapboard.ui.share.liveShares
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The phone side of accounts.md: server lock prefs, retention flag parsing, 507 chips, share QR. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class AccountsAppTest {
    @get:Rule val tmp = TemporaryFolder()

    private val ctx get() = ApplicationProvider.getApplicationContext<android.content.Context>()
    private fun raw() = ctx.getSharedPreferences("lapboard", android.content.Context.MODE_PRIVATE)

    // ------------------------------------------------------------ server lock

    @Test fun freshInstallIsLockedToTheDefault() {
        val p = Prefs(ctx)
        assertEquals("https://lapboard.nullsect0r.dev", BuildConfig.DEFAULT_SERVER)
        assertEquals(BuildConfig.DEFAULT_SERVER, p.server)
        assertFalse(p.customServer)
        assertFalse(p.showAdvancedServer)
        assertFalse(p.paired)
    }

    @Test fun anInstallPairedBeforeTheLockKeepsItsServerAndToken() {
        raw().edit().putString("server", "http://10.0.2.2:3087").putString("token", "t").commit()
        val p = Prefs(ctx)
        assertEquals("http://10.0.2.2:3087", p.server)
        assertTrue(p.paired)
        assertTrue(p.customServer)
        assertTrue(p.showAdvancedServer) // so it can be put back
        raw().edit().putString("server", "https://lapboard.nullsect0r.dev").commit()
        assertFalse(Prefs(ctx).customServer)
        assertTrue(Prefs(ctx).paired)
    }

    @Test fun customServerUnpairsAndClearingGoesBack() {
        val p = Prefs(ctx)
        p.token = "abc"
        p.advancedUnlocked = true
        assertTrue(p.showAdvancedServer)
        assertTrue(p.setCustomServer("lap.example.com"))
        assertEquals("https://lap.example.com", p.server)
        assertFalse(p.paired)
        p.token = "def"
        assertFalse(p.setCustomServer("https://lap.example.com/"))
        assertTrue(p.paired)
        assertTrue(p.setCustomServer(""))
        assertEquals(BuildConfig.DEFAULT_SERVER, p.server)
        assertEquals("", p.storedServer)
    }

    @Test fun videoBlockIsPerSession() {
        val p = Prefs(ctx)
        p.blockVideo("Log-1", "Your 50 GB of storage is full.")
        assertEquals("Your 50 GB of storage is full.", p.videoBlocked("Log-1"))
        assertNull(p.videoBlocked("Log-2"))
        p.unblockVideo("Log-1")
        assertNull(p.videoBlocked("Log-1"))
    }

    // ------------------------------------------------------------ retention flag

    private val list = """{"sessions":[
        {"id":"A","status":"ready","video_status":"ready","videoRemoved":true,"files":{"csv":{"size":10,"received":10}}},
        {"id":"B","status":"ready","video_status":"ready","files":{"csv":{"size":10,"received":10},"video":{"size":100,"received":100,"deleted_at":1796300000}}},
        {"id":"C","status":"ready","video_status":"none","files":{"csv":{"size":10,"received":10},"video":{"size":100,"received":40}}},
        {"id":"D","status":"ready","video_status":"failed","video_removed":true,"files":{"csv":{"size":10,"received":10}}}
    ]}"""

    @Test fun parseSessionsReadsTheRetentionFlag() {
        val s = Api.parseSessions(JSONObject(list))
        assertTrue(s["A"]!!.videoRemoved)
        assertTrue(s["B"]!!.videoRemoved)
        assertNull(s["B"]!!.files["video"]) // a deleted file isn't "received"
        assertFalse(s["C"]!!.videoRemoved)
        assertTrue(s["D"]!!.videoRemoved)
        val items = ServerListItem.parseList(list).associateBy { it.id }
        assertTrue(items["A"]!!.videoRemoved)
        assertTrue(items["B"]!!.videoRemoved)
        assertFalse(items["C"]!!.videoRemoved)
    }

    @Test fun autoSyncDoesntReuploadARemovedVideo() {
        val s = Api.parseSessions(JSONObject(list))
        val f = { n: String -> RecFile(n, 10, 0, "file", n) }
        val rec = { id: String -> Recording("$id x", listOf(f("$id.csv"), f("$id.mp4"))) }
        assertTrue(AutoSyncWorker.isComplete(rec("A"), s["A"], includeVideo = true))
        assertTrue(AutoSyncWorker.isComplete(rec("D"), s["D"], includeVideo = true))
        assertFalse(AutoSyncWorker.isComplete(rec("C"), s["C"], includeVideo = true))
        assertTrue(AutoSyncWorker.isComplete(rec("C"), s["C"], includeVideo = true, videoBlocked = true))
    }

    @Test fun removedNoteOnlyWhenThePhoneHasTheVideo() {
        val v = tmp.newFile("x.mp4")
        assertEquals(
            "Original video removed on the server after 4 days — kept on this phone",
            SessionsLogic.videoRemovedNote(true, v),
        )
        assertNull(SessionsLogic.videoRemovedNote(true, java.io.File(tmp.root, "gone.mp4")))
        assertNull(SessionsLogic.videoRemovedNote(false, v))
        assertNull(SessionsLogic.videoRemovedNote(true, null))
    }

    // ------------------------------------------------------------ upload chip

    @Test fun refusedVideoChipShowsTheServersText() {
        val c = UploadChip.of(true, UploadJob(JobState.SUCCEEDED), "ready", "none", true, false, true, videoBlocked = "Your 50 GB of storage is full.")
        assertEquals("Video not uploaded: Your 50 GB of storage is full.", c.label)
        assertEquals(Tone.SLOW, c.tone)
        assertTrue(c.canUpload) // a tap tries the video again
    }

    @Test fun removedVideoIsntPartlyUploaded() {
        val c = UploadChip.of(true, null, "ready", "ready", true, false, true, videoRemoved = true)
        assertEquals("Video ready", c.label)
        val noRender = UploadChip.of(true, null, "ready", "failed", true, false, true, videoRemoved = true)
        assertEquals("Render failed on server", noRender.label)
    }

    @Test fun unverifiedFailureIsShown() {
        val c = UploadChip.of(true, UploadJob(JobState.FAILED, error = "Verify your email first (check your inbox), then try again"), null, null, false, false, true)
        assertEquals("Failed: Verify your email first (check your inbox), then try again", c.label)
    }

    @Test fun apiErrorKnowsUnverified() {
        assertTrue(Api.error(403, JSONObject().put("error", "Verify your email first").put("code", "email_unverified")).unverified)
        assertTrue(Api.unverified.value)
        Api.unverified.value = false
        val oldServer = Api.error(404, JSONObject())
        assertNull(oldServer.jsonError)
        assertEquals("HTTP 404", oldServer.message)
        assertFalse(oldServer.unverified)
    }

    // ------------------------------------------------------------ sharing

    @Test fun liveSharesOfferThisDriveAndAlways() {
        assertEquals(listOf("live", "live_always"), liveShares("Log-20261204-101500").map { it.kind.wire })
        assertEquals("Log-20261204-101500", liveShares("Log-20261204-101500")[0].target)
        assertEquals(listOf("live_always"), liveShares(null).map { it.kind.wire })
    }

    @Test fun qrDecodesBackToTheLink() {
        val url = "https://lapboard.nullsect0r.dev/s/q7Hf2kLmN0pQrStUvWxYz0123456789abcdefGHIJK"
        val m = Qr.matrix(url)
        val scale = 4
        val n = m.size * scale
        val px = IntArray(n * n) { i -> if (m[(i / n) / scale][(i % n) / scale]) 0xFF000000.toInt() else 0xFFFFFFFF.toInt() }
        val read = QRCodeReader().decode(BinaryBitmap(HybridBinarizer(RGBLuminanceSource(n, n, px))))
        assertEquals(url, read.text)
    }
}
