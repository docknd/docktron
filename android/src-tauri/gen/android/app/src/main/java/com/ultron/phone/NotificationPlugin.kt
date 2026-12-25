package com.docknd.docktron

import android.app.Activity
import android.content.Intent
import android.provider.Settings
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray

/** Notification triage bridge (Phase 2): read/clear the on-device inbox. */
@TauriPlugin
class NotificationPlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun state(invoke: Invoke) = invoke.resolve(JSObject().apply {
        put("state", if (DocktronNotificationListener.enabled(activity)) "ready" else "off")
    })

    /** Android's notification-access page: only the user can switch this on. */
    @Command
    fun allow(invoke: Invoke) {
        activity.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        invoke.resolve(JSObject().apply { put("state", "off") })
    }

    @Command
    fun list(invoke: Invoke) = invoke.resolve(JSObject().apply {
        put("items", JSONArray(DocktronNotificationListener.items(activity)))
    })

    @Command
    fun clear(invoke: Invoke) {
        DocktronNotificationListener.clear(activity)
        invoke.resolve(JSObject().apply { put("items", JSONArray()) })
    }
}
