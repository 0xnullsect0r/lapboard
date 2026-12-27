package dev.nullsect0r.lapboard.ui.common

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.LapView
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.ui.theme.CellShape
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.SectorStrip
import dev.nullsect0r.lapboard.ui.theme.color

private val LAP_COL = 64.dp
private val GAP_COL = 76.dp
private val MARK_COL = 28.dp

/** Column heads for the lap table: Lap · Time · Gap, over a strong rule. */
@Composable
fun LapTableHeader(modifier: Modifier = Modifier, marks: Boolean = false, noun: String = "Lap", share: Boolean = false) {
    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            LabelText(noun, Modifier.width(LAP_COL))
            LabelText("Time", Modifier.weight(1f))
            Text("Gap", color = Lb.c.muted, style = LbType.label, textAlign = TextAlign.End, modifier = Modifier.width(GAP_COL))
            if (marks) Spacer(Modifier.width(MARK_COL + 8.dp))
            if (share) Spacer(Modifier.width(40.dp))
        }
        Divider(color = Lb.c.lineStrong)
    }
}

/**
 * A lap in the timing table: lap number, time (purple for the session best), gap to the
 * best, and the sector strip across the full width underneath. [mark] = "A"/"B" when the
 * lap is picked for comparison: a 3 dp edge and a boxed letter, never colour alone.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun LapRow(lap: LapView, bestS: Double?, modifier: Modifier = Modifier, noun: String = "Lap", mark: String? = null, markColor: Color = Lb.c.accentBright, markColumn: Boolean = false, onClick: (() -> Unit)? = null, onLongClick: (() -> Unit)? = null, onShare: (() -> Unit)? = null, shareColumn: Boolean = false) {
    val c = Lb.c
    val out = lap.num == 0
    Column(
        modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.combinedClickable(onClick = onClick, onLongClick = onLongClick) else Modifier)
            .drawBehind { if (mark != null) drawRect(markColor, Offset(0f, 0f), Size(3.dp.toPx(), size.height)) }
            .heightIn(min = 56.dp)
            .padding(start = if (mark != null) 10.dp else 0.dp, top = 10.dp, bottom = 12.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(if (out) "Out" else "$noun ${lap.num}", color = c.muted, style = LbType.bodySmall, modifier = Modifier.width(LAP_COL - if (mark != null) 10.dp else 0.dp))
            Text(
                when {
                    lap.timeS != null -> Fmt.lap(lap.timeS)
                    out -> "—"
                    else -> if (noun == "Lap") "In lap" else "Not finished"
                },
                color = when {
                    lap.timeS == null -> c.muted
                    lap.isBest -> c.pb
                    else -> c.fg
                },
                style = if (lap.timeS != null) LbType.timing(20.sp) else LbType.bodyStrong.copy(color = c.muted),
                modifier = Modifier.weight(1f),
            )
            Box(Modifier.width(GAP_COL), contentAlignment = Alignment.CenterEnd) {
                if (lap.timeS != null && bestS != null) {
                    if (lap.isBest) Text("Best", color = c.pb, style = LbType.label.copy(fontSize = 13.sp))
                    else Text("+" + Fmt.lap(lap.timeS - bestS), color = c.muted, style = LbType.timing(15.sp))
                }
            }
            if (mark != null) {
                Spacer(Modifier.width(8.dp))
                Box(
                    Modifier.size(MARK_COL).border(1.5.dp, markColor, CellShape).semantics { contentDescription = "Comparison lap $mark" },
                    contentAlignment = Alignment.Center,
                ) { Text(mark, color = markColor, style = LbType.labelBold.copy(fontSize = 14.sp)) }
            } else if (markColumn) Spacer(Modifier.width(MARK_COL + 8.dp))
            if (onShare != null) {
                androidx.compose.material3.IconButton(onShare, Modifier.size(40.dp)) {
                    androidx.compose.material3.Icon(dev.nullsect0r.lapboard.ui.theme.LbIcons.Share, "Share $noun ${lap.num}", tint = c.muted, modifier = Modifier.size(18.dp))
                }
            } else if (shareColumn) Spacer(Modifier.width(40.dp))
        }
        if (lap.sectors.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Row {
                Spacer(Modifier.width(LAP_COL - if (mark != null) 10.dp else 0.dp))
                SectorStrip(lap.sectors, Modifier.weight(1f))
            }
        } else if (out) {
            Row {
                Spacer(Modifier.width(LAP_COL))
                Text("Pit lane to the start line", color = c.dim, style = LbType.bodySmall.copy(fontSize = 12.sp))
            }
        }
    }
}

/** The legend design.md asks for so colour never carries meaning alone. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SectorLegend(modifier: Modifier = Modifier) {
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        LegendItem(Tone.PB, "Session best")
        LegendItem(Tone.OK, "Usual")
        LegendItem(Tone.SLOW, "Slower")
        LegendItem(Tone.MUTED, "Missed split")
    }
}

@Composable
private fun LegendItem(t: Tone, label: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(10.dp).background(if (t == Tone.MUTED) Lb.c.panel2 else t.color(), CellShape)
                .then(if (t == Tone.MUTED) Modifier.border(1.dp, Lb.c.lineStrong, CellShape) else Modifier),
        )
        Spacer(Modifier.width(6.dp))
        LabelText(label)
    }
}
