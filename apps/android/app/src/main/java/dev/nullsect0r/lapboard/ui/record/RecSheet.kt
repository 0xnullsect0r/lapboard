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
 * top bar or a pane opens over the live screen. Every change applies at once.
 */
@Composable
fun RecLayoutEditor(layout: RecLayout, onChange: (RecLayout) -> Unit, modifier: Modifier = Modifier) {
    fun edit(f: RecLayout.() -> RecLayout) = onChange(layout.edited(f))
    Column(modifier) {
        SubHead("Layout", "Pick a preset, then change anything below (it becomes Custom). Swipe a pane while recording to change its view; drag the divider to resize.")
        PresetChoice(layout.preset) { onChange(layout.withPreset(it)) }
        Divider()
        ChoiceRow("Panes", listOf("One" to 1, "Two" to 2), layout.panes.size) { n ->
            edit {
                copy(panes = if (n == 1) panes.take(1) else if (panes.size >= 2) panes
                else panes + (if (panes[0] == RecView.OVERVIEW) RecView.NAV else RecView.OVERVIEW))
            }
        }
        layout.panes.forEachIndexed { i, v ->
            val other = layout.panes.getOrNull(1 - i)
            ViewChoice(if (layout.panes.size == 1) "View" else if (i == 0) "Left pane" else "Right pane",
                RecView.STORED.filter { !(it == RecView.CAMERA && other == RecView.CAMERA) }, v) { pick ->
                edit { copy(panes = panes.toMutableList().also { it[i] = pick }) }
            }
        }
        if (layout.panes.size == 2) {
            ChoiceRow("Left pane width", listOf("30%" to 0.3f, "40%" to 0.4f, "50%" to 0.5f, "60%" to 0.6f, "70%" to 0.7f),
                SPLITS.minByOrNull { kotlin.math.abs(it - layout.split) } ?: 0.5f) { edit { copy(split = it) } }
        }
        Divider()
        ToggleRow("Top bar", layout.topBar, { edit { copy(topBar = it) } },
            if (RecView.CLUSTER in layout.panes) "The cluster hides it: its wings carry the numbers." else "Three timing cells across the top.")
        if (layout.topBar) {
            listOf("Left", "Middle", "Right").forEachIndexed { i, name ->
                ChannelChoice(name, TOP_CHANNELS, layout.top[i]) { ch -> edit { copy(top = top.toMutableList().also { it[i] = ch }) } }
            }
        }
        Divider()
        SubHead("Side readouts", "Boxes over the left pane when it shows Nav, Overview or Camera.")
        ChoiceRow("How many", listOf("None" to 0, "1" to 1, "2" to 2, "3" to 3), layout.side.size) { n ->
            val cur = layout.side
            val fill = SIDE_CHANNELS.filter { it !in cur }
            edit { copy(side = if (n <= cur.size) cur.take(n) else cur + fill.take(n - cur.size)) }
        }
        layout.side.forEachIndexed { i, ch ->
            ChannelChoice("Readout ${i + 1}", SIDE_CHANNELS, ch) { pick -> edit { copy(side = side.toMutableList().also { it[i] = pick }) } }
        }
        Divider()
        SubHead("Nav", "Heading-up, the route ahead in blue, the next turn at the top.")
        ChoiceRow("Look ahead", listOf("6 s" to 6, "9 s" to 9, "12 s" to 12, "18 s" to 18, "24 s" to 24, "30 s" to 30),
            LOOKAHEADS.minByOrNull { kotlin.math.abs(it - layout.navLookaheadS) } ?: 12,
            sub = "How much road ahead the view shows at your speed (at least 150 m).") { edit { copy(navLookaheadS = it) } }
        ToggleRow("Street map", layout.navStreets, { edit { copy(navStreets = it) } }, "Every street around you with the route in blue (OpenStreetMap). Off: the route and nearby roads only, drawn offline.")
        ToggleRow("Tilt", layout.navTilt, { edit { copy(navTilt = it) } }, "The road ahead recedes into the distance, like a car's cluster.")
        ToggleRow("Corner numbers", layout.cornerNumbers, { edit { copy(cornerNumbers = it) } }, "Small numbered tags at each corner, the same numbers as the website.")
        ToggleRow("Turn banner", layout.turnBanner, { edit { copy(turnBanner = it) } }, "The next corner, its distance, and the one after when it follows closely.")
        Divider()
        SubHead("Overview and nav colours", null)
        ChoiceRow("Overview orientation", listOf("North up" to false, "Heading up" to true), layout.headingUp) { edit { copy(headingUp = it) } }
        ToggleRow("Sector colours", layout.sectorColours, { edit { copy(sectorColours = it) } },
            "Purple, green or yellow once a sector is driven, against your earlier times. Off: driven sectors turn light grey (blue-grey in nav).")
        Divider()
        SubHead("Cluster", "Two numbers on each side of the map, upper big, lower smaller.")
        listOf("Left upper", "Left lower").forEachIndexed { i, name ->
            ChannelChoice(name, WING_CHANNELS, layout.clusterLeft[i]) { ch -> edit { copy(clusterLeft = clusterLeft.toMutableList().also { it[i] = ch }) } }
        }
        listOf("Right upper", "Right lower").forEachIndexed { i, name ->
            ChannelChoice(name, WING_CHANNELS, layout.clusterRight[i]) { ch -> edit { copy(clusterRight = clusterRight.toMutableList().also { it[i] = ch }) } }
        }
    }
}

private val SPLITS = listOf(0.3f, 0.4f, 0.5f, 0.6f, 0.7f)
private val LOOKAHEADS = listOf(6, 9, 12, 18, 24, 30)

/** The presets as wrapping options, plus "Custom" when the layout has been edited since. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PresetChoice(value: RecPreset?, onPick: (RecPreset) -> Unit) {
    FlowRow(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        RecPreset.entries.forEach { p -> Option(p.label, p == value) { onPick(p) } }
        if (value == null) Option("Custom", true) {}
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ViewChoice(name: String, options: List<RecView>, value: RecView, onPick: (RecView) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        Text(name, color = Lb.c.muted, style = LbType.label.copy(fontSize = 13.sp))
        Spacer(Modifier.height(6.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            options.forEach { v -> Option(v.label, v == value) { onPick(v) } }
        }
    }
}

@Composable
private fun Option(label: String, on: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.heightIn(min = 40.dp).clip(ControlShape)
            .background(if (on) Lb.c.accentSoft else Lb.c.panel)
            .border(1.dp, if (on) Lb.c.accent else Lb.c.lineStrong, ControlShape)
            .selectable(on, role = Role.RadioButton) { onClick() }
            .padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = if (on) Lb.c.fg else Lb.c.muted, style = LbType.control.copy(fontSize = 14.sp))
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
            options.forEach { ch -> Option(ch.label, ch == value) { onPick(ch) } }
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
