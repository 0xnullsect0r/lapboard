package dev.nullsect0r.lapboard.core

/**
 * Self-update rules (docs/spec/updates.md). Releases are git tags `vX.Y.Z`; CI builds the APK
 * with versionCode = X*10000 + Y*100 + Z, so the tag alone says whether a release is newer.
 */
object AppUpdate {
    private val TAG = Regex("""^v?(\d{1,3})\.(\d{1,2})\.(\d{1,2})$""")

    /** versionCode for a release tag, or null for anything that isn't a plain vX.Y.Z release. */
    fun versionCode(tag: String): Int? {
        val m = TAG.matchEntire(tag.trim()) ?: return null
        val (a, b, c) = m.destructured
        return a.toInt() * 10000 + b.toInt() * 100 + c.toInt()
    }

    /** True when [tag] is a newer release than the installed [installedCode]. Local builds (code 1) never update. */
    fun isNewer(tag: String, installedCode: Int): Boolean {
        if (installedCode <= 1) return false
        val code = versionCode(tag) ?: return false
        return code > installedCode
    }

    /** The release's APK among its asset names: `Lapboard-<version>.apk`, else the only `.apk`. */
    fun pickApk(tag: String, assets: List<String>): String? {
        val want = "Lapboard-${tag.trim().removePrefix("v")}.apk"
        assets.firstOrNull { it == want }?.let { return it }
        return assets.filter { it.endsWith(".apk", ignoreCase = true) }.singleOrNull()
    }

    /** SHA-256 (lowercase hex) of [file] from a `sha256sum`-style SHA256SUMS text, or null. */
    fun sha256For(sums: String, file: String): String? = sums.lineSequence()
        .map { it.trim() }
        .mapNotNull { Regex("""^([0-9a-fA-F]{64})\s+\*?(.+)$""").matchEntire(it) }
        .firstOrNull { it.groupValues[2].trim().substringAfterLast('/') == file }
        ?.groupValues?.get(1)?.lowercase()
}
