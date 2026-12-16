package dev.nullsect0r.lapboard.car

import androidx.car.app.navigation.model.MessageInfo
import dev.nullsect0r.lapboard.core.Beeline
import dev.nullsect0r.lapboard.core.Place
import dev.nullsect0r.lapboard.nav.TripNavigator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class CarNavTest {
    private val dest = Place("Willamina Loop", "OR", 45.08, -123.48)

    private fun title(s: TripNavigator.State) = (CarNav.navigationInfo(s, metric = false) as MessageInfo).title.toString()

    @Test fun arrivedFindingAndBeeline() {
        assertEquals("Arrived", title(TripNavigator.State(TripNavigator.Phase.ARRIVED, dest = dest)))
        assertEquals("Finding a route…", title(TripNavigator.State(TripNavigator.Phase.ACTIVE, dest = dest, routing = true)))
        assertEquals("Navigating to Willamina Loop", title(TripNavigator.State(TripNavigator.Phase.ACTIVE, dest = dest)))
        assert(title(TripNavigator.State(TripNavigator.Phase.ACTIVE, dest = dest, beeline = Beeline(3200.0, 45.0))).endsWith("NE"))
    }

    @Test fun keyChangesOnlyWithWhatTheCardSays() {
        val a = TripNavigator.State(TripNavigator.Phase.ACTIVE, dest = dest, beeline = Beeline(3200.0, 45.0))
        assertEquals(CarNav.key(a, false), CarNav.key(a.copy(beeline = Beeline(3201.0, 46.0)), false))
        assertNotEquals(CarNav.key(a, false), CarNav.key(a.copy(phase = TripNavigator.Phase.ARRIVED), false))
        assertNotEquals(CarNav.key(a, false), CarNav.key(a.copy(rerouting = true), false))
    }

    @Test fun tripWithoutAPlanIsEmptyButLoadingWhileRouting() {
        val t = CarNav.trip(TripNavigator.State(TripNavigator.Phase.ACTIVE, dest = dest, routing = true), false)
        assertEquals(true, t.isLoading)
        assertEquals(0, t.steps.size)
    }
}
