package dev.nullsect0r.lapboard

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.core.content.IntentCompat
import dev.nullsect0r.lapboard.recorder.RecordingPhase
import dev.nullsect0r.lapboard.ui.AppEvents
import dev.nullsect0r.lapboard.ui.LapboardRoot
import dev.nullsect0r.lapboard.ui.RecorderAccess
import dev.nullsect0r.lapboard.ui.Routes
import dev.nullsect0r.lapboard.ui.theme.LapboardTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        handle(intent)
        val prefs = Prefs(this)
        setContent {
            val changes by remember { prefs.changes() }.collectAsState(0)
            val theme = remember(changes) { prefs.theme }
            LapboardTheme(theme) { LapboardRoot() }
        }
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
    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_VOLUME_UP && Prefs(this).volumeKeys) {
            val route = AppEvents.route.value
            if (route == Routes.RECORDING || route == Routes.RECORD) {
                if (event?.repeatCount == 0) {
                    val rec = RecorderAccess.controller(this)
                    val phase = rec?.state?.value?.phase
                    if (phase == RecordingPhase.RECORDING || phase == RecordingPhase.STARTING) rec.stop()
                    else if (route == Routes.RECORD) AppEvents.volumeStart.tryEmit(Unit)
                }
                return true
            }
        }
        return super.onKeyDown(keyCode, event)
    }
}
