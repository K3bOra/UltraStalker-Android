package com.ultrastalker.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import java.io.File
import java.net.URLEncoder

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var subtitleEngine: SubtitleEngine
    private lateinit var relayServer: LocalRelayServer

    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var lastBackPressMs: Long = 0L

    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = fileChooserCallback
        fileChooserCallback = null
        if (cb == null) return@registerForActivityResult
        if (result.resultCode == RESULT_OK) {
            val data = result.data
            val uri = data?.data
            if (uri != null) {
                cb.onReceiveValue(arrayOf(uri))
                return@registerForActivityResult
            }
            val clip = data?.clipData
            if (clip != null && clip.itemCount > 0) {
                val uris = Array(clip.itemCount) { i -> clip.getItemAt(i).uri }
                cb.onReceiveValue(uris)
                return@registerForActivityResult
            }
        }
        cb.onReceiveValue(null)
    }

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ -> }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        subtitleEngine = SubtitleEngine(this)
        relayServer = LocalRelayServer(this, subtitleEngine)
        val port = relayServer.start()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#102c24"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = true
                allowContentAccess = true
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                cacheMode = WebSettings.LOAD_DEFAULT
                useWideViewPort = true
                loadWithOverviewMode = true
                setSupportZoom(false)
                userAgentString = "$userAgentString UltraStalkerAndroid/1.0"
            }

            addJavascriptInterface(AndroidBridge(), "USAndroid")

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    val scheme = uri.scheme?.lowercase().orEmpty()
                    if (scheme == "http" || scheme == "https") {
                        val host = uri.host.orEmpty()
                        if (host == "127.0.0.1" || host == "localhost") {
                            return false
                        }
                        // Open external links (Play Store, etc.) in system browser
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, uri))
                        } catch (_: Exception) {}
                        return true
                    }
                    // Handle market://, intent://, vlc:// schemes natively
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {}
                    return true
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = filePathCallback
                    return try {
                        val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            type = "*/*"
                            addCategory(Intent.CATEGORY_OPENABLE)
                        }
                        filePickerLauncher.launch(intent)
                        true
                    } catch (_: Exception) {
                        fileChooserCallback = null
                        false
                    }
                }
            }
        }

        setContentView(webView)

        val encodedRelay = URLEncoder.encode("http://127.0.0.1:$port", "UTF-8")
        webView.loadUrl("http://127.0.0.1:$port/index.html?relay=$encodedRelay")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){ return (window.usAndroidHandleBack && window.usAndroidHandleBack()) ? '1' : '0'; })()"
                ) { res ->
                    if (res == "\"1\"" || res == "1") return@evaluateJavascript
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        val now = System.currentTimeMillis()
                        if (now - lastBackPressMs < 2000L) {
                            finish()
                        } else {
                            lastBackPressMs = now
                            Toast.makeText(this@MainActivity, "اضغط رجوع مرة أخرى للخروج", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }
        })
    }

    private fun requestNotifPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    inner class AndroidBridge {

        @JavascriptInterface
        fun getVersion(): String = AppUpdater.getCurrentVersion(this@MainActivity)

        @JavascriptInterface
        fun checkForUpdates(manual: Boolean) {
            AppUpdater.checkForUpdates(this@MainActivity, manual)
        }

        @JavascriptInterface
        fun getRelayBase(): String = relayServer.baseUrl

        @JavascriptInterface
        fun isVlcInstalled(): Boolean = ExternalPlayerHelper.isVlcInstalled(this@MainActivity)

        @JavascriptInterface
        fun getDefaultPlayer(): String = ExternalPlayerHelper.getDefaultPlayer(this@MainActivity)

        @JavascriptInterface
        fun setDefaultPlayer(mode: String) {
            ExternalPlayerHelper.setDefaultPlayer(this@MainActivity, mode)
        }

        @JavascriptInterface
        fun openVlcPlayStore() {
            runOnUiThread {
                ExternalPlayerHelper.openPlayStore(this@MainActivity, ExternalPlayerHelper.PKG_VLC)
            }
        }

        @JavascriptInterface
        fun showVlcRecommendation() {
            runOnUiThread {
                ExternalPlayerHelper.showInstallVlcDialog(this@MainActivity)
            }
        }

        @JavascriptInterface
        fun hasSeenVlcPrompt(): Boolean = ExternalPlayerHelper.hasSeenVlcPrompt(this@MainActivity)

        @JavascriptInterface
        fun markVlcPromptSeen() {
            ExternalPlayerHelper.markVlcPromptSeen(this@MainActivity)
        }

        @JavascriptInterface
        fun saveWebState(json: String) {
            try {
                File(filesDir, "us_web_state.json").writeText(json, Charsets.UTF_8)
            } catch (_: Exception) {}
        }

        @JavascriptInterface
        fun loadWebState(): String {
            return try {
                val f = File(filesDir, "us_web_state.json")
                if (f.exists()) f.readText(Charsets.UTF_8) else ""
            } catch (_: Exception) { "" }
        }

        @JavascriptInterface
        fun syncApiKeys(subdlKey: String, subsourceKey: String) {
            subtitleEngine.saveApiKeys(subdlKey, subsourceKey)
        }

        @JavascriptInterface
        fun setThemeColor(hexColor: String) {
            runOnUiThread {
                try {
                    val color = Color.parseColor(hexColor)
                    window.statusBarColor = color
                    window.navigationBarColor = color
                    webView.setBackgroundColor(color)
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun consumeLastProgress(): String {
            return try {
                val prefs = getSharedPreferences(PlayerActivity.PREFS_PROGRESS, MODE_PRIVATE)
                val raw = prefs.getString(PlayerActivity.KEY_LAST_PROGRESS, "") ?: ""
                if (raw.isNotBlank()) prefs.edit().remove(PlayerActivity.KEY_LAST_PROGRESS).apply()
                raw
            } catch (_: Exception) { "" }
        }

        @JavascriptInterface
        fun play(
            url: String,
            title: String,
            isLive: Boolean,
            headersJson: String,
            subtitlePath: String,
            downloadId: String,
            resumeMs: Long
        ) {
            playWithMeta(url, title, isLive, headersJson, subtitlePath, downloadId, resumeMs, "{}")
        }

        @JavascriptInterface
        fun playWithMeta(
            url: String,
            title: String,
            isLive: Boolean,
            headersJson: String,
            subtitlePath: String,
            downloadId: String,
            resumeMs: Long,
            metaJson: String
        ) {
            runOnUiThread {
                val pref = ExternalPlayerHelper.getDefaultPlayer(this@MainActivity)
                if (pref == "vlc") {
                    if (ExternalPlayerHelper.isVlcInstalled(this@MainActivity)) {
                        val sub = if (subtitlePath.isNotBlank()) File(subtitlePath) else null
                        if (ExternalPlayerHelper.launchExternalPlayer(
                                this@MainActivity, url, title, ExternalPlayerHelper.PKG_VLC, sub
                            )
                        ) {
                            return@runOnUiThread
                        }
                    } else {
                        ExternalPlayerHelper.showInstallVlcDialog(
                            this@MainActivity,
                            "لقد اخترت مشغل VLC كمشغل افتراضي، لكنه غير مثبت حالياً.\nيمكنك تحميله من Google Play أو المتابعة بالمشغل المدمج.",
                            onContinueBuiltin = {
                                PlayerActivity.launch(
                                    this@MainActivity, url, title, isLive, headersJson, subtitlePath, downloadId, resumeMs, metaJson
                                )
                            }
                        )
                        return@runOnUiThread
                    }
                }
                try {
                    PlayerActivity.launch(
                        this@MainActivity, url, title, isLive, headersJson, subtitlePath, downloadId, resumeMs, metaJson
                    )
                } catch (t: Throwable) {
                    Toast.makeText(this@MainActivity, "Launch error: ${t.message}", Toast.LENGTH_LONG).show()
                }
            }
        }

        @JavascriptInterface
        fun openExternalPlayer(url: String, title: String, pkg: String, subtitlePath: String): Boolean {
            val targetPkg = pkg.ifBlank { ExternalPlayerHelper.PKG_VLC }
            val sub = if (subtitlePath.isNotBlank()) File(subtitlePath) else null
            if (!ExternalPlayerHelper.isPackageInstalled(this@MainActivity, targetPkg)) {
                runOnUiThread {
                    if (targetPkg == ExternalPlayerHelper.PKG_VLC) {
                        ExternalPlayerHelper.showInstallVlcDialog(this@MainActivity)
                    } else {
                        ExternalPlayerHelper.openPlayStore(this@MainActivity, targetPkg)
                    }
                }
                return false
            }
            return ExternalPlayerHelper.launchExternalPlayer(this@MainActivity, url, title, targetPkg, sub)
        }

        @JavascriptInterface
        fun startDownload(id: String, title: String, url: String, poster: String, mediaType: String) {
            runOnUiThread { requestNotifPermissionIfNeeded() }
            DownloadService.enqueueDownload(this@MainActivity, id, title, url, poster, mediaType)
        }

        @JavascriptInterface
        fun pauseDownload(id: String) {
            DownloadService.pauseDownload(this@MainActivity, id)
        }

        @JavascriptInterface
        fun resumeDownload(id: String) {
            DownloadService.resumeDownload(this@MainActivity, id)
        }

        @JavascriptInterface
        fun deleteDownload(id: String) {
            DownloadService.deleteDownload(this@MainActivity, id)
        }

        @JavascriptInterface
        fun getDownloadsJson(): String = DownloadStore.toJsonArray(this@MainActivity).toString()

        @JavascriptInterface
        fun playOffline(id: String) {
            val rec = DownloadStore.get(this@MainActivity, id) ?: return
            val file = File(rec.filePath)
            if (!file.exists()) {
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "الملف غير موجود على الجهاز", Toast.LENGTH_SHORT).show()
                }
                return
            }
            play(
                url = file.absolutePath,
                title = rec.title,
                isLive = false,
                headersJson = "{}",
                subtitlePath = rec.subtitlePath,
                downloadId = rec.id,
                resumeMs = 0L
            )
        }
    }

    override fun onResume() {
        super.onResume()
        try {
            if (::webView.isInitialized) {
                webView.evaluateJavascript("window.usAndroidSyncProgress && window.usAndroidSyncProgress()", null)
            }
        } catch (_: Exception) {}
    }

    override fun onDestroy() {
        relayServer.stop()
        super.onDestroy()
    }
}
