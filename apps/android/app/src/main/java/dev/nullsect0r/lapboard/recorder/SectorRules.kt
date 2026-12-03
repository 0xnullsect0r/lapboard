package dev.nullsect0r.lapboard.recorder

import dev.nullsect0r.lapboard.core.TimingEvent
import dev.nullsect0r.lapboard.data.SectorColors
import dev.nullsect0r.lapboard.data.Tone

/**
 * Live sector colours, the website's rule (apps/web/lib/sectors.ts): against every earlier complete
 * time for the sector (earlier sessions from the track reference, plus this session's earlier laps),
 * purple when it beats them all, green within 3 % of their median, yellow slower; muted with
 * nothing earlier to compare with, or when the sector covered a missed split.
 */
object SectorRules {
    fun tone(timeS: Double, complete: Boolean, refs: List<Double>): Tone = when {
        !complete || refs.isEmpty() -> Tone.MUTED
        timeS < refs.min() -> Tone.PB
        timeS <= SectorColors.median(refs)!! * (1 + SectorColors.MARGIN) -> Tone.OK
        else -> Tone.SLOW
    }

    /**
     * Folds one timing event into the board: a completed sector is coloured and remembered (and
     * this session's time added to [sessionTimes]); a new lap moves the colours to `previous` and
     * starts an empty lap.
     */
    fun onEvent(
        board: SectorBoard,
        e: TimingEvent,
        nowNanos: Long,
        history: Map<Int, List<Double>>,
        sessionTimes: MutableMap<Int, MutableList<Double>>,
    ): SectorBoard = when (e) {
        is TimingEvent.SectorCompleted -> {
            val refs = history[e.sector].orEmpty() + sessionTimes[e.sector].orEmpty()
            val mark = SectorMark(e.lap, e.sector, e.timeS, tone(e.timeS, e.complete, refs), e.complete, e.deltaS, nowNanos)
            if (e.complete) sessionTimes.getOrPut(e.sector) { mutableListOf() } += e.timeS
            board.copy(done = board.done + (e.sector to mark), last = mark)
        }
        is TimingEvent.LapStarted -> board.copy(lap = e.lap, previous = board.done, done = emptyMap(), lapStartedAtNanos = nowNanos)
        else -> board
    }
}
