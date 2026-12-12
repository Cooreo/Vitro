package com.vitro.shell

import android.annotation.SuppressLint
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

/* ------------------------------------------------------------------ */
/* Shared network-shield patterns (mirror of shared/js/vitro-core.js) */
/* ------------------------------------------------------------------ */
private val AD_BLOCK_LIST = listOf(
    "doubleclick.net", "googlesyndication.com", "google-analytics.com", "googletagmanager.com",
    "gtag.js", "adnxs.com", "moatads.com", "outbrain.com", "taboola.com",
    "criteo.com", "criteo.net", "rubiconproject.com", "openx.net", "pubmatic.com",
    "smartadserver.com", "mediamath.com", "facebook.com/tr", "ads-twitter.com",
    "twitter.com/widgets", "clarity.ms", "hotjar.com", "mixpanel.com", "amplitude.com",
    "segment.com", "fullstory.com", "mouseflow.com", "chartbeat.com", "logrocket.io",
    "sentry.io", "newrelic.com", "nr-data.net", "intercom.io", "drift.com",
    "flip.com", "ads.youtube.com", "ads.reddit.com", "adservice.google.com",
    "advertising"
)

private fun isBlocked(url: String): Boolean {
    return try {
        val host = Uri.parse(url).host ?: return false
        AD_BLOCK_LIST.any { p ->
            host == p || host.endsWith(".$p") || host.contains(p)
        }
    } catch (e: Exception) {
        false
    }
}

/* ------------------------------------------------------------------ */
/* Vitro — Android WebView shell (Android 10 / API 29+)                */
/* ------------------------------------------------------------------ */
class MainActivity : AppCompatActivity() {

    private lateinit var launcherWebView: WebView
    private lateinit var pageWebView: WebView
    private lateinit var overlay: View
    private lateinit var pill: LinearLayout
    private lateinit var pillTitle: TextView
    private lateinit var stackView: LinearLayout
    private lateinit var tabList: LinearLayout
    private lateinit var btnPrev: Button
    private lateinit var btnNext: Button

    private var shellShown = false
    private var expectingShell = false
    private var currentUrl: String? = null
    private var currentTitle: String? = null
    private var tabSeq = 0L
    private var currentTabId = -1L

    private val tabs = mutableListOf<MobileTab>()
    private val handler = Handler(Looper.getMainLooper())
    private val pendingFailsafe = Runnable {
        if (expectingShell) {
            expectingShell = false
            showShell()
        }
    }

    inner class MobileTab(val id: Long, var url: String?, var title: String?)

    private val gestureDetector by lazy {
        GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onFling(e1: MotionEvent?, e2: MotionEvent, velocityX: Float, velocityY: Float): Boolean {
                if (Math.abs(velocityX) > Math.abs(velocityY)) {
                    // horizontal swipes on the pill switch tabs
                    if (velocityX > 0) prevTab() else nextTab()
                    return true
                }
                // swipe up reveals the glass tab stack, swipe down dismisses it
                if (velocityY < -180) { showStack(); return true }
                if (velocityY > 180) { hideStack(); return true }
                return false
            }

            override fun onSingleTapConfirmed(e: MotionEvent?) {
                showStack()
            }
        })
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        installWallpaperPeek()
        setContentView(R.layout.activity_main)
        applyEdgeToEdge()

        launcherWebView = findViewById(R.id.launcherWebView)
        pageWebView = findViewById(R.id.pageWebView)
        overlay = findViewById(R.id.overlay)
        pill = findViewById(R.id.pill)
        pillTitle = findViewById(R.id.pillTitle)
        stackView = findViewById(R.id.tabStack)
        tabList = findViewById(R.id.tabList)
        btnPrev = findViewById(R.id.btnPrev)
        btnNext = findViewById(R.id.btnNext)

        configureWebView(launcherWebView, allowScript = true)
        configureWebView(pageWebView, allowScript = false)

        launcherWebView.loadUrl("file:///android_asset/web/newtab.html?platform=mobile")

        btnPrev.setOnClickListener { prevTab() }
        btnNext.setOnClickListener { nextTab() }
        pill.setOnTouchListener { _, event -> gestureDetector.onTouchEvent(event); true }
        stackView.setOnClickListener { }
    }

    override fun onBackPressed() {
        if (stackView.visibility == View.VISIBLE) { hideStack(); return }
        if (shellShown) { resetToLauncher(); return }
        super.onBackPressed()
    }

    /* ---------------- setup ---------------- */

    private fun installWallpaperPeek() {
        window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WALLPAPER)
    }

    private fun applyEdgeToEdge() {
        if (Build.VERSION.SDK_INT >= 35) {
            window.enableEdgeToEdge()
        } else {
            window.decorFitsSystemWindows = false
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(webView: WebView, allowScript: Boolean) {
        val s = webView.settings
        s.javaScriptEnabled = allowScript
        s.domStorageEnabled = true
        s.mediaPlaybackRequiresUserGesture = false
        s.setSupportZoom(true)
        s.builtInZoomControls = false
        s.useWideViewPort = true
        s.loadsImagesAutomatically = true
        s.allowsInlineMediaPlayback = true

        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null)
        webView.isFocusableInTouchMode = true
        webView.setBackgroundColor(Color.TRANSPARENT)

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView?, url: String?): WebResourceResponse? {
                if (url == null) return null
                return if (isBlocked(url)) {
                    WebResourceResponse("text/html", "utf-8", ByteArray(0))
                } else {
                    null
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                return false // all navigation stays in the in-app WebView
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (view === pageWebView && url != null) onPageLoaded(url)
            }
        }

        if (allowScript) {
            webView.addJavascriptInterface(VitroBridge(), "VitroAndroid")
        }
    }

    /* ---------------- stages ---------------- */

    private fun resetToLauncher() {
        handler.removeCallbacksAndMessages(null)
        shellShown = false
        expectingShell = false
        currentUrl = null
        currentTitle = null
        pageWebView.visibility = View.GONE
        pageWebView.alpha = 0f
        launcherWebView.visibility = View.VISIBLE
        launcherWebView.alpha = 1f
        overlay.visibility = View.GONE
        hideStack()
        window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WALLPAPER)
        launcherWebView.evaluateJavascript(
            "window.Vitro && window.Vitro.setStage && window.Vitro.setStage('launcher')", null
        )
    }

    private fun showShell() {
        if (shellShown) return
        shellShown = true
        handler.removeCallbacks(pendingFailsafe)
        expectingShell = false
        launcherWebView.visibility = View.GONE
        launcherWebView.alpha = 0f
        pageWebView.visibility = View.VISIBLE
        pageWebView.alpha = 1f
        window.clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WALLPAPER)
        overlay.visibility = View.VISIBLE
        pillTitle.text = currentTitle ?: "Vitro"
        populateStack()
        launcherWebView.evaluateJavascript(
            "window.Vitro && window.Vitro.setStage && window.Vitro.setStage('shell')", null
        )
    }

    private fun showLoading(url: String) {
        expectingShell = true
        handler.removeCallbacks(pendingFailsafe)
        handler.postDelayed(pendingFailsafe, 2500)
        newTab(url)
        pillTitle.text = "Loading…"
        pageWebView.alpha = 0f
        pageWebView.visibility = View.GONE
        pageWebView.loadUrl(url)
    }

    private fun showStack() {
        populateStack()
        stackView.visibility = View.VISIBLE
    }

    private fun hideStack() {
        stackView.visibility = View.GONE
    }

    /* ---------------- tabs ---------------- */

    private fun newTab(url: String) {
        tabSeq += 1
        val tab = MobileTab(tabSeq, url, null)
        tabs.add(tab)
        currentTabId = tab.id
        currentUrl = url
    }

    private fun nextTab() = stepTab(1)
    private fun prevTab() = stepTab(-1)

    private fun stepTab(delta: Int) {
        if (tabs.isEmpty()) return
        val idx = tabs.indexOfFirst { it.id == currentTabId }.let { if (it < 0) 0 else it }
        val target = tabs[(idx + delta + tabs.size) % tabs.size]
        selectTab(target.id)
    }

    private fun selectTab(id: Long) {
        val tab = tabs.firstOrNull { it.id == id } ?: return
        currentTabId = id
        val sameTab = tab.id == currentTabId && currentUrl == tab.url && shellShown
        // set visible chrome to match
        showShell()
        pillTitle.text = tab.title ?: "Vitro"
        if (!sameTab && tab.url != currentUrl) {
            currentUrl = tab.url
            pageWebView.loadUrl(tab.url ?: return)
        }
        populateStack()
        hideStack()
    }

    private fun onPageLoaded(url: String) {
        currentUrl = url
        val tab = tabs.firstOrNull { it.id == currentTabId }
        if (tab != null) tab.url = url
        pageWebView.evaluateJavascript("document.title") { value ->
            runOnUiThread {
                val clean = value?.removeSurrounding("\"")?.trim().orEmpty()
                if (clean.isNotBlank()) {
                    val t = tabs.firstOrNull { it.id == currentTabId }
                    t?.title = clean.take(80)
                    currentTitle = clean.take(60)
                    pillTitle.text = clean.take(28)
                    populateStack()
                } else {
                    pillTitle.text = currentUrl?.let { "Now" } ?: "Vitro"
                }
            }
        }
        if (expectingShell) {
            expectingShell = false
            showShell()
        }
    }

    private fun populateStack() {
        tabList.removeAllViews()
        tabs.forEach { tab ->
            val row = LinearLayout(this)
            row.orientation = LinearLayout.HORIZONTAL
            row.gravity = android.view.Gravity.CENTER_VERTICAL
            row.background = ContextCompat.getDrawable(this, R.drawable.glass_item)
            row.setPadding(dp(14), dp(12), dp(14), dp(12))
            val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            lp.setMargins(0, dp(5), 0, 0)
            row.layoutParams = lp
            row.setOnClickListener { selectTab(tab.id) }

            // active dot
            val dot = TextView(this)
            dot.text = "●"
            dot.textSize = if (tab.id == currentTabId) 13f else 10f
            dot.setTextColor(if (tab.id == currentTabId) Color.parseColor("#B7A9FF") else Color.parseColor("#6E6E92"))
            dot.layoutParams = LinearLayout.LayoutParams(dp(24), ViewGroup.LayoutParams.WRAP_CONTENT)
            row.addView(dot)

            val meta = LinearLayout(this)
            meta.orientation = LinearLayout.VERTICAL
            meta.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                weight = 1f
                setMargins(dp(8), 0, 0, 0)
            }

            val title = TextView(this)
            title.text = tab.title ?: "Untitled tab"
            title.textSize = 13f
            title.setTextColor(Color.parseColor("#F4F6FF"))
            title.maxLines = 1
            title.ellipsize = android.text.TextUtils.TruncateAt.END
            meta.addView(title)

            val url = TextView(this)
            url.text = tab.url ?: ""
            url.textSize = 11f
            url.setTextColor(Color.parseColor("#8F8FA8"))
            url.maxLines = 1
            url.ellipsize = android.text.TextUtils.TruncateAt.END
            meta.addView(url)

            row.addView(meta)

            tabList.addView(row)
        }
    }

    /* ---------------- bottom pill gestures & buttons ---------------- */

    /* ---------------- JS bridge ---------------- */

    inner class VitroBridge {

        @JavascriptInterface
        fun submit(url: String?): String {
            val clean = url?.trim() ?: return ""
            if (clean.isEmpty()) return clean
            if (clean.startsWith("vitro://")) return clean // handled by JS
            if (!clean.startsWith("http://") && !clean.startsWith("https://")) return ""
            if (isBlocked(clean)) return ""
            showLoading(clean)
            return clean
        }

        @JavascriptInterface
        fun setStage(stage: String?) {
            if (stage != "shell") return
            // JS cannot tell native what to do — shell is driven natively
        }
    }

    private fun dp(n: Int): Int =
        (n * resources.displayMetrics.density).toInt()
}
