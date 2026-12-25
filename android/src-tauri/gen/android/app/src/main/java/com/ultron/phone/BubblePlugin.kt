package com.docknd.docktron

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

/** Docktron bubble controls (Phase 1). Overlay permission is the user's to grant. */
@TauriPlugin
class BubblePlugin(private val activity: Activity) : Plugin(activity) {
    private fun state(): String = when {
        !Settings.canDrawOverlays(activity) -> "needs overlay permission"
        BubbleService.running -> "showing"
        else -> "hidden"
    }

    @Command
    fun state(invoke: Invoke) = invoke.resolve(JSObject().apply { put("state", state()) })

    @Command
    fun show(invoke: Invoke) {
        if (!Settings.canDrawOverlays(activity)) {
            invoke.resolve(JSObject().apply { put("state", state()) })
            return
        }
        activity.startService(Intent(activity, BubbleService::class.java))
        invoke.resolve(JSObject().apply { put("state", "showing") })
    }

    @Command
    fun hide(invoke: Invoke) {
        activity.stopService(Intent(activity, BubbleService::class.java))
        invoke.resolve(JSObject().apply { put("state", "hidden") })
    }

    /** Android's own "display over other apps" page for Docktron. */
    @Command
    fun allow(invoke: Invoke) {
        val intent = Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:" + activity.packageName),
        )
        activity.startActivity(intent)
        invoke.resolve(JSObject().apply { put("state", state()) })
    }
}
