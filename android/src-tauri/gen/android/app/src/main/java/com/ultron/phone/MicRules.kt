package com.docknd.docktron

/**
 * Microphone ownership, restart backoff and plain-English speech errors
 * (v0.7.0 mic fix). Pure logic, no Android types, so MicRulesTest checks it
 * in CI. Background: on v0.3.1 push-to-talk could fail with raw
 * "speech recognition error 10" (too many requests) when the wake
 * recogniser loop and push-to-talk competed for one recogniser.
 */
object MicRules {
    const val OWNER_NONE = "none"
    const val OWNER_WAKE = "wake"
    const val OWNER_PUSH_TO_TALK = "push-to-talk"
    const val OWNER_TEST = "mic-test"

    /**
     * Single recogniser owner. Push-to-talk and the mic test preempt the
     * wake loop; the wake loop may only run when nobody else owns the mic.
     */
    fun canAcquire(current: String, requester: String): Boolean = when (requester) {
        OWNER_PUSH_TO_TALK, OWNER_TEST -> true
        OWNER_WAKE -> current == OWNER_NONE || current == OWNER_WAKE
        else -> current == OWNER_NONE
    }

    /** Wake must pause while push-to-talk / mic test owns the microphone. */
    fun wakeMustPause(owner: String): Boolean =
        owner == OWNER_PUSH_TO_TALK || owner == OWNER_TEST

    /** Exponential restart backoff: 0.5s, 1s, 2s, 4s, capped at 8s. */
    fun backoffMs(attempt: Int, baseMs: Long = 500, capMs: Long = 8_000): Long {
        if (attempt <= 0) return baseMs
        var delay = baseMs
        repeat(attempt) { delay = minOf(delay * 2, capMs) }
        return minOf(delay, capMs)
    }

    /** Errors worth retrying (with backoff + a fresh recogniser). */
    fun isRetryable(error: Int): Boolean = error in setOf(2, 4, 8, 10, 11)

    /** Errors where the offline sherpa-onnx fallback should take over. */
    fun useOfflineFallback(error: Int): Boolean = error in setOf(2, 4, 8, 10, 11, 12, 13)

    /** Destroy the recogniser between sessions for these errors. */
    fun shouldDestroy(error: Int): Boolean = error in setOf(3, 4, 5, 8, 10, 11, 12, 13)

    /** Human message per SpeechRecognizer error code — never raw "error 10". */
    fun errorMessage(error: Int): String = when (error) {
        1 -> "Speech timed out reaching the speech service. Check your connection, or download the offline speech model in Essentials, Voice & models."
        2 -> "No connection for speech recognition. Check Wi-Fi/data, or use the offline speech model from Essentials, Voice & models."
        3 -> "The microphone had an audio problem. Close other apps using the mic and tap to talk again."
        4 -> "The speech service had a problem. Wait a moment and tap to talk again."
        5 -> "Speech recognition was interrupted. Tap to talk again."
        6 -> "I didn't hear anything. Tap the mic and speak a little closer."
        7 -> "I couldn't make out any words. Tap the mic and try again, a bit slower."
        8 -> "The speech recogniser is busy — another app or the wake word may be using it. I paused the wake word; tap to talk again in a moment."
        9 -> "Microphone permission is off for Docktron. Allow it in Android Settings, Apps, Docktron, Permissions, Microphone — or tap Open mic settings in the self-test."
        10 -> "Too many speech requests in a row — the recogniser needs a short rest. I paused the wake word so they stop competing; wait a few seconds and tap to talk again."
        11 -> "The speech service disconnected, or its offline language pack is missing. Reconnect, or download the UK English offline pack in Android Settings, or the offline speech model in Essentials, Voice & models."
        12, 13 -> "That speech language isn't available offline on this phone. Download the UK English offline pack in Android Settings, or the offline speech model in Essentials, Voice & models."
        else -> "Speech recognition hit a problem. Tap to talk again, or type instead — everything else still works."
    }
}

/**
 * The one microphone owner for the whole app. WakeService polls
 * [wakeMustPause]; VoicePlugin acquires for push-to-talk / mic test and
 * releases when the session ends, so the wake loop resumes afterwards.
 */
object MicGate {
    @Volatile var owner: String = MicRules.OWNER_NONE
        private set

    @Synchronized
    fun acquire(requester: String): Boolean {
        if (!MicRules.canAcquire(owner, requester)) return false
        owner = requester
        return true
    }

    @Synchronized
    fun release(requester: String) {
        if (owner == requester) owner = MicRules.OWNER_NONE
    }

    fun wakeMustPause(): Boolean = MicRules.wakeMustPause(owner)

    fun status(): String = when (owner) {
        MicRules.OWNER_PUSH_TO_TALK -> "push-to-talk owns the mic; wake word paused"
        MicRules.OWNER_TEST -> "mic test owns the mic; wake word paused"
        MicRules.OWNER_WAKE -> "wake word owns the mic"
        else -> "mic free"
    }
}
