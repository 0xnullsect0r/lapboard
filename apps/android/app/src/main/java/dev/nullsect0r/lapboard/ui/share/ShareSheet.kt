package dev.nullsect0r.lapboard.ui.share

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.widget.Toast
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import dev.nullsect0r.lapboard.ShareLink
import dev.nullsect0r.lapboard.core.ShareKind
import dev.nullsect0r.lapboard.core.Shares
import dev.nullsect0r.lapboard.data.Repo
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.ui.theme.ChoiceRow
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.GhostButton
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbIcons
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Note
import dev.nullsect0r.lapboard.ui.theme.PrimaryButton
import dev.nullsect0r.lapboard.ui.theme.ToggleRow
import kotlinx.coroutines.launch

/** QR modules for a link: true = dark. Quiet zone of [margin] modules included. */
object Qr {
    fun matrix(text: String, margin: Int = 2): Array<BooleanArray> {
        val hints = mapOf(EncodeHintType.MARGIN to margin, EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.CHARACTER_SET to "UTF-8")
        val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, hints)
        return Array(m.height) { y -> BooleanArray(m.width) { x -> m.get(x, y) } }
    }
}

/** One way to share from a screen: the kind and its target (Shares.target). */
data class ShareTarget(val kind: ShareKind, val target: String)

fun sessionShare(id: String) = ShareTarget(ShareKind.SESSION, Shares.target(ShareKind.SESSION, sessionId = id))
fun lapShare(id: String, lap: Int) = ShareTarget(ShareKind.LAP, Shares.target(ShareKind.LAP, sessionId = id, lap = lap))

/** The recording screen: this drive (its live id) or a permanent link to whatever drive is live. */
fun liveShares(liveId: String?) = listOfNotNull(
    liveId?.let { ShareTarget(ShareKind.LIVE, Shares.target(ShareKind.LIVE, liveId = it)) },
    ShareTarget(ShareKind.LIVE_ALWAYS, Shares.target(ShareKind.LIVE_ALWAYS)),
)

/** Why a session or lap link can't be made yet, or null. */
fun shareUnavailable(paired: Boolean, onServer: Boolean = true): String? = when {
    !paired -> "Pair this phone first: links are made by your Lapboard account."
    !onServer -> "Upload this session first: a link shows what's on the website."
    else -> null
}

/**
 * The share sheet (docs/spec/accounts.md "Sharing"): choose the kind when there's more than one,
 * the options (include video, hide the start and end of the trace, expiry), make the link, then
 * copy it, hand it to Android's share menu, or show its QR code.
 * [unavailable]: why a link can't be made yet (not paired, not uploaded); shown instead of the button.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ShareSheet(title: String, targets: List<ShareTarget>, unavailable: String? = null, onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val repo = remember { Repo.get(ctx) }
    val scope = rememberCoroutineScope()
    var chosen by remember { mutableStateOf(targets.first()) }
    var options by remember { mutableStateOf(Shares.defaults(chosen.kind)) }
    var expiry by remember { mutableStateOf<Int?>(null) }
    var busy by remember { mutableStateOf(false) }
    var link by remember { mutableStateOf<ShareLink?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    fun changed(block: () -> Unit) {
        block()
        link = null // a new choice needs a new link
        error = null
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = Lb.c.panel, shape = RoundedCornerShape(topStart = 12.dp, topEnd = 12.dp),
    ) {
        Column(Modifier.navigationBarsPadding().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 16.dp)) {
            Text("Share", color = Lb.c.fg, style = LbType.heading(20.sp))
            Text("$title · a read-only link anyone can open, no account needed.", color = Lb.c.muted, style = LbType.bodySmall)
            Spacer(Modifier.height(8.dp))
            if (targets.size > 1) {
                ChoiceRow("Link to", targets.map { it.kind.label to it }, chosen, fill = true) { t ->
                    changed { chosen = t; options = Shares.defaults(t.kind) }
                }
                Divider()
            }
            ToggleRow("Include video", options.video, { v -> changed { options = options.copy(video = v) } },
                if (chosen.kind == ShareKind.LIVE || chosen.kind == ShareKind.LIVE_ALWAYS) "The live camera, when it's on." else "The overlay video, when there is one.")
            Divider()
            ToggleRow("Hide the start and end", options.hideEnds, { v -> changed { options = options.copy(hideEnds = v) } },
                "Leaves the first and last 500 m off the map, so where you set off from stays private.")
            Divider()
            ChoiceRow("Link expires", Shares.EXPIRY_DAYS.map { Shares.expiryLabel(it) to it }, expiry, fill = true) { d -> changed { expiry = d } }
            Spacer(Modifier.height(12.dp))

            val l = link
            when {
                unavailable != null -> Note(unavailable, Tone.SLOW, icon = LbIcons.Info)
                l == null -> PrimaryButton(if (busy) "Making the link…" else "Create link", {
                    busy = true
                    error = null
                    scope.launch {
                        repo.share(Shares.request(chosen.kind, chosen.target, options, expiry))
                            .onSuccess { link = it }
                            .onFailure { error = it.message ?: "Couldn't make the link." }
                        busy = false
                    }
                }, Modifier.fillMaxWidth(), enabled = !busy, icon = LbIcons.Share)
                else -> LinkResult(l.url)
            }
            error?.let {
                Spacer(Modifier.height(10.dp))
                Note(it, Tone.CRIT)
            }
        }
    }
}

@Composable
private fun LinkResult(url: String) {
    val ctx = LocalContext.current
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
        Text(
            url, color = Lb.c.fg, style = LbType.mono.copy(fontSize = 14.sp),
            modifier = Modifier.fillMaxWidth().clip(ControlShape).background(Lb.c.bg).border(1.dp, Lb.c.line, ControlShape).padding(12.dp),
        )
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            GhostButton("Copy", {
                ctx.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Lapboard link", url))
                Toast.makeText(ctx, "Link copied", Toast.LENGTH_SHORT).show()
            }, Modifier.weight(1f))
            GhostButton("Share…", {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url)
                ctx.startActivity(Intent.createChooser(send, "Share link"))
            }, Modifier.weight(1f), icon = LbIcons.Share)
        }
        Spacer(Modifier.height(14.dp))
        QrCode(url, Modifier.size(200.dp))
        Text("Scan to open", color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.padding(top = 6.dp))
    }
}

/** Dark modules on white (scanners need the contrast, whatever the theme). */
@Composable
fun QrCode(text: String, modifier: Modifier = Modifier) {
    val m = remember(text) { runCatching { Qr.matrix(text) }.getOrNull() } ?: return
    Box(modifier.clip(RoundedCornerShape(6.dp)).background(Color.White).semantics { contentDescription = "QR code for the link" }) {
        Canvas(Modifier.matchParentSize()) {
            val n = m.size
            val cell = size.minDimension / n
            for (y in 0 until n) for (x in 0 until n) {
                if (m[y][x]) drawRect(Color.Black, Offset(x * cell, y * cell), Size(cell + 0.5f, cell + 0.5f))
            }
        }
    }
}
