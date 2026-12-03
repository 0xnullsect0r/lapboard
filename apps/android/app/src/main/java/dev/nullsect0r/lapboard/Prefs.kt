package dev.nullsect0r.lapboard

import android.content.Context

/** Server, device token and sync choices. allowBackup is off, so the token stays on this phone. */
class Prefs(context: Context) {
    private val p = context.getSharedPreferences("lapboard", Context.MODE_PRIVATE)

    var server: String
        get() = p.getString("server", "") ?: ""
        set(v) = p.edit().putString("server", v.trim().trimEnd('/')).apply()
    var token: String
        get() = p.getString("token", "") ?: ""
        set(v) = p.edit().putString("token", v).apply()
    var deviceName: String
        get() = p.getString("device", "") ?: ""
        set(v) = p.edit().putString("device", v).apply()
    var autoSync: Boolean
        get() = p.getBoolean("autoSync", false)
        set(v) = p.edit().putBoolean("autoSync", v).apply()
    var wifiOnly: Boolean
        get() = p.getBoolean("wifiOnly", true)
        set(v) = p.edit().putBoolean("wifiOnly", v).apply()
    var chargingOnly: Boolean
        get() = p.getBoolean("chargingOnly", false)
        set(v) = p.edit().putBoolean("chargingOnly", v).apply()
    var includeVideo: Boolean
        get() = p.getBoolean("includeVideo", true)
        set(v) = p.edit().putBoolean("includeVideo", v).apply()

    val paired get() = server.isNotEmpty() && token.isNotEmpty()

    fun unpair() = p.edit().remove("token").remove("device").apply()
}
