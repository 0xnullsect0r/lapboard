package dev.nullsect0r.lapboard

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.content.IntentCompat
import dev.nullsect0r.lapboard.recorder.RecorderKeys
import dev.nullsect0r.lapboard.ui.AppEvents
import dev.nullsect0r.lapboard.ui.LapboardRoot
import dev.nullsect0r.lapboard.ui.RecorderAccess
import dev.nullsect0r.lapboard.ui.Routes
import dev.nullsect0r.lapboard.ui.theme.LapboardTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // Dark only: dark system bars whatever the phone's own theme is.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        handle(intent)
        setContent { LapboardTheme { LapboardRoot() } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    private fun handle(intent: Intent?) {
        when (intent?.action) {
            Intent.ACTION_VIEW -> intent.data?.takeIf { it.scheme == "lapboard" && it.host == "pair" }?.let {
                AppEvents.pairLink.value = (it.getQueryParameter("server") ?: "") to (it.getQueryParameter("code") ?: "")
            }
            Intent.ACTION_SEND -> IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let { AppEvents.shared.value = listOf(it) }
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let { AppEvents.shared.value = it }
        }
    }

    /** Volume-up starts (setup screen) and stops (recording screen) when Settings allows it. */
    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        val route = AppEvents.route.value
        if ((route == Routes.RECORDING || route == Routes.RECORD) && Prefs(this).volumeKeys && RecorderAccess.controller(this) != null) {
            val used = runCatching {
                RecorderKeys.onKeyDown(this, keyCode, event) { if (route == Routes.RECORD) AppEvents.setupConfig() else null }
            }.getOrDefault(false)
            if (used) return true
        }
        return super.onKeyDown(keyCode, event)
    }
}
