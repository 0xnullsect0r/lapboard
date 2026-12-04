package dev.nullsect0r.lapboard.recorder

import dev.nullsect0r.lapboard.core.RouteCorner
import dev.nullsect0r.lapboard.core.RouteProgress
import dev.nullsect0r.lapboard.data.Units
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Words for the route's corners (docs/spec/navigation.md): the next-turn banner on screen and the
 * spoken turn calls. Pure, so it is unit-tested.
 */
object TurnPhrases {
    /** Rally-style grade words: 1 hairpin … 6 flat/slight. */
    fun gradeWord(grade: Int): String = when (grade) {
        1 -> "Hairpin"; 2 -> "Sharp"; 3 -> "Tight"; 4 -> "Medium"; 5 -> "Easy"; else -> "Slight"
    }

    private fun side(c: RouteCorner) = if (c.left) "left" else "right"

    /** "Left", or "Hairpin left" / "Sharp left" for a tight road turn. */
    private fun turn(c: RouteCorner) =
        if (c.grade <= 2) "${gradeWord(c.grade)} ${side(c)}" else side(c).replaceFirstChar { ch -> ch.uppercase() }

    /** Banner words: "Sharp left", "Hairpin right", "Left onto Red Prairie Rd", "Hairpin right onto Salmon River Hwy". */
    fun banner(c: RouteCorner): String =
        c.onto?.let { "${turn(c)} onto ${displayRoad(it)}" } ?: "${gradeWord(c.grade)} ${side(c)}"

    /** The short form after "then": "Medium right", "Left onto Harmony Rd". */
    fun then(c: RouteCorner): String = banner(c)

    /** Spoken words for one corner, without the distance: "Sharp left", "Left onto Red Prairie Road". */
    fun spokenCorner(c: RouteCorner): String =
        c.onto?.let { "${turn(c)} onto ${spokenRoad(it)}" }
            ?: "${gradeWord(c.grade)} ${side(c)}"

    private val NUMBER = listOf("", "Hairpin", "Two", "Three", "Four", "Five", "Six")

    /** Two corners close together: "Three left into two right" (a road turn reads "…, then left onto …"). */
    fun merged(a: RouteCorner, b: RouteCorner): String {
        if (a.onto != null || b.onto != null) return "${spokenCorner(a)}, then ${spokenCorner(b).replaceFirstChar { it.lowercase() }}"
        val first = "${NUMBER[a.grade.coerceIn(1, 6)]} ${side(a)}"
        val second = "${NUMBER[b.grade.coerceIn(1, 6)].lowercase()} ${side(b)}"
        return "$first into $second"
    }

    /**
     * A call distance as said: feet rounded to 50 (mph setting) or metres rounded to 25 (km/h);
     * null when it rounds below 100 ft / 50 m (the corner is right there).
     */
    fun distance(m: Double, units: Units): String? = if (units == Units.MPH) {
        val ft = (m * 3.28084 / 50.0).roundToInt() * 50
        ft.takeIf { it >= 100 }?.toString()
    } else {
        val r = (m / 25.0).roundToInt() * 25
        r.takeIf { it >= 50 }?.toString()
    }

    /** "Sharp left, 400". */
    fun call(c: RouteCorner, distM: Double, units: Units): String =
        spokenCorner(c) + (distance(distM, units)?.let { ", $it" } ?: "")

    /** "Three left into two right, 400". */
    fun mergedCall(a: RouteCorner, b: RouteCorner, distM: Double, units: Units): String =
        merged(a, b) + (distance(distM, units)?.let { ", $it" } ?: "")

    /** Countdown on the banner: "1,200 ft", "0.4 mi", "350 m", "1.2 km", "now" inside 30 m. */
    fun countdown(m: Double, units: Units): String = when {
        m < 30.0 -> "now"
        units == Units.MPH -> {
            val ft = m * 3.28084
            if (ft < 1000) "${(ft / 50).roundToInt() * 50} ft" else "%.1f mi".format(java.util.Locale.ROOT, m / 1609.344)
        }
        else -> if (m < 1000) "${(m / 10).roundToInt() * 10} m" else "%.1f km".format(java.util.Locale.ROOT, m / 1000)
    }

    private val SHORT = listOf(
        "Road" to "Rd", "Street" to "St", "Avenue" to "Ave", "Highway" to "Hwy", "Lane" to "Ln", "Drive" to "Dr",
        "Boulevard" to "Blvd", "Court" to "Ct", "Place" to "Pl", "Parkway" to "Pkwy", "Terrace" to "Ter",
        "Northwest" to "NW", "Northeast" to "NE", "Southwest" to "SW", "Southeast" to "SE",
        "North" to "N", "South" to "S", "East" to "E", "West" to "W",
    )

    /** Road names as signs write them: "Southwest Rock Creek Road" → "SW Rock Creek Rd". */
    fun displayRoad(name: String): String = name.trim().split(Regex("\\s+")).joinToString(" ") { w ->
        SHORT.firstOrNull { it.first.equals(w, ignoreCase = true) }?.second ?: w
    }

    /** Road names as said: "SW Rock Creek Rd" → "Southwest Rock Creek Road" (the TTS reads "Rd" badly). */
    fun spokenRoad(name: String): String {
        val words = name.trim().split(Regex("\\s+"))
        return words.mapIndexed { i, w ->
            val bare = w.trimEnd('.')
            // single letters only as a direction prefix (first word), so "Highway S" stays
            val long = SHORT.firstOrNull { it.second.equals(bare, ignoreCase = true) && (bare.length > 1 || i == 0) }?.first
            long ?: w
        }.joinToString(" ")
    }
}

/** Words waiting to be said, in order. A turn call that went stale while waiting is skipped. Pure. */
class SpeechQueue {
    private val items = ArrayDeque<AlertAction.Say>()
    val size get() = items.size
    fun add(s: AlertAction.Say) { items.addLast(s) }
    /** The next words to say now, dropping turn calls [stale] says are too late. */
    fun next(stale: (corner: Int) -> Boolean): AlertAction.Say? {
        while (items.isNotEmpty()) {
            val s = items.removeFirst()
            val c = s.corner
            if (c != null && stale(c)) continue
            return s
        }
        return null
    }
}

/**
 * When to speak turn calls (docs/spec/navigation.md "Spoken turn calls"). Fed every route
 * progress; returns the words to say, at most one call per fix. Each corner is called once per pass,
 * [leadS] seconds before it at the current speed and at least 60 m before. Two corners closer
 * than 4 s merge into one call. Corners graded above [maxGrade] are silent (still shown) unless they
 * turn onto another road. Nothing while off route. Pure.
 */
class TurnCaller(private val leadS: Int, private val units: Units, private val maxGrade: Int = 6) {
    /** Called at all: up to [maxGrade], and every road turn ("Left onto …") whatever its grade. */
    private fun calls(c: RouteCorner) = c.grade <= maxGrade || c.onto != null

    private val called = HashMap<Int, Double>() // corner number → its apex distance when last seen
    /** The (first) corner of the call [onProgress] last returned. */
    var lastCorner: Int? = null; private set

    fun onProgress(p: RouteProgress, speedMps: Double): String? {
        // a corner seen again much further away than last time has been passed: callable again (next lap)
        val seen = p.next.associate { it.corner.n to it.apexToM }
        called.entries.removeAll { (n, d) -> seen[n]?.let { it > d + 50.0 } ?: true }
        called.keys.toList().forEach { n -> seen[n]?.let { called[n] = it } }
        if (p.offRoute || !p.onRoute || p.searching) return null
        val a = p.next.firstOrNull() ?: return null
        if (a.corner.n in called) return null
        val v = max(speedMps, 5.0)
        val trigger = max(MIN_LEAD_M, v * leadS)
        if (a.distanceToM > trigger) return null
        called[a.corner.n] = a.apexToM
        if (!calls(a.corner)) return null // an easy bend: shown, not said
        if (a.distanceToM < TOO_LATE_M && a.apexToM < TOO_LATE_M) return null // already in it: say nothing
        lastCorner = a.corner.n
        val b = p.next.getOrNull(1)
        if (b != null && b.corner.n != a.corner.n && calls(b.corner) && (b.apexToM - a.apexToM) / v < MERGE_S) {
            called[b.corner.n] = b.apexToM
            return TurnPhrases.mergedCall(a.corner, b.corner, a.distanceToM, units)
        }
        return TurnPhrases.call(a.corner, a.distanceToM, units)
    }

    companion object {
        /** A waiting call is dropped when its turn comes less than this before the corner's start. */
        const val STALE_S = 1.5

        /**
         * A turn call for [corner] waiting behind other speech is stale (dropped, not said) when the
         * car is now off route, past the corner's start, or under [STALE_S] from it at [speedMps].
         * Without progress there's nothing to judge by: it's said.
         */
        fun isStale(corner: Int, p: RouteProgress?, speedMps: Double): Boolean {
            if (p == null) return false
            if (p.offRoute) return true
            val ahead = p.next.firstOrNull { it.corner.n == corner } ?: return true // passed
            if (ahead.distanceToM <= 0.0) return true
            return ahead.distanceToM / max(speedMps, 0.5) < STALE_S
        }

        const val MIN_LEAD_M = 60.0
        const val MERGE_S = 4.0
        private const val TOO_LATE_M = 15.0
    }
}
