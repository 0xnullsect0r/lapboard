package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.core.DragRun
import java.util.Locale

/** Names, order and formats of drag splits, shared by the recording, summary and review screens. */
object DragFmt {
    /** Distance splits in order: key → label. */
    val distances: List<Pair<String, String>> = listOf(
        "60ft" to "60 ft", "330ft" to "330 ft", "eighth" to "1/8 mile", "1000ft" to "1000 ft", "quarter" to "1/4 mile",
    )

    /** Speed splits in order: key → label. */
    val speeds: List<Pair<String, String>> = listOf(
        "0-30mph" to "0-30 mph", "0-60mph" to "0-60 mph", "0-100kmh" to "0-100 km/h", "0-100mph" to "0-100 mph", "60-130mph" to "60-130 mph",
    )

    /** The runs table's columns (modes.md): key, heading, whether a trap speed goes with it. */
    data class Column(val key: String, val title: String, val trap: Boolean, val speedSplit: Boolean)

    val columns: List<Column> = listOf(
        Column("60ft", "60 ft", false, false),
        Column("330ft", "330 ft", false, false),
        Column("eighth", "1/8", true, false),
        Column("1000ft", "1000 ft", false, false),
        Column("quarter", "1/4", true, false),
        Column("0-60mph", "0-60", false, true),
        Column("0-100kmh", "0-100 km/h", false, true),
    )

    fun value(r: DragRun, c: Column): Double? = if (c.speedSplit) r.speedSplits[c.key] else r.splits[c.key]?.timeS

    /** Best (lowest) time per column over [runs]. */
    fun bests(runs: List<DragRun>): Map<String, Double> =
        columns.mapNotNull { c -> runs.mapNotNull { value(it, c) }.minOrNull()?.let { c.key to it } }.toMap()

    /** Split time: "3.024" under a minute, else m:ss.fff. */
    fun time(s: Double?): String = when {
        s == null -> "—"
        s < 60 -> String.format(Locale.ROOT, "%.3f", s)
        else -> Fmt.lap(s)
    }

    fun speed(mps: Double, units: Units): String = Fmt.speed(mps, units) + " " + Fmt.speedUnit(units)
}
