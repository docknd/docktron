package com.docknd.docktron

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

/** Config the HUD hands the bubble: who it is, and which brain answers in it. */
@InvokeArg
class BubbleShowArgs {
    var name: String = ""
    var mode: String = ""
    var baseUrl: String = ""
    var apiKey: String = ""
    var model: String = ""
}

/** Docktron bubble controls. Overlay permission is the user's to grant. */
@TauriPlugin
class BubblePlugin(private val activity: Activity) : Plugin(activity) {
    private fun state(): String = when {
        !Settings.canDrawOverlays(activity) -> "needs overlay permission"
        BubbleService.running -> "showing"
        else -> "hidden"
    }

    @Command
    fun state(invoke: Invoke) = invoke.resolve(JSObject().apply { put("state", state()) })

    /**
     * Show the bubble. Args {name, mode, baseUrl, apiKey, model} are stored in
     * private prefs for BubbleService's mini-chat (mode "offline" = local
     * replies only). Called with no args, the previous config is kept.
     */
    @Command
    fun show(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(BubbleShowArgs::class.java)
            activity.getSharedPreferences(BubbleService.PREFS, Context.MODE_PRIVATE)
                .edit()
                .putString(BubbleService.KEY_NAME, args.name)
                .putString(BubbleService.KEY_MODE, args.mode)
                .putString(BubbleService.KEY_BASE_URL, args.baseUrl)
                .putString(BubbleService.KEY_API_KEY, args.apiKey)
                .putString(BubbleService.KEY_MODEL, args.model)
                .apply()
        } catch (_: Exception) {
            // No config sent: keep whatever the bubble already knows.
        }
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
