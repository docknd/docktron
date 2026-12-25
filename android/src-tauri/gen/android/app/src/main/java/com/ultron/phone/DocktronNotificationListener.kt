package com.docknd.docktron

import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject

/**
 * Notification triage source (Phase 2). Off until the user grants
 * notification access in Android settings. Keeps only the last 50
 * notifications on-device in SharedPreferences; codes are scrubbed before
 * storage and nothing is uploaded. Notification text is data, never
 * instructions.
 */
class DocktronNotificationListener : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val n = sbn ?: return
        if (n.packageName == packageName) return
        val extras = n.notification.extras
        val title = extras.getCharSequence("android.title")?.toString().orEmpty()
        val text = extras.getCharSequence("android.text")?.toString().orEmpty()
        if (title.isBlank() && text.isBlank()) return
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val existing = try {
            JSONArray(prefs.getString(KEY, "[]"))
        } catch (_: Exception) {
            JSONArray()
        }
        val entry = JSONObject()
            .put("app", appLabel(n.packageName))
            .put("pkg", n.packageName)
            .put("title", scrub(title))
            .put("text", scrub(text))
            .put("at", n.postTime)
        val out = JSONArray()
        out.put(entry)
        for (i in 0 until minOf(existing.length(), 49)) out.put(existing.get(i))
        prefs.edit().putString(KEY, out.toString()).apply()
    }

    private fun appLabel(pkg: String): String = try {
        packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
    } catch (_: Exception) {
        pkg
    }

    companion object {
        const val PREFS = "docktron_notifications"
        const val KEY = "items"

        fun scrub(s: String): String =
            s.replace(Regex("\\b\\d{4,8}\\b"), "[code]").take(300)

        fun enabled(context: Context): Boolean {
            val flat = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners")
                ?: return false
            val mine = ComponentName(context, DocktronNotificationListener::class.java)
            return flat.split(":").any {
                val c = ComponentName.unflattenFromString(it)
                c != null && c.packageName == mine.packageName && c.className == mine.className
            }
        }

        fun items(context: Context): String =
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "[]") ?: "[]"

        fun clear(context: Context) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).apply()
        }
    }
}
