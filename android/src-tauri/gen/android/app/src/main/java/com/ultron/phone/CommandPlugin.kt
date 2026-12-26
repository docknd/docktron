package com.docknd.docktron

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.app.SearchManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Environment
import android.os.Handler
import android.os.StatFs
import android.provider.ContactsContract
import android.os.Looper
import android.provider.AlarmClock
import android.provider.MediaStore
import android.provider.Settings
import android.view.KeyEvent
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.roundToInt

@InvokeArg
class CommandArgs {
    var action: String = ""
    var text: String = ""
    var to: String = ""
    var number: Int = -1
    var hour: Int = -1
    var minute: Int = -1
}

@InvokeArg
class LookupArgs {
    var kind: String = ""
    var query: String = ""
}

/**
 * The instant commands (frontend/src/lib/commands.ts), with what every app may do: no permission is
 * asked for. Media keys and volume are adapted from Vikas Kashyap's Docktron phone app (Player.kt).
 */
@TauriPlugin
class CommandPlugin(private val activity: Activity) : Plugin(activity) {
    private val work = Executors.newSingleThreadExecutor()
    private val audio get() = activity.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    @Command
    fun run(invoke: Invoke) {
        val a = invoke.parseArgs(CommandArgs::class.java)
        val said = try { act(a) } catch (_: ActivityNotFoundException) { if (a.action in CLOCK) "Your clock app doesn't let me set that. Please set it there yourself." else null }
            catch (_: SecurityException) { "Your phone didn't allow that." }
        val answer = { text: String? -> invoke.resolve(JSObject().apply { if (text != null) put("said", text) }) }
        val sound = when (a.action) { "play", "next", "previous" -> true; "pause" -> false; else -> null }
        if (said == null || sound == null || said == SILENT) return answer(said)
        // A music app may ignore the key, or none may be open: say what really happened.
        Handler(Looper.getMainLooper()).postDelayed({ answer(if (audio.isMusicActive == sound) said else if (sound) "Nothing started playing. Open your music app first." else "It's still playing. Please pause it in its app.") }, 1500)
    }


    /**
     * v0.7.0 offline commands that need Android hands: contacts, drafts,
     * settings panels, brightness, clipboard, storage, screen reading.
     * Approval already happened in the frontend router; drafts still need
     * Ahmad to press send, and the dialler still needs him to press call.
     */
    @Command
    fun offline(invoke: Invoke) {
        val a = invoke.parseArgs(CommandArgs::class.java)
        val out = JSObject()
        try {
            when (a.action) {
                "contact" -> contact(a.text, out)
                "requestcontacts" -> {
                    ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.READ_CONTACTS), 7007)
                    out.put("said", "Android is asking about Contacts.")
                }
                "dial" -> {
                    val number = OfflineRules.dialable(a.to)
                    if (number.length < 3) out.put("said", "That number looks too short to dial.")
                    else {
                        go(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null)))
                        out.put("said", "Dialler ready with $number — press call when you're ready.")
                    }
                }
                "smsdraft" -> {
                    val number = OfflineRules.dialable(a.to)
                    go(Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$number")).putExtra("sms_body", a.text.take(1000)))
                    out.put("said", "Text draft opened — check it and press send yourself. I never send it.")
                }
                "whatsappdraft" -> {
                    val digits = OfflineRules.whatsappNumber(a.to)
                    if (digits.length >= 7) {
                        val view = Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/$digits?text=" + Uri.encode(a.text.take(1000))))
                        try { go(view.setPackage("com.whatsapp")) } catch (_: ActivityNotFoundException) { go(view.setPackage(null)) }
                    } else {
                        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, a.text.take(1000))
                        if (activity.packageManager.getLaunchIntentForPackage("com.whatsapp") != null) go(send.setPackage("com.whatsapp"))
                        else go(Intent.createChooser(send, "Share with"))
                    }
                    out.put("said", "WhatsApp draft opened — check it and press send yourself. I never send it.")
                }
                "share" -> {
                    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, a.text.take(2000))
                    go(Intent.createChooser(send, "Share with"))
                    out.put("said", "Share sheet opened — pick where it goes.")
                }
                "settingtoggle" -> out.put("said", settingToggle(a.text, a.number == 1))
                "brightness" -> out.put("said", brightness(a.number))
                "clipboardread" -> {
                    if (!activity.hasWindowFocus()) out.put("said", "Android only shares the clipboard with the app in front — open Docktron and ask again.")
                    else {
                        val clip = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        val text = clip.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(activity)?.toString().orEmpty()
                        if (text.isBlank()) out.put("said", "The clipboard is empty.") else out.put("text", OfflineRules.scrubVisible(text.take(2000)))
                    }
                }
                "clipboardwrite" -> {
                    if (!activity.hasWindowFocus()) out.put("said", "Android only lets the app in front use the clipboard — open Docktron and ask again.")
                    else {
                        val clip = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        clip.setPrimaryClip(ClipData.newPlainText("Docktron", a.text.take(2000)))
                        out.put("said", "Copied to the clipboard.")
                    }
                }
                "storage" -> {
                    val stat = StatFs(Environment.getDataDirectory().path)
                    val freeGb = stat.availableBytes / 1_000_000_000.0
                    val totalGb = stat.totalBytes / 1_000_000_000.0
                    out.put("said", "Storage: %.1f GB free of %.0f GB on this phone.".format(freeGb, totalGb))
                }
                "screenread" -> {
                    val pilot = PilotService.on
                    if (pilot == null) out.put("said", "Pilot is off. Switch Docktron Pilot on in Android Accessibility settings (Essentials, Presence & safety), open the app you want read, then ask again.")
                    else {
                        val (app, text) = pilot.visibleText()
                        if (text.isBlank()) out.put("said", app)
                        else { out.put("app", app); out.put("text", OfflineRules.scrubVisible(text)) }
                    }
                }
                else -> out.put("said", "I don't know that offline command yet.")
            }
        } catch (_: ActivityNotFoundException) {
            out.put("said", "No app on this phone can do that part. Nothing was sent.")
        } catch (_: SecurityException) {
            out.put("said", "Your phone didn't allow that. Nothing was sent.")
        }
        invoke.resolve(out)
    }

    private fun contact(query: String, out: JSObject) {
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            out.put("status", "needpermission"); return
        }
        val first = query.trim().split(" ").firstOrNull().orEmpty()
        val hits = ArrayList<OfflineRules.ContactHit>()
        activity.contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            arrayOf(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER),
            "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ?",
            arrayOf("%$first%"), null,
        )?.use { cursor ->
            while (cursor.moveToNext() && hits.size < 50) {
                val name = cursor.getString(0).orEmpty()
                val number = cursor.getString(1).orEmpty()
                if (name.isNotBlank() && number.isNotBlank()) hits.add(OfflineRules.ContactHit(name, number))
            }
        }
        val picked = OfflineRules.pickContacts(query, hits)
        when {
            picked.isEmpty() -> out.put("status", "none")
            picked.size == 1 -> {
                out.put("status", "ok"); out.put("name", picked[0].name); out.put("number", picked[0].number)
            }
            else -> {
                out.put("status", "many")
                out.put("matches", picked.take(5).joinToString(";") { "${it.name}|${it.number}" })
            }
        }
    }

    /** Android 10+ reserves these switches for the user: open the exact panel/page. */
    private fun settingToggle(what: String, on: Boolean): String {
        val word = if (on) "on" else "off"
        val (intent, name) = when (what) {
            "wifi" -> Intent(Settings.Panel.ACTION_WIFI) to "Wi-Fi"
            "bluetooth" -> Intent(Settings.ACTION_BLUETOOTH_SETTINGS) to "Bluetooth"
            "airplane mode", "flight mode" -> Intent(Settings.ACTION_AIRPLANE_MODE_SETTINGS) to "Airplane mode"
            "mobile data" -> Intent(Settings.ACTION_DATA_ROAMING_SETTINGS) to "Mobile data"
            "location" -> Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS) to "Location"
            "do not disturb" -> Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS) to "Do not disturb"
            else -> Intent(Settings.ACTION_SETTINGS) to "Settings"
        }
        go(intent)
        return "Android doesn't let apps flip $name themselves, so I opened it for you — tap the switch to turn it $word."
    }

    private fun brightness(number: Int): String {
        if (!Settings.System.canWrite(activity)) {
            go(Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:" + activity.packageName)))
            return "To change brightness I need “Modify system settings” allowed for Docktron — Android is showing that page. Allow it, then ask again."
        }
        val current = try { Settings.System.getInt(activity.contentResolver, Settings.System.SCREEN_BRIGHTNESS) } catch (_: Exception) { 128 }
        val target = when (number) {
            -2 -> (current + 64).coerceAtMost(255)
            -3 -> (current - 64).coerceAtLeast(10)
            in 0..100 -> (number * 255 / 100).coerceIn(10, 255)
            else -> return "Say a brightness from 0 to 100 percent."
        }
        Settings.System.putInt(activity.contentResolver, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
        Settings.System.putInt(activity.contentResolver, Settings.System.SCREEN_BRIGHTNESS, target)
        return "Brightness ${target * 100 / 255} percent."
    }

    /** A search page or news feed for frontend/src/lib/skills.ts. Only these two addresses, and no redirects: a web page can't send Docktron anywhere. */
    @Command
    fun lookup(invoke: Invoke) {
        val a = invoke.parseArgs(LookupArgs::class.java)
        val base = LOOKUPS[a.kind] ?: return invoke.reject("Unknown lookup")
        val india = Locale.getDefault().country == "IN"
        val where = if (a.kind == "news") (if (india) "&hl=en-IN&gl=IN&ceid=IN:en" else "&hl=en-US&gl=US&ceid=US:en") else ""
        val url = if (a.kind == "news" && a.query.isBlank()) "https://news.google.com/rss?${where.drop(1)}" else base + Uri.encode(a.query.take(200)) + where
        work.execute {
            var c: HttpURLConnection? = null
            try {
                c = URL(url).openConnection() as HttpURLConnection
                c.instanceFollowRedirects = false
                c.connectTimeout = 6_000
                c.readTimeout = 8_000
                c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36")
                if (c.responseCode != 200) throw IOException("HTTP ${c.responseCode}")
                val page = c.inputStream.reader().use { r ->
                    val out = StringBuilder()
                    val part = CharArray(8192)
                    while (out.length < 400_000) { val n = r.read(part); if (n < 0) break; out.append(part, 0, n) }
                    out.toString()
                }
                invoke.resolve(JSObject().apply { put("page", page) })
            } catch (e: Exception) {
                invoke.reject("lookup failed: ${e.message}")
            } finally {
                c?.disconnect()
            }
        }
    }

    /** What Docktron says, or null when this phone can't: the sentence then goes to the AI. */
    private fun act(a: CommandArgs): String? = when (a.action) {
        "open" -> open(a.text)
        "settings" -> PAGES[a.text]?.let { go(Intent(it)); "Opening settings." }
        "alarm" -> if (a.hour !in 0..23 || a.minute !in 0..59) null else {
            go(Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR, a.hour).putExtra(AlarmClock.EXTRA_MINUTES, a.minute)
                .putExtra(AlarmClock.EXTRA_MESSAGE, a.text.take(60)).putExtra(AlarmClock.EXTRA_SKIP_UI, true))
            "Alarm set for ${clock(a.hour, a.minute)}."
        }
        "timer" -> if (a.number !in 1..86400) null else {
            countdown(a.number, "")?.let { "Your clock app doesn't take timers from me, so I set an alarm for $it instead." } ?: "Timer started: ${span(a.number)}."
        }
        "remindat" -> if (a.hour !in 0..23 || a.minute !in 0..59 || a.text.isBlank()) null else {
            go(Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR, a.hour).putExtra(AlarmClock.EXTRA_MINUTES, a.minute)
                .putExtra(AlarmClock.EXTRA_MESSAGE, a.text.take(100)).putExtra(AlarmClock.EXTRA_SKIP_UI, true))
            "I'll remind you at ${clock(a.hour, a.minute)}: ${a.text}. It's in your clock app."
        }
        "remindin" -> if (a.number !in 1..86400 || a.text.isBlank()) null else {
            val at = countdown(a.number, a.text.take(100))
            "I'll remind you ${if (at == null) "in ${span(a.number)}" else "at $at"}: ${a.text}. It's in your clock app."
        }
        "pause" -> if (!audio.isMusicActive) SILENT else { key(KeyEvent.KEYCODE_MEDIA_PAUSE); "Paused." }
        "play" -> { key(KeyEvent.KEYCODE_MEDIA_PLAY); "Playing." }
        "next" -> { key(KeyEvent.KEYCODE_MEDIA_NEXT); "Next one." }
        "previous" -> { key(KeyEvent.KEYCODE_MEDIA_PREVIOUS); "The one before." }
        "louder" -> { audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI); "Louder." }
        "quieter" -> { audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI); "Quieter." }
        "volume" -> if (a.number !in 0..100) null else volume(a.number)
        "torch" -> torch(a.number == 1)
        "battery" -> battery()
        // The dialer opens with the number: you press call.
        "call" -> if (!Regex("""\+?\d{3,15}""").matches(a.text)) null else { go(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", a.text, null))); "Press call when you're ready." }
        "playthis" -> play(a.text.take(100))
        else -> null
    }

    /** Starts a timer. Samsung's clock takes none from other apps: then it sets an alarm, and gives its time. */
    private fun countdown(seconds: Int, label: String): String? {
        try {
            go(Intent(AlarmClock.ACTION_SET_TIMER).putExtra(AlarmClock.EXTRA_LENGTH, seconds).putExtra(AlarmClock.EXTRA_MESSAGE, label.ifEmpty { null }).putExtra(AlarmClock.EXTRA_SKIP_UI, true))
            return null
        } catch (e: ActivityNotFoundException) {
            val (hour, minute) = alarmFor(Calendar.getInstance(), seconds) ?: throw e
            go(Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR, hour).putExtra(AlarmClock.EXTRA_MINUTES, minute)
                .putExtra(AlarmClock.EXTRA_MESSAGE, label.ifEmpty { null }).putExtra(AlarmClock.EXTRA_SKIP_UI, true))
            return clock(hour, minute)
        }
    }

    private fun go(intent: Intent) = activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    /** Only an app whose name is that, or starts with it: "open the door" is not for us. */
    private fun open(name: String): String? {
        val pm = activity.packageManager
        val want = name.trim().lowercase()
        if (want.length < 2) return null
        val apps = pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .map { it.loadLabel(pm).toString() to it.activityInfo.packageName }
        val (label, id) = apps.firstOrNull { it.first.lowercase() == want } ?: apps.filter { it.first.lowercase().startsWith("$want ") }.minByOrNull { it.first.length } ?: return null
        if (OfflineRules.blockedApp(name, label, id)) return "I stay out of banking, payment and password apps. Please open $label yourself."
        go(pm.getLaunchIntentForPackage(id) ?: return null)
        return "Opening $label."
    }

    private fun key(code: Int) {
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
    }

    private fun volume(percent: Int): String {
        val most = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        audio.setStreamVolume(AudioManager.STREAM_MUSIC, (percent * most / 100.0).roundToInt().coerceAtLeast(if (percent > 0) 1 else 0), AudioManager.FLAG_SHOW_UI)
        return if (percent == 0) "Muted." else "Volume $percent percent."
    }

    private fun torch(on: Boolean): String {
        val cameras = activity.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val none = "This phone has no flashlight."
        return try {
            val id = cameras.cameraIdList.firstOrNull { cameras.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true } ?: return none
            cameras.setTorchMode(id, on)
            if (on) "Flashlight on." else "Flashlight off."
        } catch (_: Exception) {
            "The camera is busy, so I can't switch the flashlight."
        }
    }

    private fun battery(): String {
        val b = activity.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        return "Your battery is at ${b.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)} percent${if (b.isCharging) ", and charging" else ""}."
    }

    /** Your music app plays it; without one that takes a search, YouTube shows it. */
    private fun play(what: String): String? {
        if (what.isBlank()) return null
        val ask = Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH).putExtra(SearchManager.QUERY, what).putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")
        return try {
            // With several music apps and no favourite, Android asks which one.
            val asks = activity.packageManager.resolveActivity(ask, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName == "android"
            go(ask)
            if (asks) "Pick the app that should play $what." else "Playing $what."
        } catch (_: ActivityNotFoundException) {
            go(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/results?search_query=${Uri.encode(what)}")))
            "Here is $what on YouTube."
        }
    }

    companion object {
        private val LOOKUPS = mapOf("web" to "https://html.duckduckgo.com/html/?q=", "news" to "https://news.google.com/rss/search?q=")
        private const val SILENT = "Nothing is playing."
        private val PAGES = mapOf(
            "main" to Settings.ACTION_SETTINGS, "wifi" to Settings.ACTION_WIFI_SETTINGS, "bluetooth" to Settings.ACTION_BLUETOOTH_SETTINGS,
            "display" to Settings.ACTION_DISPLAY_SETTINGS, "sound" to Settings.ACTION_SOUND_SETTINGS, "battery" to Intent.ACTION_POWER_USAGE_SUMMARY,
            "storage" to Settings.ACTION_INTERNAL_STORAGE_SETTINGS, "apps" to Settings.ACTION_APPLICATION_SETTINGS,
            "location" to Settings.ACTION_LOCATION_SOURCE_SETTINGS, "notifications" to "android.settings.ALL_APPS_NOTIFICATION_SETTINGS",
        )

        fun clock(h: Int, m: Int) = "${if (h % 12 == 0) 12 else h % 12}:${"%02d".format(m)} ${if (h < 12) "AM" else "PM"}"

        fun span(s: Int): String = listOf(s / 3600 to "hour", s / 60 % 60 to "minute", s % 60 to "second")
            .filter { it.first > 0 }.joinToString(" ") { "${it.first} ${it.second}${if (it.first == 1) "" else "s"}" }
    }
}

private val CLOCK = setOf("alarm", "timer", "remindat", "remindin")

/** The alarm that stands in for a timer: whole minutes, never early. Null when an alarm can't: under a minute, or a day away. */
internal fun alarmFor(now: Calendar, seconds: Int): Pair<Int, Int>? {
    if (seconds !in 60..86_000) return null
    val at = (now.clone() as Calendar).apply { add(Calendar.SECOND, seconds + 59) }
    return at.get(Calendar.HOUR_OF_DAY) to at.get(Calendar.MINUTE)
}
