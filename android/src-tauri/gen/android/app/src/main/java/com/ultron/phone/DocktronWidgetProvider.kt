package com.docknd.docktron

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews

/**
 * Docktron home-screen widget (v0.3.0): assistant name, today's brief line,
 * and Ask / Voice / Browser shortcuts into Docktron. The HUD pushes the name
 * and brief through ExtraPlugin.widgetBrief (private prefs); buttons open
 * MainActivity with a docktron_action extra ("ask" | "voice" | "browser").
 *
 * Resource ids are looked up by name instead of via R: this project's Kotlin
 * package (com.docknd.docktron) differs from its Gradle namespace, and the
 * existing native code deliberately avoids R for that reason.
 */
class DocktronWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        for (id in appWidgetIds) {
            appWidgetManager.updateAppWidget(id, buildViews(context))
        }
    }

    companion object {
        const val PREFS = "docktron_widget"
        const val KEY_NAME = "name"
        const val KEY_BRIEF = "brief"

        /** Re-render every placed widget (called after widgetBrief). */
        fun updateAll(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(
                ComponentName(context, DocktronWidgetProvider::class.java),
            )
            if (ids.isEmpty()) return
            val views = buildViews(context)
            for (id in ids) manager.updateAppWidget(id, views)
        }

        private fun buildViews(context: Context): RemoteViews {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val name = prefs.getString(KEY_NAME, null)?.takeIf { it.isNotBlank() } ?: "Docktron"
            val brief = prefs.getString(KEY_BRIEF, null)?.takeIf { it.isNotBlank() }
                ?: "Tap Ask to talk to $name."
            val layoutId = context.resources.getIdentifier(
                "widget_docktron", "layout", context.packageName,
            )
            val views = RemoteViews(context.packageName, layoutId)
            fun id(resName: String): Int =
                context.resources.getIdentifier(resName, "id", context.packageName)
            views.setTextViewText(id("widget_name"), name)
            views.setTextViewText(id("widget_brief"), brief)
            views.setOnClickPendingIntent(id("widget_ask"), openIntent(context, "ask", 7201))
            views.setOnClickPendingIntent(id("widget_voice"), openIntent(context, "voice", 7202))
            views.setOnClickPendingIntent(id("widget_browser"), openIntent(context, "browser", 7203))
            views.setOnClickPendingIntent(id("widget_root"), openIntent(context, "ask", 7204))
            return views
        }

        private fun openIntent(context: Context, action: String, requestCode: Int): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                data = Uri.parse("docktron://widget/$action")
                putExtra("docktron_action", action)
            }
            return PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
