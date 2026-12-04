package dev.nullsect0r.lapboard.ui

import android.app.Activity
import android.content.Context
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.model.AppUpdateType
import dev.nullsect0r.lapboard.BuildConfig
import dev.nullsect0r.lapboard.StoreLinks
import dev.nullsect0r.lapboard.ui.theme.DialogAction
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.SurfaceShape
import kotlinx.coroutines.flow.MutableStateFlow

// Play flavour of the store update hooks: no self-updater and no install permission. Play
// installs updates; the app only asks Play (In-App Updates) whether one is waiting.

private object PlayUpdates {
    const val TAG = "PlayUpdates"
    val info = MutableStateFlow<AppUpdateInfo?>(null)
    val dismissed = MutableStateFlow(false)

    fun refresh(manager: AppUpdateManager) {
        manager.appUpdateInfo
            .addOnSuccessListener { info.value = it }
            // No Play Store (emulator, sideloaded): stay quiet, Settings still opens the listing.
            .addOnFailureListener { Log.i(TAG, "update check unavailable: ${it.message}") }
    }
}

/** Launch check (and again on each resume) plus the prompt. Nothing while recording ([visible] false). */
@Composable
fun StoreUpdateHost(visible: Boolean) {
    val ctx = LocalContext.current
    val manager = remember { AppUpdateManagerFactory.create(ctx.applicationContext) }
    val info by PlayUpdates.info.collectAsState()
    val dismissed by PlayUpdates.dismissed.collectAsState()
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
        // Cancelled or failed in Play's screen: don't ask again this run.
        if (r.resultCode != Activity.RESULT_OK) PlayUpdates.dismissed.value = true
    }
    val startImmediate: (AppUpdateInfo) -> Unit = { i ->
        PlayUpdates.info.value = null // an AppUpdateInfo starts one flow only
        runCatching { manager.startUpdateFlowForResult(i, launcher, AppUpdateOptions.defaultOptions(AppUpdateType.IMMEDIATE)) }
            .onFailure { Log.w(PlayUpdates.TAG, "update flow", it) }
    }

    LaunchedEffect(Unit) { PlayUpdates.refresh(manager) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) PlayUpdates.refresh(manager) }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }

    val i = info ?: return
    when (PlayUpdatePolicy.decide(i.updateAvailability(), visible, dismissed)) {
        PlayUpdatePolicy.Action.NONE -> Unit
        PlayUpdatePolicy.Action.RESUME -> LaunchedEffect(i) { startImmediate(i) }
        PlayUpdatePolicy.Action.PROMPT -> {
            val c = Lb.c
            val v = PlayUpdatePolicy.versionLabel(i.availableVersionCode())
            AlertDialog(
                onDismissRequest = { PlayUpdates.dismissed.value = true },
                containerColor = c.panel, shape = SurfaceShape,
                title = { Text("Update available", style = LbType.heading(20.sp), color = c.fg) },
                text = {
                    Text(
                        (if (v != null) "Lapboard $v is on Google Play" else "A new Lapboard is on Google Play") +
                            " (you have ${BuildConfig.VERSION_NAME}).",
                        color = c.fg, style = LbType.body,
                    )
                },
                confirmButton = {
                    DialogAction("Update", {
                        if (i.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)) startImmediate(i)
                        else {
                            PlayUpdates.dismissed.value = true
                            StoreLinks.open(ctx, StoreLinks.playListing(ctx.packageName))
                        }
                    })
                },
                dismissButton = { DialogAction("Later", { PlayUpdates.dismissed.value = true }, color = c.muted) },
            )
        }
    }
}

/** Settings → About → "Check for updates" subtitle. */
@Composable
fun storeUpdateStatus(): String = "Updates come from Google Play"

/** Settings → About → "Check for updates": the Play listing (Play app, else the website). */
fun checkForUpdates(ctx: Context) {
    StoreLinks.open(ctx, StoreLinks.playListing(ctx.packageName))
}
