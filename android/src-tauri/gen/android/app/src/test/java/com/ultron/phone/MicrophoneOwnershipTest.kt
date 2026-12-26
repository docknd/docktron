package com.docknd.docktron

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MicrophoneOwnershipTest {
    @Test
    fun pushToTalkCannotAcquireUntilWakeReleasesTheMicrophone() {
        val state = MicrophoneOwnership()

        assertTrue(state.acquire(MicrophoneOwner.WAKE))
        assertFalse(state.acquire(MicrophoneOwner.PUSH_TO_TALK))
        state.release(MicrophoneOwner.WAKE)
        assertTrue(state.acquire(MicrophoneOwner.PUSH_TO_TALK))
        assertEquals(MicrophoneOwner.PUSH_TO_TALK, state.owner)
    }

    @Test
    fun onlyTheCurrentOwnerCanReleaseTheMicrophone() {
        val state = MicrophoneOwnership()

        assertTrue(state.acquire(MicrophoneOwner.PUSH_TO_TALK))
        state.release(MicrophoneOwner.WAKE)
        assertEquals(MicrophoneOwner.PUSH_TO_TALK, state.owner)
        state.release(MicrophoneOwner.PUSH_TO_TALK)
        assertEquals(MicrophoneOwner.NONE, state.owner)
    }
}
