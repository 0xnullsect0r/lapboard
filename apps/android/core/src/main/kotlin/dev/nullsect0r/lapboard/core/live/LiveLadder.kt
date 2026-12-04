package dev.nullsect0r.lapboard.core.live

/** One step of the live video ladder (docs/spec/live.md). Bitrates are for mobile data. */
enum class LiveQuality(val label: String, val width: Int, val height: Int, val fps: Int, val videoBps: Int) {
    P1080_60("1080p60", 1920, 1080, 60, 6_000_000),
    P1080_30("1080p30", 1920, 1080, 30, 4_500_000),
    P720_60("720p60", 1280, 720, 60, 3_500_000),
    P720_30("720p30", 1280, 720, 30, 2_500_000),
    P480_30("480p30", 848, 480, 30, 1_200_000);

    /** The same height at 30 fps (for a 30 fps camera). */
    fun at30(): LiveQuality = when (this) {
        P1080_60 -> P1080_30
        P720_60 -> P720_30
        else -> this
    }

    companion object {
        const val AUDIO_BPS = 80_000
        fun byLabel(s: String?): LiveQuality? = entries.firstOrNull { it.label == s }
    }
}

/** What the Record tab offers: Auto or a fixed step. Stored in Prefs by [name]. */
enum class LiveChoice(val label: String, val fixed: LiveQuality?) {
    AUTO("Auto", null),
    P1080_60("1080p60", LiveQuality.P1080_60),
    P720_60("720p60", LiveQuality.P720_60),
    P720_30("720p30", LiveQuality.P720_30),
    P480_30("480p30", LiveQuality.P480_30);

    /** Frames per second the camera should run at for this choice when it isn't also recording. */
    val wantsFps: Int get() = fixed?.fps ?: 60

    companion object {
        fun parse(s: String?): LiveChoice = entries.firstOrNull { it.name == s } ?: AUTO

        /**
         * The camera's frame rate for a session: the local recording's when video is recorded,
         * else what the stream wants.
         */
        fun cameraFps(choice: LiveChoice, localVideo: Boolean, localFps: Int): Int = if (localVideo) localFps else choice.wantsFps

        /** True when the choice would like 60 fps but a 30 fps recording holds it to 30 (the Setup note). */
        fun limitedBy30(choice: LiveChoice, localVideo: Boolean, localFps: Int): Boolean =
            localVideo && localFps < 60 && choice.wantsFps >= 60

        /** Rough data use in megabits per second (video + audio) for the Setup note. */
        fun mbps(choice: LiveChoice, cameraFps: Int, video: Boolean, mic: Boolean): Double {
            val v = if (video) LiveLadder.steps(cameraFps).let { s -> (choice.fixed?.let { q -> if (cameraFps < 60) q.at30() else q } ?: s.first()).videoBps } else 0
            val a = if (mic) LiveQuality.AUDIO_BPS else 0
            return (v + a) / 1e6
        }
    }
}

enum class LiveHeat { NORMAL, SEVERE, CRITICAL }

/**
 * Picks the live video step from the upload backlog and heat. Pure: the caller passes the time.
 * - Auto: start at the top; one step down when the unsent backlog passes [dropAtMs] (at most once
 *   per [settleMs]); one step up after [upAfterMs] with the backlog under [clearMs] throughout.
 * - Fixed: stays put.
 * - Heat SEVERE caps at 480p30; CRITICAL turns video off ([update] returns null).
 */
/**
 * What the ladder is fed each second, from the uplink: [BEHIND] when fragments were dropped, a
 * post failed or more than 3 s waits; [CLEAR] when the posts took under half the second and
 * nothing waits; else [BUSY] (neither drops nor counts toward stepping up).
 */
object LinkLoad {
    const val BEHIND_MS = 3_001L
    const val BUSY_MS = 1_000L
    const val CLEAR_MS = 0L

    fun backlogFor(dropped: Boolean, failed: Boolean, waitingMs: Long, busyFraction: Double): Long = when {
        dropped || failed || waitingMs > 3_000 -> BEHIND_MS
        waitingMs == 0L && busyFraction < 0.5 -> CLEAR_MS
        else -> BUSY_MS
    }
}

class LiveLadder(
    val choice: LiveChoice,
    cameraFps: Int,
    private val dropAtMs: Long = 3_000,
    private val clearMs: Long = 500,
    private val upAfterMs: Long = 60_000,
    private val settleMs: Long = 6_000,
) {
    val steps: List<LiveQuality> = steps(cameraFps)
    private val fixedStep: Int = choice.fixed?.let { q -> steps.indexOf(if (cameraFps < 60) q.at30() else q) } ?: -1
    private var index = if (fixedStep >= 0) fixedStep else 0
    private var lastChangeMs = Long.MIN_VALUE / 2
    private var clearSinceMs: Long? = null

    /** The step the ladder is on (before heat). */
    val step: LiveQuality get() = steps[index]

    /** The step to stream now, or null for no video. Call about once a second. */
    fun update(nowMs: Long, backlogMs: Long, heat: LiveHeat = LiveHeat.NORMAL): LiveQuality? {
        if (heat == LiveHeat.CRITICAL) { clearSinceMs = null; return null }
        if (fixedStep < 0) {
            if (backlogMs > dropAtMs) {
                clearSinceMs = null
                if (index < steps.size - 1 && nowMs - lastChangeMs >= settleMs) { index++; lastChangeMs = nowMs }
            } else if (backlogMs < clearMs) {
                val since = clearSinceMs ?: nowMs.also { clearSinceMs = it }
                if (index > 0 && heat == LiveHeat.NORMAL && nowMs - since >= upAfterMs && nowMs - lastChangeMs >= upAfterMs) {
                    index--; lastChangeMs = nowMs; clearSinceMs = nowMs
                }
            } else clearSinceMs = null
        }
        return if (heat == LiveHeat.SEVERE) LiveQuality.P480_30 else steps[index]
    }

    companion object {
        /** The ladder for a camera running at [cameraFps]: 60 fps steps only when it runs at 60. */
        fun steps(cameraFps: Int): List<LiveQuality> =
            if (cameraFps >= 60) listOf(LiveQuality.P1080_60, LiveQuality.P720_60, LiveQuality.P720_30, LiveQuality.P480_30)
            else listOf(LiveQuality.P1080_30, LiveQuality.P720_30, LiveQuality.P480_30)
    }
}

/**
 * The phone's queue of fragments waiting to upload, in order. Keeps latency bounded: when the
 * unsent backlog passes [maxBacklogMs], the oldest waiting fragments are dropped (never an init,
 * never the newest fragment). Thread-safe.
 */
class MediaQueue(private val maxBacklogMs: Long = 3_000) {
    sealed interface Item { val epoch: Int }
    class Init(override val epoch: Int, val bytes: ByteArray, val codecs: String, val quality: String) : Item
    class Frag(override val epoch: Int, val seq: Int, val bytes: ByteArray, val durMs: Long) : Item

    private val items = ArrayDeque<Item>()
    private var inFlightMs = 0L
    var dropped = 0
        private set

    @Synchronized fun add(item: Item) {
        // a new init makes every waiting fragment of older epochs useless
        if (item is Init) items.removeAll { it.epoch < item.epoch }
        items.addLast(item)
        trim()
        (this as Object).notifyAll()
    }

    private fun trim() {
        while (backlogLocked() > maxBacklogMs) {
            val i = items.indexOfFirst { it is Frag }
            val frags = items.count { it is Frag }
            if (i < 0 || frags <= 1) break
            items.removeAt(i); dropped++
        }
    }

    private fun backlogLocked() = inFlightMs + items.sumOf { if (it is Frag) it.durMs else 0L }

    /** Milliseconds of media not yet on the server (waiting plus the one being sent). */
    @Synchronized fun backlogMs(): Long = backlogLocked()

    /** Milliseconds of media waiting behind the one being sent. */
    @Synchronized fun waitingMs(): Long = items.sumOf { if (it is Frag) it.durMs else 0L }

    /** The next item to send, waiting up to [timeoutMs]; null on timeout. Counts it as in flight until [done]. */
    @Synchronized fun take(timeoutMs: Long): Item? {
        val end = System.currentTimeMillis() + timeoutMs
        while (items.isEmpty()) {
            val left = end - System.currentTimeMillis()
            if (left <= 0) return null
            (this as Object).wait(left)
        }
        val it = items.removeFirst()
        inFlightMs = if (it is Frag) it.durMs else 0
        return it
    }

    @Synchronized fun done() { inFlightMs = 0 }

    @Synchronized fun clear() { items.clear(); inFlightMs = 0; (this as Object).notifyAll() }

    @Synchronized fun size() = items.size
}
