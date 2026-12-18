package com.ultrastalker.mobile

import android.app.Activity
import android.app.AlertDialog
import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.util.TypedValue
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import org.videolan.libvlc.LibVLC
import org.videolan.libvlc.Media
import org.videolan.libvlc.MediaPlayer
import org.videolan.libvlc.interfaces.IMedia
import org.videolan.libvlc.util.VLCVideoLayout
import java.io.File
import java.net.URLEncoder
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.abs

/**
 * Fullscreen Universal Native Player powered by Embedded LibVLC (org.videolan.android:libvlc-all:3.6.0).
 * Configured identically to official VLC for Android (clean HW/SW decode, native VLC UA, 3-stage fallback,
 * auto-reconnect on live streams, SubDL + SubSource Arabic online subtitles, and real-time sync).
 */
class PlayerActivity : Activity() {

    companion object {
        const val EXTRA_URL = "url"
        const val EXTRA_TITLE = "title"
        const val EXTRA_IS_LIVE = "is_live"
        const val EXTRA_HEADERS_JSON = "headers_json"
        const val EXTRA_SUBTITLE_PATH = "subtitle_path"
        const val EXTRA_DOWNLOAD_ID = "download_id"
        const val EXTRA_RESUME_MS = "resume_ms"
        const val EXTRA_META_JSON = "meta_json"
        const val PREFS_PROGRESS = "us_watch_progress"
        const val KEY_LAST_PROGRESS = "last_progress_json"

        fun launch(
            context: Context,
            url: String,
            title: String,
            isLive: Boolean = false,
            headersJson: String = "{}",
            subtitlePath: String = "",
            downloadId: String = "",
            resumeMs: Long = 0L,
            metaJson: String = "{}"
        ) {
            val intent = Intent(context, PlayerActivity::class.java).apply {
                putExtra(EXTRA_URL, url)
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_IS_LIVE, isLive)
                putExtra(EXTRA_HEADERS_JSON, headersJson)
                putExtra(EXTRA_SUBTITLE_PATH, subtitlePath)
                putExtra(EXTRA_DOWNLOAD_ID, downloadId)
                putExtra(EXTRA_RESUME_MS, resumeMs)
                putExtra(EXTRA_META_JSON, metaJson)
                if (context !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        }
    }

    private var libVlc: LibVLC? = null
    private var mediaPlayer: MediaPlayer? = null
    private lateinit var videoLayout: VLCVideoLayout
    private lateinit var controlsOverlay: FrameLayout
    private lateinit var loadingSpinner: ProgressBar
    private lateinit var gestureHud: TextView
    private lateinit var playPauseBtn: TextView
    private lateinit var seekBar: SeekBar
    private lateinit var timePosTv: TextView
    private lateinit var timeDurTv: TextView
    private lateinit var unlockBtn: TextView

    private val handler = Handler(Looper.getMainLooper())
    private val bgExec = Executors.newSingleThreadExecutor()
    private lateinit var subtitleEngine: SubtitleEngine

    private var streamUrl: String = ""
    private var mediaTitle: String = "UltraStalker"
    private var isLive: Boolean = false
    private var headersMap: Map<String, String> = emptyMap()
    private var downloadId: String = ""
    private var currentSubtitleFile: File? = null
    private var subtitleOffsetMs: Long = 0L
    private var isLocked: Boolean = false
    private var controlsVisible: Boolean = true
    private var isSeeking = false
    private var pendingResumeMs: Long = 0L
    private var watchMetaJson: String = "{}"
    private var lastSavedTickMs: Long = 0L
    private var lastKnownPosMs: Long = 0L
    private var lastKnownDurMs: Long = 0L

    // 3-stage fallback: 0 = Clean HW, 1 = Clean SW, 2 = LocalRelay SSL/Redirect proxy (for external URLs)
    private var fallbackStage: Int = 0
    private var liveReconnectCount: Int = 0
    private var hasEverPlayed: Boolean = false

    private var scaleIdx: Int = 0
    private val scaleModes = listOf(
        MediaPlayer.ScaleType.SURFACE_BEST_FIT to "Fit",
        MediaPlayer.ScaleType.SURFACE_FILL to "Fill",
        MediaPlayer.ScaleType.SURFACE_16_9 to "16:9",
        MediaPlayer.ScaleType.SURFACE_4_3 to "4:3"
    )

    private val hideControlsRunnable = Runnable { setControlsVisible(false) }
    private val hideHudRunnable = Runnable { gestureHud.visibility = View.GONE }
    private val progressTicker = object : Runnable {
        override fun run() {
            updateProgressUi()
            handler.postDelayed(this, 500)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            subtitleEngine = SubtitleEngine(this)

            streamUrl = intent.getStringExtra(EXTRA_URL).orEmpty()
            mediaTitle = intent.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { "UltraStalker" }
            isLive = intent.getBooleanExtra(EXTRA_IS_LIVE, false)
            downloadId = intent.getStringExtra(EXTRA_DOWNLOAD_ID).orEmpty()
            headersMap = parseHeaders(intent.getStringExtra(EXTRA_HEADERS_JSON))
            pendingResumeMs = intent.getLongExtra(EXTRA_RESUME_MS, 0L)
            watchMetaJson = intent.getStringExtra(EXTRA_META_JSON).orEmpty().ifBlank { "{}" }

            val subPath = intent.getStringExtra(EXTRA_SUBTITLE_PATH).orEmpty()
            if (subPath.isNotBlank()) {
                val f = File(subPath)
                if (f.exists()) currentSubtitleFile = f
            }

            if (streamUrl.isBlank()) {
                Toast.makeText(this, "رابط البث فارغ", Toast.LENGTH_LONG).show()
                finish()
                return
            }

            if (isLive) {
                try { DownloadService.pauseForLiveTv(this) } catch (_: Exception) {}
            }

            buildUi()
            try { hideSystemBars() } catch (_: Exception) {}
            videoLayout.post {
                if (!isFinishing && !isDestroyed) {
                    initLibVlc()
                }
            }
        } catch (t: Throwable) {
            Toast.makeText(this, "خطأ في المشغل: ${t.message}", Toast.LENGTH_LONG).show()
            finish()
        }
    }

    private fun buildUi() {
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }

        videoLayout = VLCVideoLayout(this)
        root.addView(videoLayout, FrameLayout.LayoutParams(-1, -1))

        loadingSpinner = ProgressBar(this).apply {
            visibility = View.VISIBLE
        }
        root.addView(loadingSpinner, FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER))

        gestureHud = TextView(this).apply {
            setTextColor(Color.parseColor("#E6C88C"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(18), dp(10), dp(18), dp(10))
            background = pillBg(Color.argb(210, 12, 24, 20), Color.parseColor("#66E6C88C"))
            visibility = View.GONE
        }
        root.addView(gestureHud, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))

        controlsOverlay = FrameLayout(this).apply {
            setBackgroundColor(Color.argb(95, 0, 0, 0))
        }

        // Top Bar
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(Color.argb(225, 6, 18, 14), Color.TRANSPARENT)
            )
        }

        topBar.addView(actionChip("←") { finish() })

        val titleBox = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), 0, dp(10), 0)
        }
        val titleTv = TextView(this).apply {
            text = mediaTitle
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        titleBox.addView(titleTv, LinearLayout.LayoutParams(0, -2, 1f))

        if (isLive) {
            val livePill = TextView(this).apply {
                text = "LIVE"
                setTextColor(Color.parseColor("#111111"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
                typeface = Typeface.DEFAULT_BOLD
                setPadding(dp(8), dp(3), dp(8), dp(3))
                background = pillBg(Color.parseColor("#E6C88C"), Color.TRANSPARENT)
            }
            titleBox.addView(livePill, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(8) })
        }
        topBar.addView(titleBox, LinearLayout.LayoutParams(0, -2, 1f))

        topBar.addView(actionChip("CC") { showSubtitlesMenu() })
        topBar.addView(actionChip("Audio") { showAudioTracksDialog() })

        val aspectBtn = actionChip("Fit") {}
        aspectBtn.setOnClickListener {
            scaleIdx = (scaleIdx + 1) % scaleModes.size
            val (mode, label) = scaleModes[scaleIdx]
            mediaPlayer?.videoScale = mode
            aspectBtn.text = label
            showHud("Aspect: $label")
            scheduleHideControls()
        }
        topBar.addView(aspectBtn)

        if (ExternalPlayerHelper.isVlcInstalled(this)) {
            topBar.addView(actionChip("VLC ↗") {
                ExternalPlayerHelper.launchExternalPlayer(
                    this, streamUrl, mediaTitle, ExternalPlayerHelper.PKG_VLC, currentSubtitleFile
                )
                finish()
            })
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            topBar.addView(actionChip("PiP") { enterPipCompat() })
        }

        controlsOverlay.addView(topBar, FrameLayout.LayoutParams(-1, -2, Gravity.TOP))

        // Center Controls
        val centerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        val rewBtn = transportBtn("↺ 10s") { seekRelative(-10_000L) }
        playPauseBtn = transportBtn("❚❚", big = true) { togglePlayPause() }
        val fwdBtn = transportBtn("10s ↻") { seekRelative(10_000L) }
        centerRow.addView(rewBtn)
        centerRow.addView(playPauseBtn)
        centerRow.addView(fwdBtn)
        controlsOverlay.addView(centerRow, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))

        // Bottom Bar
        val bottomBar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(10), dp(16), dp(14))
            background = GradientDrawable(
                GradientDrawable.Orientation.BOTTOM_TOP,
                intArrayOf(Color.argb(230, 6, 18, 14), Color.TRANSPARENT)
            )
        }

        val seekRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        timePosTv = TextView(this).apply {
            text = "00:00"
            setTextColor(Color.parseColor("#E6C88C"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        }
        seekBar = SeekBar(this).apply {
            max = 1000
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                    if (fromUser) {
                        val dur = mediaPlayer?.length ?: 0L
                        if (dur > 0L) timePosTv.text = formatTime((dur * progress) / 1000L)
                    }
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {
                    isSeeking = true
                    handler.removeCallbacks(hideControlsRunnable)
                }
                override fun onStopTrackingTouch(sb: SeekBar?) {
                    isSeeking = false
                    val dur = mediaPlayer?.length ?: 0L
                    if (dur > 0L && sb != null) {
                        mediaPlayer?.time = (dur * sb.progress) / 1000L
                    }
                    scheduleHideControls()
                }
            })
        }
        timeDurTv = TextView(this).apply {
            text = if (isLive) "LIVE" else "00:00"
            setTextColor(Color.LTGRAY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        }
        seekRow.addView(timePosTv)
        seekRow.addView(seekBar, LinearLayout.LayoutParams(0, -2, 1f).apply {
            marginStart = dp(10)
            marginEnd = dp(10)
        })
        seekRow.addView(timeDurTv)
        bottomBar.addView(seekRow)

        val bottomBtns = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            setPadding(0, dp(6), 0, 0)
        }
        bottomBtns.addView(actionChip("Rotate") { toggleOrientation() })
        bottomBtns.addView(actionChip("Lock") { setLocked(true) })
        bottomBar.addView(bottomBtns)

        controlsOverlay.addView(bottomBar, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        root.addView(controlsOverlay, FrameLayout.LayoutParams(-1, -1))

        unlockBtn = actionChip("🔒 Unlock", gold = true) { setLocked(false) }.apply {
            visibility = View.GONE
        }
        val unlockLp = FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.START).apply {
            setMargins(dp(16), dp(16), 0, 0)
        }
        root.addView(unlockBtn, unlockLp)

        setupTouchGestures(root)
        setContentView(root)
        scheduleHideControls()
    }

    private fun initLibVlc() {
        // Clean official VLC-Android defaults (no aggressive frame-skipping or avcodec-fast flags)
        val options = arrayListOf(
            "--network-caching=1500",
            "--live-caching=1500",
            "--file-caching=1000",
            "--http-reconnect",
            "--rtsp-tcp",
            "--subsdec-encoding=UTF-8",
            "--freetype-rel-fontsize=18"
        )
        val vlc = LibVLC(this, options)
        val mp = MediaPlayer(vlc)
        libVlc = vlc
        mediaPlayer = mp

        mp.attachViews(videoLayout, null, true, false)
        mp.videoScale = MediaPlayer.ScaleType.SURFACE_BEST_FIT

        mp.setEventListener { event ->
            runOnUiThread {
                when (event.type) {
                    MediaPlayer.Event.Opening -> {
                        loadingSpinner.visibility = View.VISIBLE
                    }
                    MediaPlayer.Event.Buffering -> {
                        loadingSpinner.visibility = if (event.buffering < 99f) View.VISIBLE else View.GONE
                    }
                    MediaPlayer.Event.Playing -> {
                        hasEverPlayed = true
                        liveReconnectCount = 0
                        loadingSpinner.visibility = View.GONE
                        playPauseBtn.text = "❚❚"
                        if (pendingResumeMs > 2000L && !isLive) {
                            val jumpTo = pendingResumeMs
                            pendingResumeMs = 0L
                            if (abs(mp.time - jumpTo) > 5000L) mp.time = jumpTo
                            showHud("▶ استكمال من ${formatTime(jumpTo)}")
                            handler.postDelayed({
                                val cur = mediaPlayer?.time ?: 0L
                                if (cur < 3000L && jumpTo > 8000L) {
                                    try { mediaPlayer?.time = jumpTo } catch (_: Exception) {}
                                }
                            }, 900L)
                        }
                    }
                    MediaPlayer.Event.Paused -> {
                        playPauseBtn.text = "▶"
                    }
                    MediaPlayer.Event.EndReached -> {
                        if (isLive && liveReconnectCount < 2) {
                            liveReconnectCount++
                            showHud("إعادة الاتصال بالبث…")
                            handler.postDelayed({ startPlayback(stage = fallbackStage) }, 800L)
                        } else if (!hasEverPlayed) {
                            tryNextFallbackOrShowError()
                        }
                    }
                    MediaPlayer.Event.EncounteredError -> {
                        tryNextFallbackOrShowError()
                    }
                }
            }
        }

        fallbackStage = 0
        hasEverPlayed = false
        liveReconnectCount = 0
        startPlayback(stage = 0)
        handler.post(progressTicker)
    }

    private fun isExternalHttpUrl(url: String): Boolean {
        return (url.startsWith("http://") || url.startsWith("https://")) &&
            !url.contains("127.0.0.1") && !url.contains("localhost")
    }

    private fun tryNextFallbackOrShowError() {
        val nextStage = fallbackStage + 1
        val canUseRelayStage = nextStage == 2 && isExternalHttpUrl(streamUrl)
        if (nextStage == 1) {
            fallbackStage = 1
            showHud("التبديل لفك التشفير البرمجي…")
            handler.postDelayed({ startPlayback(stage = 1) }, 250L)
        } else if (canUseRelayStage) {
            fallbackStage = 2
            showHud("جاري التشغيل عبر البروكسي المحلي…")
            handler.postDelayed({ startPlayback(stage = 2) }, 250L)
        } else {
            loadingSpinner.visibility = View.GONE
            showStreamErrorDialog()
        }
    }

    private fun startPlayback(stage: Int) {
        val vlc = libVlc ?: return
        val mp = mediaPlayer ?: return
        if (isFinishing || isDestroyed) return

        try { mp.stop() } catch (_: Exception) {}
        LocalRelayServer.lastStreamError = ""
        loadingSpinner.visibility = View.VISIBLE

        val effectiveUrl = if (stage == 2 && isExternalHttpUrl(streamUrl)) {
            "http://127.0.0.1:18745/p?u=${URLEncoder.encode(streamUrl, "UTF-8")}"
        } else {
            streamUrl
        }

        val media = if (effectiveUrl.startsWith("/")) {
            Media(vlc, effectiveUrl)
        } else {
            Media(vlc, Uri.parse(effectiveUrl))
        }

        // Stage 0: clean HW decode with VLC automatic fallback; Stage 1/2: clean SW decode
        val useHw = (stage == 0)
        media.setHWDecoderEnabled(useHw, false)
        media.addOption(":network-caching=1500")
        media.addOption(":http-reconnect")
        media.addOption(":http-forward-cookies")
        if (!isLive && pendingResumeMs > 2000L) {
            media.addOption(":start-time=${pendingResumeMs / 1000L}")
        }

        // Never force MAG254 User-Agent on Xtream/M3U or local relay — match External VLC's native UA!
        // Only apply User-Agent / Referer if explicitly supplied by the portal for a direct external URL.
        if (isExternalHttpUrl(effectiveUrl)) {
            headersMap["User-Agent"]?.takeIf { it.isNotBlank() }?.let {
                media.addOption(":http-user-agent=$it")
            }
            headersMap["Referer"]?.takeIf { it.isNotBlank() }?.let {
                media.addOption(":http-referrer=$it")
            }
        }

        mp.media = media
        media.release()
        mp.play()

        val subFile = currentSubtitleFile
        if (subFile != null && subFile.exists()) {
            handler.postDelayed({
                try {
                    mp.addSlave(IMedia.Slave.Type.Subtitle, Uri.fromFile(subFile), true)
                } catch (_: Exception) {}
            }, 1200L)
        }
    }

    private fun showStreamErrorDialog() {
        if (isFinishing || isDestroyed) return
        val detail = LocalRelayServer.lastStreamError.trim()
        val msg = if (detail.isNotBlank()) {
            "لم يستجب السيرفر لهذا البث حالياً.\n\nالسبب: $detail"
        } else {
            "لم يستجب السيرفر لهذا البث حالياً. تحب نعيد المحاولة؟"
        }
        val b = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("تعذر تشغيل البث")
            .setMessage(msg)
            .setPositiveButton("إعادة المحاولة") { _, _ ->
                fallbackStage = 0
                hasEverPlayed = false
                liveReconnectCount = 0
                startPlayback(stage = 0)
            }
            .setNegativeButton("إغلاق") { _, _ -> finish() }

        if (ExternalPlayerHelper.isVlcInstalled(this)) {
            b.setNeutralButton("فتح بـ VLC") { _, _ ->
                ExternalPlayerHelper.launchExternalPlayer(
                    this, streamUrl, mediaTitle, ExternalPlayerHelper.PKG_VLC, currentSubtitleFile
                )
                finish()
            }
        }
        b.show()
    }

    private fun showSubtitlesMenu() {
        handler.removeCallbacks(hideControlsRunnable)
        val options = arrayOf(
            "بحث ترجمة أونلاين (SubDL + SubSource)",
            "تزامن الترجمة المباشر: ${formatOffset(subtitleOffsetMs)} (±0.5s)",
            "الترجمات المدمجة في الفيديو",
            "إيقاف الترجمة"
        )
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("الترجمة — Subtitles")
            .setItems(options) { _, which ->
                when (which) {
                    0 -> showOnlineSubtitleSearchDialog()
                    1 -> showSubtitleSyncDialog()
                    2 -> showEmbeddedSubtitleTracksDialog()
                    3 -> {
                        mediaPlayer?.setSpuTrack(-1)
                        Toast.makeText(this, "تم إيقاف الترجمة", Toast.LENGTH_SHORT).show()
                    }
                }
            }
            .show()
    }

    private fun showOnlineSubtitleSearchDialog() {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(14), dp(18), dp(8))
        }
        val queryInput = EditText(this).apply {
            setText(subtitleEngine.cleanMediaTitle(mediaTitle))
            hint = "اسم الفيلم أو المسلسل"
            setTextColor(Color.WHITE)
            setHintTextColor(Color.LTGRAY)
        }
        layout.addView(queryInput)

        val langRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(8), 0, dp(8))
        }
        var selectedLang = "AR,EN"
        val langLabel = TextView(this).apply {
            text = "اللغة: AR + EN"
            setTextColor(Color.parseColor("#E6C88C"))
        }
        val cycleLang = Button(this).apply {
            text = "تغيير اللغة"
            setOnClickListener {
                selectedLang = when (selectedLang) {
                    "AR,EN" -> "AR"
                    "AR" -> "EN"
                    "EN" -> "ALL"
                    else -> "AR,EN"
                }
                langLabel.text = "اللغة: $selectedLang"
            }
        }
        langRow.addView(langLabel, LinearLayout.LayoutParams(0, -2, 1f))
        langRow.addView(cycleLang)
        layout.addView(langRow)

        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("بحث ترجمة (SubDL + SubSource)")
            .setView(layout)
            .setPositiveButton("بحث") { _, _ ->
                val q = queryInput.text.toString().trim()
                if (q.isNotBlank()) runSubtitleSearch(q, selectedLang)
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun runSubtitleSearch(query: String, lang: String) {
        Toast.makeText(this, "جاري البحث في SubDL و SubSource…", Toast.LENGTH_SHORT).show()
        bgExec.execute {
            val (results, errors) = subtitleEngine.searchAll(query, lang)
            runOnUiThread {
                if (results.isEmpty()) {
                    val msg = if (errors.isNotEmpty()) errors.joinToString("\n") else "لا توجد نتائج لهذا الاسم"
                    AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                        .setTitle("نتائج الترجمة")
                        .setMessage(msg)
                        .setPositiveButton("حسناً", null)
                        .show()
                    return@runOnUiThread
                }
                val labels = results.map { "[${it.provider} • ${it.language}] ${it.releaseName}" }.toTypedArray()
                AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                    .setTitle("اختر ملف الترجمة (${results.size})")
                    .setItems(labels) { _, idx -> downloadAndApplySubtitle(results[idx]) }
                    .setNegativeButton("إغلاق", null)
                    .show()
            }
        }
    }

    private fun downloadAndApplySubtitle(item: SubtitleResult) {
        Toast.makeText(this, "جاري تحميل وفك ضغط الترجمة…", Toast.LENGTH_SHORT).show()
        bgExec.execute {
            try {
                val targetDir = if (downloadId.isNotBlank()) DownloadStore.downloadsDir(this) else subtitleEngine.subtitlesDir
                val srtFile = subtitleEngine.downloadSubtitleToSrt(
                    downloadUrl = item.downloadUrl,
                    provider = item.provider,
                    baseName = "${mediaTitle}_${item.provider}_${item.language}",
                    apiKeyHeader = item.extraToken,
                    targetDir = targetDir
                )
                if (downloadId.isNotBlank()) {
                    DownloadStore.attachSubtitle(this, downloadId, srtFile.absolutePath)
                }
                runOnUiThread {
                    currentSubtitleFile = srtFile
                    subtitleOffsetMs = 0L
                    mediaPlayer?.spuDelay = 0L
                    mediaPlayer?.addSlave(IMedia.Slave.Type.Subtitle, Uri.fromFile(srtFile), true)
                    Toast.makeText(this, "تم تفعيل الترجمة فوراً (${item.provider}) ✓", Toast.LENGTH_SHORT).show()
                }
            } catch (e: Exception) {
                runOnUiThread {
                    Toast.makeText(this, "فشل تحميل الترجمة: ${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun showSubtitleSyncDialog() {
        val items = arrayOf("-1.0 ثانية (تبكير)", "-0.5 ثانية (تبكير)", "إعادة ضبط (0.0s)", "+0.5 ثانية (تأخير)", "+1.0 ثانية (تأخير)")
        val deltas = longArrayOf(-1000L, -500L, 0L, 500L, 1000L)
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("تزامن الترجمة المباشر (${formatOffset(subtitleOffsetMs)})")
            .setItems(items) { _, i ->
                subtitleOffsetMs = if (i == 2) 0L else subtitleOffsetMs + deltas[i]
                mediaPlayer?.spuDelay = subtitleOffsetMs * 1000L
                showHud("Sync: ${formatOffset(subtitleOffsetMs)}")
            }
            .show()
    }

    private fun showAudioTracksDialog() {
        val tracks = mediaPlayer?.audioTracks
        if (tracks == null || tracks.isEmpty()) {
            Toast.makeText(this, "لا توجد مسارات صوت إضافية", Toast.LENGTH_SHORT).show()
            return
        }
        val currentId = mediaPlayer?.audioTrack ?: -1
        val labels = tracks.map { t -> t.name + if (t.id == currentId) " ✓" else "" }.toTypedArray()
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("مسارات الصوت — Audio")
            .setItems(labels) { _, idx ->
                mediaPlayer?.setAudioTrack(tracks[idx].id)
                showHud("Audio: ${tracks[idx].name}")
            }
            .show()
    }

    private fun showEmbeddedSubtitleTracksDialog() {
        val tracks = mediaPlayer?.spuTracks
        if (tracks == null || tracks.isEmpty()) {
            Toast.makeText(this, "لا توجد ترجمات مدمجة — استخدم بحث SubDL / SubSource", Toast.LENGTH_SHORT).show()
            return
        }
        val currentId = mediaPlayer?.spuTrack ?: -1
        val labels = tracks.map { t -> t.name + if (t.id == currentId) " ✓" else "" }.toTypedArray()
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("الترجمات المدمجة")
            .setItems(labels) { _, idx ->
                mediaPlayer?.setSpuTrack(tracks[idx].id)
                showHud("Sub: ${tracks[idx].name}")
            }
            .show()
    }

    private fun setupTouchGestures(view: View) {
        val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val maxVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)

        val detector = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                if (isLocked) {
                    unlockBtn.visibility = if (unlockBtn.visibility == View.VISIBLE) View.GONE else View.VISIBLE
                } else {
                    setControlsVisible(!controlsVisible)
                }
                return true
            }

            override fun onDoubleTap(e: MotionEvent): Boolean {
                if (isLocked || isLive) return true
                val isLeft = e.x < view.width / 2f
                seekRelative(if (isLeft) -10_000L else 10_000L)
                showHud(if (isLeft) "↺ -10s" else "+10s ↻")
                return true
            }

            override fun onScroll(e1: MotionEvent?, e2: MotionEvent, dx: Float, dy: Float): Boolean {
                if (isLocked || e1 == null || abs(dy) < abs(dx)) return false
                val delta = dy / view.height.coerceAtLeast(1)
                if (e1.x < view.width / 2f) {
                    val lp = window.attributes
                    val cur = if (lp.screenBrightness < 0f) 0.5f else lp.screenBrightness
                    val next = (cur + delta * 1.4f).coerceIn(0.05f, 1.0f)
                    lp.screenBrightness = next
                    window.attributes = lp
                    showHud("☀ ${(next * 100).toInt()}%")
                } else {
                    val curVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
                    val step = if (dy > 0) 1 else -1
                    if (abs(dy) > dp(12)) {
                        val nextVol = (curVol + step).coerceIn(0, maxVol)
                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, nextVol, 0)
                        showHud("🔊 ${(nextVol * 100) / maxVol.coerceAtLeast(1)}%")
                    }
                }
                return true
            }
        })

        view.setOnTouchListener { _, event ->
            detector.onTouchEvent(event)
            true
        }
    }

    private fun togglePlayPause() {
        val mp = mediaPlayer ?: return
        if (mp.isPlaying) mp.pause() else mp.play()
        scheduleHideControls()
    }

    private fun seekRelative(deltaMs: Long) {
        val mp = mediaPlayer ?: return
        if (isLive) return
        val dur = mp.length.coerceAtLeast(0L)
        val next = (mp.time + deltaMs).coerceIn(0L, if (dur > 0L) dur else Long.MAX_VALUE)
        mp.time = next
        scheduleHideControls()
    }

    private fun toggleOrientation() {
        requestedOrientation = if (resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE) {
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
        } else {
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
        scheduleHideControls()
    }

    private fun setLocked(locked: Boolean) {
        isLocked = locked
        controlsOverlay.visibility = if (locked) View.GONE else View.VISIBLE
        unlockBtn.visibility = if (locked) View.VISIBLE else View.GONE
        if (!locked) scheduleHideControls()
    }

    private fun setControlsVisible(visible: Boolean) {
        controlsVisible = visible
        controlsOverlay.visibility = if (visible && !isLocked) View.VISIBLE else View.GONE
        if (visible) scheduleHideControls() else handler.removeCallbacks(hideControlsRunnable)
    }

    private fun scheduleHideControls() {
        handler.removeCallbacks(hideControlsRunnable)
        handler.postDelayed(hideControlsRunnable, 4500L)
    }

    private fun showHud(msg: String) {
        gestureHud.text = msg
        gestureHud.visibility = View.VISIBLE
        handler.removeCallbacks(hideHudRunnable)
        handler.postDelayed(hideHudRunnable, 1200L)
    }

    private fun updateProgressUi() {
        val mp = mediaPlayer ?: return
        if (isLive) {
            seekBar.isEnabled = false
            seekBar.progress = 1000
            timePosTv.text = "LIVE"
            timeDurTv.text = ""
            return
        }
        val dur = mp.length
        val pos = mp.time
        if (dur > 0L) {
            lastKnownDurMs = dur
            if (pos > 0L) lastKnownPosMs = pos
            val now = System.currentTimeMillis()
            if (now - lastSavedTickMs >= 5000L && pos > 5000L) {
                lastSavedTickMs = now
                persistWatchProgress()
            }
        }
        if (dur > 0L && !isSeeking) {
            seekBar.isEnabled = true
            seekBar.progress = ((pos * 1000L) / dur).toInt().coerceIn(0, 1000)
            timePosTv.text = formatTime(pos)
            timeDurTv.text = formatTime(dur)
        }
    }

    private fun enterPipCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                setControlsVisible(false)
                val params = PictureInPictureParams.Builder()
                    .setAspectRatio(Rational(16, 9))
                    .build()
                enterPictureInPictureMode(params)
            } catch (_: Exception) {}
        }
    }

    override fun onPictureInPictureModeChanged(isInPip: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPip, newConfig)
        if (isInPip) {
            controlsOverlay.visibility = View.GONE
            unlockBtn.visibility = View.GONE
        }
    }

    private fun hideSystemBars() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.let { c ->
                c.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
                c.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    or View.SYSTEM_UI_FLAG_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                )
        }
    }

    private fun actionChip(label: String, gold: Boolean = false, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            setTextColor(if (gold) Color.parseColor("#111111") else Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(11), dp(7), dp(11), dp(7))
            background = pillBg(
                if (gold) Color.parseColor("#E6C88C") else Color.argb(150, 20, 44, 36),
                Color.parseColor("#55E6C88C")
            )
            layoutParams = LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(6) }
            setOnClickListener { onClick() }
        }
    }

    private fun transportBtn(label: String, big: Boolean = false, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            setTextColor(if (big) Color.parseColor("#111111") else Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (big) 22f else 14f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            val size = if (big) dp(64) else dp(56)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(if (big) Color.parseColor("#E6C88C") else Color.argb(155, 14, 34, 28))
                setStroke(dp(1), Color.parseColor("#66E6C88C"))
            }
            layoutParams = LinearLayout.LayoutParams(size, size).apply {
                marginStart = dp(18)
                marginEnd = dp(18)
            }
            setOnClickListener { onClick() }
        }
    }

    private fun pillBg(fillColor: Int, strokeColor: Int): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(18).toFloat()
            setColor(fillColor)
            if (strokeColor != Color.TRANSPARENT) setStroke(dp(1), strokeColor)
        }
    }

    private fun formatTime(ms: Long): String {
        val totalSec = (ms / 1000L).coerceAtLeast(0L)
        val h = totalSec / 3600L
        val m = (totalSec % 3600L) / 60L
        val s = totalSec % 60L
        return if (h > 0) String.format(Locale.US, "%d:%02d:%02d", h, m, s)
        else String.format(Locale.US, "%02d:%02d", m, s)
    }

    private fun formatOffset(ms: Long): String {
        val sec = ms / 1000.0
        return if (ms >= 0) String.format(Locale.US, "+%.1fs", sec) else String.format(Locale.US, "%.1fs", sec)
    }

    private fun parseHeaders(json: String?): Map<String, String> {
        if (json.isNullOrBlank()) return emptyMap()
        return try {
            val obj = JSONObject(json)
            val map = LinkedHashMap<String, String>()
            val keys = obj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                map[k] = obj.optString(k, "")
            }
            map
        } catch (_: Exception) {
            emptyMap()
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun persistWatchProgress() {
        if (isLive) return
        val mp = mediaPlayer
        val pos = (mp?.time ?: lastKnownPosMs).coerceAtLeast(lastKnownPosMs)
        val dur = (mp?.length ?: lastKnownDurMs).coerceAtLeast(lastKnownDurMs)
        if (dur < 30_000L || pos < 5_000L) return
        try {
            val payload = JSONObject().apply {
                put("meta", try { JSONObject(watchMetaJson) } catch (_: Exception) { JSONObject() })
                put("title", mediaTitle)
                put("seconds", pos / 1000L)
                put("duration", dur / 1000L)
                put("at", System.currentTimeMillis())
            }
            getSharedPreferences(PREFS_PROGRESS, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_LAST_PROGRESS, payload.toString())
                .apply()
        } catch (_: Exception) {}
    }

    override fun onStop() {
        persistWatchProgress()
        super.onStop()
        if (!isInPictureInPictureMode) {
            try { mediaPlayer?.pause() } catch (_: Exception) {}
        }
    }

    override fun onDestroy() {
        persistWatchProgress()
        handler.removeCallbacksAndMessages(null)
        try {
            mediaPlayer?.stop()
            mediaPlayer?.detachViews()
            mediaPlayer?.release()
            libVlc?.release()
        } catch (_: Exception) {}
        mediaPlayer = null
        libVlc = null
        bgExec.shutdownNow()
        if (isLive) {
            try { DownloadService.resumeAfterLiveTv(this) } catch (_: Exception) {}
        }
        super.onDestroy()
    }
}
