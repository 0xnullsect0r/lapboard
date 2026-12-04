package dev.nullsect0r.lapboard.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class AppUpdateTest {
    @Test fun codes() {
        assertEquals(1201, AppUpdate.versionCode("v0.12.1"))
        assertEquals(1300, AppUpdate.versionCode("0.13.0"))
        assertEquals(10000, AppUpdate.versionCode("v1.0.0"))
        assertNull(AppUpdate.versionCode("v0.13.0-rc1"))
        assertNull(AppUpdate.versionCode("nightly"))
    }

    @Test fun newer() {
        assertTrue(AppUpdate.isNewer("v0.13.1", 1300))
        assertFalse(AppUpdate.isNewer("v0.13.0", 1300))
        assertFalse(AppUpdate.isNewer("v0.12.9", 1300))
        assertFalse(AppUpdate.isNewer("v9.0.0", 1)) // local build
        assertFalse(AppUpdate.isNewer("v0.14.0-beta", 1300))
    }

    @Test fun apk() {
        assertEquals("Lapboard-0.13.1.apk", AppUpdate.pickApk("v0.13.1", listOf("SHA256SUMS", "Lapboard-0.13.1.apk", "docker-compose.yml")))
        assertEquals("app.apk", AppUpdate.pickApk("v0.13.1", listOf("app.apk", "SHA256SUMS")))
        assertNull(AppUpdate.pickApk("v0.13.1", listOf("a.apk", "b.apk")))
    }

    @Test fun sums() {
        val h = "a".repeat(64)
        val sums = "${"b".repeat(64)}  docker-compose.yml\n${h.uppercase()} *dist/Lapboard-0.13.1.apk\n"
        assertEquals(h, AppUpdate.sha256For(sums, "Lapboard-0.13.1.apk"))
        assertNull(AppUpdate.sha256For(sums, "Lapboard-0.13.0.apk"))
    }
}
