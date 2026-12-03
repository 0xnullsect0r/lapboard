package dev.nullsect0r.lapboard.data

import dev.nullsect0r.lapboard.ServerTrack
import dev.nullsect0r.lapboard.core.Route
import java.io.File

/**
 * Planned routes cached for offline recording (docs/spec/navigation.md "Track data"):
 * `files/track-routes/<id>.json` holds the server's `GET /api/device/tracks/:id/route` answer and
 * `<id>.updated` the `routeUpdatedAt` it was fetched for, so the sync refetches only on a change.
 */
object TrackRoutes {
    enum class Action { FETCH, DELETE, KEEP }

    fun file(dir: File, serverId: Long) = File(dir, "$serverId.json")
    private fun stamp(dir: File, serverId: Long) = File(dir, "$serverId.updated")

    /** What the sync does for a track the server listed with [routeUpdatedAt]. */
    fun action(dir: File, serverId: Long, routeUpdatedAt: Long?): Action {
        if (routeUpdatedAt == ServerTrack.ROUTE_UNKNOWN) return Action.KEEP // an older server: no routes there
        if (routeUpdatedAt == null) return if (file(dir, serverId).exists() || stamp(dir, serverId).exists()) Action.DELETE else Action.KEEP
        val have = runCatching { stamp(dir, serverId).readText().trim().toLong() }.getOrNull()
        return if (have == routeUpdatedAt && file(dir, serverId).isFile) Action.KEEP else Action.FETCH
    }

    /** Saves a fetched answer (atomically) with the stamp it was fetched for; a `{route: null}` answer removes the copy. */
    fun store(dir: File, serverId: Long, text: String, routeUpdatedAt: Long) {
        dir.mkdirs()
        if (Route.parse(text) == null) { delete(dir, serverId); return }
        val f = file(dir, serverId)
        val tmp = File(dir, "$serverId.json.tmp")
        tmp.writeText(text)
        if (!tmp.renameTo(f)) { f.writeText(text); tmp.delete() }
        stamp(dir, serverId).writeText(routeUpdatedAt.toString())
    }

    fun delete(dir: File, serverId: Long) {
        file(dir, serverId).delete()
        stamp(dir, serverId).delete()
    }

    /** The cached route of a server track, or null (none, unreadable). Blocking. */
    fun load(dir: File, serverId: Long?): Route? {
        val f = serverId?.let { file(dir, it) }?.takeIf { it.isFile } ?: return null
        return runCatching { Route.parse(f.readText()) }.getOrNull()
    }
}
