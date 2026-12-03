package dev.nullsect0r.lapboard.ui.record

// TEMPORARY PLACEHOLDER — DELETE THIS FILE when the recorder branch's ui/record/RecordingScreen.kt is
// merged (it provides the real RecordingScreen with this same signature). Only here so the screens
// branch compiles on its own.

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.nullsect0r.lapboard.recorder.RecorderController
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType

@Composable
fun RecordingScreen(controller: RecorderController, onStopped: () -> Unit) {
    Column(
        Modifier.fillMaxSize().background(Lb.c.bg).padding(32.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("Recording screen placeholder (recorder branch not merged).", color = Lb.c.muted, style = LbType.body)
        GhostButton("Stop", { controller.stop(); onStopped() })
    }
}
