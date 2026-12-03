package dev.nullsect0r.lapboard.ui.common

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.data.Fmt
import dev.nullsect0r.lapboard.data.LapView
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.ui.theme.LabelText
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.SectorChip
import dev.nullsect0r.lapboard.ui.theme.SlantShape
import dev.nullsect0r.lapboard.ui.theme.color

/** Lap row: number, time (PB purple), gap to best, sector strip. [mark] = "A"/"B" when selected for comparison. */
@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
fun LapRow(lap: LapView, bestS: Double?, modifier: Modifier = Modifier, mark: String? = null, markColor: Color = Lb.c.accent, onClick: (() -> Unit)? = null, onLongClick: (() -> Unit)? = null) {
    val c = Lb.c
    val out = lap.num == 0
    Row(
        modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.combinedClickable(onClick = onClick, onLongClick = onLongClick) else Modifier)
            .background(if (mark != null) markColor.copy(alpha = 0.07f) else Color.Transparent)
            .heightIn(min = 56.dp)
            .padding(vertical = 10.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Box(Modifier.width(18.dp).height(40.dp), contentAlignment = Alignment.CenterStart) {
            if (mark != null) Box(Modifier.width(5.dp).height(40.dp).background(markColor, SlantShape(10f, 1.dp)))
        }
        Column(Modifier.width(52.dp)) {
            LabelText(if (out) "Out" else "Lap")
            Text(if (out) "—" else lap.num.toString(), color = c.fg, style = LbType.timing(22.sp))
        }
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.Bottom) {
                Text(
                    if (lap.timeS != null) Fmt.lap(lap.timeS) else if (out) "Out lap" else "Incomplete",
                    color = when {
                        lap.timeS == null -> c.muted
                        lap.isBest -> c.pb
                        else -> c.fg
                    },
                    style = LbType.timing(if (lap.timeS != null) 26.sp else 20.sp),
                )
                Spacer(Modifier.width(10.dp))
                if (lap.timeS != null && bestS != null) {
                    if (lap.isBest) LabelText("Best", color = c.pb, modifier = Modifier.padding(bottom = 4.dp))
                    else Text(Fmt.delta(lap.timeS - bestS, 3), color = lap.tone.color(), style = LbType.timing(16.sp), modifier = Modifier.padding(bottom = 3.dp))
                }
                if (mark != null) {
                    Spacer(Modifier.weight(1f))
                    Text(mark, color = markColor, style = LbType.heading(20.sp), modifier = Modifier.padding(end = 12.dp))
                }
            }
            if (lap.sectors.isNotEmpty()) {
                Spacer(Modifier.height(6.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    lap.sectors.forEach { s -> SectorChip(s.sector, Fmt.lap(s.timeS), s.tone, missed = !s.complete, compact = true) }
                }
            }
        }
    }
}

/** The legend design.md asks for so colour never carries meaning alone. */
@Composable
fun SectorLegend(modifier: Modifier = Modifier) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        LegendItem(Tone.PB, "Best")
        LegendItem(Tone.OK, "Usual")
        LegendItem(Tone.SLOW, "Slower")
        LegendItem(Tone.MUTED, "Missed split")
    }
}

@Composable
private fun LegendItem(t: Tone, label: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(width = 14.dp, height = 10.dp).background(if (t == Tone.MUTED) Lb.c.panel2 else t.color(), SlantShape(12f, 2.dp)))
        Spacer(Modifier.width(5.dp))
        LabelText(label)
    }
}
