package com.vitro.shell

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import org.json.JSONArray
import java.security.MessageDigest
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
    private var pending: Release? = null
    private var prompt: AlertDialog? = null
    private var busy = false
    private val repository = "Cooreo/Vitro"

    fun stop() { prompt?.dismiss(); worker.shutdownNow() }
    fun resume() {
        val update = pending
        if (update != null) {
            pending = null
            val denied = awaitingPermission && !pm.canRequestPackageInstalls()
            awaitingPermission = false
            if (denied) message("Installation permission not granted") else install(update)
        } else check(false)
    }

    fun about() {
        val last = prefs.getLong("last", 0)
        val status = if (last == 0L) "Not checked yet" else "Last checked: ${java.text.DateFormat.getDateTimeInstance().format(java.util.Date(last))}"
        AlertDialog.Builder(activity).setTitle("Vitro ${installed.versionName}")
            .setMessage("Automatic updates are checked daily.\n$status")
            .setPositiveButton("Check now") { _, _ -> check(true) }
            .setNegativeButton("Close", null).show()
    }

    private fun connection(url: String) = (URL(url).openConnection() as HttpsURLConnection).apply {
        connectTimeout = 12000
        readTimeout = 30000
        setRequestProperty("User-Agent", "Vitro-Android/${installed.versionName}")
    }

    private fun latest(): Release? {
        val api = connection("https://api.github.com/repos/$repository/releases?per_page=100")
        return try {
            val releases = JSONArray(api.inputStream.bufferedReader().use { it.readText() })
            newestApk(releases, requireNotNull(installed.versionName))
        } finally { api.disconnect() }
    }

    private fun check(manual: Boolean) {
        if (busy || prompt?.isShowing == true) {
            if (manual) message("Update check or download already in progress")
            return
        }
        val now = System.currentTimeMillis()
        if (!manual && now - prefs.getLong("last", 0) in 0L until 86400000L) return
        busy = true
        if (manual) message("Checking for updates…")
        worker.execute {
            val result = runCatching { latest() }
            activity.runOnUiThread {
                busy = false
                if (!activity.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) return@runOnUiThread
                val update = result.getOrElse {
                    if (manual) message("Could not check for updates")
                    return@runOnUiThread
                }
                prefs.edit().putLong("last", now).apply()
                if (update != null) {
                    prompt = AlertDialog.Builder(activity).setTitle("Vitro ${update.tag} is available")
                        .setMessage("Download and verify this update? Android will ask before installing.")
                        .setPositiveButton("Update") { _, _ -> download(update) }
                        .setNegativeButton("Later", null).show()
                } else if (manual) message("No newer Android build available")
            }
        }
    }

    private fun download(update: Release) {
        busy = true
        message("Downloading Vitro ${update.tag}…")
        worker.execute {
            val result = runCatching {
                apk.parentFile!!.mkdirs()
                val hash = MessageDigest.getInstance("SHA-256")
                val remote = connection("https://github.com/$repository/releases/download/${update.tag}/$APK_NAME")
                try {
                    remote.inputStream.use { input -> apk.outputStream().use { output ->
                        val buffer = ByteArray(32768)
                        var total = 0
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            total += count
                            require(total <= update.size && !Thread.currentThread().isInterrupted)
                            hash.update(buffer, 0, count)
                            output.write(buffer, 0, count)
                        }
                    } }
                } finally { remote.disconnect() }
                require(apk.length() == update.size)
                if (update.digest != null) {
                    val digest = hash.digest().joinToString("") { "%02x".format(it) }
                    require("sha256:$digest" == update.digest)
                }
                val info = requireNotNull(pm.getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNING_CERTIFICATES))
                require(info.packageName == activity.packageName && info.longVersionCode > installed.longVersionCode)
                require(info.versionName == update.version)
                val expected = installed.signingInfo!!.apkContentsSigners.toSet()
                if (expected.isEmpty() || expected != info.signingInfo!!.apkContentsSigners.toSet()) {
                    throw SecurityException("Signing key mismatch")
                }
            }
            activity.runOnUiThread {
                busy = false
                if (activity.isDestroyed || activity.isFinishing) return@runOnUiThread
                if (result.isFailure) {
                    apk.delete()
                    message(if (result.exceptionOrNull() is SecurityException)
                        "Signing key mismatch. This build cannot update in place. Nothing was installed."
                    else "Update could not be downloaded or verified. Nothing was installed.")
                } else if (activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) install(update)
                else pending = update
            }
        }
    }

    private fun install(update: Release) {
        runCatching {
            if (!pm.canRequestPackageInstalls()) {
                pending = update
                awaitingPermission = true
                activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            } else {
                val uri = FileProvider.getUriForFile(activity, activity.packageName + ".updates", apk)
                activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            }
        }.onFailure { pending = null; awaitingPermission = false; message("Android installer unavailable") }
    }
    private fun message(text: String) = Toast.makeText(activity, text, Toast.LENGTH_LONG).show()
}
