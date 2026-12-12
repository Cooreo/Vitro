package com.vitro.shell

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import org.json.JSONObject
import java.io.File
import java.net.URL
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

/** Checks stable GitHub releases on foreground entry. Installation always goes through Android. */
class Updates(private val activity: MainActivity) {
    private val worker = Executors.newSingleThreadExecutor()
    private val prefs = activity.getSharedPreferences("updates", 0)
    private val pm = activity.packageManager
    private val installed = pm.getPackageInfo(activity.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
    private val apk = File(activity.cacheDir, "updates/Vitro.apk")
    private var awaitingPermission = false
    private var busy = false
    private val repository = "Cooreo/Vitro"

    fun stop() { worker.shutdownNow() }
    fun resume() {
        if (awaitingPermission) {
            awaitingPermission = false
            if (pm.canRequestPackageInstalls()) install() else message("Installation permission not granted")
        } else check(false)
    }

    private fun connection(url: String) = (URL(url).openConnection() as HttpsURLConnection).apply {
        connectTimeout = 12000
        readTimeout = 30000
        setRequestProperty("User-Agent", "Vitro-Android/${installed.versionName}")
    }

    private fun latest(): String? {
        val api = connection("https://api.github.com/repos/$repository/releases/latest")
        val release = try {
            JSONObject(api.inputStream.bufferedReader().use { it.readText() })
        } finally { api.disconnect() }
        val tag = release.getString("tag_name")
        if (!Regex("v?\\d+\\.\\d+\\.\\d+").matches(tag)) return null
        val next = tag.removePrefix("v").split('.').map { it.toInt() }
        val current = installed.versionName!!.split('.').map { it.toInt() }
        val difference = next.indices.firstOrNull { next[it] != current[it] } ?: return null
        if (next[difference] < current[difference]) return null
        val assets = release.getJSONArray("assets")
        return tag.takeIf { (0 until assets.length()).any { assets.getJSONObject(it).getString("name") == "Vitro-android.apk" } }
    }

    fun check(manual: Boolean) {
        if (busy) return
        val now = System.currentTimeMillis()
        if (!manual && now - prefs.getLong("last", 0) in 0L until 86400000L) return
        busy = true
        if (manual) message("Checking for updates…")
        worker.execute {
            val result = runCatching { latest() }
            activity.runOnUiThread {
                busy = false
                if (!activity.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) return@runOnUiThread
                val tag = result.getOrElse {
                    if (manual) message("Could not check for updates")
                    return@runOnUiThread
                }
                prefs.edit().putLong("last", now).apply()
                if (tag != null) {
                    AlertDialog.Builder(activity).setTitle("Vitro $tag is available")
                        .setMessage("Download and verify this update? Android will ask before installing.")
                        .setPositiveButton("Update") { _, _ -> download(tag) }
                        .setNegativeButton("Later", null).show()
                } else if (manual) message("No newer Android build available")
            }
        }
    }

    private fun download(tag: String) {
        busy = true
        message("Downloading Vitro $tag…")
        worker.execute {
            val result = runCatching {
                apk.parentFile!!.mkdirs()
                val remote = connection("https://github.com/$repository/releases/download/$tag/Vitro-android.apk")
                try {
                    remote.inputStream.use { input -> apk.outputStream().use { output ->
                        val buffer = ByteArray(32768)
                        var total = 0
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            total += count
                            require(total <= 100 * 1024 * 1024 && !Thread.currentThread().isInterrupted)
                            output.write(buffer, 0, count)
                        }
                    } }
                } finally { remote.disconnect() }
                val info = requireNotNull(pm.getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNING_CERTIFICATES))
                require(info.packageName == activity.packageName && info.longVersionCode > installed.longVersionCode)
                require(info.versionName == tag.removePrefix("v"))
                val expected = installed.signingInfo!!.apkContentsSigners.toSet()
                require(expected.isNotEmpty() && expected == info.signingInfo!!.apkContentsSigners.toSet())
            }
            activity.runOnUiThread {
                busy = false
                if (activity.isDestroyed || activity.isFinishing) return@runOnUiThread
                if (result.isFailure) {
                    apk.delete()
                    message("Update could not be downloaded or verified. Nothing was installed.")
                } else install()
            }
        }
    }

    private fun install() {
        runCatching {
            if (!pm.canRequestPackageInstalls()) {
                awaitingPermission = true
                activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            } else {
                val uri = FileProvider.getUriForFile(activity, activity.packageName + ".updates", apk)
                activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            }
        }.onFailure { message("Android installer unavailable") }
    }
    private fun message(text: String) = Toast.makeText(activity, text, Toast.LENGTH_LONG).show()
}
