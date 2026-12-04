package dev.nullsect0r.lapboard.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class AccountTest {
    private val def = "https://lapboard.nullsect0r.dev"

    // ------------------------------------------------------------ server lock

    @Test
    fun aFreshInstallUsesTheDefault() {
        assertEquals(def, ServerAddress.effective("", def))
        assertEquals(def, ServerAddress.effective(null, def))
        assertFalse(ServerAddress.isCustom("", def))
        assertFalse(ServerAddress.showAdvanced(false, "", def))
    }

    @Test
    fun anOldPairedInstallKeepsItsServer() {
        // paired before the lock with the same server: not custom, nothing changes
        assertEquals(def, ServerAddress.effective("https://lapboard.nullsect0r.dev/", def))
        assertFalse(ServerAddress.isCustom("https://lapboard.nullsect0r.dev", def))
        // paired with a self-hosted server: kept, and the advanced row shows so it can be changed
        assertEquals("http://10.0.0.5:3087", ServerAddress.effective("http://10.0.0.5:3087", def))
        assertTrue(ServerAddress.isCustom("http://10.0.0.5:3087", def))
        assertTrue(ServerAddress.showAdvanced(false, "http://10.0.0.5:3087", def))
    }

    @Test
    fun normalizeAddsHttpsAndDropsSlashes() {
        assertEquals("https://lap.example.com", ServerAddress.normalize(" lap.example.com/ "))
        assertEquals("http://10.0.2.2:3087", ServerAddress.normalize("http://10.0.2.2:3087"))
        assertEquals("", ServerAddress.normalize("https://"))
        assertEquals("", ServerAddress.normalize("  "))
    }

    @Test
    fun settingACustomServerUnpairsAndBlankGoesBackToDefault() {
        val c = ServerAddress.change("", "lap.example.com", def)
        assertEquals("https://lap.example.com", c.stored)
        assertTrue(c.unpair)
        val same = ServerAddress.change("https://lap.example.com", "https://lap.example.com/", def)
        assertFalse(same.unpair)
        val back = ServerAddress.change("https://lap.example.com", "", def)
        assertEquals("", back.stored)
        assertTrue(back.unpair)
        // typing the default stores nothing (so a later default change follows the build)
        val typedDefault = ServerAddress.change("", "lapboard.nullsect0r.dev", def)
        assertEquals("", typedDefault.stored)
        assertFalse(typedDefault.unpair)
    }

    @Test
    fun validateCatchesNonsense() {
        assertEquals(null, ServerAddress.validate(""))
        assertEquals(null, ServerAddress.validate("lap.example.com"))
        assertEquals(null, ServerAddress.validate("http://localhost:3000"))
        assertEquals(null, ServerAddress.validate("http://10.0.2.2:3087"))
        assertTrue(ServerAddress.validate("not an address") != null)
        assertTrue(ServerAddress.validate("https://") != null)
    }

    @Test
    fun aPairingLinkCantMoveTheServerUnlessUnlocked() {
        assertEquals(def, ServerAddress.linkServer("https://evil.example", def, unlocked = false))
        assertEquals("https://lap.example.com", ServerAddress.linkServer("lap.example.com", def, unlocked = true))
        assertEquals(def, ServerAddress.linkServer("https://lapboard.nullsect0r.dev/", def, unlocked = false))
        assertEquals(def, ServerAddress.linkServer(null, def, unlocked = true))
    }

    @Test
    fun sevenQuickTapsUnlock() {
        val t = VersionTaps()
        var left = -1
        for (i in 0 until 6) left = t.tap(1000L + i * 300)
        assertEquals(1, left)
        assertEquals(0, t.tap(1000L + 6 * 300))
    }

    @Test
    fun aPauseRestartsTheCount() {
        val t = VersionTaps()
        repeat(5) { t.tap(1000L + it * 300) }
        assertEquals(6, t.tap(10_000L))
    }

    // ------------------------------------------------------------ upload errors

    @Test
    fun a507OnTheVideoDropsTheVideo() {
        assertEquals(UploadAction.DROP_VIDEO, UploadRules.action(507, videoInvolved = true, message = "Your 50 GB of storage is full"))
        assertEquals(UploadAction.DROP_VIDEO, UploadRules.action(507, videoInvolved = true, message = "The server is short of space"))
    }

    @Test
    fun a507WithoutVideoIsRetried() {
        assertEquals(UploadAction.RETRY, UploadRules.action(507, videoInvolved = false))
        assertEquals(UploadAction.RETRY, UploadRules.action(503, videoInvolved = true))
        assertEquals(UploadAction.RETRY, UploadRules.action(429, videoInvolved = false))
    }

    @Test
    fun unverifiedStopsWithItsOwnText() {
        assertEquals(UploadAction.UNVERIFIED, UploadRules.action(403, false, code = "email_unverified"))
        assertEquals(UploadAction.UNVERIFIED, UploadRules.action(403, true, message = "Verify your email address first"))
        assertEquals(UploadAction.FAIL, UploadRules.action(403, false, message = "forbidden"))
        assertEquals(UploadAction.FAIL, UploadRules.action(400, true))
        assertTrue(ServerErrors.isUnverified(403, null, "Email not verified"))
        assertFalse(ServerErrors.isUnverified(401, "email_unverified", null))
    }

    @Test
    fun storageTextIsTheServers() {
        assertEquals("Your 50 GB of storage is full.", ServerErrors.storageText(" Your 50 GB of storage is full. "))
        assertEquals("The server has no room for this video.", ServerErrors.storageText("HTTP 507"))
        assertEquals("The server has no room for this video.", ServerErrors.storageText(null))
    }

    @Test
    fun videoIsntSentWhenRemovedOrBlocked() {
        assertTrue(UploadRules.sendVideo(hasVideo = true, includeVideo = true, videoRemoved = false, videoBlocked = false))
        assertFalse(UploadRules.sendVideo(true, true, videoRemoved = true, videoBlocked = false))
        assertFalse(UploadRules.sendVideo(true, true, videoRemoved = false, videoBlocked = true))
        assertFalse(UploadRules.sendVideo(true, includeVideo = false, videoRemoved = false, videoBlocked = false))
    }

    // ------------------------------------------------------------ retention

    private fun remote(video: Pair<Long, Long>? = 100L to 100L, status: String = "ready", videoStatus: String = "none", removed: Boolean = false) =
        RemoteSession(status, videoStatus, csv = 10L to 10L, video = video, videoRemoved = removed)

    @Test
    fun aVideoRemovedByRetentionIsComplete() {
        // files.video absent + videoRemoved: true
        assertTrue(SyncRules.complete(remote(video = null, removed = true), hasVideo = true, includeVideo = true))
        // even when the render isn't "ready" (retention also drops unrendered video after 14 days)
        assertTrue(SyncRules.complete(remote(video = null, videoStatus = "failed", removed = true), true, true))
    }

    @Test
    fun aRenderedVideoDroppedOnTheServerIsComplete() {
        assertTrue(SyncRules.complete(remote(video = null, videoStatus = "ready"), true, true))
    }

    @Test
    fun aMissingVideoIsNotComplete() {
        assertFalse(SyncRules.complete(remote(video = null), true, true))
        assertFalse(SyncRules.complete(remote(video = 100L to 40L), true, true))
        assertTrue(SyncRules.complete(remote(video = null), hasVideo = true, includeVideo = false))
        assertTrue(SyncRules.complete(remote(video = null), hasVideo = false, includeVideo = true))
    }

    @Test
    fun aBlockedVideoCountsAsDone() {
        assertTrue(SyncRules.complete(remote(video = null), true, true, videoBlocked = true))
    }

    @Test
    fun csvAndStatusStillMatter() {
        assertFalse(SyncRules.complete(null, false, false))
        assertFalse(SyncRules.complete(RemoteSession("ready", "none", 10L to 5L, null), false, false))
        assertFalse(SyncRules.complete(remote(status = "uploading"), true, true))
    }

    // ------------------------------------------------------------ sharing

    @Test
    fun sessionShareRequest() {
        val r = Shares.request(ShareKind.SESSION, Shares.target(ShareKind.SESSION, sessionId = "Log-20261203-192502"))
        assertEquals(
            """{"kind":"session","target":"Log-20261203-192502","options":{"video":true,"hideEnds":false},"expiresDays":null}""",
            r.toJson(),
        )
    }

    @Test
    fun lapShareTargetIsSessionColonLap() {
        val t = Shares.target(ShareKind.LAP, sessionId = "Log-20261203-192502", lap = 4)
        assertEquals("Log-20261203-192502:4", t)
        val r = Shares.request(ShareKind.LAP, t, ShareOptions(video = false, hideEnds = true), 7)
        assertEquals(
            """{"kind":"lap","target":"Log-20261203-192502:4","options":{"video":false,"hideEnds":true},"expiresDays":7}""",
            r.toJson(),
        )
    }

    @Test
    fun liveKinds() {
        assertEquals("Log-20261204-101500", Shares.target(ShareKind.LIVE, liveId = "Log-20261204-101500"))
        assertEquals("", Shares.target(ShareKind.LIVE_ALWAYS))
        assertEquals("12", Shares.target(ShareKind.TRACK, trackId = 12))
        assertTrue(Shares.request(ShareKind.LIVE_ALWAYS, "", expiresDays = 30).toJson().contains("\"kind\":\"live_always\""))
    }

    @Test
    fun hideEndsDefaultsOnForLinksThatKeepShowingDrives() {
        assertTrue(Shares.defaults(ShareKind.LIVE_ALWAYS).hideEnds)
        assertTrue(Shares.defaults(ShareKind.TRACK).hideEnds)
        assertFalse(Shares.defaults(ShareKind.SESSION).hideEnds)
        assertFalse(Shares.defaults(ShareKind.LAP).hideEnds)
        assertFalse(Shares.defaults(ShareKind.LIVE).hideEnds)
        assertTrue(Shares.defaults(ShareKind.LAP).video)
    }

    @Test
    fun onlyTheSheetsExpiriesAreAllowed() {
        assertFailsWith<IllegalArgumentException> { Shares.request(ShareKind.SESSION, "x", expiresDays = 3) }
        assertEquals(listOf("Never", "24 hours", "7 days", "30 days"), Shares.EXPIRY_DAYS.map(Shares::expiryLabel))
    }

    @Test
    fun targetsAreEscaped() {
        val r = Shares.request(ShareKind.SESSION, "a\"b\\c\n")
        assertTrue(r.toJson().contains("\"target\":\"a\\\"b\\\\c\\n\""))
    }

    @Test
    fun shareErrors() {
        assertEquals(ServerErrors.SHARING_OLD_SERVER, Shares.errorText(404, null))
        assertEquals(ServerErrors.SHARING_OLD_SERVER, Shares.errorText(405, null))
        assertTrue(Shares.errorText(404, "not found").startsWith("That isn't on the server yet"))
        assertEquals(ServerErrors.UNVERIFIED, Shares.errorText(403, "Verify your email first", null))
        assertEquals(ServerErrors.UNVERIFIED, Shares.errorText(403, "nope", "email_unverified"))
        assertEquals("Couldn't make the link: boom", Shares.errorText(500, "boom"))
    }
}
