package com.docknd.docktron

import android.Manifest
import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.llamatik.library.platform.LlamaBridge
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import java.security.MessageDigest
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class AlarmScheduleArgs {
    var id: String = ""
    var title: String = ""
    var body: String = ""
    var atMillis: Long = 0
    var repeat: String = "none"
}

@InvokeArg
class AlarmIdArgs {
    var id: String = ""
}

@InvokeArg
class WakeArgs {
    var phrase: String = ""
    var engine: String = "kws"
    var sensitivity: Float = 0.5f
    var autoOffMinutes: Int = 0
    var greeting: String = ""
}

@InvokeArg
class GgufDownloadArgs {
    var url: String = ""
    var name: String = ""
    var sha256: String = "" // published hash of the exact file; "" = no check
    var sizeBytes: Long = 0 // exact expected size; 0 = unknown
}

@InvokeArg
class GgufNameArgs {
    var name: String = ""
}

@InvokeArg
class GgufChatArgs {
    var prompt: String = ""
    var name: String = "" // optional: defaults to the loaded / first model
}

@InvokeArg
class ExtraVaultSetArgs {
    var key: String = ""
    var value: String = ""
}

@InvokeArg
class ExtraVaultKeyArgs {
    var key: String = ""
}

@InvokeArg
class WidgetBriefArgs {
    var name: String = ""
    var brief: String = ""
}

/**
 * Docktron extras (v0.3.0), plugin "docktronextra":
 *  - alarmSchedule / alarmCancel / alarmStatus / alarmAllow: exact reminders
 *    via AlarmManager (see AlarmReceiver.kt).
 *  - wakeStart / wakeStop / wakeStatus / wakeModelDownload: opt-in wake
 *    phrase, on-device KWS by default (see WakeService.kt, WakeKws.kt).
 *  - ggufDownload / ggufStatus / ggufChat / ggufDelete: GGUF models on the
 *    phone via Llamatik (llama.cpp), stored in filesDir/models.
 *  - vaultSet / vaultGet / vaultDelete: per-key secrets in SharedPreferences,
 *    AES/GCM encrypted with an Android Keystore key.
 *  - widgetBrief: push assistant name + brief line to the home-screen widget.
 */
@TauriPlugin(
    permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")]
)
class ExtraPlugin(private val activity: Activity) : Plugin(activity) {
    private val work = Executors.newCachedThreadPool()
    private val ggufWork = Executors.newSingleThreadExecutor()
    private val ggufLock = Any()
    @Volatile private var loadedModel: String = ""
    // Live GGUF download progress, polled by the model manager (v0.6.0).
    @Volatile private var dlName: String = ""
    @Volatile private var dlDone: Long = 0
    @Volatile private var dlTotal: Long = 0
    @Volatile private var dlState: String = "idle"
    @Volatile private var pendingWakePhrase: String = WakeService.DEFAULT_PHRASE
    @Volatile private var pendingWakeEngine: String = WakeService.ENGINE_KWS
    @Volatile private var pendingWakeSensitivity: Float = 0.5f
    @Volatile private var pendingWakeAutoOff: Int = 0
    @Volatile private var pendingWakeGreeting: String = ""

    // ---------------------------------------------------------------- alarms
    @Command
    fun alarmSchedule(invoke: Invoke) {
        val args = invoke.parseArgs(AlarmScheduleArgs::class.java)
        if (args.id.isBlank()) return invoke.reject("Alarm needs an id")
        if (args.atMillis <= 0) return invoke.reject("Alarm needs a time")
        val exact = DocktronAlarms.schedule(
            activity, args.id, args.title, args.body, args.atMillis, args.repeat,
        )
        invoke.resolve(JSObject().apply {
            put("ok", true)
            put("exact", exact)
        })
    }

    @Command
    fun alarmCancel(invoke: Invoke) {
        val args = invoke.parseArgs(AlarmIdArgs::class.java)
        if (args.id.isNotBlank()) DocktronAlarms.cancel(activity, args.id)
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun alarmStatus(invoke: Invoke) {
        invoke.resolve(JSObject().apply {
            put("exactAllowed", DocktronAlarms.exactAllowed(activity))
        })
    }

    /** Android's "Alarms & reminders" page for Docktron, where exact alarms are allowed. */
    @Command
    fun alarmAllow(invoke: Invoke) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                activity.startActivity(
                    Intent(
                        Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                        Uri.parse("package:" + activity.packageName),
                    ),
                )
            }
        } catch (_: Exception) {
            try {
                activity.startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + activity.packageName),
                    ),
                )
            } catch (_: Exception) { }
        }
        invoke.resolve(JSObject().apply {
            put("exactAllowed", DocktronAlarms.exactAllowed(activity))
        })
    }

    // ---------------------------------------------------------------- wake phrase
    @Command
    fun wakeStart(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(WakeArgs::class.java)
        } catch (_: Exception) {
            WakeArgs()
        }
        pendingWakePhrase = args.phrase.takeIf { it.isNotBlank() } ?: WakeService.DEFAULT_PHRASE
        pendingWakeEngine = if (args.engine == WakeService.ENGINE_RECOGNISER) {
            WakeService.ENGINE_RECOGNISER
        } else {
            WakeService.ENGINE_KWS
        }
        pendingWakeSensitivity = args.sensitivity.coerceIn(0f, 1f)
        pendingWakeAutoOff = args.autoOffMinutes.coerceAtLeast(0)
        pendingWakeGreeting = args.greeting
        if (pendingWakeEngine == WakeService.ENGINE_KWS && !WakeKws.isReady(activity)) {
            return invoke.reject("Download the wake-word model first (about 16 MB, one time)")
        }
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", invoke, "wakeMicAnswered")
            return
        }
        startWake(invoke)
    }

    @PermissionCallback
    private fun wakeMicAnswered(invoke: Invoke) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) startWake(invoke)
        else invoke.reject("Microphone permission denied")
    }

    private fun startWake(invoke: Invoke) {
        val intent = Intent(activity, WakeService::class.java).apply {
            action = WakeService.ACTION_START
            putExtra(WakeService.EXTRA_PHRASE, pendingWakePhrase)
            putExtra(WakeService.EXTRA_ENGINE, pendingWakeEngine)
            putExtra(WakeService.EXTRA_SENSITIVITY, pendingWakeSensitivity)
            putExtra(WakeService.EXTRA_AUTO_OFF, pendingWakeAutoOff)
            putExtra(WakeService.EXTRA_GREETING, pendingWakeGreeting)
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                activity.startForegroundService(intent)
            } else {
                activity.startService(intent)
            }
        } catch (e: Exception) {
            return invoke.reject("Wake phrase couldn't start on this phone")
        }
        invoke.resolve(JSObject().apply {
            put("state", "listening")
            put("phrase", pendingWakePhrase)
            put("engine", pendingWakeEngine)
        })
    }

    @Command
    fun wakeStop(invoke: Invoke) {
        try {
            activity.startService(
                Intent(activity, WakeService::class.java).apply { action = WakeService.ACTION_STOP },
            )
        } catch (_: Exception) { }
        activity.stopService(Intent(activity, WakeService::class.java))
        invoke.resolve(JSObject().apply { put("state", "stopped") })
    }

    @Command
    fun wakeStatus(invoke: Invoke) {
        invoke.resolve(JSObject().apply {
            put("state", WakeService.state)
            put("phrase", WakeService.currentPhrase)
            put("engine", WakeService.currentEngine)
            put("level", WakeService.level.toDouble())
            put("detections", WakeService.detections)
            put("lastDetectionAt", WakeService.lastDetectionAt)
            put("lastKeyword", WakeService.lastKeyword)
            put("modelReady", WakeKws.isReady(activity))
            put("modelState", WakeKws.downloadState)
            put("modelDone", WakeKws.downloadDone)
            put("modelTotal", WakeKws.MODEL_BYTES)
            put("modelError", WakeKws.downloadError)
        })
    }

    /** Wake/assist summon waiting for the app; reading it clears it. */
    @Command
    fun wakePending(invoke: Invoke) {
        val action = WakeService.pendingAction
        val at = WakeService.pendingAt
        if (action == WakeService.PENDING_WAKE || action == WakeService.PENDING_ASSIST) {
            WakeService.pendingAction = ""
        }
        invoke.resolve(JSObject().apply {
            put("action", action)
            put("at", at)
        })
    }

    /** Is Docktron the phone's default assistant? */
    @Command
    fun assistantStatus(invoke: Invoke) {
        var held = false
        var available = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val rm = activity.getSystemService(android.app.role.RoleManager::class.java)
            available = rm?.isRoleAvailable(android.app.role.RoleManager.ROLE_ASSISTANT) == true
            held = rm?.isRoleHeld(android.app.role.RoleManager.ROLE_ASSISTANT) == true
        }
        invoke.resolve(JSObject().apply {
            put("held", held)
            put("available", available)
        })
    }

    /** Ask Android to make Docktron the default assistant (system dialog). */
    @Command
    fun assistantRequest(invoke: Invoke) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val rm = activity.getSystemService(android.app.role.RoleManager::class.java)
                if (rm != null && rm.isRoleAvailable(android.app.role.RoleManager.ROLE_ASSISTANT) &&
                    !rm.isRoleHeld(android.app.role.RoleManager.ROLE_ASSISTANT)
                ) {
                    @Suppress("DEPRECATION")
                    activity.startActivityForResult(
                        rm.createRequestRoleIntent(android.app.role.RoleManager.ROLE_ASSISTANT),
                        7201,
                    )
                }
            } else {
                activity.startActivity(
                    Intent(Settings.ACTION_VOICE_INPUT_SETTINGS),
                )
            }
        } catch (_: Exception) {
            try {
                activity.startActivity(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS))
            } catch (_: Exception) { }
        }
        assistantStatus(invoke)
    }

    /** Download the on-device wake-word model (~16 MB, checksum-verified). */
    @Command
    fun wakeModelDownload(invoke: Invoke) {
        if (WakeKws.isReady(activity)) {
            return invoke.resolve(JSObject().apply { put("state", "done") })
        }
        work.execute { WakeKws.download(activity) }
        invoke.resolve(JSObject().apply { put("state", "downloading") })
    }

    // ---------------------------------------------------------------- GGUF (Llamatik)
    private fun modelsDir(): File = File(activity.filesDir, "models").apply { mkdirs() }

    /** Model names are plain file names — never a path out of filesDir/models. */
    private fun safeModelName(name: String): String? {
        val base = File(name.trim()).name
        return base.takeIf { it.isNotBlank() && it != "." && it != ".." }
    }

    private fun modelNames(): List<String> =
        modelsDir().listFiles()
            ?.filter { it.isFile && it.name.endsWith(".gguf", ignoreCase = true) }
            ?.map { it.name }
            ?.sorted()
            ?: emptyList()

    /** Real device RAM + installed app size, for model tiers and the self-test. */
    @Command
    fun deviceInfo(invoke: Invoke) {
        val info = ActivityManager.MemoryInfo().also {
            (activity.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(it)
        }
        val appBytes = try {
            File(activity.applicationInfo.sourceDir).length()
        } catch (_: Exception) { 0L }
        invoke.resolve(JSObject().apply {
            put("totalRamBytes", info.totalMem)
            put("availRamBytes", info.availMem)
            put("lowMemory", info.lowMemory)
            put("appBytes", appBytes)
            put("freeBytes", activity.filesDir.usableSpace)
        })
    }

    @Command
    fun ggufProgress(invoke: Invoke) {
        invoke.resolve(JSObject().apply {
            put("name", dlName)
            put("downloaded", dlDone)
            put("total", dlTotal)
            put("state", dlState)
        })
    }

    /** Hot-swap: load a downloaded model now, unloading the previous one. */
    @Command
    fun ggufLoad(invoke: Invoke) {
        val args = invoke.parseArgs(GgufNameArgs::class.java)
        val name = safeModelName(args.name) ?: return invoke.reject("Model needs a name")
        ggufWork.execute {
            synchronized(ggufLock) {
                try {
                    val file = File(modelsDir(), name)
                    if (!file.exists()) return@execute invoke.reject("That model is not downloaded yet")
                    if (loadedModel != name) {
                        if (!LlamaBridge.initGenerateModel(file.absolutePath)) {
                            loadedModel = ""
                            return@execute invoke.reject("That model couldn't load on this phone. Try a smaller one — instant commands still work.")
                        }
                        loadedModel = name
                        activity.getSharedPreferences(GGUF_PREFS, Context.MODE_PRIVATE).edit()
                            .putString(KEY_LAST_MODEL, name).apply()
                    }
                    invoke.resolve(JSObject().apply { put("ok", true); put("loaded", name) })
                } catch (e: Throwable) {
                    // OutOfMemoryError is an Error, not an Exception: catch both.
                    loadedModel = ""
                    invoke.reject("That model ran out of memory on this phone. Try a smaller one — instant commands still work.")
                }
            }
        }
    }

    @Command
    fun ggufDownload(invoke: Invoke) {
        val args = invoke.parseArgs(GgufDownloadArgs::class.java)
        val name = safeModelName(args.name) ?: return invoke.reject("Model needs a name")
        val uri = Uri.parse(args.url)
        if (uri.scheme != "https" && uri.scheme != "http") {
            return invoke.reject("Model address must start with https://")
        }
        dlName = name; dlDone = 0; dlTotal = args.sizeBytes; dlState = "downloading"
        ggufWork.execute {
            val target = File(modelsDir(), name)
            val part = File(modelsDir(), "$name.part")
            var conn: HttpURLConnection? = null
            try {
                conn = URL(args.url).openConnection() as HttpURLConnection
                conn.connectTimeout = 20_000
                conn.readTimeout = 120_000
                conn.instanceFollowRedirects = true
                conn.setRequestProperty("User-Agent", "Docktron")
                val code = conn.responseCode
                if (code !in 200..299) {
                    part.delete()
                    return@execute invoke.reject("Download failed ($code)")
                }
                if (dlTotal <= 0) dlTotal = conn.contentLengthLong.coerceAtLeast(0)
                var bytes = 0L
                val digest = MessageDigest.getInstance("SHA-256")
                conn.inputStream.use { input ->
                    part.outputStream().use { output ->
                        val buffer = ByteArray(128 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read < 0) break
                            output.write(buffer, 0, read)
                            digest.update(buffer, 0, read)
                            bytes += read
                            dlDone = bytes
                        }
                    }
                }
                // Only the exact published file is ever loaded (v0.6.0).
                if (args.sizeBytes > 0 && bytes != args.sizeBytes) {
                    part.delete(); dlState = "failed"
                    return@execute invoke.reject("Download was incomplete ($bytes of ${args.sizeBytes} bytes). Try again on Wi-Fi.")
                }
                if (args.sha256.isNotBlank()) {
                    val got = digest.digest().joinToString("") { "%02x".format(it) }
                    if (!got.equals(args.sha256, ignoreCase = true)) {
                        part.delete(); dlState = "failed"
                        return@execute invoke.reject("Download did not match its published checksum, so it was deleted. Try again on Wi-Fi.")
                    }
                }
                if (target.exists()) target.delete()
                if (!part.renameTo(target)) {
                    part.copyTo(target, overwrite = true)
                    part.delete()
                }
                activity.getSharedPreferences(GGUF_PREFS, Context.MODE_PRIVATE).edit()
                    .putString(KEY_LAST_MODEL, name)
                    .apply()
                dlState = "done"
                invoke.resolve(JSObject().apply {
                    put("ok", true)
                    put("bytes", bytes)
                    put("name", name)
                    put("verified", args.sha256.isNotBlank())
                })
            } catch (e: Exception) {
                part.delete(); dlState = "failed"
                invoke.reject("Download stopped. Check your internet and try again.")
            } finally {
                conn?.disconnect()
            }
        }
    }

    @Command
    fun ggufStatus(invoke: Invoke) {
        val names = modelNames()
        val loaded = loadedModel.takeIf { it in names } ?: ""
        invoke.resolve(JSObject().apply {
            put("models", JSArray().apply { names.forEach { put(it) } })
            put("loaded", loaded)
        })
    }

    @Command
    fun ggufChat(invoke: Invoke) {
        val args = invoke.parseArgs(GgufChatArgs::class.java)
        if (args.prompt.isBlank()) return invoke.reject("Nothing to ask the model")
        ggufWork.execute {
            synchronized(ggufLock) {
                try {
                    val names = modelNames()
                    if (names.isEmpty()) {
                        return@execute invoke.reject("No GGUF model on this phone yet")
                    }
                    val wanted = safeModelName(args.name)
                    val last = activity.getSharedPreferences(GGUF_PREFS, Context.MODE_PRIVATE)
                        .getString(KEY_LAST_MODEL, null)
                    val name = when {
                        wanted != null && wanted in names -> wanted
                        loadedModel in names -> loadedModel
                        last != null && last in names -> last
                        else -> names.first()
                    }
                    val file = File(modelsDir(), name)
                    if (loadedModel != name) {
                        if (!LlamaBridge.initGenerateModel(file.absolutePath)) {
                            loadedModel = ""
                            return@execute invoke.reject("That GGUF model couldn't load on this phone")
                        }
                        loadedModel = name
                        activity.getSharedPreferences(GGUF_PREFS, Context.MODE_PRIVATE).edit()
                            .putString(KEY_LAST_MODEL, name)
                            .apply()
                    }
                    val text = LlamaBridge.generate(args.prompt)
                    invoke.resolve(JSObject().apply {
                        put("text", text.trim())
                        put("model", name)
                    })
                } catch (e: Throwable) {
                    // Includes OutOfMemoryError: unload and say so plainly.
                    // The caller falls back to the smallest downloaded model.
                    loadedModel = ""
                    invoke.reject("The on-phone model ran out of memory or couldn't answer on this phone.")
                }
            }
        }
    }

    @Command
    fun ggufDelete(invoke: Invoke) {
        val args = invoke.parseArgs(GgufNameArgs::class.java)
        val name = safeModelName(args.name) ?: return invoke.reject("Model needs a name")
        ggufWork.execute {
            synchronized(ggufLock) {
                val file = File(modelsDir(), name)
                val existed = file.exists()
                if (existed) file.delete()
                File(modelsDir(), "$name.part").delete()
                if (loadedModel == name) loadedModel = ""
                invoke.resolve(JSObject().apply {
                    put("ok", true)
                    put("deleted", existed)
                })
            }
        }
    }

    // ---------------------------------------------------------------- vault (Keystore AES/GCM)
    private val vaultPrefs by lazy {
        activity.getSharedPreferences("docktron_extra_vault", Context.MODE_PRIVATE)
    }
    private val vaultLock = Any()

    private fun vaultKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(VAULT_ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(
                VAULT_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    /** Pref key for one vault entry: a hash, so entry names aren't readable at rest. */
    private fun vaultSlot(key: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(key.toByteArray(Charsets.UTF_8))
        return "v_" + digest.joinToString("") { "%02x".format(it) }
    }

    @Command
    fun vaultSet(invoke: Invoke) {
        val args = invoke.parseArgs(ExtraVaultSetArgs::class.java)
        if (args.key.isBlank()) return invoke.reject("Vault entry needs a key")
        work.execute {
            synchronized(vaultLock) {
                try {
                    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                    cipher.init(Cipher.ENCRYPT_MODE, vaultKey())
                    val ct = cipher.doFinal(args.value.toByteArray(Charsets.UTF_8))
                    val slot = vaultSlot(args.key)
                    vaultPrefs.edit()
                        .putString(slot + "_iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                        .putString(slot + "_ct", Base64.encodeToString(ct, Base64.NO_WRAP))
                        .apply()
                    invoke.resolve(JSObject().apply { put("ok", true) })
                } catch (e: Exception) {
                    invoke.reject(e.javaClass.simpleName)
                }
            }
        }
    }

    @Command
    fun vaultGet(invoke: Invoke) {
        val args = invoke.parseArgs(ExtraVaultKeyArgs::class.java)
        work.execute {
            synchronized(vaultLock) {
                var value = ""
                try {
                    val slot = vaultSlot(args.key)
                    val ivB64 = vaultPrefs.getString(slot + "_iv", null)
                    val ctB64 = vaultPrefs.getString(slot + "_ct", null)
                    if (!ivB64.isNullOrEmpty() && !ctB64.isNullOrEmpty()) {
                        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                        cipher.init(
                            Cipher.DECRYPT_MODE,
                            vaultKey(),
                            GCMParameterSpec(128, Base64.decode(ivB64, Base64.NO_WRAP)),
                        )
                        value = String(
                            cipher.doFinal(Base64.decode(ctB64, Base64.NO_WRAP)),
                            Charsets.UTF_8,
                        )
                    }
                } catch (_: Exception) {
                    value = ""
                }
                invoke.resolve(JSObject().apply { put("value", value) })
            }
        }
    }

    @Command
    fun vaultDelete(invoke: Invoke) {
        val args = invoke.parseArgs(ExtraVaultKeyArgs::class.java)
        work.execute {
            synchronized(vaultLock) {
                val slot = vaultSlot(args.key)
                vaultPrefs.edit()
                    .remove(slot + "_iv")
                    .remove(slot + "_ct")
                    .apply()
                invoke.resolve(JSObject().apply { put("ok", true) })
            }
        }
    }

    // ---------------------------------------------------------------- widget
    @Command
    fun widgetBrief(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(WidgetBriefArgs::class.java)
        } catch (_: Exception) {
            WidgetBriefArgs()
        }
        activity.getSharedPreferences(DocktronWidgetProvider.PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(DocktronWidgetProvider.KEY_NAME, args.name)
            .putString(DocktronWidgetProvider.KEY_BRIEF, args.brief)
            .apply()
        try {
            DocktronWidgetProvider.updateAll(activity)
        } catch (_: Exception) { }
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    override fun onDestroy() {
        work.shutdownNow()
        // Leave ggufWork alone: a model mid-generation shouldn't be cut off
        // by the plugin lifecycle; its thread is a daemon-less pool thread
        // that finishes the current answer and then idles with the process.
        super.onDestroy()
    }

    private companion object {
        const val GGUF_PREFS = "docktron_gguf"
        const val KEY_LAST_MODEL = "lastModel"
        const val VAULT_ALIAS = "com.docknd.docktron.extra.vault"
    }
}
