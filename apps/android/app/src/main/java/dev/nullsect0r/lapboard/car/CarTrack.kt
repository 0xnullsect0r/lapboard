package dev.nullsect0r.lapboard.car

import dev.nullsect0r.lapboard.core.Core
import dev.nullsect0r.lapboard.core.Route
import dev.nullsect0r.lapboard.core.RouteCorner
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.data.Tone
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.RecordingState
import dev.nullsect0r.lapboard.recorder.SectorBoard
import dev.nullsect0r.lapboard.recorder.TurnPhrases
import java.util.Locale
import kotlin.math.abs

/** One row of the Track view's pane: a fixed title, and the value in parts (a part may carry a sector colour). */
data class CarRow(val title: String, val parts: List<Pair<String, Tone?>>) {
    val text: String get() = parts.joinToString("") { it.first }
}

/** What the Track view says: the pane's title and rows, and the next corner for the car's own displays. */
data class TrackCard(val title: String, val rows: List<CarRow>, val corner: CornerCall?)

/** The next corner of the track's planned route, [distM] ahead. */
data class CornerCall(val corner: RouteCorner, val distM: Double)

/** Which parts of the Track view are on (Settings → Android Auto). */
data class TrackOptions(
    val sectorColours: Boolean = true, val corners: Boolean = true,
    val delta: Boolean = true, val last: Boolean = true, val best: Boolean = true, val sectors: Boolean = true,
)

/**
 * The Track view (PLAN-ANDROID-AUTO.md phase 6), from the recorder's state only. Times are template text
 * (fixed titles, changing values); the map gets the track coloured by the sector board, the timing
 * lines and corner numbers.
 */
object CarTrack {
    /** Purple / green / yellow as on the phone (Lapboard's pb, ok, slow), grey for sectors not driven this lap. */
    fun hex(t: Tone?): String = when (t) {
        Tone.PB -> "#B57BFF"
        Tone.OK -> "#3DD68C"
        Tone.SLOW -> "#F2C94C"
        Tone.CRIT -> "#F2555A"
        else -> NOT_DRIVEN
    }
    const val NOT_DRIVEN = "#5B6573"
    /** One colour for the whole track when sector colours are off. */
    const val PLAIN = "#2E9BFF"

    fun applies(st: RecordingState): Boolean =
        (st.config?.mode == RecordMode.CIRCUIT || st.config?.mode == RecordMode.SEGMENT) &&
            (st.config.track?.definition != null || !st.config.reference?.line.isNullOrEmpty() || st.config.route != null)

    /** The sector colour of each sector this lap (1-based). */
    fun tones(board: SectorBoard): Map<Int, Tone> = board.done.mapValues { it.value.tone }

    /**
     * The track line in pieces, one per sector: the reference lap's line (it knows its sectors), else the
     * planned route split at the timing points, else nothing.
     */
    fun pieces(st: RecordingState, o: TrackOptions): List<TrackPiece> {
        val cfg = st.config ?: return emptyList()
        val tones = tones(st.sectors)
        fun colour(sector: Int) = if (!o.sectorColours) PLAIN else hex(tones[sector])
        val ref = cfg.reference?.line
        if (!ref.isNullOrEmpty()) {
            val out = ArrayList<TrackPiece>()
            var i = 0
            while (i < ref.size) {
                val s = ref[i].sector
                var j = i
                while (j + 1 < ref.size && ref[j + 1].sector == s) j++
                // overlap one point so the pieces join
                val end = (j + 1).coerceAtMost(ref.size - 1)
                out += TrackPiece(DoubleArray(end - i + 1) { ref[i + it].lat }, DoubleArray(end - i + 1) { ref[i + it].lon }, colour(s))
                i = j + 1
            }
            return out
        }
        val r = cfg.route ?: return emptyList()
        val cuts = routeCuts(r, cfg.track?.definition)
        return cuts.windowed(2).mapIndexed { k, (a, b) ->
            TrackPiece(DoubleArray(b - a + 1) { r.lat[a + it] }, DoubleArray(b - a + 1) { r.lon[a + it] }, colour(k + 1))
        }
    }

    /** Route point indices where sectors start: 0, each split's nearest point (in order), the end. */
    fun routeCuts(r: Route, def: TrackDefinition?): List<Int> {
        if (r.size < 2) return listOf(0, (r.size - 1).coerceAtLeast(0))
        val cuts = arrayListOf(0)
        var from = 0
        for (sp in def?.splits.orEmpty()) {
            var best = -1; var bd = Double.MAX_VALUE
            for (k in from until r.size) {
                val d = Core.distanceM(r.lat[k], r.lon[k], sp.lat, sp.lon)
                if (d < bd) { bd = d; best = k }
            }
            if (best > from && bd < 200) { cuts += best; from = best }
        }
        cuts += r.size - 1
        return cuts.distinct()
    }

    fun marks(st: RecordingState, o: TrackOptions): List<MapMark> {
        val cfg = st.config ?: return emptyList()
        val out = ArrayList<MapMark>()
        cfg.track?.definition?.let { d ->
            d.start?.let { out += MapMark(it.lat, it.lon, "Start", MapMark.Kind.FINISH) }
            out += MapMark(d.finish.lat, d.finish.lon, "Finish", MapMark.Kind.FINISH)
            d.splits.forEachIndexed { i, s -> out += MapMark(s.lat, s.lon, "S${i + 2}", MapMark.Kind.SECTOR) }
        }
        if (o.corners) cornersShown(cfg.route?.corners.orEmpty(), st.route?.next?.map { it.corner }).forEach { c -> out += MapMark(c.apexLat, c.apexLon, c.n.toString(), MapMark.Kind.CORNER) }
        return out
    }

    /** A circuit's handful of corners are all numbered; a long road's (the Dragon has 156) only the next few, so labels don't pile up. */
    const val ALL_CORNERS_UP_TO = 30
    const val UPCOMING_CORNERS = 5

    fun cornersShown(all: List<RouteCorner>, upcoming: List<RouteCorner>?): List<RouteCorner> =
        if (all.size <= ALL_CORNERS_UP_TO) all else (upcoming?.takeIf { it.isNotEmpty() } ?: all).take(UPCOMING_CORNERS)

    /** Every point of the track, for the whole-track view. */
    fun fit(pieces: List<TrackPiece>, marks: List<MapMark>): List<Pair<Double, Double>> =
        pieces.flatMap { p -> p.lat.indices.map { p.lat[it] to p.lon[it] } } + marks.map { it.lat to it.lon }

    fun card(st: RecordingState, o: TrackOptions): TrackCard {
        val live = st.live
        val segment = st.config?.mode == RecordMode.SEGMENT
        val timing = live.lapElapsedS != null
        val title = when {
            timing -> (if (segment) "Run " else "Lap ") + live.lap
            segment -> "Waiting for the start"
            else -> "Out lap"
        }
        val rows = ArrayList<CarRow>()
        if (o.delta) rows += CarRow("Delta", listOf((live.deltaS?.let { signed(it) } ?: "—") to live.deltaS?.let { if (abs(it) < 0.05) null else if (it < 0) Tone.OK else Tone.CRIT }))
        if (o.last) rows += CarRow(if (segment) "Last run" else "Last lap", listOf((live.lastLapS?.let { lapMillis(it) } ?: "—") to
            live.lastLapS?.takeIf { l -> live.bestLapS != null && abs(l - live.bestLapS!!) < 0.0005 }?.let { Tone.PB }))
        if (o.best) rows += CarRow(if (segment) "Best run" else "Best lap", listOf((live.bestLapS?.let { lapMillis(it) } ?: "—") to live.bestLapS?.let { Tone.PB }))
        if (o.sectors) {
            val n = st.config?.track?.definition?.sectorCount ?: 0
            if (n > 1) {
                val parts = ArrayList<Pair<String, Tone?>>()
                for (s in 1..n) {
                    if (s > 1) parts += "   " to null
                    val m = st.sectors.done[s]
                    parts += ("S$s " + (m?.let { "%.1f".format(Locale.ROOT, it.timeS) } ?: "—")) to m?.tone?.takeIf { o.sectorColours && it != Tone.MUTED }
                }
                rows += CarRow("Sectors", parts)
            }
        }
        val corner = st.route?.next?.firstOrNull()?.takeIf { !st.route.offRoute }?.let { CornerCall(it.corner, it.distanceToM) }
        return TrackCard(title, rows, corner)
    }

    /** The corner as an OSRM-style maneuver modifier, for the car's turn icons. */
    fun modifier(c: RouteCorner): String {
        val side = if (c.left) "left" else "right"
        return when { c.grade <= 2 -> "sharp $side"; c.grade >= 5 -> "slight $side"; else -> side }
    }

    fun words(c: RouteCorner): String = "${c.n} · ${TurnPhrases.banner(c)}"

    private const val MINUS = "−"
    /** The delta to a tenth (the car's text is not a ticker): "+0.3", "−1.2". */
    fun signed(d: Double): String {
        val r = Math.round(d * 10) / 10.0
        return (if (r < 0) MINUS else "+") + "%.1f".format(Locale.ROOT, abs(r))
    }

    fun lapMillis(s: Double): String {
        val ms = Math.round(s.coerceAtLeast(0.0) * 1000)
        return "%d:%02d.%03d".format(Locale.ROOT, ms / 60000, (ms / 1000) % 60, ms % 1000)
    }
}
