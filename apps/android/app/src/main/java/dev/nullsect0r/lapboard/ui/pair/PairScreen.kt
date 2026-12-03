package dev.nullsect0r.lapboard.ui.pair

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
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
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.Api
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.ui.AppEvents
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbTextField
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.Wordmark
import dev.nullsect0r.lapboard.ui.theme.gutter
import dev.nullsect0r.lapboard.data.Tone
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Pairing code input rules: 8 characters, uppercase, letters and digits only. */
object PairCode {
    fun clean(s: String): String = s.uppercase().filter { it in 'A'..'Z' || it in '0'..'9' }.take(8)

    fun normalizeServer(s: String): String = s.trim().trimEnd('/').let { if (it.startsWith("http://") || it.startsWith("https://")) it else "https://$it" }

    fun serverError(s: String): String? {
        val u = s.trim()
        if (u.isEmpty() || u == "https://" || u == "http://") return "Enter the website's address."
        val host = u.removePrefix("https://").removePrefix("http://").substringBefore('/')
        if (host.isEmpty() || host.contains(' ')) return "That doesn't look like an address."
        return null
    }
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

@Composable
fun PairScreen(onDone: (device: String?) -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val link by AppEvents.pairLink.collectAsState()
    var server by remember { mutableStateOf(repo.prefs.server.ifEmpty { "https://" }) }
    var code by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var serverErr by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    fun pair() {
        serverErr = PairCode.serverError(server)
        if (serverErr != null) return
        val url = PairCode.normalizeServer(server)
        busy = true
        error = null
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { Api(url).pair(code) } }
                .onSuccess { (token, device) ->
                    repo.prefs.server = url
                    repo.prefs.token = token
                    repo.prefs.deviceName = device
                    AppEvents.pairLink.value = null
                    busy = false
                    launch { repo.refreshServer(); repo.syncTracks() }
                    onDone(device.ifBlank { "this phone" })
                }
                .onFailure {
                    busy = false
                    error = when {
                        it is dev.nullsect0r.lapboard.ApiError && (it.code == 400 || it.code == 404 || it.code == 410) -> "That code didn't work: it may have expired (codes last 10 minutes). Make a new one on the website."
                        it is dev.nullsect0r.lapboard.ApiError -> "The server said: ${it.message}"
                        else -> "Couldn't reach $url: ${it.message ?: "no connection"}."
                    }
                }
        }
    }

    LaunchedEffect(link) {
        link?.let { (s, c) ->
            if (s.isNotEmpty()) server = s
            if (c.isNotEmpty()) code = PairCode.clean(c)
            if (s.isNotEmpty() && c.length >= 8 && !busy) pair()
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
                "On the website, open Settings → Devices and tap Pair a phone. Enter the website's address and the 8-character code, or open the website on this phone and tap the link under the code.",
                color = Lb.c.muted, style = LbType.body,
            )
            Spacer(Modifier.height(28.dp))
            LbTextField(
                "Website address", server, { server = it.trim(); serverErr = null },
                error = serverErr,
                hint = if (server.startsWith("http://")) null else "The address you open Lapboard at, e.g. lapboard.example.com",
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
                textStyle = LbType.body.copy(fontFamily = FontFamily.Monospace, fontSize = 15.sp),
            )
            if (server.startsWith("http://")) {
                Spacer(Modifier.height(8.dp))
                Note("Plain http sends your token unencrypted. Use it only on your own network.", Tone.SLOW)
            }
            Spacer(Modifier.height(20.dp))
            LbTextField(
                "Pairing code", code, { code = PairCode.clean(it); error = null },
                error = error,
                hint = "8 letters and digits. Codes last 10 minutes.",
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                textStyle = LbType.timing(28.sp).copy(letterSpacing = 4.sp),
                visualTransformation = GroupedCode,
                placeholder = "ABCD 2345",
            )
            Spacer(Modifier.height(24.dp))
            PrimaryButton(if (busy) "Pairing…" else "Pair", ::pair, Modifier.fillMaxWidth(), enabled = !busy && code.length == 8, height = 52.dp, large = true)
            Spacer(Modifier.height(28.dp))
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
        }
    }
}
