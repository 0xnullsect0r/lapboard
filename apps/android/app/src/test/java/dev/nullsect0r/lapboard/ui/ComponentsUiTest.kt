package dev.nullsect0r.lapboard.ui

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.nullsect0r.lapboard.data.LapView
import dev.nullsect0r.lapboard.data.SectorView
import dev.nullsect0r.lapboard.data.SessionEntity
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.data.UploadChip
import dev.nullsect0r.lapboard.data.UploadJob
import dev.nullsect0r.lapboard.data.JobState
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.common.LapRow
import dev.nullsect0r.lapboard.ui.sessions.SessionRow
import dev.nullsect0r.lapboard.ui.theme.DangerButton
import dev.nullsect0r.lapboard.ui.theme.LapboardTheme
import dev.nullsect0r.lapboard.ui.theme.ThemeChoice
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class ComponentsUiTest {
    @get:Rule val rule = createComposeRule()

    private val session = SessionEntity(
        "Log-20261202-191636", "Log-20261202-191636 Willamina Loop - 13.28.937", "/", 1796325396000, 1850.0, "CIRCUIT", 7,
        "Willamina Loop", null, 2, 808.937, true, false, "", "a.csv", 1, "a.mp4", 1, 2_100_000_000, null,
    )

    @Test fun sessionRowShowsTrackBestLapAndUploadProgress() {
        val chip = UploadChip.of(true, UploadJob(JobState.RUNNING, 43, 100), null, null, false, false, true)
        rule.setContent { LapboardTheme(ThemeChoice.DARK) { SessionRow(session, chip, Units.MPH) } }
        rule.onNodeWithText("Willamina Loop").assertIsDisplayed()
        rule.onNodeWithText("13:28.937").assertIsDisplayed()
        rule.onNodeWithText("Uploading 43 %").assertIsDisplayed()
        rule.onNodeWithText("2.1 GB").assertIsDisplayed()
    }

    @Test fun lapRowShowsSectorsWithTimesAndMissedSplits() {
        val lap = LapView(
            2, 100.0, 908.9, 808.937, Tone.PB, true,
            listOf(SectorView(1, 120.5, true, Tone.PB), SectorView(2, 300.1, false, Tone.MUTED)),
        )
        rule.setContent { LapboardTheme(ThemeChoice.LIGHT) { LapRow(lap, 808.937, mark = "A") } }
        rule.onNodeWithText("13:28.937").assertIsDisplayed()
        rule.onNodeWithText("Best").assertIsDisplayed()
        rule.onNodeWithContentDescription("Sector 1 2:00.500, session best").assertExists()
        rule.onNodeWithContentDescription("Sector 2 5:00.100, missed split").assertExists()
    }

    @Test fun dangerButtonNeedsASecondTap() {
        var n = 0
        rule.setContent { LapboardTheme(ThemeChoice.DARK) { DangerButton("Unpair", { n++ }, armedText = "Tap again to unpair") } }
        rule.onNodeWithText("Unpair").performClick()
        assertEquals(0, n)
        rule.onNodeWithText("Tap again to unpair").performClick()
        assertEquals(1, n)
    }
}
