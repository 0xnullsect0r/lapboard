package dev.nullsect0r.lapboard.ui.record

// The recording screen's customisable layout (docs/spec/recording-screen.md, "Customizable"):
// stored in Prefs, edited in Settings → Recording screen and from a long-press while recording.

/** Main views, in swipe order. */
enum class RecView(val label: String) { MAP("Map"), CAMERA("Camera"), GAUGES("Gauges") }

/** Every live channel a top-bar cell or a side readout can show. */
enum class RecChannel(val label: String) {
    SECTOR_DELTA("Sector delta"),
    PREDICTED("Predicted lap"),
    LAP_CLOCK("Lap clock"),
    LAP_DELTA("Lap delta"),
    SPEED("Speed"),
    LAST_LAP("Last lap"),
    BEST_LAP("Best lap"),
    LEAN("Lean angle"),
    PITCH("Pitch"),
    GFORCE("G-force"),
    ALTITUDE("Altitude"),
    ACCURACY("GPS accuracy"),
    DISTANCE("Distance"),
    CLOCK("Clock"),
}

/** The channels each place offers, in the order the pickers list them. */
val TOP_CHANNELS = listOf(
    RecChannel.SECTOR_DELTA, RecChannel.PREDICTED, RecChannel.LAP_CLOCK, RecChannel.LAP_DELTA, RecChannel.SPEED,
    RecChannel.LAST_LAP, RecChannel.BEST_LAP, RecChannel.LEAN, RecChannel.CLOCK,
)
val SIDE_CHANNELS = listOf(
    RecChannel.SPEED, RecChannel.LEAN, RecChannel.PITCH, RecChannel.GFORCE, RecChannel.ALTITUDE,
    RecChannel.ACCURACY, RecChannel.DISTANCE, RecChannel.LAST_LAP, RecChannel.BEST_LAP,
)

data class RecLayout(
    /** The main view the screen opens with; swiping changes it (the last used view is remembered). */
    val view: RecView = RecView.MAP,
    /** Left, middle, right. */
    val top: List<RecChannel> = DEFAULT_TOP,
    /** 0–3 readouts over the main view's left edge. */
    val side: List<RecChannel> = listOf(RecChannel.SPEED),
    val headingUp: Boolean = false,
    val sectorColours: Boolean = true,
) {
    fun encode(): Map<String, String> = mapOf(
        "recView" to view.name,
        "recTop" to top.joinToString(",") { it.name },
        "recSide" to side.joinToString(",") { it.name },
        "recHeadingUp" to headingUp.toString(),
        "recSectorColours" to sectorColours.toString(),
    )

    companion object {
        val DEFAULT_TOP = listOf(RecChannel.SECTOR_DELTA, RecChannel.PREDICTED, RecChannel.LAP_CLOCK)

        /** Reads what [encode] wrote; anything unknown or missing falls back to the defaults. */
        fun decode(get: (String) -> String?): RecLayout {
            val d = RecLayout()
            fun channels(s: String?, allowed: List<RecChannel>) =
                s?.split(',')?.filter { it.isNotBlank() }?.mapNotNull { n -> runCatching { RecChannel.valueOf(n) }.getOrNull()?.takeIf { it in allowed } }
            val top = channels(get("recTop"), TOP_CHANNELS)?.takeIf { it.size == 3 } ?: d.top
            val side = get("recSide")?.let { channels(it, SIDE_CHANNELS)?.take(3) } ?: d.side
            return RecLayout(
                view = get("recView")?.let { runCatching { RecView.valueOf(it) }.getOrNull() } ?: d.view,
                top = top,
                side = side,
                headingUp = get("recHeadingUp")?.toBooleanStrictOrNull() ?: d.headingUp,
                sectorColours = get("recSectorColours")?.toBooleanStrictOrNull() ?: d.sectorColours,
            )
        }
    }
}
