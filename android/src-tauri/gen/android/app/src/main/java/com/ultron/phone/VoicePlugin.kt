package com.docknd.docktron

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Bundle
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
}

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
    private var disconnects = 0 // transient recogniser errors in a row
    private var lastStartAt = 0L
    private var preferOffline = false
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
    fun listen(invoke: Invoke) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", invoke, "micAnswered")
            return
        }
        startListening(invoke)
    }

    @PermissionCallback
    private fun micAnswered(invoke: Invoke) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) startListening(invoke)
        else invoke.reject("Microphone permission denied")
    }

    private fun startListening(invoke: Invoke) {
        val args = invoke.parseArgs(ListenArgs::class.java)
        activity.runOnUiThread {
            if (!SpeechRecognizer.isRecognitionAvailable(activity)) {
                invoke.reject("This phone has no speech recognizer")
                return@runOnUiThread
            }
            val now = System.currentTimeMillis()
            if (now - lastStartAt < 900 || pending != null) {
                invoke.reject("Already listening. Wait for the current microphone request to finish.")
                return@runOnUiThread
            }
            pending = invoke
            lastStartAt = now
            preferOffline = false
            pttListening = false
            pttRms = 0f
            pttPartial = ""
            WakeService.pauseForTalk {
                Handler(Looper.getMainLooper()).postDelayed({
                    if (pending !== invoke) return@postDelayed
                    if (!DocktronMicrophone.ownership.acquire(MicrophoneOwner.PUSH_TO_TALK)) {
                        fail(invoke, SpeechRecognizer.ERROR_AUDIO)
                        return@postDelayed
                    }
                    begin(invoke, args.lang)
                }, 400)
            }
        }
    }

    /** Resolve a waiting listen once with what was heard ("" means listen again). */
    private fun answer(invoke: Invoke?, text: String) {
        if (invoke == null || pending !== invoke) return
        pending = null
        disconnects = 0
        finishPushToTalk()
        val out = JSObject()
        out.put("text", text)
        invoke.resolve(out)
    }

    private fun fail(invoke: Invoke, error: Int) {
        if (pending !== invoke) return
        pending = null
        finishPushToTalk()
        WakeService.lastSpeechError = error
        invoke.reject(when (error) {
            10 -> "Your phone's speech service is rate-limiting requests (error 10). Wait a few seconds, then tap the core. Downloading the English offline voice pack in Android Settings > Speech helps."
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission is off. Allow Microphone for Docktron in Android Settings > Apps > Docktron > Permissions."
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                "Speech needs internet right now, or download the English offline voice pack in Android Settings > Speech, then try again."
            12, 13 -> "That speech language isn't downloaded on this phone. Download the English offline voice pack in Android Settings > Speech."
            SpeechRecognizer.ERROR_AUDIO -> "The microphone could not start. Close other apps using the mic, then tap the core."
            SpeechRecognizer.ERROR_SERVER, SpeechRecognizer.ERROR_SERVER_DISCONNECTED ->
                "Your phone's speech service isn't answering. Tap the core to try again."
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
                "Your phone's speech recognizer is busy. Wait a few seconds before trying again."
            SpeechRecognizer.ERROR_CLIENT ->
                "Android stopped the speech session. Tap the core to start a fresh one."
            else -> "Speech didn't work (error $error). Tap the core to try again."
        })
    }

    private fun finishPushToTalk() {
        try { recognizer?.cancel() } catch (_: Exception) { }
        try { recognizer?.destroy() } catch (_: Exception) { }
        recognizer = null
        pttListening = false
        pttRms = 0f
        pttPartial = ""
        DocktronMicrophone.ownership.release(MicrophoneOwner.PUSH_TO_TALK)
        Handler(Looper.getMainLooper()).postDelayed({ WakeService.resumeAfterTalk() }, 600)
    }

    // One recognizer, reused. Destroying and re-binding it for every sentence makes some
    // phones' recognition service drop the connection: error 11, ERROR_SERVER_DISCONNECTED.
    private fun begin(invoke: Invoke, lang: String) {
        if (pending !== invoke) return // stopped or replaced while waiting to retry
        val r = try {
            recognizer ?: SpeechRecognizer.createSpeechRecognizer(activity).also { recognizer = it }
        } catch (_: Exception) {
            fail(invoke, SpeechRecognizer.ERROR_CLIENT)
            return
        }
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle) {
                val text = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: ""
                pttPartial = text
                answer(invoke, text)
            }
            override fun onError(error: Int) {
                // A dropped recognizer may send more errors after its first: those are not about the new one.
                if (pending !== invoke || recognizer !== r) return
                when (error) {
                    // silence, nothing matched, or cut off by stop: just listen again
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> answer(invoke, "")
                    // The recognition service went away (seen on an Honor and a Pixel 11, also while
                    // nobody speaks): start over with a fresh one, a few times, slower each time: a new
                    // connection made while the old one still closes is dropped with it.
                    // 8 BUSY, 10 TOO_MANY_REQUESTS, 11 SERVER_DISCONNECTED, 5 CLIENT:
                    // destroy (not just cancel), wait with backoff, retry offline-first.
                    SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_CLIENT,
                    SpeechRecognizer.ERROR_SERVER_DISCONNECTED, 10 -> {
                        WakeService.lastSpeechError = error
                        try { recognizer?.destroy() } catch (_: Exception) { }
                        recognizer = null
                        if (++disconnects <= 3) {
                            preferOffline = true
                            val delay = 1_000L shl (disconnects - 1) // 1s, 2s, 4s
                            Handler(Looper.getMainLooper()).postDelayed({ begin(invoke, lang) }, delay)
                        } else {
                            disconnects = 0
                            fail(invoke, error)
                        }
                    }
                    else -> fail(invoke, error)
                }
            }
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() { pttListening = true }
            override fun onRmsChanged(rmsdB: Float) {
                if (rmsdB.isFinite()) {
                    pttRms = Math.pow(10.0, (rmsdB / 20.0).toDouble()).toFloat().coerceIn(0f, 1f)
                    if (rmsdB > -2f) pttListening = true
                }
            }
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {
                pttPartial = partialResults
                    ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()
                    .orEmpty()
            }
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        try {
            r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                if (preferOffline) putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                putStringArrayListExtra("android.speech.extra.BIASING_STRINGS", arrayListOf("Docktron", "orb mode", "humanoid mode", "Pilot"))
            })
        } catch (_: Exception) {
            fail(invoke, SpeechRecognizer.ERROR_CLIENT)
        }
    }

    @Command
    fun status(invoke: Invoke) {
        val owner = DocktronMicrophone.ownership.owner.name.lowercase()
        invoke.resolve(JSObject().apply {
            put("owner", owner)
            put("rms", (if (owner == "push_to_talk") pttRms else WakeService.level).toDouble())
            put("partial", pttPartial)
            put("listening", pttListening || (owner == "wake" && WakeService.state == "listening"))
            put("lastError", WakeService.lastSpeechError)
        })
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
        activity.runOnUiThread {
            answer(pending, "") // the page stops waiting too
        }
        tts?.stop()
        speaking.values.forEach { it.resolve() }
        speaking.clear()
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
        pending?.let { answer(it, "") }
        recognizer?.destroy()
        DocktronMicrophone.ownership.release(MicrophoneOwner.PUSH_TO_TALK)
        tts?.shutdown()
        super.onDestroy()
    }

    companion object {
        @Volatile var pttListening: Boolean = false
        @Volatile var pttRms: Float = 0f
        @Volatile var pttPartial: String = ""
    }
}
