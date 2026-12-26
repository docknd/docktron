package com.docknd.docktron

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageInfo
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.security.MessageDigest
import java.util.concurrent.Executors
import javax.net.ssl.SSLException

@InvokeArg
class UpdateArgs {
    var url: String = ""
    var sha256: String = ""
    var mb: Long = 0
    var bytes: Long = 0
    lateinit var onData: Channel
}

/**
 * Docktron's own updates (frontend/src/lib/update.ts finds them): downloads the app from this project's
 * releases on GitHub, and hands it to Android's installer, which asks you. Android itself refuses an
 * update that isn't signed with the key of the app you have.
 */
@TauriPlugin
class UpdatePlugin(private val activity: Activity) : Plugin(activity) {
    private val work = Executors.newSingleThreadExecutor()
    private val file get() = File(activity.cacheDir, "update/Docktron.apk") // private: no other app can change it

    /** The version you have, the kinds of phone chip it runs on, and the version waiting to be installed. */
    @Command
    fun state(invoke: Invoke) {
        val mine = activity.packageManager.getPackageInfo(activity.packageName, 0)
        val waiting = newer(file, mine)
        if (waiting == null) file.delete() // installed already, or half a file
        invoke.resolve(JSObject().apply {
            put("version", mine.versionName)
            put("abis", JSArray().apply { Build.SUPPORTED_ABIS.forEach { put(it) } })
            put("ready", waiting?.versionName ?: "")
        })
    }

    @Command
    fun get(invoke: Invoke) {
        val a = invoke.parseArgs(UpdateArgs::class.java)
        if (!UpdateRules.allowed(a.url, a.sha256)) return invoke.reject("That isn't a Docktron update from docknd/docktron releases, so I won't download it.")
        work.execute {
            val part = File(activity.cacheDir, "update/Docktron.part")
            try {
                part.parentFile?.mkdirs()
                val expected = if (a.bytes > 0) a.bytes else a.mb * 1_000_000
                downloadResumable(a.url, part, expected) { percent ->
                    a.onData.send(JSObject().apply { put("percent", percent) })
                }
                val actual = sha256(part)
                if (actual != a.sha256) {
                    part.delete()
                    return@execute invoke.reject(
                        "Download finished but the file doesn't match GitHub's fingerprint " +
                            "(expected ${a.sha256.take(12)}…, got ${actual.take(12)}…). " +
                            "It was discarded — tap Try again to fetch a fresh copy.",
                    )
                }
                val mine = activity.packageManager.getPackageInfo(activity.packageName, 0)
                if (newer(part, mine) == null) {
                    part.delete()
                    return@execute invoke.reject("The downloaded file isn't a newer Docktron for this phone, so I discarded it.")
                }
                file.delete()
                if (!part.renameTo(file)) {
                    part.copyTo(file, overwrite = true)
                    part.delete()
                }
                invoke.resolve()
            } catch (e: UpdateFailure) {
                // Real cause, in plain words — never a generic "check internet".
                // The .part file stays, so Try again resumes where it stopped.
                invoke.reject(e.message)
            } catch (e: Exception) {
                invoke.reject(UpdateRules.errorMessage("unknown", e.message ?: e.javaClass.simpleName))
            }
        }
    }

    private class UpdateFailure(message: String) : IOException(message)

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    /**
     * Resumable HTTPS download (v0.7.0 updater fix). The old path used
     * Android DownloadManager, hid its failure reason behind a generic
     * "check your internet", aborted after 25s without a byte, and deleted
     * paused downloads on retry — so a big APK on a flaky connection could
     * never finish. Now: manual redirects with an https host allowlist
     * (GitHub 302s to release-assets.githubusercontent.com), Range resume
     * from the kept .part file, generous timeouts, retry with backoff.
     */
    private fun downloadResumable(url: String, part: File, expected: Long, onPercent: (Int) -> Unit) {
        if (expected > UpdateRules.MAX) throw UpdateFailure(UpdateRules.errorMessage("too-big", "${expected / 1_000_000} MB"))
        var lastError: UpdateFailure? = null
        for (attempt in 0..4) {
            try {
                downloadOnce(url, part, expected, onPercent)
                return
            } catch (e: UpdateFailure) {
                lastError = e
                if (!e.retryable) throw e
                if (attempt < 4) Thread.sleep(UpdateRules.backoffMs(attempt))
            }
        }
        throw lastError ?: UpdateFailure(UpdateRules.errorMessage("unknown", "download failed"))
    }

    private val UpdateFailure.retryable: Boolean
        get() = message?.let { UpdateRules.isRetryableMessage(it) } ?: false

    private fun downloadOnce(startUrl: String, part: File, expected: Long, onPercent: (Int) -> Unit) {
        var existing = if (part.exists()) part.length() else 0L
        if (expected > 0 && existing > expected) { part.delete(); existing = 0 }
        // Storage check before starting, with real numbers.
        val needed = (if (expected > 0) expected - existing else 0) + 30_000_000
        val free = activity.cacheDir.usableSpace
        if (free < needed) throw UpdateFailure(UpdateRules.errorMessage("no-space", "${needed / 1_000_000} MB needed, ${free / 1_000_000} MB free"))
        if (expected > 0 && existing == expected) { onPercent(100); return }

        var url = startUrl
        var redirects = 0
        while (true) {
            val parsed = try { URL(url) } catch (_: Exception) {
                throw UpdateFailure(UpdateRules.errorMessage("bad-url", url.take(80)))
            }
            if (parsed.protocol != "https" || !UpdateRules.allowedHost(parsed.host)) {
                throw UpdateFailure(UpdateRules.errorMessage("host-blocked", parsed.host ?: url.take(80)))
            }
            val conn = try {
                (parsed.openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = false
                    connectTimeout = 30_000
                    readTimeout = 60_000
                    setRequestProperty("User-Agent", "Docktron updater")
                    setRequestProperty("Accept", "application/octet-stream")
                    if (existing > 0) setRequestProperty("Range", "bytes=$existing-")
                }
            } catch (e: Exception) {
                throw UpdateFailure(UpdateRules.errorMessage("unknown", e.message ?: "could not connect"))
            }
            val code = try {
                conn.responseCode
            } catch (_: UnknownHostException) {
                throw UpdateFailure(UpdateRules.errorMessage("dns", parsed.host))
            } catch (_: SocketTimeoutException) {
                throw UpdateFailure(UpdateRules.errorMessage("timeout", parsed.host))
            } catch (_: SSLException) {
                throw UpdateFailure(UpdateRules.errorMessage("tls", parsed.host))
            } catch (e: IOException) {
                throw UpdateFailure(UpdateRules.errorMessage("network", e.message ?: parsed.host))
            }
            when {
                code in 301..308 -> {
                    val location = conn.getHeaderField("Location")
                    conn.disconnect()
                    if (location.isNullOrBlank() || ++redirects > 5) {
                        throw UpdateFailure(UpdateRules.errorMessage("http", "$code from ${parsed.host} with no usable redirect"))
                    }
                    url = URL(parsed, location).toString()
                }
                code == 416 && expected > 0 && existing == expected -> { conn.disconnect(); onPercent(100); return }
                code == 200 || code == 206 -> {
                    val append = UpdateRules.resumeAppend(code, existing)
                    if (!append) existing = 0
                    val total = when {
                        expected > 0 -> expected
                        conn.contentLengthLong > 0 -> existing + conn.contentLengthLong
                        else -> 0L
                    }
                    var done = existing
                    var lastPercent = -1
                    try {
                        conn.inputStream.use { input ->
                            FileOutputStream(part, append).use { output ->
                                val buf = ByteArray(64 * 1024)
                                while (true) {
                                    val n = input.read(buf)
                                    if (n < 0) break
                                    output.write(buf, 0, n)
                                    done += n
                                    if (done > UpdateRules.MAX) throw UpdateFailure(UpdateRules.errorMessage("too-big", "${done / 1_000_000} MB"))
                                    if (total > 0) {
                                        val percent = (done * 100 / total).toInt().coerceIn(0, 100)
                                        if (percent != lastPercent) { lastPercent = percent; onPercent(percent) }
                                    }
                                }
                            }
                        }
                    } catch (e: UpdateFailure) {
                        throw e
                    } catch (_: SocketTimeoutException) {
                        throw UpdateFailure(UpdateRules.errorMessage("timeout", "${parsed.host} at ${done / 1_000_000} MB — tap Try again to resume"))
                    } catch (e: IOException) {
                        throw UpdateFailure(UpdateRules.errorMessage("network", "${e.message ?: "connection dropped"} at ${done / 1_000_000} MB — tap Try again to resume"))
                    } finally {
                        conn.disconnect()
                    }
                    if (expected > 0 && done < expected) {
                        throw UpdateFailure(UpdateRules.errorMessage("network", "connection ended at ${done / 1_000_000} of ${expected / 1_000_000} MB — tap Try again to resume"))
                    }
                    onPercent(100)
                    return
                }
                else -> {
                    conn.disconnect()
                    throw UpdateFailure(UpdateRules.errorMessage("http", "$code from ${parsed.host}"))
                }
            }
        }
    }

    /** Android shows its own install screen. The first time, it asks to allow installs from Docktron. */
    @Command
    fun install(invoke: Invoke) {
        if (newer(file, activity.packageManager.getPackageInfo(activity.packageName, 0)) == null) return invoke.reject("Please download the update again.")
        try {
            activity.startActivity(
                Intent(Intent.ACTION_VIEW)
                    .setDataAndType(FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file), "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            invoke.resolve()
        } catch (_: Exception) {
            invoke.reject("Your phone didn't open its installer.")
        }
    }

    /** The app in that file, if it is a newer Docktron. */
    private fun newer(apk: File, mine: PackageInfo): PackageInfo? =
        (if (apk.exists()) activity.packageManager.getPackageArchiveInfo(apk.path, 0) else null)
            ?.takeIf { it.packageName == mine.packageName && PackageInfoCompat.getLongVersionCode(it) > PackageInfoCompat.getLongVersionCode(mine) }
}

object UpdateRules {
    const val MAX = 300_000_000L
    private val FROM = Regex("https://github\\.com/docknd/docktron/releases/download/(?:v|android-v)[0-9A-Za-z.-]+/Docktron[A-Za-z0-9._-]*\\.apk")

    fun ours(url: String) = FROM.matches(url)

    /** Only this project's own Android releases, and only with the fingerprint GitHub gives for the file. */
    fun allowed(url: String, sha256: String) = ours(url) && Regex("[0-9a-f]{64}").matches(sha256)

    /**
     * Hosts a GitHub release download may redirect to (https only).
     * github.com 302s to release-assets.githubusercontent.com (signed,
     * expiring URL); older links used objects.githubusercontent.com.
     */
    fun allowedHost(host: String?): Boolean {
        val h = host?.lowercase() ?: return false
        return h in setOf(
            "github.com",
            "release-assets.githubusercontent.com",
            "objects.githubusercontent.com",
            "objects-origin.githubusercontent.com",
        ) || (h.startsWith("github-production-release-asset") && h.endsWith(".s3.amazonaws.com"))
    }

    /** Append only when the server honoured our Range request (206). */
    fun resumeAppend(status: Int, existingBytes: Long): Boolean =
        status == 206 && existingBytes > 0

    /** Exponential retry backoff: 2s, 4s, 8s, 16s, capped. */
    fun backoffMs(attempt: Int): Long {
        var delay = 2_000L
        repeat(attempt.coerceAtLeast(0)) { delay = minOf(delay * 2, 30_000L) }
        return delay
    }

    fun isRetryableMessage(message: String): Boolean =
        listOf("timed out", "connection", "HTTP 408", "HTTP 429", "HTTP 500", "HTTP 502", "HTTP 503", "HTTP 504")
            .any { message.contains(it, ignoreCase = true) }

    /** Real cause in plain words — never a generic "check your internet". */
    fun errorMessage(kind: String, detail: String): String = when (kind) {
        "http" -> "GitHub's download server answered HTTP $detail. Wait a moment and tap Try again — the download resumes where it stopped."
        "host-blocked" -> "The update tried to download from $detail, which isn't a GitHub release host, so I blocked it for safety."
        "dns" -> "Couldn't find $detail — DNS or connection problem. Check Wi-Fi/data and tap Try again to resume."
        "timeout" -> "Download timed out ($detail). Keep Docktron open and tap Try again — it resumes, it doesn't start over."
        "tls" -> "Secure connection to $detail failed (TLS). Check the phone's date/time is automatic, then tap Try again."
        "network" -> "Download connection problem: $detail."
        "no-space" -> "Not enough space for the update: $detail. Free some space and tap Try again."
        "too-big" -> "That update file is $detail, bigger than Docktron allows, so I stopped it."
        "bad-url" -> "That update address looks wrong ($detail), so I didn't download it."
        else -> "Update download failed: $detail. Tap Try again — it resumes where it stopped."
    }
}
