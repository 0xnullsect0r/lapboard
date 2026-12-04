package dev.nullsect0r.lapboard.recorder

import androidx.test.core.app.ApplicationProvider
import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.TimingEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Settings → Demo drive: the bundled synthetic circuit times laps and keeps nothing. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class DemoDriveTest {
    private val ctx get() = ApplicationProvider.getApplicationContext<android.content.Context>()

    @Test fun configIsADataOnlyCircuitWithAReference() {
        val c = DemoDrive.config(ctx)
        assertTrue(c.demo)
        assertFalse(c.video.enabled)
        assertFalse(c.video.audio)
        assertEquals(RecordMode.CIRCUIT, c.mode)
        assertEquals(DemoDrive.TRACK_NAME, c.track?.name)
        assertEquals(2, c.track?.definition?.splits?.size)
        val route = c.route!!
        assertTrue("closed loop", route.closed)
        assertTrue(route.corners.isNotEmpty())
        val ref = c.reference!!
        assertTrue((ref.lapTimeS ?: 0.0) in 60.0..400.0)
    }

    @Test fun aRealRecordingIsNotADemo() {
        assertFalse(RecordingConfig(RecordMode.RAW, null, VideoConfig(enabled = false)).demo)
    }

    @Test fun theSimulatedCarCompletesLaps() {
        val c = DemoDrive.config(ctx)
        val route = c.route!!
        val fixes = RouteDrive.fixes(route, -150.0, route.lengthM * 3)
        val timer = Core.liveTimer(c.track!!.definition!!, null)
        var laps = 0
        fixes.forEach { (t, f) ->
            val ev = timer.onFix(f.copy(tNanos = (t * 1e9).toLong() + 1_000_000_000L, utcMillis = (t * 1000).toLong()))
            laps += ev.count { it is TimingEvent.LapCompleted }
        }
        assertTrue("laps timed: $laps", laps >= 2)
    }
}
