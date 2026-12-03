package dev.nullsect0r.lapboard.ui.common

import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import dev.nullsect0r.lapboard.data.SessionData
import dev.nullsect0r.lapboard.data.SessionEntity
import dev.nullsect0r.lapboard.data.TrackEntity
import dev.nullsect0r.lapboard.data.def
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** The track a session is timed against: its track id, else its track name. */
fun trackFor(s: SessionEntity, tracks: List<TrackEntity>): TrackEntity? =
    tracks.firstOrNull { s.trackId != null && it.serverId == s.trackId }
        ?: s.trackName?.let { n -> tracks.firstOrNull { it.name.equals(n, true) } }

sealed interface Loaded {
    data object Loading : Loaded
    data class Ready(val data: SessionData) : Loaded
    data class Failed(val message: String) : Loaded
}

/** Reads and analyses the session's CSV off the main thread; re-runs when the track or its points change. */
@Composable
fun rememberSessionData(s: SessionEntity?, tracks: List<TrackEntity>, onAnalysed: (suspend (String, Double?, Int) -> Unit)? = null): State<Loaded> {
    val track = s?.let { trackFor(it, tracks) }
    val key = Triple(s?.id, s?.csvName, track?.definition)
    return produceState<Loaded>(Loaded.Loading, key) {
        if (s == null) return@produceState
        val csv = s.csvName?.let { File(s.dir, it) }
        value = if (csv == null || !csv.isFile) Loaded.Failed("This session has no CSV on the phone.")
        else withContext(Dispatchers.Default) {
            runCatching { Loaded.Ready(SessionData.load(csv, track?.def())) }.getOrElse { Loaded.Failed(it.message ?: "Couldn't read the CSV.") }
        }
        (value as? Loaded.Ready)?.data?.takeIf { it.analysis != null }?.let { d ->
            onAnalysed?.invoke(s.id, d.bestLap?.timeS, d.timedLaps.size)
        }
    }
}
