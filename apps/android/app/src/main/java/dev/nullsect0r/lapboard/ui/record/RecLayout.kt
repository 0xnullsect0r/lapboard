package dev.nullsect0r.lapboard.ui.record

// The recording screen's configurable layout (docs/spec/recording-screen.md "Customizable",
// docs/spec/navigation.md "Split panes"): stored in Prefs, edited in Settings → Recording screen and
// from a long-press while recording. One or two panes side by side, each a view; a top bar; side
// readouts; per-view options; presets.

/** The views a pane can show, in swipe order. [MODE] is Drag's / Trail's own panel (only in those modes). */
enum class RecView(val label: String) {
    NAV("Nav"), OVERVIEW("Overview"), CLUSTER("Cluster"), CAMERA("Camera"), GAUGES("Gauges"), MODE("Mode panel");

    companion object {
        /** Views a saved layout may hold (the mode panel is per recording). */
        val STORED = listOf(NAV, OVERVIEW, CLUSTER, CAMERA, GAUGES)
    }
}

/** Every live channel a top-bar cell, a side readout or a cluster wing can show. */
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
/** Cluster wings pick like top-bar cells (speed may be picked, it isn't the default). */
val WING_CHANNELS = TOP_CHANNELS

/** Named arrangements at the top of the sheet. Picking one sets panes, top bar and an even split. */
enum class RecPreset(val label: String, val panes: List<RecView>, val topBar: Boolean = true) {
    NAV_OVERVIEW("Nav + Overview", listOf(RecView.NAV, RecView.OVERVIEW)),
    CLUSTER("Cluster", listOf(RecView.CLUSTER)),
    OVERVIEW("Overview", listOf(RecView.OVERVIEW)),
    NAV("Nav", listOf(RecView.NAV)),
    CAMERA_NAV("Camera + Nav", listOf(RecView.CAMERA, RecView.NAV)),
    GAUGES_OVERVIEW("Gauges + Overview", listOf(RecView.GAUGES, RecView.OVERVIEW)),
}

data class RecLayout(
    /** 1 or 2 views, left to right. */
    val panes: List<RecView> = RecPreset.NAV_OVERVIEW.panes,
    /** Fraction of the width for the left pane (0.3–0.7) when there are two. */
    val split: Float = 0.5f,
    /** The three timing cells across the top (the cluster hides it by itself: its wings carry the numbers). */
    val topBar: Boolean = true,
    /** Left, middle, right. */
    val top: List<RecChannel> = DEFAULT_TOP,
    /** 0–3 readouts over the left pane's left edge. */
    val side: List<RecChannel> = listOf(RecChannel.SPEED),
    /** Overview orientation: heading-up instead of north-up. */
    val headingUp: Boolean = false,
    val sectorColours: Boolean = true,
    /** Nav: seconds of driving ahead the view shows (6–30). */
    val navLookaheadS: Int = 12,
    /** Nav: perspective tilt, like the cluster. */
    val navTilt: Boolean = true,
    /** Nav: on a street map (every street around, the route in blue; needs a connection or cached tiles) instead of the vector-only view. */
    val navStreets: Boolean = true,
    /** Nav: corner numbers at each apex. */
    val cornerNumbers: Boolean = true,
    /** Nav: the next-turn banner. */
    val turnBanner: Boolean = true,
    /** Cluster wings: two channels each, upper then lower. */
    val clusterLeft: List<RecChannel> = DEFAULT_WING_LEFT,
    val clusterRight: List<RecChannel> = DEFAULT_WING_RIGHT,
    /** The preset this layout was last set to; null = "Custom" (edited since). */
    val preset: RecPreset? = RecPreset.NAV_OVERVIEW,
) {
    /** The top bar is drawn: on, and no pane is the cluster. */
    val showsTopBar: Boolean get() = topBar && RecView.CLUSTER !in panes

    fun withPreset(p: RecPreset) = copy(panes = p.panes, topBar = p.topBar, split = 0.5f, preset = p)

    /** This layout after an edit: anything but picking a preset makes it Custom. */
    fun edited(change: RecLayout.() -> RecLayout): RecLayout {
        val n = change(this)
        return if (n == this) this else n.copy(preset = null)
    }

    fun encode(): Map<String, String> = mapOf(
        "recPanes" to panes.joinToString(",") { it.name },
        "recSplit" to split.toString(),
        "recTopBar" to topBar.toString(),
        "recTop" to top.joinToString(",") { it.name },
        "recSide" to side.joinToString(",") { it.name },
        "recHeadingUp" to headingUp.toString(),
        "recSectorColours" to sectorColours.toString(),
        "recNavLookahead" to navLookaheadS.toString(),
        "recNavTilt" to navTilt.toString(),
        "recNavStreets" to navStreets.toString(),
        "recCornerNumbers" to cornerNumbers.toString(),
        "recTurnBanner" to turnBanner.toString(),
        "recClusterLeft" to clusterLeft.joinToString(",") { it.name },
        "recClusterRight" to clusterRight.joinToString(",") { it.name },
        "recPreset" to (preset?.name ?: CUSTOM),
    )

    companion object {
        val DEFAULT_TOP = listOf(RecChannel.SECTOR_DELTA, RecChannel.PREDICTED, RecChannel.LAP_CLOCK)
        val DEFAULT_WING_LEFT = listOf(RecChannel.LAP_DELTA, RecChannel.PREDICTED)
        val DEFAULT_WING_RIGHT = listOf(RecChannel.LAP_CLOCK, RecChannel.SECTOR_DELTA)
        const val CUSTOM = "CUSTOM"
        val LOOKAHEAD_RANGE = 6..30

        private fun channels(s: String?, allowed: List<RecChannel>) =
            s?.split(',')?.filter { it.isNotBlank() }?.mapNotNull { n -> runCatching { RecChannel.valueOf(n) }.getOrNull()?.takeIf { it in allowed } }

        /**
         * Reads what [encode] wrote; anything unknown or missing falls back to the defaults.
         * A layout saved before panes existed (v0.6: one main view, `recView`) migrates: the old
         * default Map view becomes the new default Nav | Overview; Camera or Gauges stay a single
         * pane. Its top bar, side readouts and map options carry over.
         */
        fun decode(get: (String) -> String?): RecLayout {
            val d = RecLayout()
            val top = channels(get("recTop"), TOP_CHANNELS)?.takeIf { it.size == 3 } ?: d.top
            val side = get("recSide")?.let { channels(it, SIDE_CHANNELS)?.take(3) } ?: d.side
            val savedPanes = get("recPanes")?.split(',')?.mapNotNull { n -> runCatching { RecView.valueOf(n) }.getOrNull()?.takeIf { it in RecView.STORED } }
                ?.take(2)?.takeIf { it.isNotEmpty() }
            val (panes, preset) = if (get("recPanes") != null) {
                val ps = savedPanes ?: d.panes
                val p = get("recPreset")?.let { n -> if (n == CUSTOM) null else runCatching { RecPreset.valueOf(n) }.getOrNull() }
                ps to (if (get("recPreset") == null) RecPreset.entries.firstOrNull { it.panes == ps } else p)
            } else when (get("recView")) {
                "CAMERA" -> listOf(RecView.CAMERA) to null
                "GAUGES" -> listOf(RecView.GAUGES) to null
                else -> RecPreset.NAV_OVERVIEW.panes to RecPreset.NAV_OVERVIEW // MAP, the old default, or nothing saved
            }
            fun wing(k: String, def: List<RecChannel>) = channels(get(k), WING_CHANNELS)?.takeIf { it.size == 2 } ?: def
            return RecLayout(
                panes = dedupeCamera(panes),
                split = (get("recSplit")?.toFloatOrNull() ?: d.split).coerceIn(0.3f, 0.7f),
                topBar = get("recTopBar")?.toBooleanStrictOrNull() ?: d.topBar,
                top = top,
                side = side,
                headingUp = get("recHeadingUp")?.toBooleanStrictOrNull() ?: d.headingUp,
                sectorColours = get("recSectorColours")?.toBooleanStrictOrNull() ?: d.sectorColours,
                navLookaheadS = (get("recNavLookahead")?.toIntOrNull() ?: d.navLookaheadS).coerceIn(LOOKAHEAD_RANGE),
                navTilt = get("recNavTilt")?.toBooleanStrictOrNull() ?: d.navTilt,
                navStreets = get("recNavStreets")?.toBooleanStrictOrNull() ?: d.navStreets,
                cornerNumbers = get("recCornerNumbers")?.toBooleanStrictOrNull() ?: d.cornerNumbers,
                turnBanner = get("recTurnBanner")?.toBooleanStrictOrNull() ?: d.turnBanner,
                clusterLeft = wing("recClusterLeft", d.clusterLeft),
                clusterRight = wing("recClusterRight", d.clusterRight),
                preset = preset,
            )
        }

        /** One camera preview at a time: a second camera pane becomes Nav. */
        fun dedupeCamera(panes: List<RecView>): List<RecView> =
            if (panes.size == 2 && panes[0] == RecView.CAMERA && panes[1] == RecView.CAMERA) listOf(RecView.CAMERA, RecView.NAV) else panes

        /**
         * The views a pane can swipe through in [modeHasPanel] recordings (Drag, Trail put their
         * panel first), skipping the camera when the [other] pane already shows it.
         */
        fun swipeViews(modeHasPanel: Boolean, other: RecView?): List<RecView> =
            (if (modeHasPanel) listOf(RecView.MODE) else emptyList()) + RecView.STORED.filter { !(it == RecView.CAMERA && other == RecView.CAMERA) }

        /** The view after (or before, [dir] = −1) [cur] in a pane's swipe order. */
        fun cycle(cur: RecView, dir: Int, views: List<RecView>): RecView {
            val i = views.indexOf(cur)
            if (i < 0) return views.first()
            return views[((i + dir) % views.size + views.size) % views.size]
        }

        /** Panes a recording opens with: Drag and Trail on their mode panel | Nav, the others the saved panes. */
        fun openingPanes(lay: RecLayout, modeHasPanel: Boolean): List<RecView> =
            if (modeHasPanel) listOf(RecView.MODE, RecView.NAV) else lay.panes
    }
}
