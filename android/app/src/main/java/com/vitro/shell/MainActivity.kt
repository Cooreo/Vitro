package com.vitro.shell

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Bundle
import android.view.*
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.*
import android.widget.*
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private val tabs = mutableListOf<WebView>()
    private lateinit var page: WebView
    private lateinit var home: WebView
    private lateinit var address: EditText
    private lateinit var content: FrameLayout
    private lateinit var count: Button
    private lateinit var reload: Button
    private val updates by lazy { Updates(this) }
    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        val row = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL; setBackgroundColor(Color.WHITE) }
        fun button(label: String, title: String, action: () -> Unit) = Button(this).apply {
            text = label; contentDescription = title; textSize = 19f
            setPadding(0, 0, 0, 0); setBackgroundColor(Color.WHITE)
            setOnClickListener { action() }
            row.addView(this, dp(42), dp(52))
        }
        button("‹", "Back") { back() }
        address = EditText(this).apply {
            hint = "Search or type a URL"; textSize = 14f; setSingleLine(); setSelectAllOnFocus(true)
            imeOptions = EditorInfo.IME_ACTION_GO
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
            setOnEditorActionListener { _, action, event ->
                if (action != EditorInfo.IME_ACTION_GO && event?.keyCode != KeyEvent.KEYCODE_ENTER) false
                else {
                    val raw = text.toString().trim()
                    if (raw.isNotEmpty()) {
                        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(windowToken, 0)
                        if (raw == "vitro://newtab") open()
                        else home.evaluateJavascript("newTab.submit(${JSONObject.quote(raw)})", null)
                    }
                    true
                }
            }
        }
        row.addView(address, LinearLayout.LayoutParams(0, dp(48), 1f))
        reload = button("↻", "Reload or stop") { if (page.progress < 100) page.stopLoading() else page.reload() }
        count = button("1", "Tabs") { tabList() }
        val more = button("⋮", "Menu") { }
        more.setOnClickListener {
            val popup = PopupMenu(this, more)
            listOf("New tab", "Close tab", "Forward", "Check for updates").forEachIndexed { i, name ->
                popup.menu.add(0, i, i, name)
            }
            popup.menu.findItem(2).isEnabled = page.canGoForward()
            popup.setOnMenuItemClickListener {
                when (it.itemId) {
                    0 -> open()
                    1 -> closeTab()
                    2 -> page.goForward()
                    3 -> updates.check(true)
                }
                true
            }
            popup.show()
        }
        content = FrameLayout(this)
        root.addView(row); root.addView(content, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(root)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = back()
        })
        home = makeHome()
        open()
    }

    // Trusted local router only. No JS interface or local file access on web pages.
    @SuppressLint("SetJavaScriptEnabled")
    private fun makeHome() = WebView(this).apply {
        settings.javaScriptEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context)).build()
        webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                loader.shouldInterceptRequest(request.url)?.let { return it }
                return WebResourceResponse("text/plain", "UTF-8", null)
            }
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.isForMainFrame && request.url.scheme in setOf("http", "https")) {
                    val url = request.url.toString()
                    view.post { navigate(url) }
                }
                return true
            }
        }
        loadUrl("https://appassets.androidplatform.net/assets/newtab.html")
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun navigate(url: String) {
        if (isDestroyed || isFinishing) return
        if (page === home) {
            val web = WebView(this)
            web.settings.apply {
                javaScriptEnabled = true; domStorageEnabled = true
                allowFileAccess = false; allowContentAccess = false
                builtInZoomControls = true; displayZoomControls = false
            }
            web.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                    request.url.scheme !in setOf("http", "https")
                override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                    if (view === page) refresh()
                }
            }
            web.webChromeClient = object : WebChromeClient() {
                override fun onProgressChanged(view: WebView, newProgress: Int) { if (view === page) refresh() }
            }
            tabs[tabs.indexOf(home)] = web
            select(web)
        }
        page.requestFocus()
        address.setText(url)
        page.loadUrl(url)
    }

    private fun back() {
        when {
            address.hasFocus() -> { page.requestFocus(); refresh() }
            page.canGoBack() -> page.goBack()
            page !== home -> closeTab()
            tabs.size > 1 -> closeTab()
            else -> finish()
        }
    }
    private fun tabList() {
        val names = tabs.map { it.title ?: it.url ?: "New tab" }.toTypedArray()
        AlertDialog.Builder(this).setTitle("Tabs").setItems(names) { _, index -> select(tabs[index]) }
            .setPositiveButton("New tab") { _, _ -> open() }
            .setNegativeButton("Close current") { _, _ -> closeTab() }.show()
    }
    private fun closeTab() {
        val index = tabs.indexOf(page)
        tabs.remove(page); content.removeAllViews()
        if (page !== home) page.destroy()
        if (tabs.isEmpty()) open() else select(tabs[minOf(index, tabs.lastIndex)])
    }
    private fun select(tab: WebView) {
        content.removeAllViews(); page = tab; content.addView(page); page.requestFocus(); refresh()
    }
    private fun refresh() {
        if (!address.hasFocus()) address.setText(if (page === home) "" else page.url.orEmpty())
        count.text = tabs.size.toString()
        reload.text = if (page.progress < 100) "×" else "↻"
    }
    private fun open() {
        if (!tabs.contains(home)) tabs.add(home)
        select(home)
        home.evaluateJavascript("document.querySelector('input')?.form.reset()", null)
    }
    override fun onResume() {
        super.onResume(); updates.resume()
    }
    override fun onDestroy() {
        updates.stop(); content.removeAllViews(); (tabs + home).distinct().forEach { it.destroy() }; super.onDestroy()
    }
}
