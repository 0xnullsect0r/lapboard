package dev.nullsect0r.lapboard.car

import android.content.Intent
import android.net.Uri
import androidx.car.app.CarContext
import androidx.test.core.app.ApplicationProvider
import dev.nullsect0r.lapboard.nav.TripPlans
import dev.nullsect0r.lapboard.ui.setup.HomeMode
import dev.nullsect0r.lapboard.ui.setup.RecordTabMemory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Android Auto's navigate intent fills in the phone's Navigate plan; the car never starts a trip. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class CarDestinationTest {
    private val ctx get() = ApplicationProvider.getApplicationContext<android.app.Application>()

    @Test fun aPlaceFromAnotherAppBecomesTheDestination() {
        RecordTabMemory.home = HomeMode.CIRCUIT
        val before = RecordTabMemory.carRequests.value
        CarDestination.handle(ctx, Intent(CarContext.ACTION_NAVIGATE, Uri.parse("geo:0,0?q=45.0811,-123.4832(Willamina%20Loop)")))
        val d = TripPlans.current.dest!!
        assertEquals("Willamina Loop", d.name)
        assertEquals(45.0811, d.lat, 1e-9)
        assertEquals(HomeMode.NAVIGATE, RecordTabMemory.home)
        assertEquals(before + 1, RecordTabMemory.carRequests.value)
        assertEquals("Willamina Loop", CarDestination.note.value?.title)
        assertNull(TripPlans.current.planned)
    }

    @Test fun otherIntentsAreIgnored() {
        CarDestination.clear()
        CarDestination.handle(ctx, Intent(Intent.ACTION_VIEW, Uri.parse("geo:45.5,-122.6")))
        CarDestination.handle(ctx, Intent(CarContext.ACTION_NAVIGATE, Uri.parse("https://example.com")))
        assertNull(CarDestination.note.value)
    }
}
