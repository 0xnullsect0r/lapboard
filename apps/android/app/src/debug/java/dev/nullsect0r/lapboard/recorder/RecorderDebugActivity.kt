package dev.nullsect0r.lapboard.recorder

import android.content.Intent
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.core.Track
import dev.nullsect0r.lapboard.ui.record.RecorderColors
import dev.nullsect0r.lapboard.ui.record.RecordingScreen
import java.io.File

/**
 * DEBUG ONLY test harness for the recorder (never in release builds). Examples:
 *
 *   adb shell am start -n dev.nullsect0r.lapboard/.recorder.RecorderDebugActivity \
 *     --es replay drive.csv --ef speed 10 --es mode raw --ez video true
 *   ... --es mode circuit --ez track_from_replay true --ef replay_start 60
 *   ... --es mode circuit --ez tap_at_line true
 *   ... --es mode segment --ez track_from_replay true   (a circuit header becomes start-on-movement runs)
 *   ... --es mode drag    /  --es mode trail
 *   adb shell am start -n ... --ez stop true      (stop the running recording)
 *   ... --es res 4k   (ask for 4K: heat testing with `adb shell cmd thermalservice override-status 3`)
 *   ... --es replay drive.csv --ef speed 20 --ez autostart false --ez hold true
 *       (only install the replay as the GPS, then record through the normal Record screen;
 *        the replay holds at its first fix until that recording starts)
 *
 * `replay` is a file name in the app's `files/replay/` (push to /data/local/tmp, then
 * `adb shell run-as dev.nullsect0r.lapboard cp /data/local/tmp/x.csv files/replay/`), or absolute. Without
 * it the real GPS is used.
 */
class RecorderDebugActivity : ComponentActivity() {
    private var config: RecordingConfig? = null
    private var stopped by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val controller = Recorder.controller(this)
        handle(intent, controller)
        setContent {
            val id = stopped
            if (id == null) RecordingScreen(controller, onStopped = { stopped = it })
            else Summary(id)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent, Recorder.controller(this))
    }

    private fun handle(i: Intent, controller: RecorderController) {
        if (i.getBooleanExtra("stop", false)) { controller.stop(); return }
        val replay = i.getStringExtra("replay")
        var def: dev.nullsect0r.lapboard.core.TrackDefinition? = null
        if (replay != null) {
            val f = File(replay).takeIf { it.isAbsolute }
                ?: File(filesDir, "replay/$replay").takeIf { it.canRead() }
                ?: File(getExternalFilesDir(null), "replay/$replay")
            val speed = i.getFloatExtra("speed", 1f).toDouble()
            val start = i.getFloatExtra("replay_start", 0f).toDouble()
            val hold = i.getBooleanExtra("hold", false)
            LocationSourceOverride.factory = { ReplayLocationSource(f, speed, start, hold) }
            if (i.getBooleanExtra("track_from_replay", false)) def = ReplayCsv.definition(f)
        } else LocationSourceOverride.factory = null

        val mode = when (i.getStringExtra("mode")) {
            "circuit" -> RecordMode.CIRCUIT; "segment" -> RecordMode.SEGMENT; "drag" -> RecordMode.DRAG
            "trail" -> RecordMode.TRAIL; else -> RecordMode.RAW
        }
        val tap = i.getBooleanExtra("tap_at_line", false)
        val track = if (mode == RecordMode.CIRCUIT || mode == RecordMode.SEGMENT) Track(null, i.getStringExtra("track") ?: "Replay Loop", if (tap) null else def) else null
        val cfg = RecordingConfig(
            mode = mode, track = track,
            video = VideoConfig(
                enabled = i.getBooleanExtra("video", true),
                resolution = if (i.getStringExtra("res") == "4k") VideoResolution.P2160 else VideoResolution.P1080,
                fps = i.getIntExtra("fps", 30),
                audio = i.getBooleanExtra("audio", false),
                stabilization = i.getBooleanExtra("stabilization", true),
            ),
            tapAtLine = tap,
        )
        config = cfg
        stopped = null
        if (i.getBooleanExtra("autostart", true)) controller.start(cfg)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean =
        RecorderKeys.onKeyDown(this, keyCode, event) { config } || super.onKeyDown(keyCode, event)

    @androidx.compose.runtime.Composable
    private fun Summary(id: String) {
        val meta = runCatching { SessionStore.readMeta(File(SessionStore.dir(this, id), SessionStore.META_FILE)) }.getOrNull()
        Column(Modifier.fillMaxSize().background(RecorderColors.bg).padding(24.dp)) {
            Text("Saved $id", color = RecorderColors.fg, fontSize = 22.sp)
            Text(meta?.toString() ?: "(no session.json)", color = RecorderColors.muted, fontSize = 14.sp)
        }
    }
}
