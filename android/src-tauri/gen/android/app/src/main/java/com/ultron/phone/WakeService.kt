package com.docknd.docktron

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.app.NotificationCompat
import java.util.Locale

/**
 * Docktron wake phrase (v0.3.0), opt-in only: a microphone foreground service
 * that keeps Android's SpeechRecognizer (en-GB) in a restart loop and opens
 * Docktron when it hears the chosen phrase. A persistent notification says
 * it is listening — tap it to stop. Nothing here runs until the user turns
 * it on in Docktron (ExtraPlugin.wakeStart), and the recognizer itself is
 * Android's: on some phones that service uses the network.
 */
class WakeService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    @Volatile private var listening = false
    private var phrase: String = DEFAULT_PHRASE
    private var lastTriggerAt = 0L
    private var restartPending: Runnable? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopListening()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        phrase = intent?.getStringExtra(EXTRA_PHRASE)?.takeIf { it.isNotBlank() }
            ?: getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString(KEY_PHRASE, DEFAULT_PHRASE) ?: DEFAULT_PHRASE
        getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_PHRASE, phrase)
            .apply()
        currentPhrase = phrase
        ensureChannels()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    listeningNotification(),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
                )
            } else {
                startForeground(NOTIFICATION_ID, listeningNotification())
            }
        } catch (_: Exception) {
            // Microphone permission revoked, or Android refused the FGS start.
            state = "unavailable"
            stopSelf()
            return START_NOT_STICKY
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            state = "unavailable"
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        listening = true
        state = "listening"
        main.post { begin() }
        return START_STICKY
    }

    private fun ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "Docktron wake phrase", NotificationManager.IMPORTANCE_LOW)
                .apply { description = "Shows while Docktron is listening for your wake phrase" },
        )
        nm.createNotificationChannel(
            NotificationChannel(ALERT_CHANNEL, "Docktron heard you", NotificationManager.IMPORTANCE_DEFAULT)
                .apply { description = "When Docktron hears your wake phrase" },
        )
    }

    private fun listeningNotification(): Notification {
        val stop = PendingIntent.getService(
            this,
            7101,
            Intent(this, WakeService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Docktron")
            .setContentText("Listening for \u201C$phrase\u201D — tap to stop")
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(stop)
            .build()
    }

    // ------------------------------------------------------------ recognizer loop
    private fun begin() {
        if (!listening) return
        val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(this).also { recognizer = it }
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle) {
                if (checkHeard(results)) scheduleRestart(1_500) else scheduleRestart(300)
            }

            override fun onPartialResults(partialResults: Bundle?) {
                if (partialResults != null && checkHeard(partialResults)) {
                    // Heard it early: stop this session so the tail of the
                    // sentence doesn't trigger a second launch.
                    try { recognizer?.cancel() } catch (_: Exception) { }
                    scheduleRestart(1_500)
                }
            }

            override fun onError(error: Int) {
                if (!listening) return
                when (error) {
                    SpeechRecognizer.ERROR_SERVER_DISCONNECTED,
                    SpeechRecognizer.ERROR_CLIENT,
                    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                        // Fresh recognizer, slower restart: rebinding too fast
                        // makes some phones' speech service drop the connection.
                        try { recognizer?.destroy() } catch (_: Exception) { }
                        recognizer = null
                        scheduleRestart(1_500)
                    }
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                        state = "unavailable"
                        stopListening()
                        stopForeground(STOP_FOREGROUND_REMOVE)
                        stopSelf()
                    }
                    else -> scheduleRestart(700) // silence / no match: keep listening
                }
            }

            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-GB")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
            putExtra("android.speech.extra.BIASING_STRINGS", arrayListOf(phrase, "Docktron"))
        }
        try {
            r.startListening(intent)
        } catch (_: Exception) {
            try { recognizer?.destroy() } catch (_: Exception) { }
            recognizer = null
            scheduleRestart(1_500)
        }
    }

    private fun scheduleRestart(delayMs: Long) {
        if (!listening) return
        restartPending?.let { main.removeCallbacks(it) }
        val restart = Runnable { if (listening) begin() }
        restartPending = restart
        main.postDelayed(restart, delayMs)
    }

    /** True when the wake phrase was heard (and Docktron was opened). */
    private fun checkHeard(results: Bundle): Boolean {
        val heard = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION).orEmpty()
        val wanted = normalize(phrase)
        if (wanted.isEmpty()) return false
        val match = heard.firstOrNull { normalize(it).contains(wanted) } ?: return false
        val now = System.currentTimeMillis()
        if (now - lastTriggerAt < 8_000) return true // same utterance, already opened
        lastTriggerAt = now
        onWakePhrase(match)
        return true
    }

    private fun normalize(text: String): String =
        text.lowercase(Locale.UK)
            .replace(Regex("[^a-z0-9 ]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()

    private fun onWakePhrase(heard: String) {
        ensureChannels()
        val open = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("docktron_action", "wake")
            putExtra("docktron_heard", heard)
        }
        val tap = PendingIntent.getActivity(
            this,
            7102,
            open,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(this, ALERT_CHANNEL)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Docktron heard you")
            .setContentText("\u201C$heard\u201D")
            .setAutoCancel(true)
            .setContentIntent(tap)
            .build()
        try {
            getSystemService(NotificationManager::class.java).notify(ALERT_ID, notification)
        } catch (_: SecurityException) { }
        try {
            startActivity(open)
        } catch (_: Exception) {
            // Background-start refused: the notification above is the way in.
        }
    }

    private fun stopListening() {
        listening = false
        if (state == "listening") state = "stopped"
        restartPending?.let { main.removeCallbacks(it) }
        restartPending = null
        main.post {
            try { recognizer?.cancel() } catch (_: Exception) { }
            try { recognizer?.destroy() } catch (_: Exception) { }
            recognizer = null
        }
    }

    override fun onDestroy() {
        stopListening()
        if (state == "listening") state = "stopped"
        super.onDestroy()
    }

    companion object {
        const val ACTION_START = "com.docknd.docktron.WAKE_START"
        const val ACTION_STOP = "com.docknd.docktron.WAKE_STOP"
        const val EXTRA_PHRASE = "phrase"
        const val PREFS = "docktron_wake"
        const val KEY_PHRASE = "phrase"
        const val DEFAULT_PHRASE = "hey docktron"
        private const val CHANNEL = "docktron-wake"
        private const val ALERT_CHANNEL = "docktron-wake-alerts"
        private const val NOTIFICATION_ID = 7100
        private const val ALERT_ID = 7103

        /** "stopped" | "listening" | "unavailable" — read by ExtraPlugin.wakeStatus. */
        @Volatile var state: String = "stopped"
        @Volatile var currentPhrase: String = DEFAULT_PHRASE
    }
}
