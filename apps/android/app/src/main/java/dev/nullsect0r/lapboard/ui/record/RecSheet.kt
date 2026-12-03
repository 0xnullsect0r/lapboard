package dev.nullsect0r.lapboard.ui.record

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nullsect0r.lapboard.ui.theme.ChoiceRow
import dev.nullsect0r.lapboard.ui.theme.ControlShape
import dev.nullsect0r.lapboard.ui.theme.Divider
import dev.nullsect0r.lapboard.ui.theme.Lb
import dev.nullsect0r.lapboard.ui.theme.LbType
import dev.nullsect0r.lapboard.ui.theme.TextAction
import dev.nullsect0r.lapboard.ui.theme.ToggleRow

/**
 * The recording screen's settings: Settings → Recording screen, and the sheet a long-press on the
 * top bar or main view opens over the live screen. Every change applies at once.
 */
@Composable
fun RecLayoutEditor(layout: RecLayout, onChange: (RecLayout) -> Unit, modifier: Modifier = Modifier) {
    Column(modifier) {
        ChoiceRow("Main view", RecView.entries.map { it.label to it }, layout.view, sub = "What the screen opens with. Swipe the main area to switch while recording.", fill = true) {
            onChange(layout.copy(view = it))
        }
        Divider()
        SubHead("Top bar", "Three cells, left to right. Drag, trail and raw show their own numbers there.")
        listOf("Left", "Middle", "Right").forEachIndexed { i, name ->
            ChannelChoice(name, TOP_CHANNELS, layout.top[i]) { ch -> onChange(layout.copy(top = layout.top.toMutableList().also { it[i] = ch })) }
        }
        Divider()
        SubHead("Side readouts", "Boxes over the left edge of the map and camera views.")
        ChoiceRow("How many", listOf("None" to 0, "1" to 1, "2" to 2, "3" to 3), layout.side.size) { n ->
            val cur = layout.side
            val fill = SIDE_CHANNELS.filter { it !in cur }
            onChange(layout.copy(side = if (n <= cur.size) cur.take(n) else cur + fill.take(n - cur.size)))
        }
        layout.side.forEachIndexed { i, ch ->
            ChannelChoice("Readout ${i + 1}", SIDE_CHANNELS, ch) { pick -> onChange(layout.copy(side = layout.side.toMutableList().also { it[i] = pick })) }
        }
        Divider()
        SubHead("Map", null)
        ChoiceRow("Orientation", listOf("North up" to false, "Heading up" to true), layout.headingUp) { onChange(layout.copy(headingUp = it)) }
        ToggleRow("Sector colours", layout.sectorColours, { onChange(layout.copy(sectorColours = it)) },
            "Purple, green or yellow once a sector is driven, against your earlier times. Off: driven sectors turn light grey.")
    }
}

@Composable
private fun SubHead(title: String, sub: String?) {
    Column(Modifier.padding(top = 14.dp, bottom = 4.dp)) {
        Text(title, color = Lb.c.fg, style = LbType.section)
        if (sub != null) Text(sub, color = Lb.c.muted, style = LbType.bodySmall)
    }
}

/** A slot name and the channels as wrapping options; the chosen one has the accent edge. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChannelChoice(name: String, options: List<RecChannel>, value: RecChannel, onPick: (RecChannel) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        Text(name, color = Lb.c.muted, style = LbType.label.copy(fontSize = 13.sp))
        Spacer(Modifier.height(6.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            options.forEach { ch ->
                val on = ch == value
                Box(
                    Modifier.heightIn(min = 40.dp).clip(ControlShape)
                        .background(if (on) Lb.c.accentSoft else Lb.c.panel)
                        .border(1.dp, if (on) Lb.c.accent else Lb.c.lineStrong, ControlShape)
                        .selectable(on, role = Role.RadioButton) { onPick(ch) }
                        .padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(ch.label, color = if (on) Lb.c.fg else Lb.c.muted, style = LbType.control.copy(fontSize = 14.sp))
                }
            }
        }
    }
}

/** The long-press sheet over the live screen: a side panel on a scrim; recording carries on underneath. */
@Composable
internal fun RecSheet(layout: RecLayout, onChange: (RecLayout) -> Unit, onClose: () -> Unit) {
    Box(
        Modifier.fillMaxSize().background(Color(0xB3000000))
            .clickable(remember { MutableInteractionSource() }, null) { onClose() }
            .semantics { contentDescription = "Close recording screen settings" },
    ) {
        Column(
            Modifier.align(Alignment.CenterEnd).fillMaxHeight().width(460.dp).background(Lb.c.panel)
                .clickable(remember { MutableInteractionSource() }, null) {} // swallow taps inside the panel
                .padding(horizontal = 20.dp),
        ) {
            Row(Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Recording screen", color = Lb.c.fg, style = LbType.heading(20.sp))
                    Text("Still recording. Changes apply now and are kept.", color = Lb.c.muted, style = LbType.bodySmall)
                }
                TextAction("Done", onClose)
            }
            Divider()
            RecLayoutEditor(layout, onChange, Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 24.dp))
        }
    }
}
