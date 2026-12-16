package dev.nullsect0r.lapboard.car

import android.content.Context
import dev.nullsect0r.lapboard.recorder.DemoDrive
import dev.nullsect0r.lapboard.recorder.Recorder
import dev.nullsect0r.lapboard.recorder.RecordingPhase
import dev.nullsect0r.lapboard.ui.RecorderAccess

/**
 * Android Auto's test-drive mode (the host's "auto drive", NF-7): Settings → Demo drive, a simulated
 * car on the demo circuit with nothing recorded or uploaded. Never while a real recording runs; it is
 * ended on the phone (hold Stop) like any demo drive.
 */
object CarDemo {
    fun start(ctx: Context): Boolean {
        val phase = Recorder.current.value?.state?.value?.phase
        if (phase == RecordingPhase.STARTING || phase == RecordingPhase.RECORDING || phase == RecordingPhase.STOPPING) return false
        val c = RecorderAccess.controller(ctx.applicationContext) ?: return false
        c.start(DemoDrive.config(ctx.applicationContext))
        return true
    }
}
