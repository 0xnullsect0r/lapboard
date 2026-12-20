package dev.nullsect0r.lapboard.data

import org.json.JSONObject
import java.io.File

/** A row of GET /api/device/sessions (docs/spec/server-api.md). Older servers send only some fields. */
data class ServerListItem(
    val id: String,
    val title: String?,
    val notes: String,
    val status: String,
    val videoStatus: String,
    val bestLapS: Double?,
    val trackId: Long?,
    val track: String?,
    val car: String?,
    val laps: Int?,
    /** unix seconds; null when the server didn't say */
    val startedAt: Long?,
    val createdAt: Long?,
    val mode: String?,
    val durationS: Double?,
    val distanceM: Double?,
    val vmaxMps: Double?,
    val theoreticalS: Double?,
    /** kind → (size, received); a raw video deleted by retention isn't listed. */
    val files: Map<String, Pair<Long, Long>>,
    /** The raw video was removed by retention (accounts.md); the overlay stays. */
    val videoRemoved: Boolean = false,
    /** "real" or "sim" (a Lapboard Sim session, docs/spec/sim.md); older servers send none: real. */
    val kind: String = "real",
) {
    fun complete(kind: String) = files[kind]?.let { it.second >= it.first && it.first > 0 } ?: false

    companion object {
        fun parseList(text: String): List<ServerListItem> {
            val arr = JSONObject(text).optJSONArray("sessions") ?: return emptyList()
            return arr.objects().map { o ->
                val f = o.optJSONObject("files") ?: JSONObject()
                val videoGone = f.optJSONObject("video")?.let(dev.nullsect0r.lapboard.Api::fileDeleted) == true
                ServerListItem(
                    id = o.getString("id"), title = o.strOrNull("title"), notes = o.optString("notes"),
                    status = o.optString("status", "ready"), videoStatus = o.optString("video_status", "none"),
                    bestLapS = o.dblOrNull("best_lap_s"), trackId = o.longOrNull("track_id"), track = o.strOrNull("track"), car = o.strOrNull("car"),
                    laps = o.longOrNull("laps_done")?.toInt(), startedAt = o.longOrNull("started_at"), createdAt = o.longOrNull("created_at"),
                    mode = o.strOrNull("mode"), durationS = o.dblOrNull("duration_s"), distanceM = o.dblOrNull("distance_m"),
                    vmaxMps = o.dblOrNull("vmax_mps"), theoreticalS = o.dblOrNull("theoretical_s"),
                    files = f.keys().asSequence().filter { !(it == "video" && videoGone) }
                        .associateWith { k -> f.getJSONObject(k).let { it.optLong("size") to it.optLong("received") } },
                    videoRemoved = videoGone || dev.nullsect0r.lapboard.Api.videoRemovedFlag(o),
                    kind = o.optString("kind", "real"),
                )
            }
        }
    }
}

/** Where a session is: the list's badge. */
enum class Source(val label: String, val tone: Tone) {
    PHONE("On phone only", Tone.MUTED),
    UPLOADING("Uploading", Tone.ACCENT),
    SERVER("On server", Tone.NEUTRAL),
    BOTH("Phone and server", Tone.OK),
}

/** One row of the Sessions tab: a phone recording, a server session, or both with the same id. */
data class SessionItem(
    val id: String,
    val local: SessionEntity?,
    val server: ServerListItem?,
    val source: Source,
    val title: String,
    val track: String,
    val startedAtMs: Long,
    val mode: String,
    val laps: Int,
    val bestLapS: Double?,
    val theoreticalS: Double?,
    val durationS: Double?,
    val distanceM: Double?,
    val topSpeedMps: Double?,
    val car: String?,
    val notes: String,
    val videoStatus: String?,
) {
    /** The server has the session analysed, so its views (the bundle) can be shown. */
    val onServer get() = server != null && server.status != "uploading"

    /** A sim racing session (read-only here: the companion on the PC records them). */
    val sim get() = server?.kind == "sim"
}

enum class ListSort { NEWEST, FASTEST }

/** Real drives, sim racing sessions, or both (docs/spec/sim.md). */
enum class SessionKind { ALL, REAL, SIM }

/** Merge, filter and sort for the Sessions tab, matching the website's Sessions page. Pure, unit-tested. */
object SessionMerge {
    const val ALL = "All"

    fun merge(local: List<SessionEntity>, server: List<ServerListItem>, jobs: Map<String, UploadJob> = emptyMap()): List<SessionItem> {
        val byId = server.associateBy { it.id }
        val out = ArrayList<SessionItem>(local.size + server.size)
        for (s in local) {
            val r = byId[s.id]
            val job = jobs[s.id]?.state
            val sending = job == JobState.RUNNING || job == JobState.QUEUED || job == JobState.BLOCKED
            val source = when {
                sending || r?.status == "uploading" || (r != null && !r.complete("csv")) -> Source.UPLOADING
                r != null -> Source.BOTH
                else -> Source.PHONE
            }
            val mode = (r?.mode ?: s.mode).lowercase()
            out += SessionItem(
                id = s.id, local = s, server = r, source = source,
                title = s.title ?: r?.title?.takeIf { it.isNotBlank() && !it.startsWith("Log-") } ?: s.displayTrack,
                track = r?.track ?: s.trackName?.takeIf { it.isNotBlank() } ?: s.displayTrack,
                startedAtMs = s.startedAt, mode = mode,
                laps = if (r?.status == "ready" && r.laps != null) r.laps else s.laps,
                bestLapS = r?.bestLapS?.takeIf { r.status == "ready" } ?: s.bestLapS ?: s.serverBestLapS,
                theoreticalS = r?.theoreticalS, durationS = r?.durationS ?: s.durationS.takeIf { it > 0 },
                distanceM = r?.distanceM, topSpeedMps = r?.vmaxMps, car = r?.car, notes = r?.notes.orEmpty(),
                videoStatus = r?.videoStatus ?: s.serverVideoStatus,
            )
        }
        val localIds = local.map { it.id }.toHashSet()
        for (r in server) {
            if (r.id in localIds) continue
            out += SessionItem(
                id = r.id, local = null, server = r, source = if (r.status == "uploading") Source.UPLOADING else Source.SERVER,
                title = r.title?.takeIf { it.isNotBlank() } ?: r.track ?: r.id,
                track = r.track ?: when (r.mode) { "drag" -> "Drag runs"; "trail" -> "Trail drive"; "raw" -> "Drive"; else -> "No track" },
                startedAtMs = ((r.startedAt ?: r.createdAt ?: 0L) * 1000), mode = r.mode ?: "circuit",
                laps = r.laps ?: 0, bestLapS = r.bestLapS, theoreticalS = r.theoreticalS, durationS = r.durationS, distanceM = r.distanceM,
                topSpeedMps = r.vmaxMps, car = r.car, notes = r.notes, videoStatus = r.videoStatus,
            )
        }
        return out
    }

    fun trackFilters(items: List<SessionItem>): List<String> = listOf(ALL) + items.map { it.track }.distinct().sortedBy { it.lowercase() }

    /** The website's rules: track filter, search in title and notes, newest first or fastest lap first (no lap last). */
    fun apply(items: List<SessionItem>, track: String, query: String, sort: ListSort, kind: SessionKind = SessionKind.ALL): List<SessionItem> {
        val q = query.trim().lowercase()
        val f = items.filter {
            (track == ALL || it.track == track) && (q.isEmpty() || it.title.lowercase().contains(q) || it.notes.lowercase().contains(q)) &&
                (kind == SessionKind.ALL || (kind == SessionKind.SIM) == it.sim)
        }
        return when (sort) {
            ListSort.NEWEST -> f.sortedByDescending { it.startedAtMs }
            ListSort.FASTEST -> f.sortedWith(compareBy<SessionItem> { it.bestLapS == null }.thenBy { it.bestLapS ?: 0.0 }.thenByDescending { it.startedAtMs })
        }
    }
}

/**
 * The server's list and the session bundles opened once, kept under files/server-cache/ so the
 * Sessions tab and a session's views work offline.
 */
class ServerCache(private val root: File) {
    private val dir get() = root.apply { mkdirs() }
    private fun safe(id: String) = id.replace(Regex("[^A-Za-z0-9._-]"), "_")
    private fun write(f: File, text: String) {
        val tmp = File(f.parentFile, f.name + ".tmp")
        tmp.writeText(text)
        if (!tmp.renameTo(f)) {
            f.writeText(text)
            tmp.delete()
        }
    }

    fun listFile(server: String) = File(dir, "list-${safe(server.substringAfter("://"))}.json")
    fun viewFile(server: String, id: String) = File(dir, "view-${safe(server.substringAfter("://"))}-${safe(id)}.json")

    fun readList(server: String): String? = listFile(server).takeIf { it.isFile }?.readText()
    fun writeList(server: String, text: String) = write(listFile(server), text)
    fun readView(server: String, id: String): String? = viewFile(server, id).takeIf { it.isFile }?.readText()
    fun writeView(server: String, id: String, text: String) = write(viewFile(server, id), text)
    fun deleteView(server: String, id: String) = viewFile(server, id).delete()
}
