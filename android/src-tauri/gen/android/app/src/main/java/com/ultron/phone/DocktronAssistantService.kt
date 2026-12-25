package com.docknd.docktron

import android.content.Intent
import android.os.Bundle
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService

/**
 * Default-assistant role support (v0.3.1): when Ahmad sets Docktron as
 * the phone's default assistant, long-press home / corner swipe / power
 * button summon Docktron like Gemini. The session opens Docktron's voice
 * screen and starts listening (see ExtraPlugin.wakePending).
 *
 * Honest limit: the always-on screen-off hotword DSP ("Hey Google" with
 * the screen off) is reserved for privileged system assistants. A
 * sideloaded app cannot use it — the opt-in on-device keyword spotter in
 * WakeService is the closest legal route.
 */
class DocktronVoiceInteractionService : VoiceInteractionService() {
    override fun onReady() {
        super.onReady()
        WakeService.pendingAction = WakeService.PENDING_ASSIST_READY
    }
}

class DocktronVoiceSessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?): VoiceInteractionSession {
        return DocktronVoiceSession(this)
    }
}

class DocktronVoiceSession(service: VoiceInteractionSessionService) :
    VoiceInteractionSession(service) {
    override fun onShow(args: Bundle?, showFlags: Int) {
        super.onShow(args, showFlags)
        WakeService.pendingAction = WakeService.PENDING_ASSIST
        WakeService.pendingAt = System.currentTimeMillis()
        val open = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("docktron_action", "assist")
        }
        try {
            context.startActivity(open)
        } catch (_: Exception) { }
        hide()
    }
}
