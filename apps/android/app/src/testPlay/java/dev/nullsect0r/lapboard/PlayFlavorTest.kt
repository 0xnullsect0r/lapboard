package dev.nullsect0r.lapboard

import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import com.google.android.play.core.install.model.UpdateAvailability
import dev.nullsect0r.lapboard.ui.PlayUpdatePolicy
import dev.nullsect0r.lapboard.ui.PlayUpdatePolicy.Action
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The Play bundle: no self-updater, no install permission; Play's update prompt rules. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class PlayFlavorTest {
    @Test fun storeIsPlay() = assertEquals("play", BuildConfig.STORE)

    @Test fun manifestHasNoSelfUpdater() {
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        val info = ctx.packageManager.getPackageInfo(ctx.packageName, PackageManager.GET_PERMISSIONS or PackageManager.GET_RECEIVERS)
        val perms = info.requestedPermissions.orEmpty().toList()
        for (p in listOf(
            "android.permission.REQUEST_INSTALL_PACKAGES",
            "android.permission.ACCESS_BACKGROUND_LOCATION",
            "android.permission.QUERY_ALL_PACKAGES",
            "android.permission.MANAGE_EXTERNAL_STORAGE",
            "android.permission.SCHEDULE_EXACT_ALARM",
            "android.permission.USE_EXACT_ALARM",
            "android.permission.SYSTEM_ALERT_WINDOW",
        )) assertFalse("$p must not be in the Play build", p in perms)
        assertFalse(info.receivers.orEmpty().any { it.name.endsWith("UpdateInstallReceiver") })
        // and the class itself isn't compiled into this flavour
        assertFalse(runCatching { Class.forName("dev.nullsect0r.lapboard.Updater") }.isSuccess)
    }

    @Test fun promptsOnlyWhenAnUpdateWaitsAndNotWhileRecording() {
        val avail = UpdateAvailability.UPDATE_AVAILABLE
        assertEquals(Action.PROMPT, PlayUpdatePolicy.decide(avail, visible = true, dismissed = false))
        assertEquals(Action.NONE, PlayUpdatePolicy.decide(avail, visible = false, dismissed = false))
        assertEquals(Action.NONE, PlayUpdatePolicy.decide(avail, visible = true, dismissed = true))
        assertEquals(Action.NONE, PlayUpdatePolicy.decide(UpdateAvailability.UPDATE_NOT_AVAILABLE, visible = true, dismissed = false))
        assertEquals(Action.NONE, PlayUpdatePolicy.decide(UpdateAvailability.UNKNOWN, visible = true, dismissed = false))
    }

    @Test fun resumesAnInterruptedUpdateButNeverOverRecording() {
        val busy = UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS
        assertEquals(Action.RESUME, PlayUpdatePolicy.decide(busy, visible = true, dismissed = true))
        assertEquals(Action.NONE, PlayUpdatePolicy.decide(busy, visible = false, dismissed = false))
    }

    @Test fun versionLabelFromReleaseVersionCode() {
        assertEquals("0.15.0", PlayUpdatePolicy.versionLabel(1500))
        assertEquals("1.2.3", PlayUpdatePolicy.versionLabel(10203))
        assertNull(PlayUpdatePolicy.versionLabel(1))
    }
}
