package com.docknd.docktron

internal enum class MicrophoneOwner { NONE, WAKE, PUSH_TO_TALK }

internal class MicrophoneOwnership {
    @Volatile
    var owner: MicrophoneOwner = MicrophoneOwner.NONE
        private set

    @Synchronized
    fun acquire(requested: MicrophoneOwner): Boolean {
        if (requested == MicrophoneOwner.NONE) return false
        if (owner != MicrophoneOwner.NONE && owner != requested) return false
        owner = requested
        return true
    }

    @Synchronized
    fun release(requested: MicrophoneOwner) {
        if (owner == requested) owner = MicrophoneOwner.NONE
    }
}

internal object DocktronMicrophone {
    val ownership = MicrophoneOwnership()
}
