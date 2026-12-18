package com.ultrastalker.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class DownloadService : Service() {

    companion object {
        private const val CHANNEL_ID = "ultrastalker_downloads"
        private const val NOTIF_ID = 4401

        const val ACTION_START = "com.ultrastalker.mobile.DL_START"
        const val ACTION_PAUSE = "com.ultrastalker.mobile.DL_PAUSE"
        const val ACTION_RESUME = "com.ultrastalker.mobile.DL_RESUME"
        const val ACTION_DELETE = "com.ultrastalker.mobile.DL_DELETE"
        const val ACTION_PAUSE_FOR_LIVE = "com.ultrastalker.mobile.DL_PAUSE_LIVE"
        const val ACTION_RESUME_AFTER_LIVE = "com.ultrastalker.mobile.DL_RESUME_LIVE"

        const val EXTRA_ID = "id"
        const val EXTRA_TITLE = "title"
        const val EXTRA_URL = "url"
        const val EXTRA_POSTER = "poster"
        const val EXTRA_MEDIA_TYPE = "media_type"

        @Volatile
        private var pausedByLiveTvId: String? = null

        fun enqueueDownload(
            context: Context,
            id: String,
            title: String,
            url: String,
            poster: String = "",
            mediaType: String = "vod"
        ) {
            DownloadStore.enqueue(context, id, title, url, poster, mediaType)
            val intent = Intent(context, DownloadService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_ID, id)
            }
            startCompat(context, intent)
        }

        fun pauseDownload(context: Context, id: String) {
            val intent = Intent(context, DownloadService::class.java).apply {
                action = ACTION_PAUSE
                putExtra(EXTRA_ID, id)
            }
            context.startService(intent)
        }

        fun resumeDownload(context: Context, id: String) {
            DownloadStore.update(context, id) {
                if (it.status == "PAUSED" || it.status == "FAILED") {
                    it.status = "QUEUED"
                    it.error = ""
                }
            }
            val intent = Intent(context, DownloadService::class.java).apply {
                action = ACTION_RESUME
                putExtra(EXTRA_ID, id)
            }
            startCompat(context, intent)
        }

        fun deleteDownload(context: Context, id: String) {
            val intent = Intent(context, DownloadService::class.java).apply {
                action = ACTION_DELETE
                putExtra(EXTRA_ID, id)
            }
            context.startService(intent)
        }

        fun pauseForLiveTv(context: Context) {
            val active = DownloadStore.list(context).firstOrNull { it.status == "DOWNLOADING" }
            if (active != null) {
                pausedByLiveTvId = active.id
                pauseDownload(context, active.id)
            }
        }

        fun resumeAfterLiveTv(context: Context) {
            val id = pausedByLiveTvId ?: return
            pausedByLiveTvId = null
            resumeDownload(context, id)
        }

        private fun startCompat(context: Context, intent: Intent) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }
    }

    private val executor = Executors.newSingleThreadExecutor()
    private val cancelFlag = AtomicBoolean(false)
    @Volatile
    private var currentId: String? = null
    @Volatile
    private var isRunning = false

    private val client = OkHttpClient.Builder()
        .connectTimeout(25, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    override fun onCreate() {
        super.onCreate()
        createChannel()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: return START_NOT_STICKY
        val id = intent.getStringExtra(EXTRA_ID).orEmpty()

        when (action) {
            ACTION_START, ACTION_RESUME -> {
                startForeground(NOTIF_ID, buildNotification("جاري التحضير للتحميل…", 0, true))
                pumpQueue()
            }
            ACTION_PAUSE -> {
                if (id.isNotBlank()) {
                    DownloadStore.update(this, id) {
                        if (it.status == "DOWNLOADING" || it.status == "QUEUED") {
                            it.status = "PAUSED"
                            it.speedBps = 0L
                        }
                    }
                    if (currentId == id) {
                        cancelFlag.set(true)
                    }
                }
            }
            ACTION_DELETE -> {
                if (id.isNotBlank()) {
                    if (currentId == id) cancelFlag.set(true)
                    DownloadStore.delete(this, id)
                }
            }
        }
        return START_STICKY
    }

    private fun pumpQueue() {
        if (isRunning) return
        isRunning = true
        executor.execute {
            try {
                while (true) {
                    val next = DownloadStore.nextQueued(this) ?: break
                    downloadSingle(next)
                }
            } finally {
                isRunning = false
                currentId = null
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
    }

    private fun downloadSingle(rec: DownloadRecord) {
        currentId = rec.id
        cancelFlag.set(false)

        val targetFile = File(rec.filePath)
        targetFile.parentFile?.mkdirs()
        var existingBytes = if (targetFile.exists()) targetFile.length() else 0L

        DownloadStore.update(this, rec.id) {
            it.status = "DOWNLOADING"
            it.downloadedBytes = existingBytes
            it.error = ""
        }
        updateNotification(rec.title, rec.progressPercent(), false)

        try {
            val reqBuilder = Request.Builder()
                .url(rec.url)
                .header("User-Agent", "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 MAG254")
                .get()

            if (existingBytes > 0L) {
                reqBuilder.header("Range", "bytes=$existingBytes-")
            }

            client.newCall(reqBuilder.build()).execute().use { resp ->
                if (!resp.isSuccessful && resp.code != 206) {
                    throw RuntimeException("HTTP ${resp.code}")
                }

                val isResume = resp.code == 206
                if (!isResume && existingBytes > 0L) {
                    existingBytes = 0L
                }

                val body = resp.body ?: throw RuntimeException("Empty stream body")
                val contentLen = body.contentLength()
                val total = if (contentLen > 0L) existingBytes + contentLen else rec.totalBytes

                DownloadStore.update(this, rec.id) {
                    it.totalBytes = total
                    it.downloadedBytes = existingBytes
                }

                RandomAccessFile(targetFile, "rw").use { raf ->
                    if (isResume) {
                        raf.seek(existingBytes)
                    } else {
                        raf.setLength(0L)
                    }

                    val buffer = ByteArray(64 * 1024)
                    val input = body.byteStream()
                    var downloaded = existingBytes
                    var lastTick = System.currentTimeMillis()
                    var bytesSinceTick = 0L

                    while (!cancelFlag.get()) {
                        val read = input.read(buffer)
                        if (read == -1) break
                        raf.write(buffer, 0, read)
                        downloaded += read
                        bytesSinceTick += read

                        val now = System.currentTimeMillis()
                        if (now - lastTick >= 800L) {
                            val speed = (bytesSinceTick * 1000L) / (now - lastTick).coerceAtLeast(1L)
                            lastTick = now
                            bytesSinceTick = 0L
                            DownloadStore.update(this, rec.id) {
                                it.downloadedBytes = downloaded
                                it.speedBps = speed
                                if (total > 0L) it.totalBytes = total
                            }
                            val pct = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 100) else 0
                            updateNotification("${rec.title} • ${formatSpeed(speed)}", pct, total <= 0L)
                        }
                    }

                    if (cancelFlag.get()) {
                        DownloadStore.update(this, rec.id) {
                            if (it.status == "DOWNLOADING") it.status = "PAUSED"
                            it.downloadedBytes = downloaded
                            it.speedBps = 0L
                        }
                    } else {
                        DownloadStore.update(this, rec.id) {
                            it.status = "COMPLETED"
                            it.downloadedBytes = downloaded
                            it.totalBytes = downloaded
                            it.speedBps = 0L
                        }
                    }
                }
            }
        } catch (e: Exception) {
            if (!cancelFlag.get()) {
                DownloadStore.update(this, rec.id) {
                    it.status = "FAILED"
                    it.speedBps = 0L
                    it.error = e.message ?: "Download failed"
                }
            }
        }
    }

    private fun formatSpeed(bps: Long): String {
        return when {
            bps >= 1024 * 1024 -> String.format("%.1f MB/s", bps / (1024.0 * 1024.0))
            bps >= 1024 -> String.format("%d KB/s", bps / 1024)
            else -> "$bps B/s"
        }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "UltraStalker Downloads",
                NotificationManager.IMPORTANCE_LOW
            )
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(text: String, progress: Int, indeterminate: Boolean): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("UltraStalker Downloads")
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, progress, indeterminate)
            .setContentIntent(pi)
            .build()
    }

    private fun updateNotification(text: String, progress: Int, indeterminate: Boolean) {
        val nm = getSystemService(NotificationManager::class.java)
        nm?.notify(NOTIF_ID, buildNotification(text, progress, indeterminate))
    }

    override fun onDestroy() {
        cancelFlag.set(true)
        executor.shutdownNow()
        super.onDestroy()
    }
}
