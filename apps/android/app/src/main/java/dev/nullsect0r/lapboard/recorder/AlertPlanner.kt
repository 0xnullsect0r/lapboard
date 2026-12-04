package dev.nullsect0r.lapboard.recorder

import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.data.Units

/** The four Settings → Alerts switches (Prefs: toneLap, toneBest, speakLap, speakSectors). */
data class AlertSettings(
    val toneLap: Boolean,
    val toneBest: Boolean,
    val speakLap: Boolean,
    val speakSectors: Boolean,
    val units: Units = Units.MPH,
    /** Spoken turn calls from the planned route (docs/spec/navigation.md). */
    val speakTurns: Boolean = false,
    val callLeadS: Int = 5,
    /** Corners graded above this aren't called (road turns always are). */
    val callMaxGrade: Int = 4,
) {
    val any get() = toneLap || toneBest || speakLap || speakSectors || speakTurns
    val speaks get() = speakLap || speakSectors || speakTurns
}

sealed interface AlertAction {
    enum class Beep { LAP, BEST, SPLIT }
    data class Tone(val beep: Beep) : AlertAction
    /** [corner]: the corner number of a turn call (it can go stale while waiting), null for the rest. */
    data class Say(val text: String, val corner: Int? = null) : AlertAction
}

/**
 * Turns the recorder's timing events into tones and words (docs/spec/modes.md "Alerts").
 * Pure and per session: it keeps the session's best lap / run and best time per sector.
 *
 * - Lap complete: one beep (toneLap) and "Lap 3, 1 28 point 9" (speakLap).
 * - New best (beats an earlier lap of this session): two rising beeps (toneBest, instead of the
 *   lap beep) and "Best lap, 1 28 point 9, by 0 point 6". The first lap is a plain lap.
 * - Sector complete (speakSectors): "Sector 2, up 0 point 3" against the session's best for that
 *   sector; silent the first time a sector is driven, and for sectors with a missed split.
 * - Segment run finished: beep as a lap, "Run 2, 45 point 1".
 * - Drag split (from the drag timer, via [dragSplit]): one beep and "Quarter, 13 point 2 at 104".
 */
class AlertPlanner(private val s: AlertSettings) {
    private var bestLap: Double? = null
    private var bestRun: Double? = null
    private val bestSector = HashMap<Int, Double>()
    private val turns = if (s.speakTurns) TurnCaller(s.callLeadS, s.units, s.callMaxGrade) else null

    /** Route progress after a fix: a turn call when one is due (speakTurns). */
    fun onRoute(p: dev.nullsect0r.lapboard.core.RouteProgress, speedMps: Double): List<AlertAction> =
        turns?.let { t -> t.onProgress(p, speedMps)?.let { listOf(AlertAction.Say(it, t.lastCorner)) } } ?: emptyList()

    fun onEvent(e: TimingEvent): List<AlertAction> = when (e) {
        is TimingEvent.LapCompleted -> {
            val prev = bestLap
            val best = prev != null && e.timeS < prev
            if (prev == null || e.timeS < prev) bestLap = e.timeS
            buildList {
                if (best && s.toneBest) add(AlertAction.Tone(AlertAction.Beep.BEST))
                else if (s.toneLap) add(AlertAction.Tone(AlertAction.Beep.LAP))
                if (s.speakLap) add(AlertAction.Say(if (best) AlertPhrases.bestLap(e.timeS, prev!! - e.timeS) else AlertPhrases.lap(e.lap, e.timeS)))
            }
        }
        is TimingEvent.RunFinished -> {
            val prev = bestRun
            val best = prev != null && e.timeS < prev
            if (prev == null || e.timeS < prev) bestRun = e.timeS
            buildList {
                if (best && s.toneBest) add(AlertAction.Tone(AlertAction.Beep.BEST))
                else if (s.toneLap) add(AlertAction.Tone(AlertAction.Beep.LAP))
                if (s.speakLap) add(AlertAction.Say(AlertPhrases.run(e.run, e.timeS)))
            }
        }
        is TimingEvent.SectorCompleted -> {
            if (!e.complete) emptyList()
            else {
                val prev = bestSector[e.sector]
                if (prev == null || e.timeS < prev) bestSector[e.sector] = e.timeS
                if (s.speakSectors && prev != null) listOf(AlertAction.Say(AlertPhrases.sector(e.sector, e.timeS - prev))) else emptyList()
            }
        }
        is TimingEvent.LapStarted -> emptyList()
    }

    fun dragSplit(key: String, timeS: Double, speedMps: Double?): List<AlertAction> = buildList {
        if (s.toneLap) add(AlertAction.Tone(AlertAction.Beep.SPLIT))
        if (s.speakLap) add(AlertAction.Say(AlertPhrases.drag(key, timeS, speedMps, s.units)))
    }
}
