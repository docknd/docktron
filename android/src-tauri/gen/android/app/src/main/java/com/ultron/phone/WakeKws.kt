package com.docknd.docktron

import android.content.Context
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineRecognizer
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale

/**
 * True on-device keyword spotting for the wake phrase (v0.3.1), using
 * sherpa-onnx's streaming Zipformer KWS model (Apache-2.0, k2-fsa).
 *
 * Unlike the old recogniser loop, this runs a small dedicated model
 * entirely on the phone: no network, no beeps, no restart gaps. The model
 * (~16 MB) is downloaded in-app on request, checksum-verified, and kept in
 * private storage — it is not bundled in the APK.
 */
object WakeKws {
    const val MODEL_URL =
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/" +
            "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01-mobile.tar.bz2"
    const val MODEL_SHA256 =
        "2e6ac2577310bfa2f4b6b5fab0478b868c9d0b2cb2c51b3e13b50581b588864d"
    const val MODEL_BYTES = 15_667_804L

    private const val ENCODER = "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx"
    private const val DECODER = "decoder-epoch-12-avg-2-chunk-16-left-64.onnx"
    private const val JOINER = "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx"
    private val WANTED = setOf(ENCODER, DECODER, JOINER, "tokens.txt")

    @Volatile var downloadState: String = "idle" // idle|downloading|done|error
    @Volatile var downloadDone: Long = 0
    @Volatile var downloadError: String = ""

    fun modelDir(context: Context): File = File(context.filesDir, "wake-kws")

    fun isReady(context: Context): Boolean {
        val dir = modelDir(context)
        return WANTED.all { File(dir, it).let { f -> f.isFile && f.length() > 0 } }
    }

    /** Download + verify + unpack the KWS model. Blocking; call off-main. */
    fun download(context: Context) {
        if (downloadState == "downloading") return
        downloadState = "downloading"
        downloadDone = 0
        downloadError = ""
        val dir = modelDir(context).apply { mkdirs() }
        val archive = File(dir, "model.tar.bz2.part")
        try {
            var conn = URL(MODEL_URL).openConnection() as HttpURLConnection
            conn.connectTimeout = 20_000
            conn.readTimeout = 120_000
            conn.instanceFollowRedirects = true
            conn.setRequestProperty("User-Agent", "Docktron")
            if (conn.responseCode !in 200..299) {
                throw IllegalStateException("Download failed (HTTP ${conn.responseCode})")
            }
            val digest = MessageDigest.getInstance("SHA-256")
            conn.inputStream.use { input ->
                archive.outputStream().use { output ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        output.write(buf, 0, n)
                        digest.update(buf, 0, n)
                        downloadDone += n
                    }
                }
            }
            val sha = digest.digest().joinToString("") { "%02x".format(it) }
            if (sha != MODEL_SHA256) {
                archive.delete()
                throw IllegalStateException("Checksum mismatch — download discarded, please retry")
            }
            // Unpack only the four files the spotter needs.
            TarArchiveInputStream(BZip2CompressorInputStream(archive.inputStream())).use { tar ->
                var entry = tar.nextEntry
                while (entry != null) {
                    val name = File(entry.name).name
                    if (!entry.isDirectory && name in WANTED) {
                        File(dir, name).outputStream().use { tar.copyTo(it) }
                    }
                    entry = tar.nextEntry
                }
            }
            archive.delete()
            if (!isReady(context)) throw IllegalStateException("Model unpack incomplete — please retry")
            downloadState = "done"
        } catch (e: Exception) {
            downloadState = "error"
            downloadError = e.message ?: "Download failed"
            archive.delete()
        }
    }

    /**
     * Turn a spoken phrase into a sherpa-onnx keywords.txt line using the
     * model's own BPE vocabulary (tokens.txt), e.g.
     * "Hey Docktron" -> "▁HE Y ▁DO CK T RO N :1.5 #0.25 @HEY_DOCKTRON".
     * Greedy longest-match per word; unknown letters are dropped.
     */
    fun keywordLine(context: Context, phrase: String, sensitivity: Float): String? {
        val tokensFile = File(modelDir(context), "tokens.txt")
        if (!tokensFile.isFile) return null
        val vocab = tokensFile.readLines()
            .mapNotNull { it.substringBeforeLast(' ').takeIf { t -> t.isNotBlank() } }
            .filter { !it.startsWith("<") }
            .toSet()
        val words = phrase.uppercase(Locale.UK)
            .replace(Regex("[^A-Z' ]"), " ")
            .split(Regex("\\s+"))
            .filter { it.isNotBlank() }
        if (words.isEmpty()) return null
        val pieces = mutableListOf<String>()
        for (word in words) {
            var rest = "▁$word"
            while (rest.isNotEmpty()) {
                val match = (minOf(rest.length, 12) downTo 1)
                    .firstNotNullOfOrNull { len ->
                        rest.substring(0, len).takeIf { it in vocab }
                    }
                if (match == null) {
                    // Skip one character we cannot represent.
                    rest = rest.drop(1)
                    if (rest.startsWith("▁")) rest = rest.drop(1)
                    continue
                }
                pieces += match
                rest = rest.drop(match.length)
            }
        }
        if (pieces.isEmpty()) return null
        // Sensitivity 0..1 (UI) -> boost/threshold. Higher = easier to trigger.
        val boost = 1.0f + sensitivity.coerceIn(0f, 1f) * 1.5f
        val threshold = 0.40f - sensitivity.coerceIn(0f, 1f) * 0.25f
        val tag = words.joinToString("_")
        return pieces.joinToString(" ") + " :%.2f #%.2f @%s".format(Locale.UK, boost, threshold, tag)
    }

    /**
     * Offline speech-to-text recogniser reusing the same downloaded model
     * files as the wake spotter (v0.7.0 mic fallback). Null when the model
     * has not been downloaded yet — the caller says so honestly and points
     * at the download (with progress) in Voice & models.
     */
    fun createSttRecognizer(context: Context): OnlineRecognizer? {
        val dir = modelDir(context)
        if (!isReady(context)) return null
        return try {
            OnlineRecognizer(
                assetManager = context.assets,
                config = OnlineRecognizerConfig(
                    featConfig = FeatureConfig().apply {
                        sampleRate = 16_000
                        featureDim = 80
                        dither = 0f
                    },
                    modelConfig = OnlineModelConfig().apply {
                        transducer = OnlineTransducerModelConfig().apply {
                            encoder = File(dir, ENCODER).absolutePath
                            decoder = File(dir, DECODER).absolutePath
                            joiner = File(dir, JOINER).absolutePath
                        }
                        tokens = File(dir, "tokens.txt").absolutePath
                        numThreads = 2
                        debug = false
                        provider = "cpu"
                    },
                    enableEndpoint = true,
                    decodingMethod = "greedy_search",
                    maxActivePaths = 4,
                ),
            )
        } catch (_: Exception) {
            null
        }
    }

    /** Build a spotter for [phrase]; also spots the bare assistant name. */
    fun createSpotter(context: Context, phrase: String, sensitivity: Float): KeywordSpotter? {
        val dir = modelDir(context)
        if (!isReady(context)) return null
        val lines = mutableListOf<String>()
        keywordLine(context, phrase, sensitivity)?.let { lines += it }
        val bare = phrase.trim().substringAfterLast(' ')
        if (bare.isNotBlank() && !phrase.trim().equals(bare, ignoreCase = true)) {
            keywordLine(context, bare, sensitivity)?.let { if (it !in lines) lines += it }
        }
        // Phonetic variants: the BPE vocabulary splits DOCKTRON awkwardly, so
        // also spot how it actually sounds. Tokens are checked against
        // tokens.txt inside keywordLine (unknown pieces are dropped).
        for (variant in listOf("HEY DOCK TRON", "HEY DOC TRON", "DOCK TRON")) {
            keywordLine(context, variant, sensitivity)?.let { if (it !in lines) lines += it }
        }
        if (lines.isEmpty()) return null
        val keywordsFile = File(dir, "keywords.txt")
        keywordsFile.writeText(lines.joinToString("\n", postfix = "\n"))
        return KeywordSpotter(
            config = KeywordSpotterConfig(
                featConfig = FeatureConfig().apply {
                    sampleRate = 16_000
                    featureDim = 80
                    dither = 0f
                },
                modelConfig = OnlineModelConfig().apply {
                    transducer = OnlineTransducerModelConfig().apply {
                        encoder = File(dir, ENCODER).absolutePath
                        decoder = File(dir, DECODER).absolutePath
                        joiner = File(dir, JOINER).absolutePath
                    }
                    tokens = File(dir, "tokens.txt").absolutePath
                    numThreads = 1
                    debug = false
                    provider = "cpu"
                },
                maxActivePaths = 4,
                keywordsFile = keywordsFile.absolutePath,
                keywordsScore = 1.5f,
                keywordsThreshold = 0.25f,
                numTrailingBlanks = 2,
            ),
        )
    }
}
