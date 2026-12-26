package com.docknd.docktron

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.util.Base64
import android.webkit.WebView
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.zxing.BinaryBitmap
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONArray
import org.json.JSONObject

@InvokeArg
class ListenArgs {
    var lang: String = "en-GB"
    var onData: Channel? = null
}
@InvokeArg
class AecArgs { var enabled: Boolean = false }

@InvokeArg
class SpeakArgs {
    var text: String = ""
    var lang: String = "en-GB"
    var male: Boolean = true
    var voiceName: String = "" // "" = standard UK/US voice, auto
    var rate: Float = 1f
}

@InvokeArg
class QrArgs {
    var gray: String = "" // base64, one brightness byte per pixel
    var width: Int = 0
}

/**
 * The phone's own ears and voice for the Docktron HUD (Android's WebView has no
 * Web Speech API). listen: one sentence via SpeechRecognizer. speak: Android
 * TextToSpeech, resolved when the sentence finishes. stop: cut both off.
 * qr: the text of a QR code in one camera picture (Android's web BarcodeDetector
 * needs a Google module many phones lack, and then silently finds nothing).
 * Nothing here talks to the network itself; Android's recognizer may.
 */
@TauriPlugin(
    permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")]
)
class VoicePlugin(private val activity: Activity) : Plugin(activity) {
    private var recognizer: SpeechRecognizer? = null
    private var pending: Invoke? = null // the listen call still waiting for a sentence
    private var pendingOwner: String = MicRules.OWNER_PUSH_TO_TALK
    private var eventChannel: Channel? = null
    private fun emit(type: String, text: String = "", db: Double = VoiceEngine.rmsDb, vad: Boolean = VoiceEngine.vadSpeech) {
        try { eventChannel?.send(JSObject().apply { put("type", type); put("text", text); put("db", db); put("vad", vad) }) } catch (_: Exception) {}
    }
    private var requestedOwner: String = MicRules.OWNER_PUSH_TO_TALK
    private var attempts = 0 // retryable recogniser errors in this session
    private var triedUsFallback = false
    @Volatile private var lastStartAt = 0L // debounce rapid restarts (error 10)
    @Volatile private var offlineStop = false
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val chosen = ConcurrentHashMap<String, Voice>() // looked up once: a phone has hundreds of voices
    private val broken = ConcurrentHashMap.newKeySet<String>() // voices that failed since the app opened
    private val sentences = ConcurrentHashMap<String, Pair<SpeakArgs, Voice?>>() // what is being said, in which chosen voice
    @Volatile private var using: Voice? = null
    @Volatile private var onlineAgain = 0L // no internet: leave the online voices alone until then
    private val speaking = ConcurrentHashMap<String, Invoke>()

    override fun load(webView: WebView) {
        tts = TextToSpeech(activity) { status ->
            ttsReady = status == TextToSpeech.SUCCESS
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String) {}
                override fun onDone(id: String) = finish(id)
                @Deprecated("Deprecated in Java")
                override fun onError(id: String) = failed(id)
                override fun onStop(id: String, interrupted: Boolean) = finish(id)
            })
        }
    }

    @Command
    fun listen(invoke: Invoke) = listenInternal(invoke, MicRules.OWNER_PUSH_TO_TALK)

    /** Self-test mic test: same single-owner path, plain-words result. */
    @Command
    fun micTest(invoke: Invoke) = listenInternal(invoke, MicRules.OWNER_TEST)

    /** Recogniser owner + wake + permission status for the self-test. */
    @Command
    fun micStatus(invoke: Invoke) {
        invoke.resolve(JSObject().apply {
            put("owner", MicGate.owner)
            put("ownerStatus", MicGate.status())
            put("wakeState", WakeService.state)
            put("wakeEngine", WakeService.currentEngine)
            put("wakePaused", MicGate.wakeMustPause())
            put("permission", getPermissionState("microphone")?.name?.lowercase() ?: "unknown")
            put("recogniserAvailable", SpeechRecognizer.isRecognitionAvailable(activity))
            put("offlineReady", WakeKws.isReady(activity))
            put("offlineDownloadState", WakeKws.downloadState)
            put("offlineDownloadDone", WakeKws.downloadDone)
            put("offlineDownloadTotal", WakeKws.MODEL_BYTES)
        })
    }

    /** Deep link to Docktron's Android app settings (mic permission). */
    @Command
    fun openMicSettings(invoke: Invoke) {
        try {
            activity.startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + activity.packageName))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            invoke.resolve(JSObject().apply { put("said", "Opened Android settings — Permissions, Microphone, Allow.") })
        } catch (_: Exception) {
            invoke.reject("Couldn't open Android settings. Go to Settings, Apps, Docktron, Permissions, Microphone.")
        }
    }

    private fun listenInternal(invoke: Invoke, owner: String) {
        requestedOwner = owner
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", invoke, "micAnswered")
            return
        }
        startListening(invoke, owner)
    }

    @PermissionCallback
    private fun micAnswered(invoke: Invoke) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) startListening(invoke, requestedOwner)
        else invoke.reject(MicRules.errorMessage(9))
    }

    private fun startListening(invoke: Invoke, owner: String) {
        val args = invoke.parseArgs(ListenArgs::class.java)
        eventChannel = args.onData
        // P1: offline engine first — real AudioRecord frames, RMS, Silero/energy
        // VAD and streaming partials. System recogniser is the explicit fallback.
        if (WakeKws.isReady(activity)) {
            activity.runOnUiThread {
                if (pending != null) { answer(pending, "") }
                pending = invoke; pendingOwner = owner
                VoiceEngine.listener = object : VoiceEngine.Listener {
                    override fun onEvent(type: String, text: String, db: Double, vad: Boolean) = emit(type, text, db, vad)
                    override fun onFinal(text: String) { activity.runOnUiThread { answer(invoke, text) } }
                    override fun onWake(keyword: String) {}
                    override fun onDone(ok: Boolean, said: String) {
                        if (!ok) activity.runOnUiThread { if (pending === invoke) { pending = null; invoke.reject(said) } }
                    }
                }
                VoiceEngine.start(activity, VoiceEngine.MODE_LISTEN)
            }
            return
        }
        activity.runOnUiThread {
            // Single recogniser owner: push-to-talk pauses the wake loop
            // (WakeService polls MicGate) instead of competing with it —
            // that competition was the v0.3.1 "error 10" failure.
            MicGate.acquire(owner)
            if (pending != null) {
                destroyRecognizer()
                answer(pending, "") // a newer listen replaces it
                MicGate.acquire(owner)
            }
            pending = invoke
            pendingOwner = owner
            attempts = 0
            triedUsFallback = false
            offlineStop = false
            if (!SpeechRecognizer.isRecognitionAvailable(activity)) {
                // No system recogniser at all: go straight to offline STT.
                offlineFallback(invoke, 11)
                return@runOnUiThread
            }
            begin(invoke, args.lang)
        }
    }

    private fun destroyRecognizer() {
        try { recognizer?.cancel() } catch (_: Exception) { }
        try { recognizer?.destroy() } catch (_: Exception) { }
        recognizer = null
    }

    private fun endSession() {
        destroyRecognizer()
        MicGate.release(pendingOwner) // wake word resumes after this
        attempts = 0
    }

    /** Resolve a waiting listen once with what was heard ("" means listen again). */
    private fun answer(invoke: Invoke?, text: String) {
        if (invoke == null || pending !== invoke) return
        pending = null
        endSession()
        invoke.resolve(JSObject().apply { put("text", text) })
    }

    private fun fail(invoke: Invoke, error: Int) {
        if (pending !== invoke) return
        pending = null
        endSession()
        var message = MicRules.errorMessage(error)
        if (MicRules.useOfflineFallback(error) && !WakeKws.isReady(activity)) {
            message += " Tip: download the small offline speech model once in Essentials, Voice & models, and Docktron can listen with no speech service at all."
        }
        invoke.reject(message)
    }

    private fun begin(invoke: Invoke, lang: String) {
        if (pending !== invoke) return // stopped or replaced while waiting to retry
        // Debounce: restarting the recogniser too fast is what triggers
        // ERROR_TOO_MANY_REQUESTS (10) on many phones.
        val sinceLast = System.currentTimeMillis() - lastStartAt
        if (sinceLast in 0 until 700) {
            Handler(Looper.getMainLooper()).postDelayed({ begin(invoke, lang) }, 700 - sinceLast)
            return
        }
        lastStartAt = System.currentTimeMillis()
        destroyRecognizer() // fresh recogniser per session, never a stale binding
        val r = SpeechRecognizer.createSpeechRecognizer(activity).also { recognizer = it }
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle) {
                answer(invoke, results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: "")
            }
            override fun onError(error: Int) {
                if (pending !== invoke || recognizer !== r) return
                when {
                    // Silence / no match / interrupted: listen again, but
                    // debounced so the loop cannot hammer the service.
                    error == SpeechRecognizer.ERROR_NO_MATCH ||
                    error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ||
                    error == SpeechRecognizer.ERROR_CLIENT -> {
                        destroyRecognizer()
                        Handler(Looper.getMainLooper()).postDelayed({ answer(invoke, "") }, 700)
                    }
                    // UK English pack missing: try US English once.
                    (error == 12 || error == 13) && lang.startsWith("en-GB") && !triedUsFallback -> {
                        triedUsFallback = true
                        destroyRecognizer()
                        Handler(Looper.getMainLooper()).postDelayed({ begin(invoke, "en-US") }, MicRules.backoffMs(1))
                    }
                    // Busy / too many requests / disconnected / network:
                    // fresh recogniser, exponential backoff, then offline.
                    MicRules.isRetryable(error) && attempts < 3 -> {
                        attempts += 1
                        destroyRecognizer()
                        Handler(Looper.getMainLooper()).postDelayed(
                            { begin(invoke, lang) }, MicRules.backoffMs(attempts),
                        )
                    }
                    MicRules.useOfflineFallback(error) -> offlineFallback(invoke, error)
                    else -> fail(invoke, error)
                }
            }
            override fun onReadyForSpeech(params: Bundle?) { VoiceEngine.state = "listening"; VoiceEngine.owner = "system-recogniser"; emit("state", "listening") }
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) { VoiceEngine.rmsDb = rmsdB.toDouble().coerceIn(-60.0, 0.0); emit("rms") }
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {
                val t = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: ""
                if (t.isNotEmpty()) { VoiceEngine.partial = t; emit("partial", t) }
            }
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        try {
            r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, activity.packageName)
                putStringArrayListExtra("android.speech.extra.BIASING_STRINGS", arrayListOf("Docktron", "orb mode", "humanoid mode", "Pilot"))
            })
        } catch (_: Exception) {
            offlineFallback(invoke, 8)
        }
    }

    /**
     * Offline fallback (sherpa-onnx, same downloaded model as the wake
     * word): record one sentence on-device when the system recogniser
     * keeps failing. Honest when the model is not downloaded yet.
     */
    private fun offlineFallback(invoke: Invoke, error: Int) {
        if (pending !== invoke) return
        destroyRecognizer()
        if (!WakeKws.isReady(activity)) {
            fail(invoke, error)
            return
        }
        Thread {
            val text = try { recordOfflineSentence() } catch (_: Exception) { "" }
            activity.runOnUiThread {
                if (pending !== invoke) return@runOnUiThread
                if (text.isNotBlank()) answer(invoke, text)
                else fail(invoke, error)
            }
        }.start()
    }

    /** Blocking: listen offline for one sentence (max ~10s, ends on silence). */
    private fun recordOfflineSentence(): String {
        val recognizer = WakeKws.createSttRecognizer(activity) ?: return ""
        val stream = recognizer.createStream()
        var record: AudioRecord? = null
        try {
            val minBuf = AudioRecord.getMinBufferSize(16_000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            record = AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION, 16_000,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                maxOf(minBuf, 16_000),
            )
            if (record.state != AudioRecord.STATE_INITIALIZED) return ""
            record.startRecording()
            val chunk = ShortArray(1_600) // 100 ms
            var heardSpeech = false
            var silenceMs = 0
            var totalMs = 0
            while (!offlineStop && totalMs < 10_000) {
                val n = record.read(chunk, 0, chunk.size)
                if (n <= 0) continue
                totalMs += 100
                var sumSq = 0.0
                val samples = FloatArray(n)
                for (i in 0 until n) {
                    val v = chunk[i] / 32768f
                    samples[i] = v
                    sumSq += (v * v).toDouble()
                }
                val rms = kotlin.math.sqrt(sumSq / n)
                if (rms > 0.02) { heardSpeech = true; silenceMs = 0 } else if (heardSpeech) silenceMs += 100
                stream.acceptWaveform(samples, 16_000)
                while (recognizer.isReady(stream)) recognizer.decode(stream)
                if (recognizer.isEndpoint(stream) && heardSpeech) break
                if (heardSpeech && silenceMs >= 1_200) break
                if (!heardSpeech && totalMs >= 5_000) break
            }
            // Tail padding so the last word is recognised.
            stream.acceptWaveform(FloatArray(8_000), 16_000)
            while (recognizer.isReady(stream)) recognizer.decode(stream)
            val text = recognizer.getResult(stream).text.trim()
            return if (text == text.uppercase()) text.lowercase() else text
        } finally {
            try { record?.stop() } catch (_: Exception) { }
            try { record?.release() } catch (_: Exception) { }
            try { stream.release() } catch (_: Exception) { }
            try { recognizer.release() } catch (_: Exception) { }
        }
    }

    /** The voice you chose in Settings. Where the phone has none, its usual one, lowered or raised. */
    private fun choose(t: TextToSpeech, want: Locale, male: Boolean, voiceName: String = "") {
        // Without that language Android silently keeps the last one: English read by a Hindi voice.
        // Default is standard UK English, then US — never another regional English by default.
        val locale = when {
            t.setLanguage(want) >= TextToSpeech.LANG_AVAILABLE -> want
            t.setLanguage(Locale.UK) >= TextToSpeech.LANG_AVAILABLE -> Locale.UK
            else -> Locale.US.also { t.language = it }
        }
        val key = "$locale $male $voiceName"
        val exact = voiceName.takeIf { it.isNotEmpty() }?.let { name ->
            runCatching { t.voices.orEmpty().filterNotNull() }.getOrDefault(emptyList()).firstOrNull { it.name == name }
        }
        val voice = exact ?: chosen[key] ?: find(t, locale, male)?.also { if (!it.isNetworkConnectionRequired) chosen[key] = it }
        using = voice?.takeIf { t.setVoice(it) == TextToSpeech.SUCCESS }
        val sex = if (using != null) male else runCatching { t.voice?.name }.getOrNull()?.let { VoiceRules.isMale(it) }
        t.setPitch(if (sex == male) 1f else if (male) 0.75f else 1.2f)
    }

    private fun find(t: TextToSpeech, locale: Locale, male: Boolean): Voice? {
        val all = runCatching { t.voices.orEmpty().filterNotNull() }.getOrDefault(emptyList())
            .filter { it.name !in broken && (!it.isNetworkConnectionRequired || System.currentTimeMillis() > onlineAgain) }
        val best = VoiceRules.pick(all.map {
            VoiceInfo(it.name, iso(it.locale), land(it.locale), it.quality, it.isNetworkConnectionRequired,
                TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty())
        }, iso(locale), land(locale), male)
        return all.firstOrNull { it.name == best?.name }
    }

    /** One sentence. A voice that turns out not to work is left out from then on, and the sentence said again. */
    private fun say(id: String, args: SpeakArgs) {
        val t = tts ?: return
        synchronized(speaking) {
            choose(t, Locale.forLanguageTag(args.lang), args.male, args.voiceName)
            t.setSpeechRate(args.rate.coerceIn(0.5f, 2f))
            sentences[id] = args to using
            if (t.speak(args.text, TextToSpeech.QUEUE_ADD, null, id) != TextToSpeech.SUCCESS) failed(id)
        }
    }

    private fun failed(id: String) {
        val (args, voice) = sentences.remove(id) ?: return finish(id)
        if (voice == null || !speaking.containsKey(id)) return finish(id) // the usual voice failed too, or you stopped it
        if (voice.isNetworkConnectionRequired) onlineAgain = System.currentTimeMillis() + 60_000
        else {
            broken.add(voice.name)
            chosen.values.removeAll { it.name == voice.name }
        }
        say(id, args)
    }

    private fun finish(id: String) {
        sentences.remove(id)
        speaking.remove(id)?.resolve()
    }

    private fun iso(l: Locale) = runCatching { l.isO3Language }.getOrDefault(l.language)
    private fun land(l: Locale) = runCatching { l.isO3Country }.getOrDefault(l.country)

    @Command
    fun speak(invoke: Invoke) {
        val args = invoke.parseArgs(SpeakArgs::class.java)
        val t = tts
        if (t == null || !ttsReady) {
            invoke.reject("Text-to-speech is not ready")
            return
        }
        val id = UUID.randomUUID().toString()
        speaking[id] = invoke
        say(id, args)
    }

    /** English voices on this phone, UK first, then US, then the rest. */
    @Command
    fun voices(invoke: Invoke) {
        val t = tts
        val list = if (t == null || !ttsReady) emptyList() else runCatching { t.voices.orEmpty().filterNotNull() }
            .getOrDefault(emptyList())
            .filter { it.locale.language == "en" }
            .sortedWith(compareBy({ when (it.locale.country) { "GB" -> 0; "US" -> 1; else -> 2 } }, { it.name }))
        val arr = JSONArray()
        list.forEach { arr.put(JSONObject().put("name", it.name).put("lang", it.locale.toLanguageTag())) }
        invoke.resolve(JSObject().apply { put("voices", arr) })
    }

    @Command
    fun stop(invoke: Invoke) {
        offlineStop = true
        VoiceEngine.stop(activity)
        activity.runOnUiThread {
            destroyRecognizer()
            answer(pending, "") // the page stops waiting too; wake resumes
        }
        tts?.stop()
        speaking.values.forEach { it.resolve() }
        speaking.clear()
        invoke.resolve()
    }


    /** Permission bridge: GRANTED / DENIED / OPEN_SETTINGS (denied for good). */
    @Command
    fun permissionState(invoke: Invoke) {
        invoke.resolve(JSObject().apply { put("result", permissionResult()) })
    }
    private fun permissionResult(): String {
        if (getPermissionState("microphone") == PermissionState.GRANTED) return "GRANTED"
        val prefs = activity.getSharedPreferences("docktron_voice", android.content.Context.MODE_PRIVATE)
        val asked = prefs.getInt("micAsked", 0)
        val rationale = androidx.core.app.ActivityCompat.shouldShowRequestPermissionRationale(
            activity, Manifest.permission.RECORD_AUDIO)
        return if (asked > 0 && !rationale) "OPEN_SETTINGS" else "DENIED"
    }
    @Command
    fun requestMic(invoke: Invoke) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            invoke.resolve(JSObject().apply { put("result", "GRANTED") }); return
        }
        if (permissionResult() == "OPEN_SETTINGS") {
            invoke.resolve(JSObject().apply { put("result", "OPEN_SETTINGS") }); return
        }
        val prefs = activity.getSharedPreferences("docktron_voice", android.content.Context.MODE_PRIVATE)
        prefs.edit().putInt("micAsked", prefs.getInt("micAsked", 0) + 1).apply()
        requestPermissionForAlias("microphone", invoke, "micRequestAnswered")
    }
    @PermissionCallback
    private fun micRequestAnswered(invoke: Invoke) {
        invoke.resolve(JSObject().apply { put("result", permissionResult()) })
    }

    /** Hidden telemetry (3-tap version): who owns the mic, real RMS, VAD, partial, latency, last error. */
    @Command
    fun telemetry(invoke: Invoke) {
        invoke.resolve(JSObject().apply {
            put("micOwner", VoiceEngine.owner)
            put("micGate", MicGate.owner)
            put("state", VoiceEngine.state)
            put("rmsDb", VoiceEngine.rmsDb)
            put("vad", VoiceEngine.vadSpeech)
            put("vadKind", VoiceEngine.vadKind)
            put("partial", VoiceEngine.partial)
            put("frames", VoiceEngine.frames)
            put("latencyMs", if (VoiceEngine.firstFrameAt > 0) VoiceEngine.firstFrameAt - VoiceEngine.startedAt else -1)
            put("lastError", VoiceEngine.lastError)
            put("permission", permissionResult())
            put("sttModelReady", WakeKws.isReady(activity))
            put("sttDownloadState", WakeKws.downloadState)
            put("sttDownloadDone", WakeKws.downloadDone)
            put("sttDownloadTotal", WakeKws.MODEL_BYTES)
            put("voiceModelsState", VoiceModels.state)
            put("voiceModelsDone", VoiceModels.done)
            put("voiceModelsTotal", VoiceModels.total)
            put("sileroReady", VoiceModels.sileroReady(activity))
            put("speakerReady", VoiceModels.speakerReady(activity))
            put("wakeDetections", VoiceEngine.detections)
            put("lastKeyword", VoiceEngine.lastKeyword)
            put("verifyScore", VoiceEngine.verifyScore)
            put("log", VoiceEngine.logText().takeLast(4000))
        })
    }

    @Command
    fun saveLog(invoke: Invoke) {
        Thread {
            try {
                val text = "Docktron voice log\n" + VoiceEngine.logText()
                val name = "docktron-log-" + System.currentTimeMillis() + ".txt"
                if (android.os.Build.VERSION.SDK_INT >= 29) {
                    val values = android.content.ContentValues().apply {
                        put(android.provider.MediaStore.Downloads.DISPLAY_NAME, name)
                        put(android.provider.MediaStore.Downloads.MIME_TYPE, "text/plain")
                    }
                    val uri = activity.contentResolver.insert(
                        android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: throw IllegalStateException("Downloads unavailable")
                    activity.contentResolver.openOutputStream(uri)?.use { it.write(text.toByteArray()) }
                } else {
                    val dir = android.os.Environment.getExternalStoragePublicDirectory(
                        android.os.Environment.DIRECTORY_DOWNLOADS)
                    java.io.File(dir, name).writeText(text)
                }
                invoke.resolve(JSObject().apply { put("said", "Log saved to Downloads as $name") })
            } catch (e: Exception) {
                invoke.reject("Could not save log: " + (e.message ?: "unknown"))
            }
        }.start()
    }

    @Command
    fun setAec(invoke: Invoke) {
        val a = invoke.parseArgs(AecArgs::class.java)
        activity.getSharedPreferences("docktron_voice", android.content.Context.MODE_PRIVATE)
            .edit().putBoolean("aec", a.enabled).apply()
        invoke.resolve(JSObject().apply { put("enabled", a.enabled) })
    }

    /** Silero VAD + speaker-ID models, download-on-demand, SHA-verified. Also fetches STT/KWS model. */
    @Command
    fun downloadVoiceModels(invoke: Invoke) {
        Thread { VoiceModels.download(activity) }.start()
        if (!WakeKws.isReady(activity)) Thread { WakeKws.download(activity) }.start()
        invoke.resolve(JSObject().apply { put("state", "downloading") })
    }

    @Command
    fun enrolVoice(invoke: Invoke) = voiceId(invoke, VoiceEngine.MODE_ENROL)
    @Command
    fun verifyVoice(invoke: Invoke) = voiceId(invoke, VoiceEngine.MODE_VERIFY)
    private fun voiceId(invoke: Invoke, mode: String) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            invoke.reject("Microphone permission needed first — tap the core once."); return
        }
        VoiceEngine.listener = object : VoiceEngine.Listener {
            override fun onEvent(type: String, text: String, db: Double, vad: Boolean) = emit(type, text, db, vad)
            override fun onFinal(text: String) {}
            override fun onWake(keyword: String) {}
            override fun onDone(ok: Boolean, said: String) {
                invoke.resolve(JSObject().apply {
                    put("ok", ok); put("said", said); put("score", VoiceEngine.verifyScore)
                })
            }
        }
        VoiceEngine.start(activity, mode)
    }

    /** Sub-50ms micro-feedback: haptic + soft chime, fired on tap/wake. */
    @Command
    fun feedback(invoke: Invoke) {
        try {
            val vib = activity.getSystemService(android.os.Vibrator::class.java)
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                vib?.vibrate(android.os.VibrationEffect.createOneShot(18, 90))
            } else @Suppress("DEPRECATION") vib?.vibrate(18)
        } catch (_: Exception) {}
        Thread {
            try {
                val tone = android.media.ToneGenerator(android.media.AudioManager.STREAM_NOTIFICATION, 35)
                tone.startTone(android.media.ToneGenerator.TONE_PROP_BEEP, 70)
                Thread.sleep(120); tone.release()
            } catch (_: Exception) {}
        }.start()
        invoke.resolve()
    }

    @Command
    fun qr(invoke: Invoke) {
        val args = invoke.parseArgs(QrArgs::class.java)
        val gray = Base64.decode(args.gray, Base64.DEFAULT)
        val w = args.width
        if (w <= 0 || gray.size < w || gray.size > 4_000_000) return invoke.reject("Bad picture")
        val h = gray.size / w
        val out = JSObject()
        val picture = PlanarYUVLuminanceSource(gray, w, h, 0, 0, w, h, false)
        out.put("text", try {
            QRCodeReader().decode(BinaryBitmap(HybridBinarizer(picture))).text
        } catch (_: ReaderException) {
            "" // no code in this picture
        })
        invoke.resolve(out)
    }

    override fun onDestroy() {
        offlineStop = true
        destroyRecognizer()
        MicGate.release(pendingOwner)
        tts?.shutdown()
        super.onDestroy()
    }
}
