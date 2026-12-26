package com.docknd.docktron

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

@InvokeArg class BrowserUrlArgs { var url: String = ""; var manual: Boolean = false }
@InvokeArg class BrowserPlaceArgs { var x: Double = 0.0; var y: Double = 0.0; var width: Double = 0.0; var height: Double = 0.0 }
@InvokeArg class BrowserHighlightArgs { var ref: String = ""; var label: String = "" }
@InvokeArg class BrowserRefArgs { var ref: String = "" }
@InvokeArg class BrowserFillArgs { var ref: String = ""; var value: String = "" }
@InvokeArg class BrowserScrollArgs { var dy: Int = 600 }
@InvokeArg class BrowserTabArgs { var index: Int = 0 }

/**
 * Docktron agent browser (Obscura-style, on-phone): a real Android WebView
 * Docktron controls itself — navigate, snapshot with element refs, click,
 * fill, scroll, screenshot, tabs, persistent cookies. Banking/payment/
 * password sites are refused here as well as in the safety centre, and
 * password/card/OTP fields can never be filled (enforced in injected JS).
 */
@TauriPlugin
class BrowserPlugin(private val activity: Activity) : Plugin(activity) {
    private val main = Handler(Looper.getMainLooper())
    private val tabs = mutableListOf<WebView>()
    private var active = 0
    private var overlay: LinearLayout? = null
    private var holder: FrameLayout? = null
    private var address: EditText? = null
    private var statusLine: TextView? = null
    private var chromeBar: LinearLayout? = null
    private var takeoverBtn: Button? = null
    @Volatile private var stopped = false
    @Volatile private var paused = false
    private var placed = false
    private var loadWaiter: ((String) -> Unit)? = null

    private val blockedHints = listOf(
        "bank", "paypal", "monzo", "revolut", "barclays", "hsbc", "lloyds",
        "natwest", "santander", "halifax", "nationwide", "checkout", "payment",
        "1password", "lastpass", "bitwarden", "authenticator",
    )

    private fun isBlocked(url: String): Boolean {
        val host = try { Uri.parse(url).host?.lowercase() ?: "" } catch (_: Exception) { "" }
        return blockedHints.any { host.contains(it) }
    }

    private fun web(): WebView? = tabs.getOrNull(active)

    private fun stateJson(): JSObject {
        val w = web()
        return JSObject().apply {
            put("url", w?.url ?: "")
            put("title", w?.title ?: "")
            put("loading", w?.progress?.let { it < 100 } ?: false)
            put("canBack", w?.canGoBack() ?: false)
            put("canForward", w?.canGoForward() ?: false)
            put("tabs", tabs.size)
            put("activeTab", active)
            put("stopped", stopped)
            put("visible", overlay?.visibility == View.VISIBLE)
            put("paused", paused)
        }
    }

    private fun setStatus(text: String) { main.post { statusLine?.text = text } }

    private fun makeWebView(): WebView {
        val w = WebView(activity)
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            userAgentString = userAgentString + " Docktron/0.2"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, false)
        w.webChromeClient = WebChromeClient()
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (!url.startsWith("https://") && !url.startsWith("http://")) {
                    setStatus("Blocked non-web link.")
                    return true
                }
                if (isBlocked(url)) {
                    setStatus("Refused: banking/payment/password sites are never automated.")
                    return true
                }
                return false
            }
            override fun onPageFinished(view: WebView, url: String) {
                CookieManager.getInstance().flush()
                main.post {
                    address?.setText(url)
                    setStatus((if (paused) "PAUSED · you have the page · " else "BROWSING · ") + (view.title ?: url))
                }
                loadWaiter?.invoke(url); loadWaiter = null
            }
        }
        return w
    }

    private fun ensureOverlay() {
        if (overlay != null) return
        val root = activity.window.decorView as ViewGroup
        val col = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#111318"))
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val bar = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        chromeBar = bar
        fun btn(label: String, fn: () -> Unit) = Button(activity).apply {
            text = label; textSize = 12f; setOnClickListener { fn() }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        val addr = EditText(activity).apply {
            hint = "https://…"; textSize = 13f; setSingleLine(true)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        address = addr
        bar.addView(btn("‹") { web()?.let { if (it.canGoBack()) it.goBack() } })
        bar.addView(btn("›") { web()?.let { if (it.canGoForward()) it.goForward() } })
        bar.addView(btn("↻") { web()?.reload() })
        bar.addView(addr)
        bar.addView(btn("Go") {
            val u = addr.text.toString().trim()
            if (u.isNotEmpty()) load(if (u.contains("://")) u else "https://" + u, null, manual = true)
        })
        bar.addView(btn("+") { newTabInternal("about:blank") })
        val takeover = btn("Take over") { if (paused) resumeInternal() else pauseInternal() }
        takeoverBtn = takeover
        bar.addView(takeover)
        bar.addView(btn("STOP") { stopInternal() })
        bar.addView(btn("✕") { overlay?.visibility = View.GONE })
        val status = TextView(activity).apply {
            text = "BROWSING"; textSize = 12f; setTextColor(Color.parseColor("#7ee2c0"))
            gravity = Gravity.START
        }
        statusLine = status
        val hold = FrameLayout(activity).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        holder = hold
        col.addView(bar); col.addView(status); col.addView(hold)
        root.addView(col)
        overlay = col
        if (tabs.isEmpty()) tabs.add(makeWebView())
        showActive()
    }

    private fun showActive() {
        val hold = holder ?: return
        hold.removeAllViews()
        web()?.let { w ->
            (w.parent as? ViewGroup)?.removeView(w)
            hold.addView(w, FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            address?.setText(w.url ?: "")
        }
    }

    private fun newTabInternal(url: String) {
        ensureOverlay()
        tabs.add(makeWebView())
        active = tabs.size - 1
        showActive()
        if (url.isNotBlank() && url != "about:blank") load(url, null)
        setStatus("BROWSING · tab " + (active + 1) + " of " + tabs.size)
    }

    private fun pauseInternal() {
        paused = true
        takeoverBtn?.text = "Give back"
        setStatus("PAUSED · you have the page. Tap and type in it, then Give back.")
    }

    private fun resumeInternal() {
        paused = false
        takeoverBtn?.text = "Take over"
        setStatus("BROWSING · Docktron has the page again.")
    }

    private fun stopInternal() {
        stopped = true
        paused = false
        takeoverBtn?.text = "Take over"
        tabs.forEach { it.stopLoading() }
        setStatus("STOPPED by you. Docktron will not continue this browsing task.")
        loadWaiter?.invoke(web()?.url ?: ""); loadWaiter = null
    }

    private fun load(url: String, done: ((String) -> Unit)?, manual: Boolean = false) {
        ensureOverlay()
        overlay?.visibility = View.VISIBLE
        if (paused && !manual) {
            setStatus("PAUSED · you have the page, so Docktron will not navigate.")
            done?.invoke("paused"); return
        }
        stopped = false
        if (isBlocked(url)) {
            setStatus("Refused: banking/payment/password sites are never automated.")
            done?.invoke("blocked"); return
        }
        if (!url.startsWith("https://") && !url.startsWith("http://")) {
            setStatus("Only http(s) pages."); done?.invoke("blocked"); return
        }
        setStatus("BROWSING · loading " + url)
        address?.setText(url)
        if (done != null) {
            loadWaiter = done
            main.postDelayed({
                if (loadWaiter === done) { loadWaiter = null; done(web()?.url ?: url) }
            }, 20000)
        }
        web()?.loadUrl(url)
    }

    private fun eval(script: String, invoke: Invoke, after: (() -> Unit)? = null) {
        val w = web() ?: return invoke.reject("browser not open")
        w.evaluateJavascript(script) { result ->
            after?.invoke()
            try {
                val value = if (result == null || result == "null") "{}"
                    else JSONTokener(result).nextValue()
                val obj = when (value) {
                    is String -> JSONObject(value)
                    is JSONObject -> value
                    else -> JSONObject().put("value", value.toString())
                }
                invoke.resolve(JSObject(obj.toString()))
            } catch (e: Exception) {
                invoke.reject("snapshot failed: " + (e.message ?: "parse"))
            }
        }
    }

    @Command fun open(invoke: Invoke) {
        val args = invoke.parseArgs(BrowserUrlArgs::class.java)
        main.post {
            if (paused && !args.manual) invoke.reject("paused: Ahmad has taken over the page")
            else load(args.url, { invoke.resolve(stateJson()) }, manual = args.manual)
        }
    }
    @Command fun navigate(invoke: Invoke) = open(invoke)
    /** Inset the live page into the Browser tab rectangle (CSS pixels from
     *  the React placeholder). React draws address bar, step log and buttons
     *  around it, so the native chrome bar hides while placed. */
    @Command fun place(invoke: Invoke) {
        val a = invoke.parseArgs(BrowserPlaceArgs::class.java)
        main.post {
            ensureOverlay()
            val density = activity.resources.displayMetrics.density
            val w = (a.width * density).toInt().coerceAtLeast(1)
            val h = (a.height * density).toInt().coerceAtLeast(1)
            overlay?.layoutParams = FrameLayout.LayoutParams(w, h).apply {
                leftMargin = (a.x * density).toInt()
                topMargin = (a.y * density).toInt()
            }
            chromeBar?.visibility = View.GONE
            statusLine?.visibility = View.GONE
            placed = true
            overlay?.visibility = View.VISIBLE
            invoke.resolve(stateJson())
        }
    }
    @Command fun pause(invoke: Invoke) = main.post { pauseInternal(); invoke.resolve(stateJson()) }
    @Command fun resume(invoke: Invoke) = main.post { resumeInternal(); invoke.resolve(stateJson()) }
    @Command fun highlight(invoke: Invoke) {
        val a = invoke.parseArgs(BrowserHighlightArgs::class.java)
        main.post { eval(highlightJs(a.ref, a.label), invoke) }
    }
    @Command fun show(invoke: Invoke) = main.post {
        ensureOverlay()
        if (!placed) {
            overlay?.layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            chromeBar?.visibility = View.VISIBLE
            statusLine?.visibility = View.VISIBLE
        }
        overlay?.visibility = View.VISIBLE; invoke.resolve(stateJson())
    }
    @Command fun close(invoke: Invoke) = main.post {
        overlay?.visibility = View.GONE; CookieManager.getInstance().flush()
        invoke.resolve(stateJson())
    }
    @Command fun stop(invoke: Invoke) = main.post { stopInternal(); invoke.resolve(stateJson()) }
    @Command fun state(invoke: Invoke) = main.post { invoke.resolve(stateJson()) }
    @Command fun back(invoke: Invoke) = main.post {
        web()?.let { if (it.canGoBack()) it.goBack() }; invoke.resolve(stateJson())
    }
    @Command fun forward(invoke: Invoke) = main.post {
        web()?.let { if (it.canGoForward()) it.goForward() }; invoke.resolve(stateJson())
    }
    @Command fun reload(invoke: Invoke) = main.post { web()?.reload(); invoke.resolve(stateJson()) }
    @Command fun scroll(invoke: Invoke) {
        val dy = invoke.parseArgs(BrowserScrollArgs::class.java).dy
        main.post { web()?.scrollBy(0, dy); invoke.resolve(stateJson()) }
    }
    @Command fun newTab(invoke: Invoke) {
        val url = invoke.parseArgs(BrowserUrlArgs::class.java).url
        main.post { newTabInternal(url); invoke.resolve(stateJson()) }
    }
    @Command fun switchTab(invoke: Invoke) {
        val i = invoke.parseArgs(BrowserTabArgs::class.java).index
        main.post {
            ensureOverlay()
            if (i in tabs.indices) { active = i; showActive() }
            invoke.resolve(stateJson())
        }
    }
    @Command fun closeTab(invoke: Invoke) = main.post {
        if (tabs.size > 1) {
            val w = tabs.removeAt(active); w.destroy()
            active = active.coerceAtMost(tabs.size - 1); showActive()
        }
        invoke.resolve(stateJson())
    }
    @Command fun cookies(invoke: Invoke) = main.post {
        // Names only — cookie values are session secrets and never leave here.
        val raw = web()?.url?.let { CookieManager.getInstance().getCookie(it) } ?: ""
        val names = JSONArray()
        raw.split(";").map { it.trim().substringBefore("=") }
            .filter { it.isNotEmpty() }.forEach { names.put(it) }
        invoke.resolve(JSObject().apply { put("names", names); put("url", web()?.url ?: "") })
    }
    @Command fun screenshot(invoke: Invoke) = main.post {
        val w = web()
        if (w == null || w.width == 0 || w.height == 0) {
            invoke.reject("nothing to screenshot yet")
        } else {
            try {
                val scale = 720f / w.width.coerceAtLeast(1)
                val bmp = Bitmap.createBitmap(
                    (w.width * scale).toInt().coerceAtLeast(1),
                    (w.height * scale).toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888)
                val canvas = android.graphics.Canvas(bmp)
                canvas.scale(scale, scale); w.draw(canvas)
                val out = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 70, out)
                invoke.resolve(JSObject().apply {
                    put("dataUrl", "data:image/jpeg;base64," +
                        Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP))
                    put("url", w.url ?: "")
                })
            } catch (e: Exception) { invoke.reject("screenshot failed") }
        }
    }
    @Command fun snapshot(invoke: Invoke) = main.post {
        // Snapshot outlines every element it found, briefly, on the live page.
        eval(SNAPSHOT_JS, invoke) {
            web()?.evaluateJavascript(HIGHLIGHT_ALL_JS, null)
        }
    }
    @Command fun click(invoke: Invoke) {
        val ref = invoke.parseArgs(BrowserRefArgs::class.java).ref
        main.post {
            if (paused) invoke.reject("paused: Ahmad has taken over the page")
            else if (stopped) invoke.reject("stopped by Ahmad")
            else eval(clickJs(ref), invoke)
        }
    }
    @Command fun fill(invoke: Invoke) {
        val args = invoke.parseArgs(BrowserFillArgs::class.java)
        main.post {
            if (paused) invoke.reject("paused: Ahmad has taken over the page")
            else if (stopped) invoke.reject("stopped by Ahmad")
            else eval(fillJs(args.ref, args.value), invoke)
        }
    }

    /** Outline/flash one element and label what Docktron is about to do. */
    private fun highlightJs(ref: String, label: String): String {
        val text = JSONObject.quote(if (label.isBlank()) ref else "$ref · $label")
        return "(function(){var el=document.querySelector('[data-docktron-ref=\"" + ref + "\"]');" +
        "if(!el)return JSON.stringify({ok:false});" +
        "el.scrollIntoView({block:'center'});" +
        "var old=el.style.cssText;el.style.outline='4px solid #2ee6a8';el.style.outlineOffset='2px';" +
        "el.style.boxShadow='0 0 0 6px rgba(124,92,255,.55)';" +
        "var tag=document.createElement('div');tag.textContent=" + text + ";" +
        "tag.style.cssText='position:fixed;left:12px;top:12px;z-index:2147483647;background:#0b3b39;color:#2ee6a8;" +
        "font:700 15px sans-serif;padding:8px 12px;border:2px solid #2ee6a8;border-radius:999px';" +
        "document.body.appendChild(tag);" +
        "setTimeout(function(){el.style.cssText=old;tag.remove();},2600);" +
        "return JSON.stringify({ok:true});})()"
    }

    private fun clickJs(ref: String): String =
        "(function(){var el=document.querySelector('[data-docktron-ref=\"" + ref + "\"]');" +
        "if(!el)return JSON.stringify({ok:false,error:'ref not found - take a fresh snapshot'});" +
        "el.scrollIntoView({block:'center'});var label=(el.innerText||el.value||el.getAttribute('aria-label')||'').trim().slice(0,120);" +
        "el.style.outline='4px solid #2ee6a8';el.style.outlineOffset='2px';" +
        "el.style.boxShadow='0 0 0 6px rgba(124,92,255,.55)';" +
        "setTimeout(function(){el.click();},550);" +
        "return JSON.stringify({ok:true,label:label,href:el.href||'',url:location.href});})()"

    private fun fillJs(ref: String, value: String): String {
        val v = JSONObject.quote(value)
        return "(function(){var el=document.querySelector('[data-docktron-ref=\"" + ref + "\"]');" +
        "if(!el)return JSON.stringify({ok:false,error:'ref not found - take a fresh snapshot'});" +
        "var meta=((el.type||'')+' '+(el.name||'')+' '+(el.id||'')+' '+(el.autocomplete||'')+' '+(el.placeholder||'')).toLowerCase();" +
        "if(el.type==='password'||/cc-|card|cvv|cvc|otp|one-time|password|passwd|pin\\b/.test(meta))" +
        "return JSON.stringify({ok:false,error:'refused: password/card/code fields are never filled by Docktron'});" +
        "el.scrollIntoView({block:'center'});" +
        "el.style.outline='4px solid #2ee6a8';el.style.outlineOffset='2px';" +
        "el.style.boxShadow='0 0 0 6px rgba(124,92,255,.55)';" +
        "setTimeout(function(){el.style.outline='';el.style.boxShadow='';},2600);el.focus();" +
        "if(el.tagName==='SELECT'){el.value=" + v + ";}" +
        "else if(el.type==='checkbox'||el.type==='radio'){el.checked=(" + v + "==='true'||" + v + "==='on');}" +
        "else{var proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;" +
        "var setter=Object.getOwnPropertyDescriptor(proto,'value');" +
        "if(setter&&setter.set)setter.set.call(el," + v + ");else el.value=" + v + ";}" +
        "el.dispatchEvent(new Event('input',{bubbles:true}));" +
        "el.dispatchEvent(new Event('change',{bubbles:true}));" +
        "return JSON.stringify({ok:true,ref:'" + ref + "'});})()"
    }

    private companion object {
        val HIGHLIGHT_ALL_JS = """
(function(){
  var nodes=document.querySelectorAll('[data-docktron-ref]');
  for(var i=0;i<nodes.length&&i<80;i++){
    var el=nodes[i];el.dataset.docktronOldOutline=el.style.outline||'';
    el.style.outline='3px solid rgba(46,230,168,.9)';el.style.outlineOffset='1px';
  }
  setTimeout(function(){
    var all=document.querySelectorAll('[data-docktron-ref]');
    for(var j=0;j<all.length;j++)all[j].style.outline=all[j].dataset.docktronOldOutline||'';
  },1800);
  return 'ok';
})()
""".trimIndent()
        val SNAPSHOT_JS = """
(function(){
  var n=0;
  function sensitive(el){
    var meta=((el.type||'')+' '+(el.name||'')+' '+(el.id||'')+' '+(el.autocomplete||'')+' '+(el.placeholder||'')).toLowerCase();
    return el.type==='password'||/cc-|card|cvv|cvc|otp|one-time|password|passwd/.test(meta);
  }
  function label(el){
    var l='';
    if(el.id){var lab=document.querySelector('label[for="'+el.id+'"]');if(lab)l=lab.innerText;}
    if(!l&&el.closest){var wrap=el.closest('label');if(wrap)l=wrap.innerText;}
    return (l||el.getAttribute('aria-label')||el.placeholder||el.name||'').trim().slice(0,120);
  }
  var els=[];
  var nodes=document.querySelectorAll('a[href],button,input,select,textarea,[role="button"],[onclick]');
  for(var i=0;i<nodes.length&&els.length<200;i++){
    var el=nodes[i];
    var r=el.getBoundingClientRect();
    if(r.width===0&&r.height===0)continue;
    n++;var ref='e'+n;el.setAttribute('data-docktron-ref',ref);
    var sens=sensitive(el);
    var item={ref:ref,tag:el.tagName.toLowerCase(),type:el.type||'',
      text:(sens?'':(el.innerText||((el.type==='submit'||el.type==='button')?el.value:'')||'')).trim().slice(0,160),
      label:label(el),href:el.href||'',name:el.name||'',
      placeholder:el.placeholder||'',autocomplete:el.autocomplete||'',
      sensitive:sens,disabled:!!el.disabled};
    if(!sens&&(el.tagName==='INPUT'||el.tagName==='TEXTAREA'||el.tagName==='SELECT'))
      item.value=String(el.value||'').slice(0,200);
    if(el.tagName==='SELECT'){
      item.options=[];for(var j=0;j<el.options.length&&j<30;j++)
        item.options.push(el.options[j].text.slice(0,80));
    }
    els.push(item);
  }
  var links=els.filter(function(e){return e.href;}).map(function(e){return {ref:e.ref,text:e.text,href:e.href};});
  var forms=[];
  var fnodes=document.querySelectorAll('form');
  for(var k=0;k<fnodes.length&&k<20;k++){
    forms.push({action:fnodes[k].action||'',method:(fnodes[k].method||'get').toLowerCase()});
  }
  var text=(document.body?document.body.innerText:'').replace(/\n{3,}/g,'\n\n').slice(0,12000);
  return JSON.stringify({url:location.href,title:document.title,text:text,
    elements:els,links:links,forms:forms});
})()
""".trimIndent()
    }
}
