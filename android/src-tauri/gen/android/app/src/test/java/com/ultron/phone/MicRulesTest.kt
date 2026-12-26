package com.docknd.docktron

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MicRulesTest {
    @Test fun pushToTalkPreemptsWakeButWakeWaits() {
        assertTrue(MicRules.canAcquire(MicRules.OWNER_WAKE, MicRules.OWNER_PUSH_TO_TALK))
        assertTrue(MicRules.canAcquire(MicRules.OWNER_WAKE, MicRules.OWNER_TEST))
        assertFalse(MicRules.canAcquire(MicRules.OWNER_PUSH_TO_TALK, MicRules.OWNER_WAKE))
        assertTrue(MicRules.canAcquire(MicRules.OWNER_NONE, MicRules.OWNER_WAKE))
        assertTrue(MicRules.wakeMustPause(MicRules.OWNER_PUSH_TO_TALK))
        assertFalse(MicRules.wakeMustPause(MicRules.OWNER_NONE))
    }

    @Test fun gateHasASingleOwner() {
        MicGate.release(MicGate.owner)
        assertTrue(MicGate.acquire(MicRules.OWNER_WAKE))
        assertTrue(MicGate.acquire(MicRules.OWNER_PUSH_TO_TALK)) // preempts wake
        assertTrue(MicGate.wakeMustPause())
        assertFalse(MicGate.acquire(MicRules.OWNER_WAKE))
        MicGate.release(MicRules.OWNER_WAKE) // stale release does nothing
        assertTrue(MicGate.wakeMustPause())
        MicGate.release(MicRules.OWNER_PUSH_TO_TALK)
        assertEquals(MicRules.OWNER_NONE, MicGate.owner)
        assertTrue(MicGate.acquire(MicRules.OWNER_WAKE)) // wake resumes
        MicGate.release(MicRules.OWNER_WAKE)
    }

    @Test fun backoffIsExponentialAndCapped() {
        assertEquals(500L, MicRules.backoffMs(0))
        assertEquals(1_000L, MicRules.backoffMs(1))
        assertEquals(2_000L, MicRules.backoffMs(2))
        assertEquals(4_000L, MicRules.backoffMs(3))
        assertEquals(8_000L, MicRules.backoffMs(4))
        assertEquals(8_000L, MicRules.backoffMs(20))
    }

    @Test fun errorsArePlainEnglishNeverRawCodes() {
        for (code in 1..13) {
            val message = MicRules.errorMessage(code)
            assertTrue(message.length > 30)
            assertFalse(message.contains("error $code", ignoreCase = true))
        }
        assertTrue(MicRules.errorMessage(10).contains("Too many speech requests"))
        assertTrue(MicRules.errorMessage(9).contains("permission", ignoreCase = true))
        assertTrue(MicRules.errorMessage(7).contains("couldn't make out"))
        assertTrue(MicRules.errorMessage(8).contains("busy", ignoreCase = true))
        assertTrue(MicRules.errorMessage(12).contains("offline", ignoreCase = true))
    }

    @Test fun retryAndFallbackPolicy() {
        assertTrue(MicRules.isRetryable(10))
        assertTrue(MicRules.isRetryable(8))
        assertFalse(MicRules.isRetryable(9))
        assertTrue(MicRules.useOfflineFallback(10))
        assertTrue(MicRules.useOfflineFallback(12))
        assertFalse(MicRules.useOfflineFallback(7))
        assertTrue(MicRules.shouldDestroy(10))
    }
}
