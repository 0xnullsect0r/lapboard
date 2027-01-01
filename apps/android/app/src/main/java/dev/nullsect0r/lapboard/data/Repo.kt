package dev.nullsect0r.lapboard.data

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.StatFs
import androidx.core.content.ContextCompat
import androidx.work.WorkInfo
import androidx.work.WorkManager
import dev.nullsect0r.lapboard.Api
import dev.nullsect0r.lapboard.ApiError
import dev.nullsect0r.lapboard.BuildConfig
import dev.nullsect0r.lapboard.Prefs
import dev.nullsect0r.lapboard.Recording
import dev.nullsect0r.lapboard.Recordings
import dev.nullsect0r.lapboard.UploadWorker
import dev.nullsect0r.lapboard.core.Track
import dev.nullsect0r.lapboard.core.TrackDefinition
import dev.nullsect0r.lapboard.recorder.RecordMode
import dev.nullsect0r.lapboard.recorder.SessionMeta
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.IOException

fun TrackEntity.def(): TrackDefinition? = TrackJson.parse(definition)
fun TrackEntity.toCore(): Track = Track(serverId, name, def())

/** Sessions, tracks and the server, for every screen. One per process. */
class Repo private constructor(context: Context) {
    val ctx: Context = context.applicationContext
    val prefs = Prefs(ctx)
    val db = LapboardDb.get(ctx)
    val store = SessionFolders(dev.nullsect0r.lapboard.recorder.SessionStore.root(ctx))
    private val scanLock = Mutex()

    /** For work that must outlive the screen that started it (the recording screen leaves as soon as it stops). */
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /** Last server error for the Sessions / Tracks headers (null = fine). */
    val serverError = MutableStateFlow<String?>(null)
    val syncing = MutableStateFlow(false)

    /** The server's sessions (GET /api/device/sessions), cached in files/server-cache/ for offline use. */
    val cache = ServerCache(File(ctx.filesDir, "server-cache"))
    val serverList = MutableStateFlow<List<ServerListItem>>(emptyList())
    val refreshing = MutableStateFlow(false)

    fun api(): Api? = if (prefs.paired) Api(prefs.server, prefs.token) else null

    /* ------------------------------------------------------------ sessions */

    /** Rebuild the index from the folders, keeping what the server last said. */
    suspend fun rescan() = withContext(Dispatchers.IO) {
        scanLock.withLock {
            val old = db.sessions().list().associateBy { it.id }
            val rows = store.scan().map { s ->
                old[s.id]?.let { o ->
                    s.copy(
                        server = o.server, serverStatus = o.serverStatus, serverVideoStatus = o.serverVideoStatus,
                        serverCsvComplete = o.serverCsvComplete, serverVideoComplete = o.serverVideoComplete,
                        serverBestLapS = o.serverBestLapS, serverCheckedAt = o.serverCheckedAt, serverVideoRemoved = o.serverVideoRemoved,
                    )
                } ?: s
            }
            db.sessions().upsertAll(rows)
            db.sessions().deleteOthers(rows.map { it.id })
        }
    }

    /** The last server list this phone saw (offline: the cached copy). */
    suspend fun loadCachedList() = withContext(Dispatchers.IO) {
        if (!prefs.paired || serverList.value.isNotEmpty()) return@withContext
        cache.readList(prefs.server)?.let { t -> runCatching { ServerListItem.parseList(t) }.getOrNull()?.let { serverList.value = it } }
    }

    /** Poll /api/device/sessions, keep the list (and its cache), and fold its state into the index. Returns an error message or null. */
    suspend fun refreshServer(): String? = withContext(Dispatchers.IO) {
        val api = api() ?: return@withContext null
        refreshing.value = true
        try {
            val text = api.sessionsText()
            val list = ServerListItem.parseList(text)
            runCatching { cache.writeList(prefs.server, text) }
            serverList.value = list
            val remote = list.associateBy { it.id }
            val now = System.currentTimeMillis()
            for (s in db.sessions().list()) {
                val r = remote[s.id]
                db.sessions().upsert(
                    s.copy(
                        server = prefs.server,
                        serverStatus = r?.status, serverVideoStatus = r?.videoStatus,
                        serverCsvComplete = r?.complete("csv") ?: false, serverVideoComplete = r?.complete("video") ?: false,
                        serverBestLapS = r?.bestLapS, serverCheckedAt = now, serverVideoRemoved = r?.videoRemoved ?: false,
                    ),
                )
            }
            housekeeping()
            serverError.value = null
            null
        } catch (e: ApiError) {
            val msg = if (e.code == 401) {
                prefs.unpair()
                "This phone was unpaired on the server. Pair it again in Settings."
            } else if (e.unverified) dev.nullsect0r.lapboard.core.ServerErrors.UNVERIFIED
            else "Server said: ${e.message}"
            serverError.value = msg
            msg
        } catch (e: IOException) {
            val msg = "Server unreachable: ${e.message ?: "no connection"}. Showing the last known state."
            serverError.value = msg
            msg
        } catch (e: org.json.JSONException) {
            val msg = "The server's session list didn't read: ${e.message}"
            serverError.value = msg
            msg
        } finally {
            refreshing.value = false
        }
    }

    /* ------------------------------------------------------------ server session views */

    /** The bundle last fetched for [id] (offline copy), or null. */
    suspend fun cachedView(id: String): SessionView? = withContext(Dispatchers.IO) {
        if (prefs.server.isEmpty()) return@withContext null
        cache.readView(prefs.server, id)?.let { runCatching { SessionView.parse(it) }.getOrNull() }
    }

    /** GET /api/device/sessions/:id/view, cached on success. */
    suspend fun fetchView(id: String): Result<SessionView> = withContext(Dispatchers.IO) {
        val api = api() ?: return@withContext Result.failure(IOException("Not paired"))
        runCatching {
            val text = api.sessionView(id)
            val v = SessionView.parse(text)
            cache.writeView(prefs.server, id, text)
            v
        }
    }

    /** The Details form: PATCH title / notes / car / track. Returns an error message or null. */
    suspend fun patchSession(id: String, body: JSONObject): String? = withContext(Dispatchers.IO) {
        val api = api() ?: return@withContext "Not paired"
        try {
            api.patchSession(id, body)
            null
        } catch (e: ApiError) {
            if (e.code == 404 || e.code == 405) "This server can't edit from the phone yet. Edit it on the website." else e.message ?: "Server error"
        } catch (e: IOException) {
            "Server unreachable: ${e.message ?: "no connection"}"
        }
    }

    /** A share link (POST /api/device/shares); the failure's message is the text to show. */
    suspend fun share(req: dev.nullsect0r.lapboard.core.ShareRequest): Result<dev.nullsect0r.lapboard.ShareLink> = withContext(Dispatchers.IO) {
        val api = api() ?: return@withContext Result.failure(IOException("Pair this phone first: links are made by your Lapboard account."))
        try {
            Result.success(api.share(req))
        } catch (e: ApiError) {
            Result.failure(IOException(dev.nullsect0r.lapboard.core.Shares.errorText(e.code, e.jsonError, e.errorCode)))
        } catch (e: IOException) {
            Result.failure(IOException("Server unreachable: ${e.message ?: "no connection"}"))
        } catch (e: org.json.JSONException) {
            Result.failure(IOException("The server's answer didn't read: ${e.message}"))
        }
    }

    /** Settings → Uploads "Delete from phone after render" and Storage "Delete uploaded sessions older than". */
    private suspend fun housekeeping() {
        val now = System.currentTimeMillis()
        var changed = false
        for (s in db.sessions().list()) {
            if (prefs.deleteAfterRender && s.serverVideoStatus == "ready" && s.videoSize > 0) {
                store.deleteVideo(s.id)
                changed = true
            }
        }
        // Storage cleanup: only sessions the server confirmed (CleanupRules); never the one recording now.
        val active = dev.nullsect0r.lapboard.recorder.RecorderHolder.engine?.state?.value?.sessionId
        for (s in CleanupRules.select(db.sessions().list(), prefs.cleanupDays, prefs.server, now)) {
            if (s.id == active) continue
            if (store.delete(s.id)) changed = true
        }
        if (changed) rescan()
    }

    fun sessions(): Flow<List<SessionEntity>> = db.sessions().all()
    fun session(id: String): Flow<SessionEntity?> = db.sessions().byId(id)

    /** Upload jobs by session id, newest job per session. */
    fun uploadJobs(): Flow<Map<String, UploadJob>> =
        WorkManager.getInstance(ctx).getWorkInfosByTagFlow(UploadWorker.TAG).map { infos ->
            infos.groupBy { w -> w.tags.firstOrNull { it.startsWith("id:") }?.removePrefix("id:") ?: "" }
                .mapValues { (_, list) -> list.maxBy { if (it.state.isFinished) 0 else 1 }.toJob() }
        }

    private fun WorkInfo.toJob() = UploadJob(
        state = when (state) {
            WorkInfo.State.ENQUEUED -> JobState.QUEUED
            WorkInfo.State.RUNNING -> JobState.RUNNING
            WorkInfo.State.BLOCKED -> JobState.BLOCKED
            WorkInfo.State.FAILED -> JobState.FAILED
            WorkInfo.State.SUCCEEDED -> JobState.SUCCEEDED
            WorkInfo.State.CANCELLED -> JobState.CANCELLED
        },
        sent = progress.getLong(UploadWorker.KEY_SENT, 0),
        total = progress.getLong(UploadWorker.KEY_TOTAL, 0),
        error = outputData.getString("error"),
        wifiOnly = tags.contains("wifi"),
    )

    /** Upload with the Settings constraints. [now] = the user tapped Upload now: any network. */
    suspend fun upload(id: String, now: Boolean = false, replace: Boolean = false, retryVideo: Boolean = now) {
        val s = withContext(Dispatchers.IO) { db.sessions().get(id) } ?: return
        if (retryVideo) prefs.unblockVideo(id) // a tap tries a video the server refused for space again
        val withTrack = s.trackId ?: s.trackName?.let { n -> db.tracks().list().firstOrNull { it.name.equals(n, true) }?.serverId }
        UploadWorker.enqueueSession(ctx, s.copy(trackId = withTrack), prefs, replace = replace || now, wifiOnly = if (now) false else prefs.wifiOnly)
    }

    fun cancelUpload(id: String) = WorkManager.getInstance(ctx).cancelUniqueWork(UploadWorker.workName(id))

    /**
     * Called when the recorder stops: save a tap-at-line finish point to its track (and sync it),
     * index the new folder, and queue the upload if auto-upload is on.
     */
    suspend fun onRecordingStopped(sessionId: String?, state: dev.nullsect0r.lapboard.recorder.RecordingState? = null) {
        val marked = state?.markedFinish
        val track = state?.config?.track
        if (marked != null && track != null) runCatching { saveMarkedFinish(track, marked) }
        rescan()
        if (sessionId != null && prefs.autoUpload && prefs.paired) upload(sessionId)
    }

    /** MARK START/FINISH during a recording on a track without points: that becomes the track's finish. */
    suspend fun saveMarkedFinish(track: Track, p: dev.nullsect0r.lapboard.core.TimingPoint) {
        val all = db.tracks().list()
        val row = all.firstOrNull { track.id != null && it.serverId == track.id } ?: all.firstOrNull { it.name.equals(track.name, true) }
        val old = row?.def()
        if (old != null && Geo.distanceM(old.finish.lat, old.finish.lon, p.lat, p.lon) < 1.0) return
        val def = TrackDefinition(old?.mode ?: dev.nullsect0r.lapboard.core.TrackMode.CIRCUIT, old?.start, p, old?.splits ?: emptyList(), (row?.version ?: 0) + 1)
        val base = row ?: TrackEntity(serverId = track.id, name = track.name, definition = null, version = 0, isDefault = false, dirty = true, updatedAt = 0)
        saveTrack(base.copy(definition = TrackJson.encode(def)))
    }

    /** Returns null when done, or a message about the server half. */
    suspend fun deleteSession(id: String, alsoServer: Boolean): String? = withContext(Dispatchers.IO) {
        cancelUpload(id)
        var msg: String? = null
        if (alsoServer) {
            val api = api()
            msg = if (api == null) "Not paired, so it's only deleted from the phone."
            else try {
                api.deleteSession(id)
                null
            } catch (e: ApiError) {
                when {
                    e.code == 404 && e.message == "not found" -> null // the route's own 404: already gone from the server
                    e.code == 404 || e.code == 405 -> "The server can't delete from the phone yet. Delete it on the website."
                    else -> "Server: ${e.message}"
                }
            } catch (e: IOException) {
                "Server unreachable, so it's only deleted from the phone."
            }
        }
        store.delete(id)
        db.sessions().delete(id)
        if (alsoServer && msg == null) {
            serverList.value = serverList.value.filter { it.id != id }
            runCatching { cache.deleteView(prefs.server, id) }
        }
        msg
    }

    /** Remember what the local analysis found so the Sessions list shows best lap and laps. */
    suspend fun cacheAnalysis(id: String, bestLapS: Double?, laps: Int) = withContext(Dispatchers.IO) {
        val s = db.sessions().get(id) ?: return@withContext
        if (s.laps == laps && s.bestLapS == bestLapS) return@withContext
        val e = store.readEdits(store.dir(id))
        store.writeEdits(id, e.copy(bestLapS = bestLapS, laps = laps))
        db.sessions().upsert(s.copy(laps = laps, bestLapS = bestLapS))
    }

    /** Time sessions the list has no lap data for yet (imports, old sessions), small CSVs first. */
    suspend fun analyzeMissing() = withContext(Dispatchers.Default) {
        val tracks = db.tracks().list()
        for (s in db.sessions().list().sortedBy { it.csvSize }) {
            if (s.csvName == null || s.csvSize > 30_000_000 || store.readEdits(File(s.dir)).laps != null) continue
            val t = tracks.firstOrNull { s.trackId != null && it.serverId == s.trackId } ?: s.trackName?.let { n -> tracks.firstOrNull { it.name.equals(n, true) } }
            val d = runCatching { SessionData.load(File(s.dir, s.csvName), t?.def()) }.getOrNull() ?: continue
            if (d.analysis != null) cacheAnalysis(s.id, d.bestLap?.timeS, d.timedLaps.size)
        }
    }

    suspend fun rename(id: String, title: String?) = withContext(Dispatchers.IO) {
        val e = store.readEdits(store.dir(id))
        store.writeEdits(id, e.copy(title = title?.trim()?.takeIf { it.isNotEmpty() }))
        rescan()
    }

    /** Re-time against another track: locally at once; on the server by re-sending the upload with the trackId. */
    suspend fun changeTrack(id: String, track: TrackEntity?) {
        withContext(Dispatchers.IO) {
            val e = store.readEdits(store.dir(id))
            store.writeEdits(id, e.copy(trackId = track?.serverId, trackName = track?.name, trackChanged = true))
            rescan()
        }
        val s = db.sessions().get(id) ?: return
        if (s.serverStatus != null) upload(id, now = true, replace = true, retryVideo = false)
    }

    fun freeBytes(): Long = runCatching { StatFs((ctx.getExternalFilesDir(null) ?: ctx.filesDir).absolutePath).availableBytes }.getOrDefault(0L)

    suspend fun usedBytes(): Long = withContext(Dispatchers.IO) { store.usedBytes() }

    /** Copy a TrackAddict recording into Lapboard's sessions so it can be reviewed offline. */
    suspend fun importRecording(r: Recording, withVideo: Boolean, progress: (Long, Long) -> Unit = { _, _ -> }): String = withContext(Dispatchers.IO) {
        val files = r.files.filter { it.name.endsWith(".csv", true) || (withVideo && (it.name.endsWith(".mp4", true) || it.name.endsWith(".mov", true))) }
        require(files.any { it.name.endsWith(".csv", true) }) { "This recording has no .csv." }
        val dir = store.dir(r.id).apply { mkdirs() }
        val total = files.sumOf { it.size }.coerceAtLeast(1)
        var done = 0L
        for (f in files) {
            val out = File(dir, f.name)
            if (out.isFile && out.length() == f.size) {
                done += f.size
                continue
            }
            Recordings.open(ctx, f).use { input ->
                out.outputStream().use { o ->
                    val buf = ByteArray(256 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        o.write(buf, 0, n)
                        done += n
                        progress(done, total)
                    }
                }
            }
        }
        val meta = File(dir, SessionFolders.META)
        if (!meta.isFile) {
            // written with the recorder's writer so both sides read the same session.json
            val csv = files.first { it.name.endsWith(".csv", true) }
            val data = runCatching { SessionData.load(File(dir, csv.name), null) }.getOrNull()
            val start = Fmt.startFromId(r.id) ?: System.currentTimeMillis()
            dev.nullsect0r.lapboard.recorder.SessionStore.writeMeta(
                dir,
                SessionMeta(
                        id = r.id, base = r.base, startedAtUtcMillis = start,
                        durationS = data?.t?.lastOrNull() ?: 0.0, mode = RecordMode.CIRCUIT, trackId = null,
                        trackName = r.track.ifBlank { null }, laps = data?.timedLaps?.size ?: 0,
                        bestLapS = data?.bestLap?.timeS ?: SessionFolders.parseLap(r.lap), hasVideo = files.size > 1,
                        interrupted = false, warnings = listOf("Imported from TrackAddict"), appVersion = "TrackAddict import (Lapboard ${BuildConfig.VERSION_NAME})",
                ),
            )
        }
        rescan()
        r.id
    }

    /* ------------------------------------------------------------ tracks */

    fun tracks(): Flow<List<TrackEntity>> = db.tracks().all()

    /** Push phone changes, then pull the server's list. Returns an error message or null. */
    suspend fun syncTracks(): String? = withContext(Dispatchers.IO) {
        val api = api() ?: return@withContext "Not paired: tracks stay on this phone until you pair."
        syncing.value = true
        try {
            for (t in db.tracks().list().filter { it.dirty && it.conflict == null }) push(api, t)
            val remote = api.tracks()
            val local = db.tracks().list()
            for (r in remote) {
                val l = local.firstOrNull { it.serverId == r.id } ?: local.firstOrNull { it.serverId == null && it.name.equals(r.name, true) }
                if (l == null) {
                    db.tracks().insert(TrackEntity(serverId = r.id, name = r.name, definition = r.definition, version = r.version, isDefault = r.isDefault, dirty = false, updatedAt = System.currentTimeMillis()))
                } else if (!l.dirty) {
                    db.tracks().upsert(l.copy(serverId = r.id, name = r.name, definition = r.definition, version = r.version, isDefault = r.isDefault, updatedAt = System.currentTimeMillis()))
                }
            }
            cacheTrackLines(api, remote.map { it.id })
            cacheTrackRoutes(api, remote)
            null
        } catch (e: ApiError) {
            if (e.code == 404) "This server doesn't have track sync yet (update Lapboard on the server)." else "Server said: ${e.message}"
        } catch (e: IOException) {
            "Server unreachable: ${e.message ?: "no connection"}."
        } finally {
            syncing.value = false
        }
    }

    /**
     * Each track's best-lap line for the recording screen's map, kept on the phone so recording
     * works offline. Best effort: an older server (404) or a failed fetch keeps the last copy.
     */
    private fun cacheTrackLines(api: Api, ids: List<Long>) {
        val dir = prefs.trackLineDir.apply { mkdirs() }
        for (id in ids) {
            val text = try { api.trackLine(id) } catch (e: ApiError) { if (e.code == 404) return else continue } catch (e: IOException) { return }
            val f = TrackReferences.cacheFile(dir, id)
            val tmp = File(dir, "$id.json.tmp")
            runCatching { tmp.writeText(text); if (!tmp.renameTo(f)) { f.writeText(text); tmp.delete() } }
        }
    }

    /**
     * Each track's planned route (docs/spec/navigation.md), refetched only when the list's
     * `routeUpdatedAt` changed; removed when the track no longer has one. Best effort, like the lines.
     */
    private fun cacheTrackRoutes(api: Api, remote: List<dev.nullsect0r.lapboard.ServerTrack>) {
        val dir = prefs.trackRouteDir.apply { mkdirs() }
        for (t in remote) {
            when (TrackRoutes.action(dir, t.id, t.routeUpdatedAt)) {
                TrackRoutes.Action.KEEP -> Unit
                TrackRoutes.Action.DELETE -> TrackRoutes.delete(dir, t.id)
                TrackRoutes.Action.FETCH -> {
                    val text = try { api.trackRoute(t.id) } catch (e: ApiError) { if (e.code == 404) return else continue } catch (e: IOException) { return }
                    runCatching { TrackRoutes.store(dir, t.id, text, t.routeUpdatedAt!!) }
                }
            }
        }
    }

    /** The cached planned route of [track] (null = none), for the nav and overview views. */
    suspend fun trackRoute(track: TrackEntity): dev.nullsect0r.lapboard.core.Route? = withContext(Dispatchers.IO) {
        TrackRoutes.load(prefs.trackRouteDir, track.serverId)
            ?: BuiltInTracks.routeFor(builtIns(), track.name)?.let { dev.nullsect0r.lapboard.core.Route.parse(it) }
    }

    private var builtInSeeds: List<BuiltInTracks.Seed>? = null
    private fun builtIns(): List<BuiltInTracks.Seed> = builtInSeeds
        ?: runCatching { BuiltInTracks.parse(ctx.assets.open(BuiltInTracks.ASSET).bufferedReader().use { it.readText() }) }.getOrDefault(emptyList()).also { builtInSeeds = it }

    /** The best previous lap on [track] for the recording screen (local sessions first, then the server's line). */
    suspend fun trackReference(track: TrackEntity): dev.nullsect0r.lapboard.recorder.TrackReference? = withContext(Dispatchers.Default) {
        runCatching { TrackReferences.load(track, db.sessions().list(), prefs.trackLineDir) }
            .onFailure { android.util.Log.w("Lapboard", "track reference", it) }.getOrNull()
    }

    private suspend fun push(api: Api, t: TrackEntity) {
        val def = t.definition?.let { JSONObject(it) }
        try {
            if (t.serverId == null) {
                val (id, v) = api.createTrack(t.name, def)
                db.tracks().upsert(t.copy(serverId = id, version = v, dirty = false))
            } else {
                val v = api.updateTrack(t.serverId, def, t.version)
                db.tracks().upsert(t.copy(version = v, dirty = false))
            }
        } catch (c: Api.TrackConflict) {
            db.tracks().upsert(t.copy(conflict = c.serverDefinition ?: "null", conflictVersion = c.serverVersion))
        }
    }

    /** Save from the editor and try to sync it. Returns the local id. */
    suspend fun saveTrack(t: TrackEntity): Long = withContext(Dispatchers.IO) {
        val row = t.copy(dirty = true, updatedAt = System.currentTimeMillis(), conflict = null, conflictVersion = null)
        val id = if (row.localId == 0L) db.tracks().insert(row) else row.localId.also { db.tracks().upsert(row) }
        api()?.let { api -> runCatching { push(api, db.tracks().get(id)!!) } }
        id
    }

    /** The 409 dialog: keep the phone's points (overwrite the website) or take the website's. */
    suspend fun resolveConflict(localId: Long, keepMine: Boolean) = withContext(Dispatchers.IO) {
        val t = db.tracks().get(localId) ?: return@withContext
        if (keepMine) {
            val fixed = t.copy(version = t.conflictVersion ?: t.version, conflict = null, conflictVersion = null, dirty = true)
            db.tracks().upsert(fixed)
            api()?.let { runCatching { push(it, fixed) } }
        } else {
            db.tracks().upsert(t.copy(definition = t.conflict?.takeIf { it != "null" }, version = t.conflictVersion ?: t.version, conflict = null, conflictVersion = null, dirty = false))
        }
    }

    /** Adds the app's built-in tracks to the track list, each once (BuiltInTracks). */
    suspend fun seedBuiltInTracks() = withContext(Dispatchers.IO) {
        val seeds = builtIns()
        val before = prefs.seededTracks
        val add = BuiltInTracks.toAdd(seeds, db.tracks().list().map { it.name }, before)
        for (s in add) {
            db.tracks().insert(TrackEntity(serverId = null, name = s.name, definition = s.definition, version = 0, isDefault = false, dirty = true, updatedAt = System.currentTimeMillis()))
        }
        prefs.seededTracks = before + seeds.map { it.name }
    }

    suspend fun deleteLocalTrack(localId: Long) = withContext(Dispatchers.IO) { db.tracks().delete(localId) }

    /* ------------------------------------------------------------ location */

    @SuppressLint("MissingPermission")
    fun lastLocation(): Location? {
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED
        ) return null
        val lm = ctx.getSystemService(LocationManager::class.java) ?: return null
        return lm.getProviders(true).mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }.maxByOrNull { it.time }
    }

    companion object {
        @Volatile private var instance: Repo? = null
        fun get(context: Context): Repo = instance ?: synchronized(this) { instance ?: Repo(context).also { instance = it } }
    }
}
