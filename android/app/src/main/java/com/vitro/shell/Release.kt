package com.vitro.shell

import org.json.JSONArray

internal const val APK_NAME = "Vitro-android.apk"
internal const val MAX_APK_SIZE = 100L * 1024 * 1024
internal data class Release(val tag: String, val size: Long, val digest: String?) {
    val version get() = tag.removePrefix("v")
}

private fun version(tag: String): List<Int>? {
    if (!Regex("v?\\d{1,9}\\.\\d{1,9}\\.\\d{1,9}").matches(tag)) return null
    return tag.removePrefix("v").split('.').map { it.toInt() }
}

// Releases may be published independently. A Windows-only tag must not hide an APK.
internal fun newestApk(releases: JSONArray, installed: String): Release? {
    var best = requireNotNull(version(installed))
    var result: Release? = null
    for (i in 0 until releases.length()) {
        val release = releases.optJSONObject(i) ?: continue
        if (release.optBoolean("draft") || release.optBoolean("prerelease")) continue
        val tag = release.optString("tag_name")
        val next = version(tag) ?: continue
        val first = next.indices.firstOrNull { next[it] != best[it] } ?: continue
        if (next[first] < best[first]) continue
        val assets = release.optJSONArray("assets") ?: continue
        for (j in 0 until assets.length()) {
            val asset = assets.optJSONObject(j) ?: continue
            if (asset.optString("name") != APK_NAME || asset.optString("state") != "uploaded") continue
            val size = asset.optLong("size")
            if (size !in 1L..MAX_APK_SIZE) continue
            val digest = if (asset.isNull("digest")) null else asset.getString("digest")
            result = Release(tag, size, digest)
            best = next
            break
        }
    }
    return result
}
