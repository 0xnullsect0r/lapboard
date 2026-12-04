package dev.nullsect0r.lapboard.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.nullsect0r.lapboard.BuildConfig
import dev.nullsect0r.lapboard.Updater
import dev.nullsect0r.lapboard.ui.theme.DialogAction
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.ProgressLine
import dev.nullsect0r.lapboard.ui.theme.SurfaceShape
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Downloads keep going when the dialog or screen goes away. */
private val updateScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

/**
 * "Update available" and its download/install progress. Hidden while recording ([visible] false);
 * a download already running carries on.
 */
@Composable
fun UpdateDialog(visible: Boolean) {
    val ctx = LocalContext.current
    val state by Updater.state.collectAsState()
    var hidden by remember { mutableStateOf(false) }
    var needPermission by remember { mutableStateOf(false) }

    val release = when (val s = state) {
        is Updater.State.Available -> s.release
        is Updater.State.Downloading -> s.release
        is Updater.State.Installing -> s.release
        is Updater.State.Failed -> s.release
        else -> null
    }
    val start: () -> Unit = {
        if (release != null) {
            if (!Updater.canInstall(ctx)) needPermission = true
            else {
                needPermission = false
                updateScope.launch { Updater.install(ctx, release) }
            }
        }
    }

    // Back from "Install unknown apps": carry on if it was allowed.
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner, needPermission) {
        val obs = LifecycleEventObserver { _, e ->
            if (e == Lifecycle.Event.ON_RESUME && needPermission && Updater.canInstall(ctx)) start()
        }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }

    LaunchedEffect(state is Updater.State.Available) { if (state is Updater.State.Available) hidden = false }
    if (!visible || hidden) return

    val c = Lb.c
    val title: String
    var body: @Composable () -> Unit = {}
    var confirm: @Composable () -> Unit = {}
    var dismiss: (@Composable () -> Unit)? = null
    var onDismiss: () -> Unit = { Updater.dismiss() }

    when (val s = state) {
        is Updater.State.UpToDate -> {
            title = "Up to date"
            body = { Text("Lapboard ${BuildConfig.VERSION_NAME} is the latest release.", color = c.muted, style = LbType.body) }
            confirm = { DialogAction("OK", { Updater.dismiss() }) }
        }
        is Updater.State.Available -> {
            title = "Update available"
            body = {
                Column {
                    Text("Lapboard ${s.release.version} is out (you have ${BuildConfig.VERSION_NAME}).", color = c.fg, style = LbType.body)
                    if (needPermission) {
                        Spacer(Modifier.height(10.dp))
                        Text(
                            "First, allow Lapboard to install updates: turn on \"Allow from this source\" on the next screen, then come back.",
                            color = c.muted, style = LbType.bodySmall,
                        )
                    } else if (s.release.notes.isNotBlank()) {
                        Spacer(Modifier.height(10.dp))
                        Text(
                            s.release.notes.take(600) + if (s.release.notes.length > 600) "…" else "",
                            color = c.muted, style = LbType.bodySmall,
                            modifier = Modifier.heightIn(max = 220.dp).verticalScroll(rememberScrollState()),
                        )
                    }
                }
            }
            confirm = {
                if (needPermission) DialogAction("Open settings", { Updater.openInstallPermission(ctx) })
                else DialogAction("Update", start)
            }
            dismiss = { DialogAction("Later", { needPermission = false; Updater.dismiss() }, color = c.muted) }
        }
        is Updater.State.Downloading -> {
            title = "Downloading ${s.release.version}"
            body = {
                Column {
                    ProgressLine(s.fraction)
                    Spacer(Modifier.height(8.dp))
                    val mb = s.release.size / 1_048_576f
                    Text(
                        if (mb > 0) "%.0f of %.0f MB".format(mb * s.fraction, mb) else "${(s.fraction * 100).toInt()} %",
                        color = c.muted, style = LbType.bodySmall,
                    )
                }
            }
            confirm = { DialogAction("Hide", { hidden = true }, color = c.muted) }
            onDismiss = { hidden = true }
        }
        is Updater.State.Installing -> {
            title = "Installing…"
            body = { Text("Lapboard will restart when it's done.", color = c.muted, style = LbType.body) }
            confirm = { DialogAction("Hide", { hidden = true }, color = c.muted) }
            onDismiss = { hidden = true }
        }
        is Updater.State.Failed -> {
            title = if (s.release != null) "Update failed" else "Couldn't check"
            body = { Text(s.message, color = c.muted, style = LbType.body) }
            confirm = {
                if (s.release != null) DialogAction("Try again", start) else DialogAction("OK", { Updater.dismiss() })
            }
            if (s.release != null) dismiss = { DialogAction("Later", { Updater.dismiss() }, color = c.muted) }
        }
        else -> return
    }

    AlertDialog(
        onDismissRequest = onDismiss, containerColor = c.panel, shape = SurfaceShape,
        title = { Text(title, style = LbType.heading(20.sp), color = c.fg) },
        text = body,
        confirmButton = confirm,
        dismissButton = dismiss,
    )
}

/** The launch check: once per process, quietly. */
fun launchUpdateCheck() {
    if (Updater.launchChecked) return
    Updater.launchChecked = true
    updateScope.launch { Updater.check(quiet = true) }
}

/** Settings → "Check for updates". */
fun manualUpdateCheck() {
    updateScope.launch { Updater.check(quiet = false) }
}
