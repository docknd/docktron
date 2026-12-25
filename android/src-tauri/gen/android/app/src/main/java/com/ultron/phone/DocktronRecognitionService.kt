package com.docknd.docktron

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * Recognition service required for the default-assistant role. Delegates
 * to the phone's own SpeechRecognizer (en-GB by default); Docktron's own
 * listening happens in the app, this exists so Android accepts Docktron
 * as a complete assistant.
 */
class DocktronRecognitionService : RecognitionService() {
    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null

    override fun onStartListening(recognizerIntent: Intent, listener: Callback) {
        main.post {
            try {
                val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(this)
                    .also { recognizer = it }
                r.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {
                        try { listener.readyForSpeech(params ?: Bundle()) } catch (_: Exception) { }
                    }
                    override fun onBeginningOfSpeech() {
                        try { listener.beginningOfSpeech() } catch (_: Exception) { }
                    }
                    override fun onRmsChanged(rmsdB: Float) {
                        try { listener.rmsChanged(rmsdB) } catch (_: Exception) { }
                    }
                    override fun onBufferReceived(buffer: ByteArray?) { }
                    override fun onEndOfSpeech() {
                        try { listener.endOfSpeech() } catch (_: Exception) { }
                    }
                    override fun onError(error: Int) {
                        try { listener.error(error) } catch (_: Exception) { }
                    }
                    override fun onResults(results: Bundle) {
                        try { listener.results(results) } catch (_: Exception) { }
                    }
                    override fun onPartialResults(partialResults: Bundle?) {
                        if (partialResults != null) {
                            try { listener.partialResults(partialResults) } catch (_: Exception) { }
                        }
                    }
                    override fun onEvent(eventType: Int, params: Bundle?) { }
                })
                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(
                        RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                        RecognizerIntent.LANGUAGE_MODEL_FREE_FORM,
                    )
                    putExtra(
                        RecognizerIntent.EXTRA_LANGUAGE,
                        recognizerIntent.getStringExtra(RecognizerIntent.EXTRA_LANGUAGE) ?: "en-GB",
                    )
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
                }
                r.startListening(intent)
            } catch (_: Exception) {
                try { listener.error(SpeechRecognizer.ERROR_CLIENT) } catch (_: Exception) { }
            }
        }
    }

    override fun onCancel(listener: Callback) {
        main.post { try { recognizer?.cancel() } catch (_: Exception) { } }
    }

    override fun onStopListening(listener: Callback) {
        main.post { try { recognizer?.stopListening() } catch (_: Exception) { } }
    }

    override fun onDestroy() {
        try { recognizer?.destroy() } catch (_: Exception) { }
        recognizer = null
        super.onDestroy()
    }
}
