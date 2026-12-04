package dev.nullsect0r.lapboard.ui.pair

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.Api
import dev.nullsect0r.lapboard.ApiError
import dev.nullsect0r.lapboard.core.ServerAddress
import dev.nullsect0r.lapboard.core.ServerErrors
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.ui.AppEvents
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbTextField
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.TextAction
import dev.nullsect0r.lapboard.ui.theme.Wordmark
import dev.nullsect0r.lapboard.ui.theme.gutter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Pairing code input rules and the pairing screen's messages. Pure, unit-tested. */
object PairCode {
    /** 8 characters, uppercase, letters and digits only. */
    fun clean(s: String): String = s.uppercase().filter { it in 'A'..'Z' || it in '0'..'9' }.take(8)

    /** What a failed pairing says. [unverified]: the server's 403 for an account whose email isn't verified. */
    fun error(e: Throwable, host: String): String = when {
        e is ApiError && e.unverified -> ServerErrors.UNVERIFIED
        e is ApiError && (e.code == 400 || e.code == 404 || e.code == 410) -> "That code didn't work: it may have expired (codes last 10 minutes). Make a new one on the website."
        e is ApiError -> "The server said: ${e.message}"
        else -> "Couldn't reach $host: ${e.message ?: "no connection"}."
    }

    /** The website's sign-up page. */
    fun signupUrl(server: String) = "$server/signup"
}

/** "ABCD2345" shown as "ABCD 2345". */
object GroupedCode : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        val raw = text.text
        val out = if (raw.length > 4) raw.substring(0, 4) + " " + raw.substring(4) else raw
        return TransformedText(AnnotatedString(out), object : OffsetMapping {
            override fun originalToTransformed(offset: Int) = if (offset > 4) offset + 1 else offset
            override fun transformedToOriginal(offset: Int) = if (offset > 4) (offset - 1).coerceAtMost(raw.length) else offset.coerceAtMost(raw.length)
        })
    }
}

/**
 * Pair this phone with a Lapboard account (docs/spec/accounts.md "Phone app"). The server is
 * fixed (BuildConfig.DEFAULT_SERVER, or the custom one from Settings → About); only the code is
 * typed here.
 */
@Composable
fun PairScreen(onDone: (device: String?) -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val link by AppEvents.pairLink.collectAsState()
    val server = repo.prefs.server
    val host = ServerAddress.host(server)
    var code by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    fun pair(target: String = server) {
        busy = true
        error = null
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { Api(target).pair(code) } }
                .onSuccess { (token, device) ->
                    // a link to another server is only followed once custom servers are unlocked
                    if (!target.equals(repo.prefs.server, ignoreCase = true)) repo.prefs.setCustomServer(target)
                    repo.prefs.token = token
                    repo.prefs.deviceName = device
                    AppEvents.pairLink.value = null
                    busy = false
                    launch { repo.refreshServer(); repo.syncTracks() }
                    onDone(device.ifBlank { "this phone" })
                }
                .onFailure {
                    busy = false
                    error = PairCode.error(it, ServerAddress.host(target))
                }
        }
    }

    LaunchedEffect(link) {
        link?.let { (s, c) ->
            if (c.isNotEmpty()) code = PairCode.clean(c)
            val target = ServerAddress.linkServer(s, server, repo.prefs.advancedUnlocked)
            if (code.length >= 8 && !busy) pair(target)
        }
    }

    val g = gutter()
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding()) {
        Column(Modifier.padding(horizontal = g).padding(top = 20.dp, bottom = 24.dp).widthIn(max = 520.dp).align(Alignment.CenterHorizontally)) {
            Wordmark()
            Spacer(Modifier.height(28.dp))
            Text("Pair this phone", color = Lb.c.fg, style = LbType.heading(28.sp), modifier = Modifier.semantics { heading() })
            Spacer(Modifier.height(8.dp))
            Text(
                "Sign in at $host, open Phones and tap Pair a phone. Enter the 8-character code it shows, or open the website on this phone and tap the link under the code.",
                color = Lb.c.muted, style = LbType.body,
            )
            if (repo.prefs.customServer) {
                Spacer(Modifier.height(8.dp))
                Note("Custom server: $server. Change it in Settings → About.", Tone.SLOW, icon = LbIcons.Info)
            }
            Spacer(Modifier.height(24.dp))
            LbTextField(
                "Pairing code", code, { code = PairCode.clean(it); error = null },
                error = error,
                hint = "8 letters and digits, from $host → Phones. Codes last 10 minutes.",
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                textStyle = LbType.timing(28.sp).copy(letterSpacing = 4.sp),
                visualTransformation = GroupedCode,
                placeholder = "ABCD 2345",
            )
            Spacer(Modifier.height(24.dp))
            PrimaryButton(if (busy) "Pairing…" else "Pair with a code", { pair() }, Modifier.fillMaxWidth(), enabled = !busy && code.length == 8, height = 52.dp, large = true)
            Spacer(Modifier.height(20.dp))
            Text("Lapboard is free: every feature, with your own private sessions and tracks.", color = Lb.c.muted, style = LbType.bodySmall)
            TextAction("No account? Create one free", {
                runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(PairCode.signupUrl(server)))) }
            }, Modifier.offset(x = (-8).dp)) // line the text up with the column (TextAction pads 8 dp)
            Spacer(Modifier.height(20.dp))
            Divider()
            Spacer(Modifier.height(16.dp))
            Text("Not now?", color = Lb.c.fg, style = LbType.bodyStrong)
            Text("Recording works without pairing. Sessions wait on the phone and upload once you pair.", color = Lb.c.muted, style = LbType.bodySmall)
            Spacer(Modifier.height(12.dp))
            GhostButton("Skip for now", {
                repo.prefs.pairSkipped = true
                AppEvents.pairLink.value = null
                onDone(null)
            })
            Spacer(Modifier.height(24.dp))
            // Footer: the service's privacy policy and terms (Google Play wants them in the app)
            androidx.compose.foundation.layout.Row(Modifier.offset(x = (-8).dp)) {
                TextAction("Privacy policy", { dev.nullsect0r.lapboard.StoreLinks.open(ctx, dev.nullsect0r.lapboard.StoreLinks.privacy(server)) }, color = Lb.c.muted)
                TextAction("Terms", { dev.nullsect0r.lapboard.StoreLinks.open(ctx, dev.nullsect0r.lapboard.StoreLinks.terms(server)) }, color = Lb.c.muted)
            }
        }
    }
}
