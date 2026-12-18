package com.ultrastalker.mobile

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class DownloadRecord(
    val id: String,
    val title: String,
    val url: String,
    val poster: String,
    val mediaType: String, // "vod" or "episode"
    val filePath: String,
    var subtitlePath: String = "",
    var status: String = "QUEUED", // QUEUED, DOWNLOADING, PAUSED, COMPLETED, FAILED
    var downloadedBytes: Long = 0L,
    var totalBytes: Long = 0L,
    var speedBps: Long = 0L,
    var error: String = "",
    val createdAt: Long = System.currentTimeMillis()
) {
    fun progressPercent(): Int {
        if (status == "COMPLETED") return 100
        if (totalBytes <= 0L) return 0
        return ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100)
    }

    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("title", title)
        put("url", url)
        put("poster", poster)
        put("mediaType", mediaType)
        put("filePath", filePath)
        put("subtitlePath", subtitlePath)
        put("status", status)
        put("downloadedBytes", downloadedBytes)
        put("totalBytes", totalBytes)
        put("speedBps", speedBps)
        put("progress", progressPercent())
        put("error", error)
        put("createdAt", createdAt)
    }

    companion object {
        fun fromJson(o: JSONObject): DownloadRecord = DownloadRecord(
            id = o.optString("id"),
            title = o.optString("title"),
            url = o.optString("url"),
            poster = o.optString("poster"),
            mediaType = o.optString("mediaType", "vod"),
            filePath = o.optString("filePath"),
            subtitlePath = o.optString("subtitlePath", ""),
            status = o.optString("status", "PAUSED"),
            downloadedBytes = o.optLong("downloadedBytes", 0L),
            totalBytes = o.optLong("totalBytes", 0L),
            speedBps = 0L,
            error = o.optString("error", ""),
            createdAt = o.optLong("createdAt", System.currentTimeMillis())
        )
    }
}

object DownloadStore {
    private val lock = Any()
    private val records = LinkedHashMap<String, DownloadRecord>()
    @Volatile
    private var loaded = false

    fun downloadsDir(context: Context): File {
        val base = context.getExternalFilesDir(null) ?: context.filesDir
        return File(base, "downloads").apply { mkdirs() }
    }

    private fun metaFile(context: Context): File = File(downloadsDir(context), "downloads_meta.json")

    fun ensureLoaded(context: Context) {
        if (loaded) return
        synchronized(lock) {
            if (loaded) return
            try {
                val f = metaFile(context)
                if (f.exists()) {
                    val arr = JSONArray(f.readText(Charsets.UTF_8))
                    for (i in 0 until arr.length()) {
                        val rec = DownloadRecord.fromJson(arr.getJSONObject(i))
                        if (rec.status == "DOWNLOADING") {
                            rec.status = "PAUSED"
                        }
                        if (rec.id.isNotBlank()) {
                            records[rec.id] = rec
                        }
                    }
                }
            } catch (_: Exception) {
            }
            loaded = true
        }
    }

    private fun persistLocked(context: Context) {
        try {
            val arr = JSONArray()
            records.values.forEach { arr.put(it.toJson()) }
            metaFile(context).writeText(arr.toString(), Charsets.UTF_8)
        } catch (_: Exception) {
        }
    }

    fun list(context: Context): List<DownloadRecord> {
        ensureLoaded(context)
        synchronized(lock) {
            return records.values.sortedByDescending { it.createdAt }
        }
    }

    fun toJsonArray(context: Context): JSONArray {
        val arr = JSONArray()
        list(context).forEach { arr.put(it.toJson()) }
        return arr
    }

    fun get(context: Context, id: String): DownloadRecord? {
        ensureLoaded(context)
        synchronized(lock) { return records[id] }
    }

    fun enqueue(
        context: Context,
        id: String,
        title: String,
        url: String,
        poster: String,
        mediaType: String
    ): DownloadRecord {
        ensureLoaded(context)
        synchronized(lock) {
            val existing = records[id]
            if (existing != null && existing.status == "COMPLETED" && File(existing.filePath).exists()) {
                return existing
            }
            val safeName = title.replace(Regex("[^a-zA-Z0-9._-]"), "_").take(50).ifBlank { "media" }
            val ext = when {
                url.contains(".mkv", true) -> "mkv"
                url.contains(".ts", true) -> "ts"
                else -> "mp4"
            }
            val file = File(downloadsDir(context), "${safeName}_${id.hashCode().toUInt()}.$ext")
            val rec = existing ?: DownloadRecord(
                id = id,
                title = title,
                url = url,
                poster = poster,
                mediaType = mediaType,
                filePath = file.absolutePath,
                status = "QUEUED"
            )
            rec.status = "QUEUED"
            rec.error = ""
            records[id] = rec
            persistLocked(context)
            return rec
        }
    }

    fun update(context: Context, id: String, mutator: (DownloadRecord) -> Unit) {
        ensureLoaded(context)
        synchronized(lock) {
            val rec = records[id] ?: return
            mutator(rec)
            persistLocked(context)
        }
    }

    fun attachSubtitle(context: Context, id: String, subtitlePath: String) {
        update(context, id) { it.subtitlePath = subtitlePath }
    }

    fun delete(context: Context, id: String) {
        ensureLoaded(context)
        synchronized(lock) {
            val rec = records.remove(id)
            if (rec != null) {
                try { File(rec.filePath).delete() } catch (_: Exception) {}
                if (rec.subtitlePath.isNotBlank()) {
                    try { File(rec.subtitlePath).delete() } catch (_: Exception) {}
                }
            }
            persistLocked(context)
        }
    }

    fun nextQueued(context: Context): DownloadRecord? {
        ensureLoaded(context)
        synchronized(lock) {
            return records.values
                .filter { it.status == "QUEUED" }
                .minByOrNull { it.createdAt }
        }
    }
}
