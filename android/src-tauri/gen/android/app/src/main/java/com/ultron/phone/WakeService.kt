package com.docknd.docktron

import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder

/**
 * Wake phrase entry point (P4). The microphone itself is owned by
 * VoiceEngine: VAD-gated sherpa-onnx KWS on the same AudioRecord stream
 * that then switches to STT without closing the mic. This service only
 * forwards start/stop and keeps the status fields ExtraPlugin reads.
 * Scope: screen-on / charging / app-open via the foreground service;
 * screen-off summon is the default-assistant role + Quick Settings tile.
 */
class WakeService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            VoiceEngine.stop(this)
            state = "stopped"
            stopSelf()
            return START_NOT_STICKY
        }
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val phrase = intent?.getStringExtra(EXTRA_PHRASE)?.takeIf { it.isNotBlank() }
            ?: prefs.getString(KEY_PHRASE, DEFAULT_PHRASE) ?: DEFAULT_PHRASE
        val sens = intent?.getFloatExtra(EXTRA_SENSITIVITY, -1f)?.takeIf { it >= 0f }
            ?: prefs.getFloat(KEY_SENSITIVITY, 0.5f)
        prefs.edit().putString(KEY_PHRASE, phrase).putFloat(KEY_SENSITIVITY, sens).apply()
        currentPhrase = phrase
        currentEngine = ENGINE_KWS
        if (!WakeKws.isReady(this)) {
            state = "model-needed"
            stopSelf()
            return START_NOT_STICKY
        }
        state = "listening"
        val appContext = applicationContext
        VoiceEngine.listener = object : VoiceEngine.Listener {
            override fun onEvent(type: String, text: String, db: Double, vad: Boolean) {
                level = ((db + 60.0) / 60.0).toFloat().coerceIn(0f, 1f)
            }
            override fun onFinal(text: String) {
                // Wake -> STT on same stream produced a sentence: hand it to the app.
                pendingAction = PENDING_WAKE
                pendingAt = System.currentTimeMillis()
                pendingText = text
                state = "listening"
                try {
                    appContext.startActivity(
                        Intent(appContext, MainActivity::class.java)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                } catch (_: Exception) {}
            }
            override fun onWake(keyword: String) {
                detections = VoiceEngine.detections
                lastDetectionAt = VoiceEngine.lastDetectionAt
                lastKeyword = keyword
                state = "wake"
                pendingAction = PENDING_WAKE
                pendingAt = System.currentTimeMillis()
                try {
                    appContext.startActivity(
                        Intent(appContext, MainActivity::class.java)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                } catch (_: Exception) {}
            }
            override fun onDone(ok: Boolean, said: String) {
                if (!ok) { state = "unavailable"; VoiceEngine.log("wake done: $said") }
            }
        }
        VoiceEngine.start(this, VoiceEngine.MODE_KWS, phrase, sens)
        stopSelf()
        return START_NOT_STICKY
    }

    companion object {
        const val ACTION_START = "com.docknd.docktron.WAKE_START"
        const val ACTION_STOP = "com.docknd.docktron.WAKE_STOP"
        const val EXTRA_PHRASE = "phrase"
        const val EXTRA_ENGINE = "engine"
        const val EXTRA_SENSITIVITY = "sensitivity"
        const val EXTRA_AUTO_OFF = "autoOffMinutes"
        const val EXTRA_GREETING = "greeting"
        const val PENDING_WAKE = "wake"
        const val PENDING_ASSIST = "assist"
        const val PENDING_ASSIST_READY = "assist-ready"
        const val ENGINE_KWS = "kws"
        const val ENGINE_RECOGNISER = "recogniser"
        const val PREFS = "docktron_wake"
        const val KEY_PHRASE = "phrase"
        const val KEY_ENGINE = "engine"
        const val KEY_SENSITIVITY = "sensitivity"
        const val KEY_AUTO_OFF = "autoOffMinutes"
        const val KEY_GREETING = "greeting"
        const val DEFAULT_PHRASE = "hey docktron"
        @Volatile var state: String = "stopped"
        @Volatile var currentPhrase: String = DEFAULT_PHRASE
        @Volatile var currentEngine: String = ENGINE_KWS
        @Volatile var level: Float = 0f
        @Volatile var detections: Int = 0
        @Volatile var lastDetectionAt: Long = 0
        @Volatile var lastKeyword: String = ""
        @Volatile var pendingAction: String = ""
        @Volatile var pendingAt: Long = 0
        @Volatile var pendingText: String = ""
    }
}
