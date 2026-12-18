package com.ultrastalker.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

object AppUpdater {

    const val GITHUB_REPO = "K3bOra/UltraStalker-Android"
    private const val LATEST_RELEASE_API = "https://api.github.com/repos/$GITHUB_REPO/releases/latest"

    private val executor = Executors.newSingleThreadExecutor()
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    fun getCurrentVersion(activity: Activity): String {
        return try {
            val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                activity.packageManager.getPackageInfo(
                    activity.packageName,
                    android.content.pm.PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                activity.packageManager.getPackageInfo(activity.packageName, 0)
            }
            pi.versionName ?: "1.0.0"
        } catch (_: Exception) {
            "1.0.0"
        }
    }

    fun checkForUpdates(activity: Activity, manual: Boolean) {
        if (manual) {
            activity.runOnUiThread {
                Toast.makeText(activity, "جاري فحص التحديثات من GitHub…", Toast.LENGTH_SHORT).show()
            }
        }
        executor.execute {
            try {
                val req = Request.Builder()
                    .url(LATEST_RELEASE_API)
                    .header("Accept", "application/vnd.github+json")
                    .header("User-Agent", "UltraStalker-Android/${getCurrentVersion(activity)}")
                    .get()
                    .build()

                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        if (manual) {
                            val msg = if (resp.code == 404) {
                                "لا توجد إصدارات منشورة على GitHub Releases بعد."
                            } else {
                                "تعذر الاتصال بـ GitHub (HTTP ${resp.code})"
                            }
                            activity.runOnUiThread {
                                Toast.makeText(activity, msg, Toast.LENGTH_LONG).show()
                            }
                        }
                        return@execute
                    }

                    val json = JSONObject(resp.body?.string().orEmpty())
                    val tag = json.optString("tag_name", "").trim()
                    val notes = json.optString("body", "").trim()
                    val assets = json.optJSONArray("assets")
                    var apkUrl = ""
                    var apkName = "UltraStalker-update.apk"
                    if (assets != null) {
                        for (i in 0 until assets.length()) {
                            val a = assets.optJSONObject(i) ?: continue
                            val name = a.optString("name", "")
                            if (name.endsWith(".apk", ignoreCase = true)) {
                                apkUrl = a.optString("browser_download_url", "")
                                apkName = name
                                break
                            }
                        }
                    }

                    val currentVer = getCurrentVersion(activity)
                    if (tag.isNotBlank() && apkUrl.isNotBlank() && isNewerVersion(tag, currentVer)) {
                        activity.runOnUiThread {
                            showUpdateDialog(activity, tag, currentVer, notes, apkUrl, apkName)
                        }
                    } else if (manual) {
                        activity.runOnUiThread {
                            Toast.makeText(
                                activity,
                                "أنت على أحدث إصدار بالفعل (v$currentVer) ✓",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                }
            } catch (e: Exception) {
                if (manual) {
                    activity.runOnUiThread {
                        Toast.makeText(activity, "تعذر فحص التحديثات: ${e.message}", Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }
    }

    private fun showUpdateDialog(
        activity: Activity,
        newTag: String,
        currentVer: String,
        notes: String,
        apkUrl: String,
        apkName: String
    ) {
        if (activity.isFinishing || activity.isDestroyed) return
        val cleanNotes = notes.ifBlank { "تحسينات في الأداء وإصلاحات جديدة." }
        val message = "الإصدار الحالي: v$currentVer\nالإصدار الجديد: $newTag\n\n$cleanNotes"

        AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("تحديث جديد متاح لـ UltraStalker")
            .setMessage(message)
            .setPositiveButton("تحديث الآن") { _, _ ->
                downloadAndInstallApk(activity, apkUrl, apkName, newTag)
            }
            .setNegativeButton("لاحقاً", null)
            .setCancelable(true)
            .show()
    }

    private fun downloadAndInstallApk(
        activity: Activity,
        apkUrl: String,
        apkName: String,
        newTag: String
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
            AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("تفعيل التثبيت المباشر")
                .setMessage("للسماح للتطبيق بتثبيت التحديثات تلقائياً، فعّل خيار (السماح من هذا المصدر) ثم اضغط تحديث الآن مرة أخرى.")
                .setPositiveButton("فتح الإعدادات") { _, _ ->
                    try {
                        val intent = Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:${activity.packageName}")
                        )
                        activity.startActivity(intent)
                    } catch (_: Exception) {
                    }
                }
                .setNegativeButton("إلغاء", null)
                .show()
            return
        }

        val dp = activity.resources.displayMetrics.density
        val box = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((20 * dp).toInt(), (16 * dp).toInt(), (20 * dp).toInt(), (12 * dp).toInt())
        }
        val statusTv = TextView(activity).apply {
            text = "جاري تحميل التحديث $newTag… 0%"
            setTextColor(Color.WHITE)
        }
        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            isIndeterminate = false
        }
        box.addView(statusTv)
        box.addView(bar)

        val progressDialog = AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("تحميل التحديث")
            .setView(box)
            .setCancelable(false)
            .create()
        progressDialog.show()

        executor.execute {
            try {
                val updatesDir = File(activity.cacheDir, "updates").apply { mkdirs() }
                val outFile = File(updatesDir, apkName.replace(Regex("[^a-zA-Z0-9._-]"), "_"))
                if (outFile.exists()) outFile.delete()

                val req = Request.Builder()
                    .url(apkUrl)
                    .header("User-Agent", "UltraStalker-Android")
                    .get()
                    .build()

                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) throw RuntimeException("HTTP ${resp.code}")
                    val body = resp.body ?: throw RuntimeException("Empty update APK")
                    val total = body.contentLength()
                    var downloaded = 0L
                    val buf = ByteArray(32 * 1024)
                    val input = body.byteStream()
                    FileOutputStream(outFile).use { fos ->
                        while (true) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            fos.write(buf, 0, n)
                            downloaded += n
                            val pct = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 100) else 0
                            activity.runOnUiThread {
                                bar.progress = pct
                                statusTv.text = if (total > 0L) {
                                    "جاري تحميل التحديث $newTag… $pct%"
                                } else {
                                    "جاري التحميل… ${downloaded / (1024 * 1024)} MB"
                                }
                            }
                        }
                    }
                }

                activity.runOnUiThread {
                    progressDialog.dismiss()
                    installApkFile(activity, outFile)
                }
            } catch (e: Exception) {
                activity.runOnUiThread {
                    progressDialog.dismiss()
                    Toast.makeText(activity, "فشل تحميل التحديث: ${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun installApkFile(activity: Activity, apkFile: File) {
        try {
            val uri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                apkFile
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(intent)
        } catch (e: Exception) {
            Toast.makeText(activity, "تعذر فتح المثبت: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    fun isNewerVersion(remoteTag: String, currentVer: String): Boolean {
        val r = parseSemver(remoteTag)
        val c = parseSemver(currentVer)
        for (i in 0 until maxOf(r.size, c.size)) {
            val rv = r.getOrElse(i) { 0 }
            val cv = c.getOrElse(i) { 0 }
            if (rv != cv) return rv > cv
        }
        return false
    }

    private fun parseSemver(raw: String): List<Int> {
        val cleaned = raw.trim().removePrefix("v").removePrefix("V").substringBefore('-')
        return cleaned.split('.').map { it.filter { ch -> ch.isDigit() }.toIntOrNull() ?: 0 }
    }
}
