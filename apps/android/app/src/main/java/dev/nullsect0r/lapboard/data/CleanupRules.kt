package dev.nullsect0r.lapboard.data

/**
 * Settings → Storage "Delete uploaded sessions older than N days" (docs/spec/modes.md "Storage
 * cleanup"). Pure, so it is unit-tested. A session is deleted only when the server confirmed it:
 * - the server state is fresh (checked against the server this phone is paired with, within
 *   [FRESH_MS]); a stale or unknown state never deletes anything;
 * - the CSV is fully uploaded and the session isn't still uploading or failed;
 * - if the session still has video on the phone, the server's video is rendered ("ready");
 * - it started more than `days` days ago.
 */
object CleanupRules {
    const val FRESH_MS = 60 * 60_000L
    private const val DAY_MS = 86_400_000L

    fun confirmed(s: SessionEntity, server: String, now: Long): Boolean {
        if (server.isBlank() || s.server != server) return false
        if (now - s.serverCheckedAt > FRESH_MS) return false
        val st = s.serverStatus ?: return false
        if (st == "uploading" || st == "failed") return false
        if (!s.serverCsvComplete) return false
        if (s.hasVideo && s.serverVideoStatus != "ready") return false
        return true
    }

    fun select(sessions: List<SessionEntity>, days: Int, server: String, now: Long): List<SessionEntity> {
        if (days <= 0) return emptyList()
        return sessions.filter { now - it.startedAt > days * DAY_MS && confirmed(it, server, now) }
    }
}
