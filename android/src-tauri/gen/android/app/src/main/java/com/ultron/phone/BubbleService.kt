package com.docknd.docktron

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.pm.ServiceInfo
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.min
import org.json.JSONArray
import org.json.JSONObject

/**
 * Docktron floating bubble (v0.3.0): a draggable overlay dot over other apps.
 * Tap expands it into a mini-chat panel (text only — deliberately no actions
 * from the bubble, for safety), long-press hides it, Close minimises back to
 * the dot, and "Open Docktron" jumps into the full app.
 *
 * Config (assistant name, mode, provider base URL / key / model) is passed by
 * BubblePlugin.show and kept in private prefs, so the bubble still knows who
 * it is if Android restarts the service. Mode "offline" never touches the
 * network; with no provider configured it says so instead of failing quietly.
 * Needs SYSTEM_ALERT_WINDOW, granted by the user in Android settings.
 */
class BubbleService : Service() {
    private var windowManager: WindowManager? = null
    private var bubble: TextView? = null
    private var bubbleParams: WindowManager.LayoutParams? = null
    private var panel: LinearLayout? = null
    private var panelParams: WindowManager.LayoutParams? = null
    private var titleView: TextView? = null
    private var messagesView: TextView? = null
    private var messagesScroll: ScrollView? = null
    private var inputView: EditText? = null
    private var sendButton: Button? = null

    private val main = Handler(Looper.getMainLooper())
    private val work = Executors.newSingleThreadExecutor()
    /** Recent turns (role to text), sent as context to the provider. Capped. */
    private val history = mutableListOf<Pair<String, String>>()
    @Volatile private var sending = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_HIDE) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (bubble == null) showBubble() else refreshTitle()
        running = true
        startAsForeground()
        return START_STICKY
    }

    /**
     * v0.6.0: run as a sticky foreground service (specialUse) with a visible
     * notification, so the bubble survives the main app being closed/swiped
     * away. If Android refuses (background-start limits), keep the old
     * behaviour rather than crashing.
     */
    private fun startAsForeground() {
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, "Docktron bubble", NotificationManager.IMPORTANCE_LOW)
            )
            val open = PendingIntent.getActivity(
                this, 0,
                Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val notification = Notification.Builder(this, CHANNEL)
                .setContentTitle("${assistantName()} bubble is on")
                .setContentText("Tap the floating D to chat. Long-press it to hide.")
                .setSmallIcon(android.R.drawable.sym_def_app_icon)
                .setContentIntent(open)
                .setOngoing(true)
                .build()
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (_: Exception) {
            // Foreground start refused: bubble still shows for this session.
        }
    }

    // ------------------------------------------------------------ config
    private val prefs get() = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun assistantName(): String =
        prefs.getString(KEY_NAME, null)?.takeIf { it.isNotBlank() } ?: "Docktron"

    private fun refreshTitle() {
        titleView?.text = assistantName()
        bubble?.contentDescription =
            "${assistantName()} bubble. Tap to chat, long press to hide."
    }

    // ------------------------------------------------------------ bubble dot
    private fun overlayType(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE
        }

    private fun showBubble() {
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        windowManager = wm
        val density = resources.displayMetrics.density
        val size = (56 * density).toInt()
        val view = TextView(this).apply {
            text = "D"
            textSize = 22f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(MINT)
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(TEAL)
                setStroke((2 * density).toInt(), MINT)
            }
        }
        val lp = WindowManager.LayoutParams(
            size, size, overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = (16 * density).toInt()
            y = (160 * density).toInt()
        }
        bubbleParams = lp
        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var moved = false
        var longPressed = false
        val longPress = Runnable {
            longPressed = true
            stopSelf() // long-press hides the bubble
        }
        view.setOnTouchListener { v, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.rawX; downY = event.rawY
                    startX = lp.x; startY = lp.y
                    moved = false; longPressed = false
                    main.postDelayed(longPress, 550)
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downX
                    val dy = event.rawY - downY
                    if (abs(dx) > 12 || abs(dy) > 12) {
                        moved = true
                        main.removeCallbacks(longPress)
                    }
                    lp.x = startX + dx.toInt()
                    lp.y = startY + dy.toInt()
                    try { wm.updateViewLayout(v, lp) } catch (_: Exception) { }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    main.removeCallbacks(longPress)
                    if (!moved && !longPressed && event.action == MotionEvent.ACTION_UP) {
                        v.performClick()
                    }
                    true
                }
                else -> false
            }
        }
        view.setOnClickListener { expand() }
        bubble = view
        refreshTitle()
        wm.addView(view, lp)
    }

    // ------------------------------------------------------------ mini-chat panel
    private fun expand() {
        val wm = windowManager ?: return
        if (panel == null) buildPanel(wm)
        refreshTitle()
        bubble?.visibility = View.GONE
        panel?.visibility = View.VISIBLE
        if (history.isEmpty()) {
            appendLine(assistantName(), "Hi, I'm ${assistantName()}. Ask me anything — text only here; open Docktron for actions.")
        }
        inputView?.requestFocus()
    }

    private fun minimise() {
        panel?.visibility = View.GONE
        bubble?.visibility = View.VISIBLE
    }

    private fun buildPanel(wm: WindowManager) {
        val density = resources.displayMetrics.density
        fun dp(v: Int) = (v * density).toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(18).toFloat()
                setColor(TEAL)
                setStroke(dp(2), MINT)
            }
        }

        val header = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val title = TextView(this).apply {
            text = assistantName()
            textSize = 17f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(MINT)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        titleView = title
        val close = Button(this).apply {
            text = "Close"
            textSize = 13f
            setTextColor(Color.WHITE)
            background = pill(VIOLET, dp(12))
            setOnClickListener { minimise() }
        }
        header.addView(title)
        header.addView(close)
        root.addView(header)

        val messages = TextView(this).apply {
            textSize = 15f
            setTextColor(Color.WHITE)
            setPadding(0, dp(8), 0, dp(8))
        }
        messagesView = messages
        val scroll = ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f,
            )
            addView(messages)
        }
        messagesScroll = scroll
        root.addView(scroll)

        val inputRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val input = EditText(this).apply {
            hint = "Message ${assistantName()}…"
            textSize = 15f
            setTextColor(Color.WHITE)
            setHintTextColor(Color.rgb(170, 205, 198))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            imeOptions = EditorInfo.IME_ACTION_SEND
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(12).toFloat()
                setColor(Color.rgb(8, 46, 44))
                setStroke(dp(1), VIOLET)
            }
            setPadding(dp(10), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId == EditorInfo.IME_ACTION_SEND) { sendCurrent(); true } else false
            }
        }
        inputView = input
        val send = Button(this).apply {
            text = "Send"
            textSize = 14f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(TEAL)
            background = pill(MINT, dp(12))
            setOnClickListener { sendCurrent() }
        }
        sendButton = send
        inputRow.addView(input)
        inputRow.addView(send)
        root.addView(inputRow)

        val open = Button(this).apply {
            text = "Open Docktron"
            textSize = 14f
            setTextColor(Color.WHITE)
            background = pill(VIOLET, dp(12))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = dp(8) }
            setOnClickListener {
                minimise()
                startActivity(Intent(this@BubbleService, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    putExtra("docktron_action", "bubble")
                })
            }
        }
        root.addView(open)

        val screenW = resources.displayMetrics.widthPixels
        val screenH = resources.displayMetrics.heightPixels
        val width = min(dp(340), screenW - dp(24))
        val height = min(dp(440), screenH - dp(80))
        val lp = WindowManager.LayoutParams(
            width, height, overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            val bx = bubbleParams?.x ?: dp(16)
            val by = bubbleParams?.y ?: dp(120)
            x = bx.coerceIn(0, maxOf(0, screenW - width))
            y = by.coerceIn(0, maxOf(0, screenH - height))
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        }
        panelParams = lp

        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        header.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.rawX; downY = event.rawY
                    startX = lp.x; startY = lp.y
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    lp.x = startX + (event.rawX - downX).toInt()
                    lp.y = startY + (event.rawY - downY).toInt()
                    panel?.let { try { wm.updateViewLayout(it, lp) } catch (_: Exception) { } }
                    true
                }
                else -> false
            }
        }

        panel = root
        root.visibility = View.GONE
        wm.addView(root, lp)
    }

    private fun pill(color: Int, radiusPx: Int): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = radiusPx.toFloat()
        setColor(color)
    }

    private fun appendLine(who: String, text: String) {
        val view = messagesView ?: return
        val existing = view.text?.toString().orEmpty()
        view.text = if (existing.isEmpty()) "$who: $text" else "$existing\n\n$who: $text"
        messagesScroll?.post { messagesScroll?.fullScroll(View.FOCUS_DOWN) }
    }

    // ------------------------------------------------------------ sending
    private fun sendCurrent() {
        val input = inputView ?: return
        val text = input.text?.toString()?.trim().orEmpty()
        if (text.isEmpty() || sending) return
        input.setText("")
        appendLine("You", text)
        history.add("user" to text)
        trimHistory()

        val mode = prefs.getString(KEY_MODE, "")?.trim().orEmpty()
        val baseUrl = prefs.getString(KEY_BASE_URL, "")?.trim().orEmpty()
        val apiKey = prefs.getString(KEY_API_KEY, "")?.trim().orEmpty()
        val model = prefs.getString(KEY_MODEL, "")?.trim().orEmpty()

        when {
            mode.equals("offline", ignoreCase = true) ->
                reply(offlineReply(text))
            baseUrl.isEmpty() || model.isEmpty() ->
                reply(
                    "I don't have an AI provider set up for the bubble yet. " +
                        "Configure one in Docktron > Voice, or tap Open Docktron to chat there.",
                )
            else -> {
                sending = true
                sendButton?.isEnabled = false
                appendLine(assistantName(), "…")
                val turns = ArrayList(history)
                work.execute {
                    val answer = try {
                        askProvider(baseUrl, apiKey, model, turns)
                    } catch (e: Exception) {
                        "I couldn't reach your AI provider just now. Check your connection, " +
                            "or open Docktron to try there."
                    }
                    main.post {
                        sending = false
                        sendButton?.isEnabled = true
                        val view = messagesView
                        val current = view?.text?.toString().orEmpty()
                        val placeholder = "${assistantName()}: …"
                        if (view != null && current.endsWith(placeholder)) {
                            view.text = current.removeSuffix(placeholder).trimEnd()
                        }
                        reply(answer)
                    }
                }
            }
        }
    }

    private fun reply(text: String) {
        history.add("assistant" to text)
        trimHistory()
        appendLine(assistantName(), text)
    }

    private fun trimHistory() {
        while (history.size > 24) history.removeAt(0)
    }

    /** Local, no-network replies for offline mode. Text only, no actions. */
    private fun offlineReply(text: String): String {
        val lower = text.lowercase(Locale.UK)
        return when {
            lower.contains("time") ->
                "It's " + SimpleDateFormat("HH:mm", Locale.UK).format(Date()) + "."
            lower.contains("date") || lower.contains("today") || lower.contains("day is") ->
                "Today is " + SimpleDateFormat("EEEE d MMMM yyyy", Locale.UK).format(Date()) + "."
            lower.startsWith("hi") || lower.startsWith("hello") || lower.startsWith("hey") ->
                "Hello! I'm ${assistantName()}, running in offline mode in the bubble. " +
                    "Open Docktron for the full assistant."
            lower.contains("your name") || lower.contains("who are you") ->
                "I'm ${assistantName()}, your Docktron assistant."
            lower.contains("thank") -> "You're welcome."
            else ->
                "I'm in offline mode, so I can't answer that from the bubble. " +
                    "Open Docktron, or switch the bubble to your AI provider in Docktron > Voice."
        }
    }

    /** One OpenAI-compatible chat completion. Text in, text out — no tools/actions. */
    private fun askProvider(
        baseUrl: String,
        apiKey: String,
        model: String,
        turns: List<Pair<String, String>>,
    ): String {
        val trimmed = baseUrl.trimEnd('/')
        val endpoint = if (trimmed.endsWith("/chat/completions")) trimmed
            else "$trimmed/chat/completions"
        val messages = JSONArray()
        messages.put(JSONObject().apply {
            put("role", "system")
            put(
                "content",
                "You are ${assistantName()}, the Docktron assistant, replying in a small " +
                    "floating bubble over another app. Be brief and helpful. Text only: " +
                    "you cannot take actions from here; if asked to do something on the " +
                    "phone, say to open Docktron.",
            )
        })
        for ((role, content) in turns) {
            messages.put(JSONObject().apply {
                put("role", role)
                put("content", content)
            })
        }
        val body = JSONObject().apply {
            put("model", model)
            put("messages", messages)
            put("stream", false)
        }
        var conn: HttpURLConnection? = null
        try {
            conn = URL(endpoint).openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.doOutput = true
            conn.connectTimeout = 15_000
            conn.readTimeout = 60_000
            conn.instanceFollowRedirects = false // the key goes nowhere else
            conn.setRequestProperty("Content-Type", "application/json")
            if (apiKey.isNotEmpty()) conn.setRequestProperty("Authorization", "Bearer $apiKey")
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            if (code !in 200..299) {
                return "Your AI provider answered with an error ($code). " +
                    "Check the provider settings in Docktron > Voice."
            }
            val raw = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val choice = JSONObject(raw).optJSONArray("choices")?.optJSONObject(0)
            val message = choice?.optJSONObject("message")
            val content = message?.opt("content")
            val text = when (content) {
                is String -> content
                is JSONArray -> buildString {
                    for (i in 0 until content.length()) {
                        val part = content.optJSONObject(i)
                        if (part != null) append(part.optString("text"))
                    }
                }
                else -> ""
            }.trim()
            return text.ifEmpty { "Your AI provider sent an empty reply. Try again, or open Docktron." }
        } finally {
            conn?.disconnect()
        }
    }

    override fun onDestroy() {
        running = false
        main.removeCallbacksAndMessages(null)
        work.shutdownNow()
        panel?.let { view -> try { windowManager?.removeView(view) } catch (_: Exception) { } }
        bubble?.let { view -> try { windowManager?.removeView(view) } catch (_: Exception) { } }
        panel = null
        bubble = null
        super.onDestroy()
    }

    companion object {
        const val ACTION_HIDE = "com.docknd.docktron.BUBBLE_HIDE"
        const val CHANNEL = "docktron_bubble"
        const val NOTIFICATION_ID = 6101
        @Volatile var running: Boolean = false

        const val PREFS = "docktron_bubble"
        const val KEY_NAME = "name"
        const val KEY_MODE = "mode"
        const val KEY_BASE_URL = "baseUrl"
        const val KEY_API_KEY = "apiKey"
        const val KEY_MODEL = "model"

        // Docktron v0.3.0 colours.
        val TEAL: Int = Color.rgb(0x0B, 0x3B, 0x39)
        val MINT: Int = Color.rgb(0x2E, 0xE6, 0xA8)
        val VIOLET: Int = Color.rgb(0x7C, 0x5C, 0xFF)
    }
}
