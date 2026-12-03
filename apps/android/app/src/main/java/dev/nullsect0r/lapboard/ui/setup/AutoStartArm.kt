package dev.nullsect0r.lapboard.ui.setup

import android.util.Log
import androidx.compose.foundation.border
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.recorder.AutoStartDetector
import dev.nullsect0r.lapboard.recorder.RecorderController
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.StateChip
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.mapNotNull

/** "10 mph" / "16 km/h": the auto-start threshold in the user's units. */
fun autoStartSpeedText(units: Units): String = if (units == Units.MPH) "10 mph" else "16 km/h"

/**
 * While [armed], watches the Setup screen's GPS fixes (the controller's watchGps stream) and calls
 * [onFire] when AutoStartDetector says go. [onFire] returns false when recording can't start right
 * now (a readiness blocker); the detector then starts over.
 */
@Composable
fun AutoStartWatcher(controller: RecorderController?, armed: Boolean, onFire: () -> Boolean) {
    val fire by rememberUpdatedState(onFire)
    LaunchedEffect(controller, armed) {
        if (controller == null || !armed) return@LaunchedEffect
        var d = AutoStartDetector()
        controller.state.mapNotNull { it.gps.lastFix }.distinctUntilChanged().collect { fix ->
            if (d.onFix(fix)) {
                Log.i("LapboardAutoStart", "fired at %.1f m/s".format(fix.speedMps))
                if (!fire()) d = AutoStartDetector()
            }
        }
    }
}

/** Replaces the Start button while armed: "Armed: starts at 10 mph", current speed, Cancel. */
@Composable
fun ArmedBar(units: Units, speedMps: Double?, onCancel: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).clip(ControlShape).background(Lb.c.panel).border(1.dp, Lb.c.accent, ControlShape)
            .padding(start = 14.dp, end = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }) {
            StateChip("Armed: starts at ${autoStartSpeedText(units)}", Tone.ACCENT)
            Text(
                "Now " + (speedMps?.let { Fmt.speed(it, units) + " " + Fmt.speedUnit(units) } ?: "no GPS fix"),
                color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(start = 14.dp),
            )
        }
        Spacer(Modifier.width(8.dp))
        GhostButton("Cancel", onCancel)
    }
}
