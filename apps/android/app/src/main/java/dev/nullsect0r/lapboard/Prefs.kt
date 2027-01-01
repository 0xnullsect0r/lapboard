package dev.nullsect0r.lapboard

import android.content.Context
import android.content.SharedPreferences
import dev.nullsect0r.lapboard.core.ServerAddress
import dev.nullsect0r.lapboard.data.Units
import dev.nullsect0r.lapboard.ui.record.RecLayout
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow

/** Server, device token and every Settings choice. allowBackup is off, so the token stays on this phone. */
class Prefs(context: Context) {
    private val ctx = context.applicationContext
    private val p: SharedPreferences = ctx.getSharedPreferences("lapboard", Context.MODE_PRIVATE)

    private fun bool(k: String, d: Boolean) = p.getBoolean(k, d)
    private fun setBool(k: String, v: Boolean) = p.edit().putBoolean(k, v).apply()
    private fun str(k: String, d: String) = p.getString(k, d) ?: d
    private fun setStr(k: String, v: String) = p.edit().putString(k, v).apply()

    /** Built-in track names already added to the track list once (BuiltInTracks). */
    var seededTracks: Set<String>
        get() = p.getStringSet("seededTracks", emptySet())!!.toSet()
        set(v) = p.edit().putStringSet("seededTracks", v).apply()

    // Server (docs/spec/accounts.md "Phone app"): locked to BuildConfig.DEFAULT_SERVER. The
    // "server" key holds a custom server only (the hidden advanced row), or the server an install
    // paired with before the lock; empty = the default.
    /** The server in use. */
    val server: String get() = ServerAddress.effective(str("server", ""), BuildConfig.DEFAULT_SERVER)
    /** What's stored: "" unless a custom server is set. */
    val storedServer: String get() = str("server", "")
    val customServer: Boolean get() = ServerAddress.isCustom(storedServer, BuildConfig.DEFAULT_SERVER)
    /** Version tapped 7 times: Settings shows "Server address (advanced)". */
    var advancedUnlocked: Boolean
        get() = bool("advancedServer", false)
        set(v) = setBool("advancedServer", v)
    val showAdvancedServer: Boolean get() = ServerAddress.showAdvanced(advancedUnlocked, storedServer, BuildConfig.DEFAULT_SERVER)

    /** Set (blank: clear) the custom server. Unpairs when the server in use changes, and returns true then. */
    fun setCustomServer(input: String): Boolean {
        val c = ServerAddress.change(storedServer, input, BuildConfig.DEFAULT_SERVER)
        p.edit().putString("server", c.stored).apply()
        if (c.unpair) unpair()
        return c.unpair
    }

    var token: String
        get() = str("token", "")
        set(v) = setStr("token", v)
    var deviceName: String
        get() = str("device", "")
        set(v) = setStr("device", v)
    val paired get() = token.isNotEmpty()
    /** "Skip for now" on Pair: don't show Pair first again. */
    var pairSkipped: Boolean
        get() = bool("pairSkipped", false)
        set(v) = setBool("pairSkipped", v)

    fun unpair() = p.edit().remove("token").remove("device").apply()

    // Uploads
    /**
     * Sessions whose video the server refused for space (507): session id → the server's text. The
     * video isn't retried (telemetry still uploads) until the user taps "Try the video again".
     */
    private val blocked: SharedPreferences = ctx.getSharedPreferences("lapboard-video-blocked", Context.MODE_PRIVATE)
    fun videoBlocked(id: String): String? = blocked.getString(id, null)
    fun blockVideo(id: String, message: String) = blocked.edit().putString(id, message).apply()
    fun unblockVideo(id: String) = blocked.edit().remove(id).apply()

    var autoUpload: Boolean
        get() = bool("autoUpload", true)
        set(v) = setBool("autoUpload", v)
    var wifiOnly: Boolean
        get() = bool("wifiOnly", true)
        set(v) = setBool("wifiOnly", v)
    var chargingOnly: Boolean
        get() = bool("chargingOnly", false)
        set(v) = setBool("chargingOnly", v)
    var includeVideo: Boolean
        get() = bool("includeVideo", true)
        set(v) = setBool("includeVideo", v)
    var deleteAfterRender: Boolean
        get() = bool("deleteAfterRender", false)
        set(v) = setBool("deleteAfterRender", v)

    // Recording
    var units: Units
        get() = runCatching { Units.valueOf(str("units", Units.MPH.name)) }.getOrDefault(Units.MPH)
        set(v) = setStr("units", v.name)
    var defaultMode: String
        get() = str("defaultMode", "CIRCUIT")
        set(v) = setStr("defaultMode", v)
    var autoDetectTrack: Boolean
        get() = bool("autoDetectTrack", true)
        set(v) = setBool("autoDetectTrack", v)
    var volumeKeys: Boolean
        get() = bool("volumeKeys", true)
        set(v) = setBool("volumeKeys", v)
    var keepScreenOn: Boolean
        get() = bool("keepScreenOn", true)
        set(v) = setBool("keepScreenOn", v)
    var autoStart: Boolean
        get() = bool("autoStart", false)
        set(v) = setBool("autoStart", v)
    var autoStop: Boolean
        get() = bool("autoStop", false)
        set(v) = setBool("autoStop", v)

    /**
     * Livestream (shown as "Livestream" on the Record tab and in Settings; the key keeps its
     * first name): post the drive to the website's Live page once a second while recording.
     */
    var liveTelemetry: Boolean
        get() = bool("liveTelemetry", false)
        set(v) = setBool("liveTelemetry", v)
    /** Livestream → Live video: a camera feed to the Live page (docs/spec/live.md). */
    var liveVideo: Boolean
        get() = bool("liveVideo", true)
        set(v) = setBool("liveVideo", v)
    /** Livestream → Live video quality: a [dev.nullsect0r.lapboard.core.live.LiveChoice] name (AUTO by default). */
    var liveQuality: dev.nullsect0r.lapboard.core.live.LiveChoice
        get() = dev.nullsect0r.lapboard.core.live.LiveChoice.parse(p.getString("liveQuality", null))
        set(v) = setStr("liveQuality", v.name)
    /** Livestream → Live mic. */
    var liveMic: Boolean
        get() = bool("liveMic", true)
        set(v) = setBool("liveMic", v)

    /** Setup screen: chosen track (local id), or -1 for none. */
    var selectedTrack: Long
        get() = p.getLong("selectedTrack", -1)
        set(v) = p.edit().putLong("selectedTrack", v).apply()

    // Recording screen (Settings → Recording screen, or a long-press while recording). The app is
    // dark only, so the old "theme" key is ignored.
    var recLayout: RecLayout
        get() = RecLayout.decode { k -> p.getString(k, null) }
        set(v) { p.edit().apply { v.encode().forEach { (k, x) -> putString(k, x) } }.apply() }

    /** Track lines from the server (GET /api/device/tracks/:id/line), cached for offline recording. */
    val trackLineDir get() = java.io.File(ctx.filesDir, "track-lines")

    /** Planned routes from the server (GET /api/device/tracks/:id/route), cached for offline recording. */
    val trackRouteDir get() = java.io.File(ctx.filesDir, "track-routes")

    // Video defaults
    var video4k: Boolean
        get() = bool("video4k", false)
        set(v) = setBool("video4k", v)
    var videoFps: Int
        get() = p.getInt("videoFps", 30)
        set(v) = p.edit().putInt("videoFps", v).apply()
    var videoOn: Boolean
        get() = bool("videoOn", true)
        set(v) = setBool("videoOn", v)
    var stabilization: Boolean
        get() = bool("stabilization", true)
        set(v) = setBool("stabilization", v)
    var audio: Boolean
        get() = bool("audio", true)
        set(v) = setBool("audio", v)
    var splitAt4Gb: Boolean
        get() = bool("splitAt4Gb", true)
        set(v) = setBool("splitAt4Gb", v)

    // Alerts (stored now; used by the recorder in a later update)
    var toneLap: Boolean
        get() = bool("toneLap", true)
        set(v) = setBool("toneLap", v)
    var toneBest: Boolean
        get() = bool("toneBest", true)
        set(v) = setBool("toneBest", v)
    var speakLap: Boolean
        get() = bool("speakLap", false)
        set(v) = setBool("speakLap", v)
    var speakSectors: Boolean
        get() = bool("speakSectors", false)
        set(v) = setBool("speakSectors", v)

    /** Spoken turn calls from the planned route (docs/spec/navigation.md), off by default. */
    var speakTurns: Boolean
        get() = bool("speakTurns", false)
        set(v) = setBool("speakTurns", v)
    /** Seconds before a corner its call is spoken (3 to 10, default 5). */
    var callLeadS: Int
        get() = p.getInt("callLeadS", 5).coerceIn(3, 10)
        set(v) = p.edit().putInt("callLeadS", v.coerceIn(3, 10)).apply()

    /** Turn calls only for corners up to this grade (1 hairpin … 6 flat; default 4): easy bends stay quiet. */
    var callMaxGrade: Int
        get() = p.getInt("callMaxGrade", 4).coerceIn(1, 6)
        set(v) = p.edit().putInt("callMaxGrade", v.coerceIn(1, 6)).apply()

    // Storage: delete uploaded sessions older than N days (0 = never)
    var cleanupDays: Int
        get() = p.getInt("cleanupDays", 0)
        set(v) = p.edit().putInt("cleanupDays", v).apply()

    // Import: periodic upload of new TrackAddict recordings through Shizuku
    var autoSync: Boolean
        get() = bool("autoSync", false)
        set(v) = setBool("autoSync", v)

    // Navigate mode (docs/spec/navigate.md). Blank = the default; every server is self-hostable.
    /** Vector tiles: a TileJSON URL (OpenMapTiles schema) or pmtiles://https://… / pmtiles://file://… */
    var mapTiles: String
        get() = str("mapTiles", "")
        set(v) = setStr("mapTiles", v.trim())
    /** Font glyphs for map labels ({fontstack} / {range}). */
    var mapGlyphs: String
        get() = str("mapGlyphs", "")
        set(v) = setStr("mapGlyphs", v.trim())
    /** OSRM-compatible routing server (…/route/v1/driving/…). */
    var routingServer: String
        get() = str("routingServer", "")
        set(v) = setStr("routingServer", v.trim())
    /** Nominatim-compatible search server. */
    var searchServer: String
        get() = str("searchServer", "")
        set(v) = setStr("searchServer", v.trim())
    /** Spoken turn-by-turn in Navigate. */
    var navVoice: Boolean
        get() = bool("navVoice", true)
        set(v) = setBool("navVoice", v)

    // Navigate on Blindspot's engine (PLAN-ANDROID-AUTO.md part 1). Defaults keep today's behaviour.
    /** Route option picked first in the preview: "fastest", "fewest" (cameras) or "balanced". */
    var navRouteOption: String
        get() = str("navRouteOption", "fastest").takeIf { it in listOf("fastest", "fewest", "balanced") } ?: "fastest"
        set(v) = setStr("navRouteOption", v)
    /** Online routing and search (the servers below) where no offline region covers the trip. */
    var navOnlineFallback: Boolean
        get() = bool("navOnlineFallback", true)
        set(v) = setBool("navOnlineFallback", v)
    /** Speed-camera alerts on the trip pane (and spoken, with spoken directions on). */
    var navCameraAlerts: Boolean
        get() = bool("navCameraAlerts", false)
        set(v) = setBool("navCameraAlerts", v)
    /** Region pack server (Blindspot's packs, docs/spec/packs.md there); blank = Blindspot's own. */
    var packServer: String
        get() = str("packServer", "")
        set(v) = setStr("packServer", v.trim())
    /** Region downloads wait for Wi-Fi. */
    var packWifiOnly: Boolean
        get() = bool("packWifiOnly", true)
        set(v) = setBool("packWifiOnly", v)

    // Android Auto (PLAN-ANDROID-AUTO.md part 2). Off by default: then the car only says how to turn it on,
    // and nothing on the phone changes. The car screen is view-only: recordings start and stop on the phone.
    var aaEnabled: Boolean
        get() = bool("aaEnabled", false)
        set(v) = setBool("aaEnabled", v)
    /** Track view: sectors coloured by the sector board (purple / green / yellow). */
    var aaSectorColours: Boolean
        get() = bool("aaSectorColours", true)
        set(v) = setBool("aaSectorColours", v)
    var aaDelta: Boolean
        get() = bool("aaDelta", true)
        set(v) = setBool("aaDelta", v)
    var aaLast: Boolean
        get() = bool("aaLast", true)
        set(v) = setBool("aaLast", v)
    var aaBest: Boolean
        get() = bool("aaBest", true)
        set(v) = setBool("aaBest", v)
    var aaSectors: Boolean
        get() = bool("aaSectors", true)
        set(v) = setBool("aaSectors", v)
    var aaCornerNumbers: Boolean
        get() = bool("aaCornerNumbers", true)
        set(v) = setBool("aaCornerNumbers", v)
    /** Track view map: false = the whole track, true = follow the car. */
    var aaTrackFollow: Boolean
        get() = bool("aaTrackFollow", false)
        set(v) = setBool("aaTrackFollow", v)
    /** Navigate's turn-by-turn on the car. */
    var aaNavigate: Boolean
        get() = bool("aaNavigate", true)
        set(v) = setBool("aaNavigate", v)

    /** Emits on every change, so screens recompose with the new values. */
    fun changes(): Flow<Int> = callbackFlow {
        var n = 0
        trySend(n)
        val l = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> trySend(++n) }
        p.registerOnSharedPreferenceChangeListener(l)
        blocked.registerOnSharedPreferenceChangeListener(l)
        awaitClose {
            p.unregisterOnSharedPreferenceChangeListener(l)
            blocked.unregisterOnSharedPreferenceChangeListener(l)
        }
    }
}
