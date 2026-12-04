package dev.nullsect0r.lapboard.ui

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import dev.nullsect0r.lapboard.Updater

// GitHub flavour of the store update hooks (src/play has the same API without the self-updater).

/** The launch check and the update dialog. Hidden while recording ([visible] false). */
@Composable
fun StoreUpdateHost(visible: Boolean) {
    LaunchedEffect(Unit) { launchUpdateCheck() }
    UpdateDialog(visible)
}

/** Settings → About → "Check for updates" subtitle. */
@Composable
fun storeUpdateStatus(): String {
    val upd by Updater.state.collectAsState()
    return when (upd) {
        is Updater.State.Checking -> "Checking…"
        is Updater.State.Downloading -> "Downloading…"
        is Updater.State.Installing -> "Installing…"
        else -> "Updates come from the latest GitHub release"
    }
}

/** Settings → About → "Check for updates": asks GitHub; the dialog shows the answer. */
@Suppress("UNUSED_PARAMETER")
fun checkForUpdates(ctx: Context) = manualUpdateCheck()
