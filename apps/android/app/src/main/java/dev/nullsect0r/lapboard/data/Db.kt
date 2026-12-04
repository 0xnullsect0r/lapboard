package dev.nullsect0r.lapboard.data

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

/**
 * Index of the session folders (sessions/<id>/ is the source of truth; this table is rebuilt from
 * them) plus what the server last said about each session.
 */
@Entity(tableName = "sessions")
data class SessionEntity(
    @PrimaryKey val id: String,
    val base: String,
    val dir: String,
    val startedAt: Long,
    val durationS: Double,
    val mode: String,
    /** Server track id the session was timed against (null = none or a track not yet synced). */
    val trackId: Long?,
    val trackName: String?,
    /** User rename from Session review; null = derived title. */
    val title: String?,
    val laps: Int,
    val bestLapS: Double?,
    val hasVideo: Boolean,
    val interrupted: Boolean,
    /** Recorder warnings, one per line. */
    val warnings: String,
    val csvName: String?,
    val csvSize: Long,
    val videoName: String?,
    val videoSize: Long,
    val totalSize: Long,
    val appVersion: String?,
    val server: String? = null,
    val serverStatus: String? = null,
    val serverVideoStatus: String? = null,
    val serverCsvComplete: Boolean = false,
    val serverVideoComplete: Boolean = false,
    val serverBestLapS: Double? = null,
    val serverCheckedAt: Long = 0,
    /** The server removed the raw video by retention (4 days after the render; accounts.md). */
    @androidx.room.ColumnInfo(defaultValue = "0") val serverVideoRemoved: Boolean = false,
) {
    val displayTrack: String get() = trackName?.takeIf { it.isNotBlank() } ?: when (mode) {
        "RAW" -> "Drive"
        "DRAG" -> "Drag runs"
        "TRAIL" -> "Trail drive"
        else -> "No track"
    }
    val warningList: List<String> get() = warnings.lines().filter { it.isNotBlank() }
}

/** Server tracks cached for live timing, plus tracks made on the phone that aren't synced yet. */
@Entity(tableName = "tracks")
data class TrackEntity(
    @PrimaryKey(autoGenerate = true) val localId: Long = 0,
    val serverId: Long?,
    val name: String,
    /** Definition JSON in the server's shape (TrackJson); null = no timing points. */
    val definition: String?,
    val version: Int,
    val isDefault: Boolean,
    /** Changed on the phone since the last successful sync. */
    val dirty: Boolean,
    val updatedAt: Long,
    /** Server copy kept when a save hit 409, for the "Changed on the website" dialog. */
    val conflict: String? = null,
    val conflictVersion: Int? = null,
)

@Dao
interface SessionDao {
    @Query("SELECT * FROM sessions ORDER BY startedAt DESC")
    fun all(): Flow<List<SessionEntity>>

    @Query("SELECT * FROM sessions ORDER BY startedAt DESC")
    suspend fun list(): List<SessionEntity>

    @Query("SELECT * FROM sessions WHERE id = :id")
    fun byId(id: String): Flow<SessionEntity?>

    @Query("SELECT * FROM sessions WHERE id = :id")
    suspend fun get(id: String): SessionEntity?

    @Upsert
    suspend fun upsert(s: SessionEntity)

    @Upsert
    suspend fun upsertAll(s: List<SessionEntity>)

    @Query("DELETE FROM sessions WHERE id = :id")
    suspend fun delete(id: String)

    @Query("DELETE FROM sessions WHERE id NOT IN (:keep)")
    suspend fun deleteOthers(keep: List<String>)

    @Query("DELETE FROM sessions")
    suspend fun clear()
}

@Dao
interface TrackDao {
    @Query("SELECT * FROM tracks ORDER BY name COLLATE NOCASE")
    fun all(): Flow<List<TrackEntity>>

    @Query("SELECT * FROM tracks ORDER BY name COLLATE NOCASE")
    suspend fun list(): List<TrackEntity>

    @Query("SELECT * FROM tracks WHERE localId = :id")
    fun byId(id: Long): Flow<TrackEntity?>

    @Query("SELECT * FROM tracks WHERE localId = :id")
    suspend fun get(id: Long): TrackEntity?

    @Query("SELECT * FROM tracks WHERE serverId = :id")
    suspend fun byServerId(id: Long): TrackEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(t: TrackEntity): Long

    @Upsert
    suspend fun upsert(t: TrackEntity)

    @Query("DELETE FROM tracks WHERE localId = :id")
    suspend fun delete(id: Long)
}

@Database(entities = [SessionEntity::class, TrackEntity::class], version = 2, exportSchema = false)
abstract class LapboardDb : RoomDatabase() {
    abstract fun sessions(): SessionDao
    abstract fun tracks(): TrackDao

    companion object {
        val MIGRATION_1_2 = object : androidx.room.migration.Migration(1, 2) {
            override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE sessions ADD COLUMN serverVideoRemoved INTEGER NOT NULL DEFAULT 0")
            }
        }

        @Volatile private var instance: LapboardDb? = null
        fun get(context: Context): LapboardDb = instance ?: synchronized(this) {
            instance ?: Room.databaseBuilder(context.applicationContext, LapboardDb::class.java, "lapboard.db")
                // Migrate rather than rebuild here: tracks made on the phone and not yet synced live only in this table.
                .addMigrations(MIGRATION_1_2)
                // The sessions table is an index of the folders and tracks are re-fetched from the
                // server, so a schema change can rebuild rather than migrate.
                .fallbackToDestructiveMigration(dropAllTables = true)
                .build().also { instance = it }
        }
    }
}
