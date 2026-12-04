package dev.nullsect0r.lapboard

import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The GitHub APK keeps the self-updater: install permission and the install-result receiver. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class GithubFlavorTest {
    @Test fun storeIsGithub() = assertEquals("github", BuildConfig.STORE)

    @Test fun manifestHasTheSelfUpdater() {
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        val info = ctx.packageManager.getPackageInfo(ctx.packageName, PackageManager.GET_PERMISSIONS or PackageManager.GET_RECEIVERS)
        assertTrue(info.requestedPermissions.orEmpty().contains("android.permission.REQUEST_INSTALL_PACKAGES"))
        assertTrue(info.receivers.orEmpty().any { it.name == "dev.nullsect0r.lapboard.UpdateInstallReceiver" })
    }
}
