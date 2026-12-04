package dev.nullsect0r.lapboard.core

// The phone side of the public service (docs/spec/accounts.md "Phone app", "Storage, quota and
// retention", "Sharing"): which server the app talks to, what an upload does with the server's
// account errors, when a session counts as uploaded, and the share-link request. Pure, so the
// rules are unit-tested here; the app does the I/O.

/**
 * The server address. The app is locked to the build's default (lapboard.nullsect0r.dev); the
 * stored value is non-empty only for a custom server (set through the hidden "Server address
 * (advanced)" row, or kept from an install paired before the lock).
 */
object ServerAddress {
    /** Taps on Settings → About → Version that reveal "Server address (advanced)". */
    const val TAPS_TO_UNLOCK = 7

    /** "lapboard.example.com/" → "https://lapboard.example.com"; blank → "". */
    fun normalize(s: String?): String {
        val t = s?.trim()?.trimEnd('/') ?: return ""
        if (t.isEmpty() || t == "https:/" || t == "http:/" || t == "https:" || t == "http:") return ""
        return if (t.startsWith("http://") || t.startsWith("https://")) t else "https://$t"
    }

    /** The server in use: the stored custom one, else the default. */
    fun effective(stored: String?, default: String): String = normalize(stored).ifEmpty { normalize(default) }

    fun isCustom(stored: String?, default: String): Boolean {
        val s = normalize(stored)
        return s.isNotEmpty() && !s.equals(normalize(default), ignoreCase = true)
    }

    /** Settings shows the advanced row once unlocked, and always while a custom server is in use. */
    fun showAdvanced(unlocked: Boolean, stored: String?, default: String): Boolean = unlocked || isCustom(stored, default)

    /** Error text for the advanced field, or null when it's usable. Blank means "use the default". */
    fun validate(input: String): String? {
        val u = input.trim()
        if (u.isEmpty()) return null
        val host = u.removePrefix("https://").removePrefix("http://").substringBefore('/')
        if (host.isEmpty() || host.contains(' ') || !host.contains('.') && !host.contains(':') && host != "localhost") return "That doesn't look like an address."
        return null
    }

    /**
     * Setting the advanced field: what to store ("" = the default) and whether the phone must be
     * unpaired (its token belongs to the old server).
     */
    data class Change(val stored: String, val unpair: Boolean)

    fun change(currentStored: String?, input: String, default: String): Change {
        val before = effective(currentStored, default)
        val n = normalize(input)
        val stored = if (n.isEmpty() || n.equals(normalize(default), ignoreCase = true)) "" else n
        val after = effective(stored, default)
        return Change(stored, unpair = !after.equals(before, ignoreCase = true))
    }

    /**
     * A pairing link (lapboard://pair?server=…&code=…) names a server. It's followed only when it
     * is the server in use, or when custom servers are unlocked; otherwise a link can't move the
     * phone to someone else's server. Returns the server to pair with.
     */
    fun linkServer(link: String?, current: String, unlocked: Boolean): String {
        val l = normalize(link)
        if (l.isEmpty() || l.equals(current, ignoreCase = true)) return current
        return if (unlocked) l else current
    }

    /** Host shown in text ("lapboard.nullsect0r.dev"). */
    fun host(server: String): String = server.substringAfter("://").substringBefore('/')
}

/** Counts taps on the Version row; [needed] taps, each within [gapMs] of the last, unlock the advanced row. */
class VersionTaps(private val needed: Int = ServerAddress.TAPS_TO_UNLOCK, private val gapMs: Long = GAP_MS) {
    private var count = 0
    private var last = Long.MIN_VALUE

    /** Taps still needed after this one (0 = unlocked now). */
    fun tap(nowMs: Long): Int {
        count = if (last != Long.MIN_VALUE && nowMs - last <= gapMs) count + 1 else 1
        last = nowMs
        val left = (needed - count).coerceAtLeast(0)
        if (left == 0) count = 0
        return left
    }

    companion object { const val GAP_MS = 2_000L }
}

/** The account errors the server sends (accounts.md) and what the app does with them. */
object ServerErrors {
    const val UNVERIFIED = "Verify your email first (check your inbox), then try again"
    const val SHARING_OLD_SERVER = "Sharing needs a newer server"
    /** The JSON `code` the server sends with the 403 (any 403 whose error mentions verifying counts too). */
    const val CODE_UNVERIFIED = "email_unverified"

    fun isUnverified(status: Int, code: String?, message: String?): Boolean =
        status == 403 && (code == CODE_UNVERIFIED || message?.contains("verif", ignoreCase = true) == true)

    /** The server's own 507 text, else a plain default. */
    fun storageText(message: String?): String =
        message?.trim()?.takeIf { it.isNotEmpty() && !it.startsWith("HTTP ") } ?: "The server has no room for this video."
}

enum class UploadAction {
    /** Try again later (network, 5xx, 429, a full server disk while sending telemetry). */
    RETRY,
    /** Stop with the error shown. */
    FAIL,
    /** Video refused for space (507): keep the video on the phone, upload the telemetry without it, don't retry the video. */
    DROP_VIDEO,
    /** 403 email not verified: stop, show [ServerErrors.UNVERIFIED]. */
    UNVERIFIED,
}

object UploadRules {
    /**
     * What an upload does with an HTTP error. [videoInvolved]: the failing call carried the video
     * (the upload start declaring a video, or a video chunk). Telemetry is never refused for quota,
     * so a 507 without the video is a server disk problem and is retried.
     */
    fun action(status: Int, videoInvolved: Boolean, code: String? = null, message: String? = null): UploadAction = when {
        ServerErrors.isUnverified(status, code, message) -> UploadAction.UNVERIFIED
        status == 507 && videoInvolved -> UploadAction.DROP_VIDEO
        status == 507 || status == 429 || status in 500..599 -> UploadAction.RETRY
        else -> UploadAction.FAIL
    }

    /** Send the video with this upload? */
    fun sendVideo(hasVideo: Boolean, includeVideo: Boolean, videoRemoved: Boolean, videoBlocked: Boolean): Boolean =
        hasVideo && includeVideo && !videoRemoved && !videoBlocked
}

/** What GET /api/device/sessions says about one session, reduced to what sync needs. */
data class RemoteSession(
    val status: String,
    val videoStatus: String,
    /** (size, received) per file kind. */
    val csv: Pair<Long, Long>?,
    val video: Pair<Long, Long>?,
    /** Raw video deleted by retention (`videoRemoved: true`, or `files.video` marked deleted). */
    val videoRemoved: Boolean = false,
)

object SyncRules {
    private fun done(f: Pair<Long, Long>?) = f != null && f.second >= f.first

    /**
     * The server has the video's part done: all bytes received, or rendered (the raw file may have
     * been dropped since), or removed by retention (never re-upload it).
     */
    fun videoDone(r: RemoteSession): Boolean = r.videoRemoved || r.videoStatus == "ready" || done(r.video)

    /**
     * Nothing left to upload for a recording. [videoBlocked]: the server refused the video for
     * space (507) and the phone stopped retrying it; the session counts as done until the user
     * asks to try the video again.
     */
    fun complete(r: RemoteSession?, hasVideo: Boolean, includeVideo: Boolean, videoBlocked: Boolean = false): Boolean {
        if (r == null || !done(r.csv)) return false
        if (hasVideo && includeVideo && !videoBlocked && !videoDone(r)) return false
        return r.status != "uploading"
    }
}

/* ---------------------------------------------------------------- sharing */

/** Link kinds the phone makes (accounts.md "Sharing"); [wire] is the API's `kind`. */
enum class ShareKind(val wire: String, val label: String) {
    SESSION("session", "This session"),
    LAP("lap", "This lap"),
    LIVE("live", "This drive"),
    LIVE_ALWAYS("live_always", "Always my current drive"),
    TRACK("track", "This track"),
}

data class ShareOptions(val video: Boolean = true, val hideEnds: Boolean = false)

/** POST /api/device/shares body. [expiresDays] null = never. */
data class ShareRequest(val kind: ShareKind, val target: String, val options: ShareOptions, val expiresDays: Int?) {
    fun toJson(): String = buildString {
        append("{\"kind\":").append(jsonString(kind.wire))
        append(",\"target\":").append(jsonString(target))
        append(",\"options\":{\"video\":").append(options.video).append(",\"hideEnds\":").append(options.hideEnds).append('}')
        append(",\"expiresDays\":").append(expiresDays?.toString() ?: "null")
        append('}')
    }
}

object Shares {
    /** Never, 24 h, 7 days, 30 days. */
    val EXPIRY_DAYS: List<Int?> = listOf(null, 1, 7, 30)

    fun expiryLabel(days: Int?): String = when (days) {
        null -> "Never"
        1 -> "24 hours"
        else -> "$days days"
    }

    /** Hide the first and last 500 m by default where the link keeps showing new drives. */
    fun defaults(kind: ShareKind): ShareOptions =
        ShareOptions(video = true, hideEnds = kind == ShareKind.TRACK || kind == ShareKind.LIVE_ALWAYS)

    /** live_always has no target: it follows the owner's current drive. */
    fun target(kind: ShareKind, sessionId: String? = null, lap: Int? = null, liveId: String? = null, trackId: Long? = null): String = when (kind) {
        ShareKind.SESSION -> requireNotNull(sessionId)
        ShareKind.LAP -> "${requireNotNull(sessionId)}:${requireNotNull(lap)}"
        ShareKind.LIVE -> requireNotNull(liveId)
        ShareKind.LIVE_ALWAYS -> ""
        ShareKind.TRACK -> requireNotNull(trackId).toString()
    }

    fun request(kind: ShareKind, target: String, options: ShareOptions = defaults(kind), expiresDays: Int? = null): ShareRequest {
        require(expiresDays in EXPIRY_DAYS) { "expiry $expiresDays" }
        return ShareRequest(kind, target, options, expiresDays)
    }

    /**
     * Text for a failed POST /api/device/shares. [jsonError]: the body was JSON with an `error`
     * (the route exists); a 404 without one is an older server that has no sharing.
     */
    fun errorText(status: Int, jsonError: String?, code: String? = null): String = when {
        ServerErrors.isUnverified(status, code, jsonError) -> ServerErrors.UNVERIFIED
        status == 404 && jsonError == null -> ServerErrors.SHARING_OLD_SERVER
        status == 405 -> ServerErrors.SHARING_OLD_SERVER
        status == 404 -> "That isn't on the server yet. Upload it first, then share."
        status == 401 -> "This phone isn't paired any more. Pair it again in Settings."
        else -> "Couldn't make the link: ${jsonError ?: "HTTP $status"}"
    }
}

internal fun jsonString(s: String): String = buildString {
    append('"')
    for (ch in s) when {
        ch == '"' -> append("\\\"")
        ch == '\\' -> append("\\\\")
        ch == '\n' -> append("\\n")
        ch == '\r' -> append("\\r")
        ch == '\t' -> append("\\t")
        ch < ' ' -> append(String.format(java.util.Locale.ROOT, "\\u%04x", ch.code))
        else -> append(ch)
    }
    append('"')
}
