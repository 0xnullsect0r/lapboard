package dev.nullsect0r.lapboard.car

import android.content.Intent
import android.net.Uri
import androidx.car.app.CarContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Android Auto's navigate intent is answered on the car: a place goes to its route, a name to search results. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class CarDestinationTest {
    @Test fun aPlaceFromAnotherAppGoesStraightToItsRoute() {
        val a = CarDestination.ask(Intent(CarContext.ACTION_NAVIGATE, Uri.parse("geo:0,0?q=45.0811,-123.4832(Willamina%20Loop)")))
        a as CarDestination.Go
        assertEquals("Willamina Loop", a.place.name)
        assertEquals(45.0811, a.place.lat, 1e-9)
    }

    @Test fun aSpokenNameIsSearched() {
        val a = CarDestination.ask(Intent(CarContext.ACTION_NAVIGATE, Uri.parse("geo:0,0?q=Powell%27s%20Books")))
        assertEquals(CarDestination.Find("Powell's Books"), a)
    }

    @Test fun otherIntentsAreIgnored() {
        assertNull(CarDestination.ask(Intent(Intent.ACTION_VIEW, Uri.parse("geo:45.5,-122.6"))))
        assertNull(CarDestination.ask(Intent(CarContext.ACTION_NAVIGATE, Uri.parse("https://example.com"))))
    }
}
