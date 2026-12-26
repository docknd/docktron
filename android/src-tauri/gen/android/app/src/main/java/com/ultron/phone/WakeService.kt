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
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.ToneGenerator
import android.speech.RecognitionListener
import android.speech.tts.TextToSpeech
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.app.NotificationCompat
import com.k2fsa.sherpa.onnx.KeywordSpotter
import java.util.Locale
import kotlin.concurrent.thread
import kotlin.math.sqrt

/**
 * Docktron wake phrase, opt-in only. Two engines:
 *  - "kws" (default, v0.3.1): true on-device keyword spotting via
 *    sherpa-onnx (see WakeKws.kt). No network, no beeps, no restart gaps.
 *  - "recogniser" (fallback): Android's SpeechRecognizer in a restart
 *    loop. Kept for phones where the KWS model is not downloaded; it can
 *    beep, miss words between restarts, and may use the network.
 * A persistent notification says it is listening — tap it to stop.
 * Nothing runs until the user turns it on (ExtraPlugin.wakeStart).
 */
class WakeService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    @Volatile private var listening = false
    private var phrase: String = DEFAULT_PHRASE
    private var engine: String = ENGINE_KWS
    private var sensitivity: Float = 0.5f
    private var autoOffMinutes: Int = 0
    private var greeting: String = ""
    private var tts: TextToSpeech? = null
    private var lastTriggerAt = 0L
    private var restartPending: Runnable? = null
    private var autoOffPending: Runnable? = null
    @Volatile private var kwsRunning = false
    @Volatile private var pausedForTalk = false
    private var errorStreak = 0
    @Volatile private var kwsRecord: AudioRecord? = null
    @Volatile private var kwsThread: Thread? = null
    private var spotter: KeywordSpotter? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopListening()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        phrase = intent?.getStringExtra(EXTRA_PHRASE)?.takeIf { it.isNotBlank() }
            ?: prefs.getString(KEY_PHRASE, DEFAULT_PHRASE) ?: DEFAULT_PHRASE
        engine = intent?.getStringExtra(EXTRA_ENGINE)?.takeIf { it.isNotBlank() }
            ?: prefs.getString(KEY_ENGINE, ENGINE_KWS) ?: ENGINE_KWS
        sensitivity = intent?.getFloatExtra(EXTRA_SENSITIVITY, -1f)?.takeIf { it >= 0f }
            ?: prefs.getFloat(KEY_SENSITIVITY, 0.5f)
        autoOffMinutes = intent?.getIntExtra(EXTRA_AUTO_OFF, -1)?.takeIf { it >= 0 }
            ?: prefs.getInt(KEY_AUTO_OFF, 0)
        greeting = intent?.getStringExtra(EXTRA_GREETING) ?: prefs.getString(KEY_GREETING, "") ?: ""
        prefs.edit()
            .putString(KEY_PHRASE, phrase)
            .putString(KEY_ENGINE, engine)
            .putFloat(KEY_SENSITIVITY, sensitivity)
            .putInt(KEY_AUTO_OFF, autoOffMinutes)
            .putString(KEY_GREETING, greeting)
            .apply()
        currentPhrase = phrase
        currentEngine = engine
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
        if (engine == ENGINE_KWS && !WakeKws.isReady(this)) {
            // Model not downloaded yet: say so instead of pretending.
            state = "model-needed"
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        if (engine != ENGINE_KWS && !SpeechRecognizer.isRecognitionAvailable(this)) {
            state = "unavailable"
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        listening = true
        pausedForTalk = false
        instance = this
        state = "starting"
        autoOffPending?.let { main.removeCallbacks(it) }
        if (autoOffMinutes > 0) {
            val stop = Runnable {
                stopListening()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
            autoOffPending = stop
            main.postDelayed(stop, autoOffMinutes * 60_000L)
        }
        if (engine == ENGINE_KWS) startKws() else main.post { begin() }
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

    // ------------------------------------------------------------ KWS loop (on-device)
    private fun startKws() {
        if (kwsRunning) return
        kwsRunning = true
        kwsThread = thread(start = false, name = "docktron-wake-kws", isDaemon = true) {
            var record: AudioRecord? = null
            var ownsMicrophone = false
            try {
                if (!kwsRunning || !listening || pausedForTalk) return@thread
                val kws = WakeKws.createSpotter(this, phrase, sensitivity)
                if (kws == null) {
                    state = "model-needed"
                    kwsRunning = false
                    main.post { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }
                    return@thread
                }
                spotter = kws
                val minBuf = AudioRecord.getMinBufferSize(
                    16_000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                )
                if (!kwsRunning || !listening || pausedForTalk) return@thread
                if (!DocktronMicrophone.ownership.acquire(MicrophoneOwner.WAKE)) {
                    state = "paused"
                    kwsRunning = false
                    return@thread
                }
                ownsMicrophone = true
                val stream = kws.createStream()
                record = AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    16_000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                    maxOf(minBuf, 16_000),
                )
                if (record.state != AudioRecord.STATE_INITIALIZED) {
                    state = "unavailable"
                    kwsRunning = false
                    main.post { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }
                    return@thread
                }
                kwsRecord = record
                record.startRecording()
                val chunk = ShortArray(1_600) // 100 ms at 16 kHz
                while (kwsRunning && listening) {
                    if (pausedForTalk) { Thread.sleep(120); continue }
                    val n = record.read(chunk, 0, chunk.size)
                    if (n <= 0) continue
                    state = "listening"
                    val samples = FloatArray(n)
                    var sumSq = 0.0
                    for (i in 0 until n) {
                        val v = chunk[i] / 32768f
                        samples[i] = v
                        sumSq += (v * v).toDouble()
                    }
                    level = sqrt(sumSq / n).toFloat()
                    stream.acceptWaveform(samples, 16_000)
                    while (kws.isReady(stream)) {
                        kws.decode(stream)
                        val keyword = kws.getResult(stream).keyword
                        if (keyword.isNotEmpty()) {
                            kws.reset(stream)
                            val now = System.currentTimeMillis()
                            if (now - lastTriggerAt >= 8_000) {
                                lastTriggerAt = now
                                detections += 1
                                lastDetectionAt = now
                                lastKeyword = keyword
                                main.post {
                                    if (listening && !pausedForTalk) {
                                        chime()
                                        onWakePhrase(phrase)
                                    }
                                }
                            }
                        }
                    }
                }
                try { stream.release() } catch (_: Exception) { }
            } catch (_: Exception) {
                if (listening) state = "unavailable"
            } finally {
                try { record?.stop() } catch (_: Exception) { }
                try { record?.release() } catch (_: Exception) { }
                try { spotter?.release() } catch (_: Exception) { }
                spotter = null
                kwsRunning = false
                if (ownsMicrophone) DocktronMicrophone.ownership.release(MicrophoneOwner.WAKE)
                kwsRecord = null
                kwsThread = null
                level = 0f
            }
        }
        kwsThread?.start()
    }

    private fun chime() {
        try {
            val tone = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 60)
            tone.startTone(ToneGenerator.TONE_PROP_BEEP, 180)
            main.postDelayed({ try { tone.release() } catch (_: Exception) { } }, 400)
        } catch (_: Exception) { }
    }

    // ------------------------------------------------------------ recognizer loop (fallback)
    private fun begin() {
        if (!listening || pausedForTalk) return
        if (!DocktronMicrophone.ownership.acquire(MicrophoneOwner.WAKE)) return
        val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(this).also { recognizer = it }
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle) {
                if (!listening || pausedForTalk) return
                errorStreak = 0
                if (checkHeard(results)) scheduleRestart(1_500) else scheduleRestart(1_000)
            }

            override fun onPartialResults(partialResults: Bundle?) {
                if (!listening || pausedForTalk) return
                if (partialResults != null && checkHeard(partialResults)) {
                    // Heard it early: stop this session so the tail of the
                    // sentence doesn't trigger a second launch.
                    try { recognizer?.cancel() } catch (_: Exception) { }
                    scheduleRestart(1_500)
                }
            }

            override fun onError(error: Int) {
                if (!listening || pausedForTalk) return
                lastSpeechError = error
                when (error) {
                    SpeechRecognizer.ERROR_SERVER_DISCONNECTED,
                    SpeechRecognizer.ERROR_CLIENT,
                    SpeechRecognizer.ERROR_RECOGNIZER_BUSY, 10 -> {
                        // 10 = TOO_MANY_REQUESTS: the old 300-700ms restart loop
                        // caused it. Destroy + exponential backoff, cap 30s.
                        try { recognizer?.destroy() } catch (_: Exception) { }
                        recognizer = null
                        errorStreak = minOf(errorStreak + 1, 5)
                        scheduleRestart(minOf(30_000L, 2_000L shl (errorStreak - 1)))
                    }
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                        state = "unavailable"
                        stopListening()
                        stopForeground(STOP_FOREGROUND_REMOVE)
                        stopSelf()
                    }
                    else -> scheduleRestart(2_000) // silence / no match: gentle restart
                }
            }

            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {
                if (!listening || pausedForTalk) return
                if (rmsdB.isFinite()) {
                    level = Math.pow(10.0, (rmsdB / 20.0).toDouble()).toFloat().coerceIn(0f, 1f)
                    if (rmsdB > -2f) state = "listening"
                }
            }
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
        pendingAction = PENDING_WAKE
        pendingAt = System.currentTimeMillis()
        if (greeting.isNotBlank()) speakGreeting(greeting)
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

    /** Speak the greeting in a standard UK voice, like "Yes, Ahmad?" */
    private fun speakGreeting(text: String) {
        try {
            val engine = tts ?: TextToSpeech(this) { status ->
                if (status == TextToSpeech.SUCCESS) {
                    tts?.language = Locale.UK
                    tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "docktron-greeting")
                }
            }.also { tts = it }
            if (engine.language != null) {
                engine.language = Locale.UK
                engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "docktron-greeting")
            }
        } catch (_: Exception) { }
    }

    fun pauseForTalkInternal(onReleased: () -> Unit) {
        pausedForTalk = true
        restartPending?.let { main.removeCallbacks(it) }; restartPending = null
        if (engine == ENGINE_KWS) {
            kwsRunning = false
            try { kwsRecord?.stop() } catch (_: Exception) { }
            level = 0f
            val worker = kwsThread
            if (worker == null) {
                state = "paused"
                level = 0f
                main.post { onReleased() }
            } else {
                thread(name = "docktron-wake-release", isDaemon = true) {
                    var interrupted = false
                    while (worker.isAlive) {
                        try { worker.join() } catch (_: InterruptedException) { interrupted = true }
                    }
                    if (interrupted) Thread.currentThread().interrupt()
                    main.post {
                        state = "paused"
                        level = 0f
                        onReleased()
                    }
                }
            }
        } else {
            try { recognizer?.cancel() } catch (_: Exception) { }
            try { recognizer?.destroy() } catch (_: Exception) { }
            recognizer = null
            DocktronMicrophone.ownership.release(MicrophoneOwner.WAKE)
            state = "paused"
            level = 0f
            main.post { onReleased() }
        }
    }

    fun resumeAfterTalkInternal() {
        if (!listening) return
        pausedForTalk = false
        errorStreak = 0
        state = "starting"
        if (engine == ENGINE_KWS) startKws() else scheduleRestart(800)
    }
    private fun stopListening() {
        listening = false
        kwsRunning = false
        try { kwsRecord?.stop() } catch (_: Exception) { }
        autoOffPending?.let { main.removeCallbacks(it) }
        autoOffPending = null
        if (state !in setOf("unavailable", "model-needed")) state = "stopped"
        restartPending?.let { main.removeCallbacks(it) }
        restartPending = null
        main.post {
            try { recognizer?.cancel() } catch (_: Exception) { }
            try { recognizer?.destroy() } catch (_: Exception) { }
            recognizer = null
            if (engine != ENGINE_KWS) DocktronMicrophone.ownership.release(MicrophoneOwner.WAKE)
        }
    }

    override fun onDestroy() {
        stopListening()
        if (state !in setOf("unavailable", "model-needed")) state = "stopped"
        if (instance === this) instance = null
        super.onDestroy()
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
        private const val CHANNEL = "docktron-wake"
        private const val ALERT_CHANNEL = "docktron-wake-alerts"
        private const val NOTIFICATION_ID = 7100
        private const val ALERT_ID = 7103

        /** "stopped" | "starting" | "listening" | "paused" | "unavailable". */
        @Volatile var state: String = "stopped"
        @Volatile var currentPhrase: String = DEFAULT_PHRASE
        @Volatile var currentEngine: String = ENGINE_KWS
        /** Live microphone level 0..1 (KWS engine), for the test screen. */
        @Volatile var level: Float = 0f
        @Volatile var detections: Int = 0
        @Volatile var lastDetectionAt: Long = 0
        @Volatile var lastKeyword: String = ""
        /** "wake" | "assist" waiting for the app to pick up (auto-listen). */
        @Volatile var instance: WakeService? = null
        @Volatile var lastSpeechError: Int = 0
        fun pauseForTalk(onReleased: () -> Unit) {
            val service = instance
            if (service == null) onReleased() else service.pauseForTalkInternal(onReleased)
        }
        fun resumeAfterTalk() { instance?.resumeAfterTalkInternal() }
        @Volatile var pendingAction: String = ""
        @Volatile var pendingAt: Long = 0
    }
}
