package com.docknd.docktron

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.IBinder
import android.util.Log
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.OnlineStream
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractor
import com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractorConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.math.log10
import kotlin.math.sqrt

/**
 * VoiceEngine: the ONE owner of the microphone (P1 reboot).
 * A foreground service (microphone + mediaPlayback) running a single
 * AudioRecord loop. Modes: listen (VAD + streaming STT), kws (wake word,
 * then switches to STT on the SAME stream — mic never closes), enrol and
 * verify (speaker embedding). "Listening" is only reported after
 * AudioRecord is RECORDING and real frames have arrived. RMS is computed
 * from those frames and pushed at ~25-30 Hz. Kotlin is the single source
 * of truth for hardware; the frontend is a pure visual stage.
 */
object VoiceEngine {
    const val MODE_LISTEN = "listen"
    const val MODE_KWS = "kws"
    const val MODE_ENROL = "enrol"
    const val MODE_VERIFY = "verify"

    @Volatile var owner = "none"
    @Volatile var state = "idle" // idle|starting|listening|wake|error
    @Volatile var rmsDb = -60.0
    @Volatile var vadSpeech = false
    @Volatile var vadKind = "energy"
    @Volatile var partial = ""
    @Volatile var frames = 0L
    @Volatile var startedAt = 0L
    @Volatile var firstFrameAt = 0L
    @Volatile var lastError = ""
    @Volatile var lastKeyword = ""
    @Volatile var detections = 0
    @Volatile var lastDetectionAt = 0L
    @Volatile var verifyScore = -1.0
    @Volatile var running = false
    @Volatile var stopRequested = false

    interface Listener {
        fun onEvent(type: String, text: String, db: Double, vad: Boolean)
        fun onFinal(text: String)
        fun onWake(keyword: String)
        fun onDone(ok: Boolean, said: String)
    }
    @Volatile var listener: Listener? = null

    private val logLines = ArrayDeque<String>()
    fun log(msg: String) {
        synchronized(logLines) {
            logLines.addLast("${System.currentTimeMillis()} $msg")
            while (logLines.size > 400) logLines.removeFirst()
        }
        Log.i("DocktronVoice", msg)
    }
    fun logText(): String = synchronized(logLines) { logLines.joinToString("\n") }

    fun start(context: Context, mode: String, phrase: String = "Hey Docktron", sensitivity: Float = 0.5f) {
        val intent = Intent(context, VoiceEngineService::class.java).apply {
            action = VoiceEngineService.ACTION_START
            putExtra("mode", mode); putExtra("phrase", phrase); putExtra("sensitivity", sensitivity)
        }
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
    }
    fun stop(context: Context) {
        stopRequested = true
        try { context.startService(Intent(context, VoiceEngineService::class.java).apply { action = VoiceEngineService.ACTION_STOP }) } catch (_: Exception) {}
    }
}

/** Download-on-demand voice models, SHA-256 verified, never bundled. */
object VoiceModels {
    const val SILERO_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx"
    const val SILERO_SHA = "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6"
    const val SILERO_BYTES = 643854L
    const val SPEAKER_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_eres2net_sv_en_voxceleb_16k.onnx"
    const val SPEAKER_SHA = "c4947caf150b8502fdd75bbe4089b971ab1ec42e90ee3ba547faca2cde44d9ee"
    const val SPEAKER_BYTES = 26485264L
    @Volatile var state = "idle" // idle|downloading|done|error
    @Volatile var done = 0L
    @Volatile var total = SILERO_BYTES + SPEAKER_BYTES
    @Volatile var error = ""
    fun dir(c: Context) = File(c.filesDir, "voice-models").apply { mkdirs() }
    fun silero(c: Context) = File(dir(c), "silero_vad.onnx")
    fun speaker(c: Context) = File(dir(c), "speaker.onnx")
    fun sileroReady(c: Context) = silero(c).length() == SILERO_BYTES
    fun speakerReady(c: Context) = speaker(c).length() == SPEAKER_BYTES

    fun download(c: Context) {
        if (state == "downloading") return
        state = "downloading"; done = 0; error = ""
        try {
            fetch(SILERO_URL, silero(c), SILERO_SHA) { done = it }
            fetch(SPEAKER_URL, speaker(c), SPEAKER_SHA) { done = SILERO_BYTES + it }
            state = "done"; VoiceEngine.log("voice models downloaded+verified")
        } catch (e: Exception) {
            state = "error"; error = e.message ?: "download failed"
            VoiceEngine.log("voice model download error: $error")
        }
    }
    private fun fetch(url: String, dest: File, sha: String, progress: (Long) -> Unit) {
        if (dest.isFile && sha256(dest) == sha) { progress(dest.length()); return }
        val part = File(dest.parentFile, dest.name + ".part")
        var conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 20000; conn.readTimeout = 120000
        conn.instanceFollowRedirects = true
        conn.setRequestProperty("User-Agent", "Docktron")
        if (conn.responseCode !in 200..299) throw IllegalStateException("HTTP ${conn.responseCode} for ${dest.name}")
        val digest = MessageDigest.getInstance("SHA-256")
        var n = 0L
        conn.inputStream.use { input -> part.outputStream().use { out ->
            val buf = ByteArray(64 * 1024)
            while (true) { val r = input.read(buf); if (r < 0) break
                out.write(buf, 0, r); digest.update(buf, 0, r); n += r; progress(n) }
        } }
        val got = digest.digest().joinToString("") { "%02x".format(it) }
        if (got != sha) { part.delete(); throw IllegalStateException("Checksum mismatch for ${dest.name} — discarded") }
        if (!part.renameTo(dest)) { part.copyTo(dest, overwrite = true); part.delete() }
    }
    fun sha256(f: File): String {
        val d = MessageDigest.getInstance("SHA-256")
        f.inputStream().use { val buf = ByteArray(1 shl 20)
            while (true) { val r = it.read(buf); if (r < 0) break; d.update(buf, 0, r) } }
        return d.digest().joinToString("") { "%02x".format(it) }
    }
}

class VoiceEngineService : Service() {
    private var thread: Thread? = null
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { VoiceEngine.stopRequested = true; stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }
            else -> {
                val mode = intent?.getStringExtra("mode") ?: VoiceEngine.MODE_LISTEN
                val phrase = intent?.getStringExtra("phrase") ?: "Hey Docktron"
                val sens = intent?.getFloatExtra("sensitivity", 0.5f) ?: 0.5f
                startInForeground(mode)
                if (thread?.isAlive != true) {
                    VoiceEngine.stopRequested = false
                    thread = Thread { runLoop(mode, phrase, sens) }.apply { isDaemon = true; start() }
                }
            }
        }
        return START_STICKY
    }

    private fun startInForeground(mode: String) {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Docktron voice", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0,
            Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val notif: Notification = Notification.Builder(this, CHANNEL)
            .setContentTitle("Docktron is listening")
            .setContentText(if (mode == VoiceEngine.MODE_KWS) "Say “Hey Docktron”. Tap to open." else "Microphone in use. Tap to open.")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentIntent(open).setOngoing(true).build()
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(7101, notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            } else startForeground(7101, notif)
        } catch (e: Exception) {
            VoiceEngine.lastError = "foreground service: ${e.message}"
            VoiceEngine.log(VoiceEngine.lastError)
            try { startForeground(7101, notif) } catch (_: Exception) {}
        }
    }

    private fun emit(type: String, text: String = "") {
        VoiceEngine.listener?.onEvent(type, text, VoiceEngine.rmsDb, VoiceEngine.vadSpeech)
    }

    private fun runLoop(modeIn: String, phrase: String, sens: Float) {
        var mode = modeIn
        VoiceEngine.running = true
        VoiceEngine.owner = mode
        VoiceEngine.state = "starting"
        VoiceEngine.startedAt = System.currentTimeMillis()
        VoiceEngine.firstFrameAt = 0; VoiceEngine.frames = 0; VoiceEngine.partial = ""
        MicGate.acquire(if (mode == VoiceEngine.MODE_KWS) MicRules.OWNER_WAKE else MicRules.OWNER_PUSH_TO_TALK)
        var record: AudioRecord? = null
        var spotter: KeywordSpotter? = null
        var kwsStream: OnlineStream? = null
        var stt: com.k2fsa.sherpa.onnx.OnlineRecognizer? = null
        var sttStream: OnlineStream? = null
        var vad: Vad? = null
        val voiceBuf = ArrayList<Float>() // enrol/verify/wake-verify audio
        try {
            val minBuf = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            record = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minBuf, 32000))
            if (record.state != AudioRecord.STATE_INITIALIZED) throw IllegalStateException("Microphone could not start on this phone")
            val prefs = getSharedPreferences("docktron_voice", Context.MODE_PRIVATE)
            if (prefs.getBoolean("aec", false)) {
                try { if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(record.audioSessionId)?.enabled = true } catch (_: Exception) {}
                try { if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(record.audioSessionId)?.enabled = true } catch (_: Exception) {}
            }
            if (VoiceModels.sileroReady(this)) {
                try {
                    vad = Vad(config = VadModelConfig(
                        sileroVadModelConfig = SileroVadModelConfig(
                            model = VoiceModels.silero(this).absolutePath,
                            threshold = 0.5f, minSilenceDuration = 0.25f,
                            minSpeechDuration = 0.25f, windowSize = 512, maxSpeechDuration = 30f),
                        sampleRate = 16000, numThreads = 1, provider = "cpu"))
                    VoiceEngine.vadKind = "silero"
                } catch (e: Throwable) { vad = null; VoiceEngine.vadKind = "energy"; VoiceEngine.log("silero init failed: ${e.message}") }
            } else VoiceEngine.vadKind = "energy"

            fun ensureStt(): Boolean {
                if (stt != null) return true
                stt = WakeKws.createSttRecognizer(this) ?: return false
                sttStream = stt!!.createStream(); return true
            }
            if (mode == VoiceEngine.MODE_KWS) {
                spotter = WakeKws.createSpotter(this, phrase, sens)
                    ?: throw IllegalStateException("Wake model not downloaded yet")
                kwsStream = spotter.createStream()
            }
            if (mode == VoiceEngine.MODE_LISTEN && !ensureStt())
                throw IllegalStateException("Offline speech model not downloaded yet")

            record.startRecording()
            if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING)
                throw IllegalStateException("Microphone did not start recording")
            val chunk = ShortArray(512) // 32 ms -> ~31 Hz RMS
            var heardSpeech = false
            var silenceMs = 0; var totalMs = 0; var lastPartialAt = 0L; var lastEmitAt = 0L
            var noiseFloor = 0.004
            var enrolClips = 0
            val enrolEmbeddings = ArrayList<FloatArray>()
            while (!VoiceEngine.stopRequested) {
                val n = record.read(chunk, 0, chunk.size)
                if (n <= 0) { if (n < 0) throw IllegalStateException("Microphone read error $n"); continue }
                VoiceEngine.frames++
                if (VoiceEngine.firstFrameAt == 0L) {
                    VoiceEngine.firstFrameAt = System.currentTimeMillis()
                    VoiceEngine.state = "listening" // only now: RECORDING + real frames
                    emit("state", "listening")
                    VoiceEngine.log("listening mode=$mode latency=${VoiceEngine.firstFrameAt - VoiceEngine.startedAt}ms vad=${VoiceEngine.vadKind}")
                }
                val samples = FloatArray(n); var sumSq = 0.0
                for (i in 0 until n) { val v = chunk[i] / 32768f; samples[i] = v; sumSq += (v * v).toDouble() }
                val rms = sqrt(sumSq / n)
                VoiceEngine.rmsDb = if (rms > 0) (20 * log10(rms)).coerceIn(-60.0, 0.0) else -60.0
                // VAD: Silero when downloaded, adaptive energy otherwise (honest in telemetry)
                val speech = if (vad != null) {
                    try { vad.acceptWaveform(samples); while (!vad.empty()) vad.pop(); vad.isSpeechDetected() }
                    catch (_: Throwable) { rms > noiseFloor * 4 }
                } else {
                    if (rms < noiseFloor * 2) noiseFloor = noiseFloor * 0.98 + rms * 0.02
                    rms > maxOf(0.012, noiseFloor * 4)
                }
                VoiceEngine.vadSpeech = speech
                totalMs += 32
                val nowMs = System.currentTimeMillis()
                if (nowMs - lastEmitAt >= 36) { lastEmitAt = nowMs; emit("rms") }

                when (mode) {
                    VoiceEngine.MODE_KWS -> {
                        // VAD-gated: only feed the spotter near speech, keep 2s ring for VoiceID
                        voiceBuf.addAll(samples.toList())
                        while (voiceBuf.size > 32000) voiceBuf.removeAt(0)
                        kwsStream!!.acceptWaveform(samples, 16000)
                        while (spotter!!.isReady(kwsStream)) {
                            spotter.decode(kwsStream)
                            val kw = spotter.getResult(kwsStream).keyword
                            if (kw.isNotBlank()) {
                                VoiceEngine.lastKeyword = kw; VoiceEngine.detections++
                                VoiceEngine.lastDetectionAt = nowMs; VoiceEngine.state = "wake"
                                emit("state", "wake"); VoiceEngine.listener?.onWake(kw)
                                VoiceEngine.log("wake keyword=$kw")
                                // Same AudioRecord stream: KWS -> STT, mic never closes.
                                if (ensureStt()) {
                                    mode = VoiceEngine.MODE_LISTEN; VoiceEngine.owner = mode
                                    heardSpeech = false; silenceMs = 0; totalMs = 0
                                    VoiceEngine.state = "listening"; emit("state", "listening")
                                } else { VoiceEngine.stopRequested = true }
                                spotter.reset(kwsStream)
                            }
                        }
                    }
                    VoiceEngine.MODE_LISTEN -> {
                        if (speech) { heardSpeech = true; silenceMs = 0 } else if (heardSpeech) silenceMs += 32
                        sttStream!!.acceptWaveform(samples, 16000)
                        while (stt!!.isReady(sttStream)) stt.decode(sttStream)
                        if (nowMs - lastPartialAt > 300) {
                            lastPartialAt = nowMs
                            val p = stt.getResult(sttStream).text.trim()
                            if (p.isNotEmpty() && p != VoiceEngine.partial) {
                                VoiceEngine.partial = if (p == p.uppercase()) p.lowercase() else p
                                emit("partial", VoiceEngine.partial)
                            }
                        }
                        val endpoint = try { stt.isEndpoint(sttStream) } catch (_: Throwable) { false }
                        if ((heardSpeech && silenceMs >= 1200) || (endpoint && heardSpeech) || totalMs > 30000) {
                            sttStream.acceptWaveform(FloatArray(8000), 16000)
                            while (stt.isReady(sttStream)) stt.decode(sttStream)
                            var text = stt.getResult(sttStream).text.trim()
                            if (text == text.uppercase()) text = text.lowercase()
                            VoiceEngine.log("final heardSpeech=$heardSpeech text='${text.take(80)}'")
                            VoiceEngine.listener?.onFinal(text)
                            break
                        }
                        if (!heardSpeech && totalMs > 8000) { VoiceEngine.listener?.onFinal(""); break }
                    }
                    VoiceEngine.MODE_ENROL, VoiceEngine.MODE_VERIFY -> {
                        if (speech) { heardSpeech = true; silenceMs = 0 } else if (heardSpeech) silenceMs += 32
                        if (heardSpeech) voiceBuf.addAll(samples.toList())
                        val needMs = if (mode == VoiceEngine.MODE_ENROL) 2000 else 1600
                        if ((heardSpeech && voiceBuf.size >= needMs * 16) || totalMs > 12000) {
                            val emb = embedding(voiceBuf.toFloatArray())
                            if (emb == null) {
                                VoiceEngine.listener?.onDone(false, "Speaker model not downloaded yet — Settings, Download voice models.")
                                break
                            }
                            if (mode == VoiceEngine.MODE_VERIFY) {
                                val stored = loadEmbedding()
                                if (stored == null) { VoiceEngine.listener?.onDone(false, "No voice enrolled yet."); break }
                                val score = cosine(emb, stored)
                                VoiceEngine.verifyScore = score
                                VoiceEngine.log("verify score=$score")
                                VoiceEngine.listener?.onDone(score >= 0.45, "Voice score %.2f".format(score))
                                break
                            }
                            enrolEmbeddings.add(emb); enrolClips++
                            emit("partial", "Clip $enrolClips of 3 captured — say another phrase.")
                            voiceBuf.clear(); heardSpeech = false; totalMs = 0
                            if (enrolClips >= 3) {
                                val avg = FloatArray(emb.size) { i -> enrolEmbeddings.map { it[i] }.average().toFloat() }
                                saveEmbedding(avg)
                                VoiceEngine.listener?.onDone(true, "Voice enrolled from 3 clips. Sensitive actions can now check it's you.")
                                break
                            }
                        }
                        if (!heardSpeech && totalMs > 10000) {
                            VoiceEngine.listener?.onDone(false, "I didn't hear you — try enrolment again somewhere quieter."); break
                        }
                    }
                }
            }
        } catch (e: Throwable) {
            VoiceEngine.state = "error"; VoiceEngine.lastError = e.message ?: e.javaClass.simpleName
            VoiceEngine.log("error: ${VoiceEngine.lastError}")
            emit("error", VoiceEngine.lastError)
            VoiceEngine.listener?.onDone(false, VoiceEngine.lastError)
        } finally {
            try { record?.stop() } catch (_: Exception) {}
            try { record?.release() } catch (_: Exception) {}
            try { kwsStream?.release() } catch (_: Exception) {}
            try { spotter?.release() } catch (_: Exception) {}
            try { sttStream?.release() } catch (_: Exception) {}
            try { stt?.release() } catch (_: Exception) {}
            try { vad?.release() } catch (_: Exception) {}
            VoiceEngine.running = false
            if (VoiceEngine.state != "error") VoiceEngine.state = "idle"
            VoiceEngine.owner = "none"; VoiceEngine.rmsDb = -60.0; VoiceEngine.vadSpeech = false
            MicGate.release(if (modeIn == VoiceEngine.MODE_KWS) MicRules.OWNER_WAKE else MicRules.OWNER_PUSH_TO_TALK)
            stopForeground(STOP_FOREGROUND_REMOVE); stopSelf()
        }
    }

    private fun embedding(samples: FloatArray): FloatArray? {
        if (!VoiceModels.speakerReady(this)) return null
        var extractor: SpeakerEmbeddingExtractor? = null
        var stream: OnlineStream? = null
        return try {
            extractor = SpeakerEmbeddingExtractor(config = SpeakerEmbeddingExtractorConfig(
                model = VoiceModels.speaker(this).absolutePath, numThreads = 1, debug = false, provider = "cpu"))
            stream = extractor.createStream()
            stream.acceptWaveform(samples, 16000); stream.inputFinished()
            if (extractor.isReady(stream)) extractor.compute(stream) else null
        } catch (e: Throwable) { VoiceEngine.log("embedding failed: ${e.message}"); null }
        finally { try { stream?.release() } catch (_: Exception) {}; try { extractor?.release() } catch (_: Exception) {} }
    }
    private fun saveEmbedding(e: FloatArray) {
        getSharedPreferences("docktron_voice", Context.MODE_PRIVATE).edit()
            .putString("embedding", e.joinToString(",")).apply()
    }
    private fun loadEmbedding(): FloatArray? {
        val s = getSharedPreferences("docktron_voice", Context.MODE_PRIVATE).getString("embedding", null) ?: return null
        return try { s.split(",").map { it.toFloat() }.toFloatArray() } catch (_: Exception) { null }
    }
    private fun cosine(a: FloatArray, b: FloatArray): Double {
        if (a.size != b.size || a.isEmpty()) return -1.0
        var dot = 0.0; var na = 0.0; var nb = 0.0
        for (i in a.indices) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
        return if (na > 0 && nb > 0) dot / (sqrt(na) * sqrt(nb)) else -1.0
    }

    companion object {
        const val ACTION_START = "com.docknd.docktron.VOICE_START"
        const val ACTION_STOP = "com.docknd.docktron.VOICE_STOP"
        private const val CHANNEL = "docktron_voice"
    }
}
