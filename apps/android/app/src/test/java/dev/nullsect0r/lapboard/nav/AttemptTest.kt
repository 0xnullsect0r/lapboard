package dev.nullsect0r.lapboard.nav

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AttemptTest {
    @Test fun failuresBecomeResults() = runTest {
        val r = attempt<Int> { throw NavError("Routing failed (HTTP 502)") }
        assertTrue(r.isFailure)
        assertEquals("Routing failed (HTTP 502)", r.exceptionOrNull()!!.message)
        assertEquals(3, attempt { 3 }.getOrNull())
    }

    @Test fun cancellationIsNotAnError() = runTest {
        var thrown: Throwable? = null
        try {
            attempt<Int> { throw CancellationException("ends changed") }
        } catch (e: CancellationException) {
            thrown = e
        }
        assertTrue(thrown is CancellationException)
    }
}
