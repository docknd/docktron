package com.docknd.docktron

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import org.json.JSONObject

/**
 * Docktron reminders (v0.3.0): AlarmManager alarms that post a notification
 * (channel docktron-reminders, tap opens Docktron) and reschedule themselves
 * when they repeat daily/weekly. Definitions live in private prefs so a
 * repeat can be re-armed even if the app process was dead when it fired.
 */
object DocktronAlarms {
    const val PREFS = "docktron_alarms"
    const val CHANNEL = "docktron-reminders"
    private const val DAY_MS = 24L * 60L * 60L * 1000L

    fun exactAllowed(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        return am.canScheduleExactAlarms()
    }

    private fun pendingIntent(
        context: Context,
        id: String,
        title: String,
        body: String,
        atMillis: Long,
        repeat: String,
    ): PendingIntent {
        val intent = Intent(context, AlarmReceiver::class.java).apply {
            action = "com.docknd.docktron.ALARM"
            data = Uri.parse("docktron://alarm/" + Uri.encode(id))
            putExtra("id", id)
            putExtra("title", title)
            putExtra("body", body)
            putExtra("atMillis", atMillis)
            putExtra("repeat", repeat)
        }
        return PendingIntent.getBroadcast(
            context,
            id.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    /**
     * Store + arm one alarm. Returns true when it is exact (the user has
     * granted exact alarms, or Android is old enough not to ask); otherwise
     * it still fires, just possibly a little late, via setAndAllowWhileIdle.
     */
    fun schedule(
        context: Context,
        id: String,
        title: String,
        body: String,
        atMillis: Long,
        repeat: String,
    ): Boolean {
        val safeRepeat = when (repeat.lowercase()) {
            "daily" -> "daily"
            "weekly" -> "weekly"
            else -> "none"
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(
                "alarm_$id",
                JSONObject().apply {
                    put("id", id)
                    put("title", title)
                    put("body", body)
                    put("atMillis", atMillis)
                    put("repeat", safeRepeat)
                }.toString(),
            )
            .apply()
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pending = pendingIntent(context, id, title, body, atMillis, safeRepeat)
        if (exactAllowed(context)) {
            try {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMillis, pending)
                return true
            } catch (_: SecurityException) {
                // Permission was revoked between check and set: fall through.
            }
        }
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMillis, pending)
        return false
    }

    fun cancel(context: Context, id: String) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        // Extras don't affect PendingIntent identity; id-derived data + code do.
        am.cancel(pendingIntent(context, id, "", "", 0L, "none"))
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .remove("alarm_$id")
            .apply()
    }

    /** Next fire time for a repeat, always in the future. */
    fun nextAt(atMillis: Long, repeat: String, now: Long = System.currentTimeMillis()): Long {
        val step = when (repeat) {
            "daily" -> DAY_MS
            "weekly" -> 7L * DAY_MS
            else -> return atMillis
        }
        var next = atMillis
        if (next <= now) {
            val missed = (now - next) / step + 1
            next += missed * step
        }
        return next
    }
}

class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra("id") ?: return
        // Prefer the stored definition (it is the latest the user set).
        var title = intent.getStringExtra("title").orEmpty()
        var body = intent.getStringExtra("body").orEmpty()
        var atMillis = intent.getLongExtra("atMillis", 0L)
        var repeat = intent.getStringExtra("repeat") ?: "none"
        val stored = context.getSharedPreferences(DocktronAlarms.PREFS, Context.MODE_PRIVATE)
            .getString("alarm_$id", null)
        if (stored != null) {
            try {
                val json = JSONObject(stored)
                title = json.optString("title", title)
                body = json.optString("body", body)
                atMillis = json.optLong("atMillis", atMillis)
                repeat = json.optString("repeat", repeat)
            } catch (_: Exception) { }
        }
        if (title.isBlank()) title = "Docktron reminder"

        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(
                    DocktronAlarms.CHANNEL,
                    "Docktron reminders",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply { description = "Reminders and alarms you set in Docktron" },
            )
        }
        val open = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("docktron_action", "reminder")
            putExtra("docktron_alarm_id", id)
        }
        val tap = PendingIntent.getActivity(
            context,
            ("reminder-$id").hashCode(),
            open,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(context, DocktronAlarms.CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(tap)
            .build()
        try {
            nm.notify(("docktron-alarm-$id").hashCode(), notification)
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS not granted: the alarm still reschedules below.
        }

        if (repeat == "daily" || repeat == "weekly") {
            val next = DocktronAlarms.nextAt(
                if (atMillis > 0) atMillis else System.currentTimeMillis(),
                repeat,
            )
            DocktronAlarms.schedule(context, id, title, body, next, repeat)
        } else {
            context.getSharedPreferences(DocktronAlarms.PREFS, Context.MODE_PRIVATE).edit()
                .remove("alarm_$id")
                .apply()
        }
    }
}
