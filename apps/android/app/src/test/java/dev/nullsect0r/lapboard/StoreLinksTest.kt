package dev.nullsect0r.lapboard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** docs/spec/play.md: store/account links, and the Shizuku folder fence. Both flavours. */
class StoreLinksTest {
    @Test fun playListingTriesTheStoreAppThenTheWebsite() {
        assertEquals(
            listOf(
                "market://details?id=dev.nullsect0r.lapboard",
                "https://play.google.com/store/apps/details?id=dev.nullsect0r.lapboard",
            ),
            StoreLinks.playListing(),
        )
    }

    @Test fun accountPagesFollowTheServer() {
        assertEquals("https://lapboard.nullsect0r.dev/account#delete", StoreLinks.deleteAccount("https://lapboard.nullsect0r.dev"))
        assertEquals("https://lapboard.nullsect0r.dev/account", StoreLinks.account("https://lapboard.nullsect0r.dev/"))
        assertEquals("https://lapboard.nullsect0r.dev/privacy", StoreLinks.privacy(""))
        assertEquals("http://10.0.0.5:3087/terms", StoreLinks.terms("http://10.0.0.5:3087"))
    }

    @Test fun storeIsAKnownFlavour() {
        assertTrue(BuildConfig.STORE in setOf("github", "play"))
    }

    @Test fun shizukuServiceStaysInsideTrackAddictsFolder() {
        val d = Recordings.TRACKADDICT_DIR
        assertTrue(Recordings.insideTrackAddict(d))
        assertTrue(Recordings.insideTrackAddict("$d/Log-20261202-101010 Track.csv"))
        assertFalse(Recordings.insideTrackAddict("${d}2/secret"))
        assertFalse(Recordings.insideTrackAddict("/storage/emulated/0/Android/data/com.other/files"))
    }
}
