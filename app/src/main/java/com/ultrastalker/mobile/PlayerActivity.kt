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
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import okhttp3.OkHttpClient
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.abs

@OptIn(UnstableApi::class)
class PlayerActivity : Activity() {

    companion object {
        const val EXTRA_URL = "url"
        const val EXTRA_TITLE = "title"
        const val EXTRA_IS_LIVE = "is_live"
        const val EXTRA_HEADERS_JSON = "headers_json"
        const val EXTRA_SUBTITLE_PATH = "subtitle_path"
        const val EXTRA_DOWNLOAD_ID = "download_id"
        const val EXTRA_RESUME_MS = "resume_ms"

        fun launch(
            context: Context,
            url: String,
            title: String,
            isLive: Boolean = false,
            headersJson: String = "{}",
            subtitlePath: String = "",
            downloadId: String = "",
            resumeMs: Long = 0L
        ) {
            val intent = Intent(context, PlayerActivity::class.java).apply {
                putExtra(EXTRA_URL, url)
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_IS_LIVE, isLive)
                putExtra(EXTRA_HEADERS_JSON, headersJson)
                putExtra(EXTRA_SUBTITLE_PATH, subtitlePath)
                putExtra(EXTRA_DOWNLOAD_ID, downloadId)
                putExtra(EXTRA_RESUME_MS, resumeMs)
                if (context !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        }
    }

    private var player: ExoPlayer? = null
    private lateinit var playerView: PlayerView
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
    private var subtitleFontScale: Float = 1.0f
    private var isLocked: Boolean = false
    private var controlsVisible: Boolean = true
    private var resizeModeIdx: Int = 0
    private val resizeModes = listOf(
        AspectRatioFrameLayout.RESIZE_MODE_FIT to "Fit",
        AspectRatioFrameLayout.RESIZE_MODE_FILL to "Fill",
        AspectRatioFrameLayout.RESIZE_MODE_ZOOM to "Zoom"
    )
    private var isSeeking = false

    private val hideControlsRunnable = Runnable { setControlsVisible(false) }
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
            initPlayer(intent.getLongExtra(EXTRA_RESUME_MS, 0L))
        } catch (t: Throwable) {
            Toast.makeText(this, "Player init error: ${t.javaClass.simpleName}: ${t.message}", Toast.LENGTH_LONG).show()
            try {
                showPlaybackErrorWithVlcOption("${t.javaClass.simpleName}: ${t.message}")
            } catch (_: Throwable) {
                finish()
            }
        }
    }

    private fun buildUi() {
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }

        playerView = PlayerView(this).apply {
            useController = false
            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
            subtitleView?.setStyle(
                CaptionStyleCompat(
                    Color.WHITE,
                    Color.argb(170, 0, 0, 0),
                    Color.TRANSPARENT,
                    CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW,
                    Color.BLACK,
                    Typeface.DEFAULT_BOLD
                )
            )
            subtitleView?.setApplyEmbeddedStyles(false)
        }
        root.addView(playerView, FrameLayout.LayoutParams(-1, -1))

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

        // Controls Overlay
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
                intArrayOf(Color.argb(220, 6, 18, 14), Color.TRANSPARENT)
            )
        }

        val backBtn = actionChip("←") { finish() }
        topBar.addView(backBtn)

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
            val lp = LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(8) }
            titleBox.addView(livePill, lp)
        }
        topBar.addView(titleBox, LinearLayout.LayoutParams(0, -2, 1f))

        // Action chips on top right
        topBar.addView(actionChip("CC") { showSubtitlesMenu() })
        topBar.addView(actionChip("Audio") { showAudioTracksDialog() })
        val aspectBtn = actionChip("Fit") {}
        aspectBtn.setOnClickListener {
            resizeModeIdx = (resizeModeIdx + 1) % resizeModes.size
            val (mode, label) = resizeModes[resizeModeIdx]
            playerView.resizeMode = mode
            aspectBtn.text = label
            showHud("Aspect: $label")
            scheduleHideControls()
        }
        topBar.addView(aspectBtn)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            topBar.addView(actionChip("PiP") { enterPipCompat() })
        }

        val vlcBtn = actionChip("VLC", gold = true) { openInVlcOrPrompt() }
        topBar.addView(vlcBtn)

        controlsOverlay.addView(topBar, FrameLayout.LayoutParams(-1, -2, Gravity.TOP))

        // Center Transport Controls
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
                        val dur = player?.duration ?: 0L
                        if (dur > 0L) {
                            timePosTv.text = formatTime((dur * progress) / 1000L)
                        }
                    }
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {
                    isSeeking = true
                    handler.removeCallbacks(hideControlsRunnable)
                }
                override fun onStopTrackingTouch(sb: SeekBar?) {
                    isSeeking = false
                    val dur = player?.duration ?: 0L
                    if (dur > 0L && sb != null) {
                        player?.seekTo((dur * sb.progress) / 1000L)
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

        // Unlock button (visible only when locked)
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

    private fun initPlayer(resumeMs: Long) {
        val okClient = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(40, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()

        val httpFactory = OkHttpDataSource.Factory(okClient).apply {
            val defaultHdrs = HashMap<String, String>()
            defaultHdrs["User-Agent"] = headersMap["User-Agent"]
                ?: "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 MAG254"
            headersMap.forEach { (k, v) -> if (v.isNotBlank()) defaultHdrs[k] = v }
            setDefaultRequestProperties(defaultHdrs)
        }
        val dataSourceFactory = DefaultDataSource.Factory(this, httpFactory)

        val exo = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .build()

        player = exo
        playerView.player = exo

        exo.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                loadingSpinner.visibility = if (state == Player.STATE_BUFFERING) View.VISIBLE else View.GONE
                if (state == Player.STATE_READY) {
                    playPauseBtn.text = if (exo.isPlaying) "❚❚" else "▶"
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                playPauseBtn.text = if (isPlaying) "❚❚" else "▶"
            }

            override fun onPlayerError(error: PlaybackException) {
                loadingSpinner.visibility = View.GONE
                showPlaybackErrorWithVlcOption(error.message ?: "Stream error")
            }
        })

        loadMediaIntoPlayer(resumeMs)
        handler.post(progressTicker)
    }

    private fun loadMediaIntoPlayer(seekPosMs: Long) {
        val exo = player ?: return
        val uri = if (streamUrl.startsWith("/")) Uri.fromFile(File(streamUrl)) else Uri.parse(streamUrl)
        val itemBuilder = MediaItem.Builder().setUri(uri)

        val subFile = currentSubtitleFile
        if (subFile != null && subFile.exists()) {
            val effectiveFile = if (subtitleOffsetMs != 0L) {
                subtitleEngine.createShiftedSrt(subFile, subtitleOffsetMs)
            } else {
                subFile
            }
            val subConfig = MediaItem.SubtitleConfiguration.Builder(Uri.fromFile(effectiveFile))
                .setMimeType(MimeTypes.APPLICATION_SUBRIP)
                .setLanguage("ar")
                .setLabel("Online Subtitle")
                .setSelectionFlags(C.SELECTION_FLAG_DEFAULT or C.SELECTION_FLAG_FORCED)
                .build()
            itemBuilder.setSubtitleConfigurations(listOf(subConfig))
        }

        exo.setMediaItem(itemBuilder.build())
        if (seekPosMs > 0L && !isLive) {
            exo.seekTo(seekPosMs)
        }
        exo.prepare()
        exo.playWhenReady = true
    }

    private fun openInVlcOrPrompt() {
        player?.pause()
        if (ExternalPlayerHelper.isVlcInstalled(this)) {
            val launched = ExternalPlayerHelper.launchExternalPlayer(
                this,
                streamUrl,
                mediaTitle,
                ExternalPlayerHelper.PKG_VLC,
                currentSubtitleFile
            )
            if (launched) {
                finish()
                return
            }
        }
        ExternalPlayerHelper.showInstallVlcDialog(
            this,
            "مشغل VLC غير مثبت على جهازك حالياً.\nلمشاهدة مثالية مع كل صيغ الصوت والفيديو (DTS / EAC3 / 4K)، يمكنك تحميله مجاناً من Google Play.",
            onContinueBuiltin = { player?.play() }
        )
    }

    private fun showPlaybackErrorWithVlcOption(errMsg: String) {
        val vlcInstalled = ExternalPlayerHelper.isVlcInstalled(this)
        val msg = if (vlcInstalled) {
            "حدثت مشكلة في تشغيل هذا البث بالمشغل المدمج ($errMsg).\nتحب تشغله على VLC فوراً؟"
        } else {
            "حدثت مشكلة في تشغيل هذا البث بالمشغل المدمج ($errMsg).\nلمشاهدة مثالية مع كل الكوديكس، حمل مشغل VLC من جوجل بلاي."
        }
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("تعذر التشغيل بالمشغل المدمج")
            .setMessage(msg)
            .setPositiveButton(if (vlcInstalled) "تشغيل بـ VLC" else "تحميل VLC من Google Play") { _, _ ->
                if (vlcInstalled) {
                    ExternalPlayerHelper.launchExternalPlayer(this, streamUrl, mediaTitle, ExternalPlayerHelper.PKG_VLC, currentSubtitleFile)
                    finish()
                } else {
                    ExternalPlayerHelper.openPlayStore(this, ExternalPlayerHelper.PKG_VLC)
                }
            }
            .setNeutralButton("إعادة المحاولة") { _, _ ->
                loadMediaIntoPlayer(player?.currentPosition ?: 0L)
            }
            .setNegativeButton("إغلاق") { _, _ -> finish() }
            .show()
    }

    private fun showSubtitlesMenu() {
        handler.removeCallbacks(hideControlsRunnable)
        val options = arrayOf(
            "بحث ترجمة أونلاين (SubDL + SubSource)",
            "تزامن الترجمة: ${formatOffset(subtitleOffsetMs)} (تقديم/تأخير ±0.5s)",
            "حجم خط الترجمة (صغير / وسط / كبير)",
            "الترجمات المدمجة في الفيديو",
            "إيقاف الترجمة"
        )
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("الترجمة — Subtitles")
            .setItems(options) { _, which ->
                when (which) {
                    0 -> showOnlineSubtitleSearchDialog()
                    1 -> showSubtitleSyncDialog()
                    2 -> showSubtitleSizeDialog()
                    3 -> showEmbeddedSubtitleTracksDialog()
                    4 -> {
                        currentSubtitleFile = null
                        subtitleOffsetMs = 0L
                        val pos = player?.currentPosition ?: 0L
                        player?.trackSelectionParameters = player!!.trackSelectionParameters
                            .buildUpon()
                            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                            .build()
                        loadMediaIntoPlayer(pos)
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
                    .setItems(labels) { _, idx ->
                        downloadAndApplySubtitle(results[idx])
                    }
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
                    val pos = player?.currentPosition ?: 0L
                    player?.trackSelectionParameters = player!!.trackSelectionParameters
                        .buildUpon()
                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                        .build()
                    loadMediaIntoPlayer(pos)
                    Toast.makeText(this, "تم تفعيل الترجمة (${item.provider})", Toast.LENGTH_SHORT).show()
                }
            } catch (e: Exception) {
                runOnUiThread {
                    Toast.makeText(this, "فشل تحميل الترجمة: ${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun showSubtitleSyncDialog() {
        if (currentSubtitleFile == null) {
            Toast.makeText(this, "قم بتحميل ترجمة أونلاين أولاً لضبط التزامن", Toast.LENGTH_SHORT).show()
            return
        }
        val items = arrayOf("-1.0 ثانية (تبكير)", "-0.5 ثانية (تبكير)", "إعادة ضبط (0.0s)", "+0.5 ثانية (تأخير)", "+1.0 ثانية (تأخير)")
        val deltas = longArrayOf(-1000L, -500L, 0L, 500L, 1000L)
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("تزامن الترجمة (${formatOffset(subtitleOffsetMs)})")
            .setItems(items) { _, i ->
                subtitleOffsetMs = if (i == 2) 0L else subtitleOffsetMs + deltas[i]
                val pos = player?.currentPosition ?: 0L
                loadMediaIntoPlayer(pos)
                showHud("Sync: ${formatOffset(subtitleOffsetMs)}")
            }
            .show()
    }

    private fun showSubtitleSizeDialog() {
        val labels = arrayOf("صغير (Small)", "متوسط (Medium)", "كبير (Large)", "كبير جداً (XL)")
        val scales = floatArrayOf(0.8f, 1.0f, 1.3f, 1.6f)
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("حجم خط الترجمة")
            .setItems(labels) { _, i ->
                subtitleFontScale = scales[i]
                playerView.subtitleView?.setFractionalTextSize(0.0533f * subtitleFontScale)
                showHud("Subtitle Size: ${labels[i]}")
            }
            .show()
    }

    private fun showAudioTracksDialog() {
        val exo = player ?: return
        val groups = exo.currentTracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
        if (groups.isEmpty()) {
            Toast.makeText(this, "لا توجد مسارات صوت إضافية", Toast.LENGTH_SHORT).show()
            return
        }
        val labels = mutableListOf<String>()
        val picks = mutableListOf<Pair<Tracks.Group, Int>>()
        groups.forEachIndexed { gi, g ->
            for (ti in 0 until g.length) {
                val f = g.getTrackFormat(ti)
                val lang = f.language?.uppercase(Locale.US) ?: "Track ${gi + 1}"
                val ch = if (f.channelCount > 0) " • ${f.channelCount}ch" else ""
                val sel = if (g.isTrackSelected(ti)) " ✓" else ""
                labels.add("$lang$ch$sel")
                picks.add(g to ti)
            }
        }
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("مسارات الصوت — Audio")
            .setItems(labels.toTypedArray()) { _, idx ->
                val (grp, trk) = picks[idx]
                exo.trackSelectionParameters = exo.trackSelectionParameters
                    .buildUpon()
                    .setOverrideForType(androidx.media3.common.TrackSelectionOverride(grp.mediaTrackGroup, trk))
                    .build()
                showHud("Audio: ${labels[idx]}")
            }
            .show()
    }

    private fun showEmbeddedSubtitleTracksDialog() {
        val exo = player ?: return
        val groups = exo.currentTracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }
        if (groups.isEmpty()) {
            Toast.makeText(this, "لا توجد ترجمات مدمجة — جرب البحث في SubDL / SubSource", Toast.LENGTH_SHORT).show()
            return
        }
        val labels = mutableListOf<String>()
        val picks = mutableListOf<Pair<Tracks.Group, Int>>()
        groups.forEachIndexed { gi, g ->
            for (ti in 0 until g.length) {
                val f = g.getTrackFormat(ti)
                val name = f.label ?: f.language?.uppercase(Locale.US) ?: "Sub ${gi + 1}"
                val sel = if (g.isTrackSelected(ti)) " ✓" else ""
                labels.add("$name$sel")
                picks.add(g to ti)
            }
        }
        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("الترجمات المدمجة")
            .setItems(labels.toTypedArray()) { _, idx ->
                val (grp, trk) = picks[idx]
                exo.trackSelectionParameters = exo.trackSelectionParameters
                    .buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                    .setOverrideForType(androidx.media3.common.TrackSelectionOverride(grp.mediaTrackGroup, trk))
                    .build()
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
                    // Brightness
                    val lp = window.attributes
                    val cur = if (lp.screenBrightness < 0f) 0.5f else lp.screenBrightness
                    val next = (cur + delta * 1.4f).coerceIn(0.05f, 1.0f)
                    lp.screenBrightness = next
                    window.attributes = lp
                    showHud("☀ ${(next * 100).toInt()}%")
                } else {
                    // Volume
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
        val exo = player ?: return
        if (exo.isPlaying) exo.pause() else exo.play()
        scheduleHideControls()
    }

    private fun seekRelative(deltaMs: Long) {
        val exo = player ?: return
        if (isLive) return
        val next = (exo.currentPosition + deltaMs).coerceIn(0L, exo.duration.coerceAtLeast(0L))
        exo.seekTo(next)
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

    private val hideHudRunnable = Runnable { gestureHud.visibility = View.GONE }

    private fun updateProgressUi() {
        val exo = player ?: return
        if (isLive) {
            seekBar.isEnabled = false
            seekBar.progress = 1000
            timePosTv.text = "LIVE"
            timeDurTv.text = ""
            return
        }
        val dur = exo.duration
        val pos = exo.currentPosition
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
            } catch (_: Exception) {
            }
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
            val lp = LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(6) }
            layoutParams = lp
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

    override fun onStop() {
        super.onStop()
        if (!isInPictureInPictureMode) {
            player?.pause()
        }
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        player?.release()
        player = null
        bgExec.shutdownNow()
        if (isLive) {
            DownloadService.resumeAfterLiveTv(this)
        }
        super.onDestroy()
    }
}
