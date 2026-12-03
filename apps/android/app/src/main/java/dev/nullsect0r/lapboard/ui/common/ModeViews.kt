package dev.nullsect0r.lapboard.ui.common

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.core.DragRun
import dev.nullsect0r.lapboard.core.TrailSummary
import dev.nullsect0r.lapboard.data.DragFmt
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.Readout
import java.util.Locale
import kotlin.math.abs

private val RUN_COL = 56.dp

private fun colWidth(c: DragFmt.Column): Dp = if (c.trap) 128.dp else if (c.key == "0-100kmh") 96.dp else 76.dp

/**
 * Drag runs as a table (modes.md): 60 ft, 330 ft, 1/8 @ trap, 1000 ft, 1/4 @ trap, 0-60,
 * 0-100 km/h; the best of each column in the personal-best purple and marked "best" for screen
 * readers. Scrolls sideways on a narrow phone.
 */
@Composable
fun DragRunsTable(runs: List<DragRun>, units: Units, modifier: Modifier = Modifier) {
    val bests = DragFmt.bests(runs)
    val many = runs.size > 1
    Column(modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
        Row(Modifier.padding(bottom = 8.dp), verticalAlignment = Alignment.Bottom) {
            Text("Run", color = Lb.c.muted, style = LbType.label, modifier = Modifier.width(RUN_COL))
            DragFmt.columns.forEach { c ->
                Text(if (c.trap) "${c.title} @ trap" else c.title, color = Lb.c.muted, style = LbType.label,
                    textAlign = TextAlign.End, modifier = Modifier.width(colWidth(c)))
            }
        }
        Divider(color = Lb.c.lineStrong, modifier = Modifier.width(RUN_COL + DragFmt.columns.fold(0.dp) { a, c -> a + colWidth(c) }))
        runs.forEach { r ->
            Row(Modifier.heightIn(min = 48.dp).padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Run ${r.run}", color = Lb.c.muted, style = LbType.bodySmall, modifier = Modifier.width(RUN_COL))
                DragFmt.columns.forEach { c ->
                    val v = DragFmt.value(r, c)
                    val best = many && v != null && bests[c.key]?.let { abs(it - v) < 0.0005 } == true
                    val trap = if (c.trap) r.splits[c.key]?.speedMps else null
                    val text = DragFmt.time(v) + (trap?.let { " @ " + Fmt.speed(it, units) } ?: "")
                    Text(
                        text, color = when { v == null -> Lb.c.dim; best -> Lb.c.pb; else -> Lb.c.fg },
                        style = LbType.timing(17.sp), textAlign = TextAlign.End, maxLines = 1,
                        modifier = Modifier.width(colWidth(c)).semantics {
                            contentDescription = "${c.title} ${if (v == null) "not reached" else text}${if (best) ", best" else ""}"
                        },
                    )
                }
            }
            Divider(modifier = Modifier.width(RUN_COL + DragFmt.columns.fold(0.dp) { a, c -> a + colWidth(c) }))
        }
        Text("Trap speeds in ${Fmt.speedUnit(units)}. Purple: best of the session.", color = Lb.c.muted, style = LbType.bodySmall,
            modifier = Modifier.padding(top = 8.dp))
    }
}

/** Lean and pitch extremes of a session (fused attitude, every mode): lean left / right, pitch up / down. */
@Composable
fun AttitudeReadouts(a: dev.nullsect0r.lapboard.core.AttitudeSummary, landscape: Boolean) {
    fun deg(d: Double?) = d?.let { String.format(Locale.ROOT, "%.0f°", abs(it)) } ?: "—"
    val items = listOf(
        "Max lean left" to deg(a.minRollDeg?.takeIf { it < 0 }),
        "Max lean right" to deg(a.maxRollDeg?.takeIf { it > 0 }),
        "Max pitch up" to deg(a.maxPitchDeg?.takeIf { it > 0 }),
        "Max pitch down" to deg(a.minPitchDeg?.takeIf { it < 0 }),
    )
    val perRow = if (landscape) 4 else 2
    items.chunked(perRow).forEach { row ->
        Row(Modifier.fillMaxWidth()) { row.forEach { (label, value) -> Readout(label, value, Modifier.weight(1f), size = 24) } }
    }
}

/** Trail readouts: max pitch up/down, max roll left/right, climb, descent, top speed. */
@Composable
fun TrailReadouts(t: TrailSummary?, topSpeedMps: Double?, units: Units, landscape: Boolean) {
    fun deg(d: Double?) = d?.let { String.format(Locale.ROOT, "%.0f°", abs(it)) } ?: "—"
    fun m(v: Double?) = v?.let { if (units == Units.MPH) String.format(Locale.ROOT, "%.0f ft", it * 3.28084) else String.format(Locale.ROOT, "%.0f m", it) } ?: "—"
    val items = listOf(
        "Max pitch up" to deg(t?.maxPitchDeg?.takeIf { it > 0 }),
        "Max pitch down" to deg(t?.minPitchDeg?.takeIf { it < 0 }),
        "Max roll left" to deg(t?.minRollDeg?.takeIf { it < 0 }),
        "Max roll right" to deg(t?.maxRollDeg?.takeIf { it > 0 }),
        "Climb" to m(t?.climbM),
        "Descent" to m(t?.descentM),
        "Top speed" to (topSpeedMps?.let { Fmt.speed(it, units) + " " + Fmt.speedUnit(units) } ?: "—"),
    )
    val perRow = if (landscape) 7 else 4
    items.chunked(perRow).forEach { row ->
        Row(Modifier.fillMaxWidth()) {
            row.forEach { (label, value) -> Readout(label, value, Modifier.weight(1f), size = 24) }
            repeat(perRow - row.size) { androidx.compose.foundation.layout.Spacer(Modifier.weight(1f)) }
        }
    }
}
