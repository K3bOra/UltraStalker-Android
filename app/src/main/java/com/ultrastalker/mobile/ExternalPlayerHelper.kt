package com.ultrastalker.mobile

import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import java.io.File

object ExternalPlayerHelper {

    const val PKG_VLC = "org.videolan.vlc"
    const val PKG_MX_FREE = "com.mxtech.videoplayer.ad"
    const val PKG_MX_PRO = "com.mxtech.videoplayer.pro"
    const val PKG_MPV = "is.xyz.mpv"
    const val PKG_NOVA = "org.courville.nova"

    private const val PREFS_NAME = "us_mobile_prefs"
    private const val KEY_DEFAULT_PLAYER = "default_player"
    private const val KEY_VLC_PROMPT_SEEN = "vlc_prompt_seen"

    fun isPackageInstalled(context: Context, packageName: String): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(
                    packageName,
                    PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(packageName, 0)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    fun isVlcInstalled(context: Context): Boolean = isPackageInstalled(context, PKG_VLC)

    fun getDefaultPlayer(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_DEFAULT_PLAYER, "builtin") ?: "builtin"
    }

    fun setDefaultPlayer(context: Context, mode: String) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putString(KEY_DEFAULT_PLAYER, mode).apply()
    }

    fun hasSeenVlcPrompt(context: Context): Boolean {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getBoolean(KEY_VLC_PROMPT_SEEN, false)
    }

    fun markVlcPromptSeen(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putBoolean(KEY_VLC_PROMPT_SEEN, true).apply()
    }

    fun openPlayStore(context: Context, packageName: String = PKG_VLC) {
        try {
            val marketIntent = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$packageName"))
            marketIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(marketIntent)
        } catch (_: Exception) {
            try {
                val webIntent = Intent(
                    Intent.ACTION_VIEW,
                    Uri.parse("https://play.google.com/store/apps/details?id=$packageName")
                )
                webIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(webIntent)
            } catch (_: Exception) {
            }
        }
    }

    /**
     * Launches VLC (or another external player) with the stream URL or local offline file,
     * plus optional title and local .srt subtitle URI.
     * Returns true if launched, false if the target app is not installed.
     */
    fun launchExternalPlayer(
        context: Context,
        streamUrl: String,
        title: String,
        packageName: String = PKG_VLC,
        subtitleFile: File? = null
    ): Boolean {
        if (packageName.isNotBlank() && !isPackageInstalled(context, packageName)) {
            return false
        }

        val uri: Uri = if (streamUrl.startsWith("file://") || streamUrl.startsWith("/")) {
            val f = File(streamUrl.removePrefix("file://"))
            FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", f)
        } else {
            Uri.parse(streamUrl)
        }

        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndTypeAndNormalize(uri, "video/*")
            if (packageName.isNotBlank()) {
                setPackage(packageName)
            }
            putExtra("title", title)
            putExtra("from_start", false)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)

            if (subtitleFile != null && subtitleFile.exists()) {
                try {
                    val subUri = FileProvider.getUriForFile(
                        context,
                        "${context.packageName}.fileprovider",
                        subtitleFile
                    )
                    putExtra("subtitles_location", subUri)
                    putExtra("subs", arrayOf(subUri))
                    context.grantUriPermission(
                        packageName.ifBlank { PKG_VLC },
                        subUri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                    )
                } catch (_: Exception) {
                }
            }
        }

        return try {
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            // Fallback to generic video chooser if specific package failed
            try {
                val generic = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndTypeAndNormalize(uri, "video/*")
                    putExtra("title", title)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                context.startActivity(Intent.createChooser(generic, title))
                true
            } catch (_: Exception) {
                false
            }
        }
    }

    /**
     * Shows a clean prompt recommending VLC from Google Play for exotic codecs (DTS/EAC3/4K TS),
     * letting the user install it with 1 tap or continue with the built-in Media3 player.
     */
    fun showInstallVlcDialog(
        context: Context,
        reasonAr: String = "لمشاهدة مثالية مع كل صيغ الصوت والفيديو (DTS / EAC3 / 4K)، يمكنك تحميل مشغل VLC الرسمي مجاناً من جوجل بلاي.",
        onContinueBuiltin: (() -> Unit)? = null
    ) {
        AlertDialog.Builder(context, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("مشغل VLC الاحتياطي")
            .setMessage(reasonAr)
            .setPositiveButton("تحميل VLC من Google Play") { _, _ ->
                markVlcPromptSeen(context)
                openPlayStore(context, PKG_VLC)
            }
            .setNegativeButton("متابعة بالمشغل المدمج") { _, _ ->
                markVlcPromptSeen(context)
                onContinueBuiltin?.invoke()
            }
            .setCancelable(true)
            .show()
    }
}
