package com.ultrastalker.mobile

import android.content.Context
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.net.URLEncoder
import java.nio.charset.Charset
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.zip.ZipInputStream

data class SubtitleResult(
    val id: String,
    val provider: String,
    val title: String,
    val language: String,
    val releaseName: String,
    val downloadUrl: String,
    val extraToken: String = ""
)

class SubtitleEngine(private val context: Context) {

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private val prefs by lazy {
        context.getSharedPreferences("us_api_keys_native", Context.MODE_PRIVATE)
    }

    val subtitlesDir: File by lazy {
        File(context.filesDir, "subtitles").apply { mkdirs() }
    }

    fun saveApiKeys(subdlKey: String?, subsourceKey: String?) {
        val ed = prefs.edit()
        if (subdlKey != null) ed.putString("SUBDL_API_KEY", subdlKey.trim())
        if (subsourceKey != null) ed.putString("SUBSOURCE_API_KEY", subsourceKey.trim())
        ed.apply()
    }

    fun getSubdlKey(): String = prefs.getString("SUBDL_API_KEY", "")?.trim().orEmpty()
    fun getSubsourceKey(): String = prefs.getString("SUBSOURCE_API_KEY", "")?.trim().orEmpty()

    fun searchAll(
        query: String,
        languages: String = "AR,EN",
        season: Int = 0,
        episode: Int = 0,
        subdlKeyOverride: String = "",
        subsourceKeyOverride: String = ""
    ): Pair<List<SubtitleResult>, List<String>> {
        val cleanQuery = cleanMediaTitle(query)
        val results = mutableListOf<SubtitleResult>()
        val errors = mutableListOf<String>()

        val subdlKey = subdlKeyOverride.ifBlank { getSubdlKey() }
        val subsourceKey = subsourceKeyOverride.ifBlank { getSubsourceKey() }

        if (subdlKey.isNotBlank()) {
            try {
                results.addAll(searchSubdl(cleanQuery, languages, season, episode, subdlKey))
            } catch (e: Exception) {
                errors.add("SubDL: ${e.message ?: "error"}")
            }
        }

        if (subsourceKey.isNotBlank()) {
            try {
                results.addAll(searchSubsource(cleanQuery, languages, season, episode, subsourceKey))
            } catch (e: Exception) {
                errors.add("SubSource: ${e.message ?: "error"}")
            }
        }

        if (subdlKey.isBlank() && subsourceKey.isBlank()) {
            errors.add("لا توجد مفاتيح SubDL أو SubSource محفوظة — أضفها من الإعدادات أو استرجع api_keys.conf")
        }

        // Prioritize Arabic first, then English
        val sorted = results.sortedWith(compareBy<SubtitleResult> {
            when {
                it.language.equals("AR", true) || it.language.contains("arab", true) -> 0
                it.language.equals("EN", true) || it.language.contains("eng", true) -> 1
                else -> 2
            }
        }.thenBy { it.provider })

        return Pair(sorted, errors)
    }

    private fun searchSubdl(
        query: String,
        languages: String,
        season: Int,
        episode: Int,
        apiKey: String
    ): List<SubtitleResult> {
        val sb = StringBuilder("https://api.subdl.com/api/v1/subtitles?")
        sb.append("api_key=").append(enc(apiKey))
        sb.append("&film_name=").append(enc(query))
        sb.append("&subs_per_page=25")
        if (languages.isNotBlank() && !languages.equals("ALL", true)) {
            sb.append("&languages=").append(enc(languages.uppercase(Locale.US)))
        }
        if (season > 0) sb.append("&season_number=").append(season)
        if (episode > 0) sb.append("&episode_number=").append(episode)

        val req = Request.Builder()
            .url(sb.toString())
            .header("User-Agent", "UltraStalker-Android/1.0")
            .get()
            .build()

        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) throw RuntimeException("HTTP ${resp.code}")
            val body = resp.body?.string().orEmpty()
            val json = JSONObject(body)
            val arr = json.optJSONArray("subtitles") ?: return emptyList()
            val out = mutableListOf<SubtitleResult>()
            for (i in 0 until arr.length()) {
                val s = arr.optJSONObject(i) ?: continue
                val relUrl = s.optString("url", "")
                if (relUrl.isBlank()) continue
                val fullUrl = if (relUrl.startsWith("http")) relUrl else "https://dl.subdl.com$relUrl"
                val relName = s.optString("release_name", "").ifBlank { s.optString("name", query) }
                val lang = s.optString("lang", s.optString("language", "AR")).uppercase(Locale.US)
                out.add(
                    SubtitleResult(
                        id = "subdl_${i}_${relUrl.hashCode()}",
                        provider = "SubDL",
                        title = relName,
                        language = lang,
                        releaseName = relName,
                        downloadUrl = fullUrl
                    )
                )
            }
            return out
        }
    }

    private fun searchSubsource(
        query: String,
        languages: String,
        season: Int,
        episode: Int,
        apiKey: String
    ): List<SubtitleResult> {
        val wantLangs = if (languages.equals("ALL", true) || languages.isBlank()) {
            emptySet()
        } else {
            languages.split(",").map { it.trim().lowercase(Locale.US) }.toSet()
        }

        // Step 1: Search movie/series on SubSource API v1
        val searchUrl = "https://api.subsource.net/api/v1/movies/search?q=${enc(query)}"
        val req = Request.Builder()
            .url(searchUrl)
            .header("X-API-Key", apiKey)
            .header("Accept", "application/json")
            .header("User-Agent", "UltraStalker-Android/1.0")
            .get()
            .build()

        var movieId = ""
        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                // Fallback to POST /api/searchMovie if v1 endpoint differs
                movieId = searchSubsourceLegacyId(query, apiKey)
            } else {
                val body = resp.body?.string().orEmpty()
                val json = JSONObject(body)
                val data = json.optJSONArray("data") ?: json.optJSONArray("found") ?: JSONArray()
                if (data.length() > 0) {
                    val first = data.optJSONObject(0)
                    movieId = first?.optString("movieId", "")
                        ?.ifBlank { first.optString("id", "") }
                        ?.ifBlank { first.optString("linkName", "") }
                        .orEmpty()
                }
            }
        }
        if (movieId.isBlank()) return emptyList()

        // Step 2: Fetch subtitle list for matched movieId
        val subsUrl = StringBuilder("https://api.subsource.net/api/v1/subtitles?movieId=${enc(movieId)}")
        if (season > 0) subsUrl.append("&season=").append(season)
        val subReq = Request.Builder()
            .url(subsUrl.toString())
            .header("X-API-Key", apiKey)
            .header("Accept", "application/json")
            .header("User-Agent", "UltraStalker-Android/1.0")
            .get()
            .build()

        client.newCall(subReq).execute().use { resp ->
            if (!resp.isSuccessful) throw RuntimeException("HTTP ${resp.code}")
            val body = resp.body?.string().orEmpty()
            val json = JSONObject(body)
            val arr = json.optJSONArray("data") ?: json.optJSONArray("subs") ?: return emptyList()
            val out = mutableListOf<SubtitleResult>()
            for (i in 0 until arr.length()) {
                val s = arr.optJSONObject(i) ?: continue
                val langRaw = s.optString("language", s.optString("lang", "")).lowercase(Locale.US)
                val langCode = when {
                    langRaw.startsWith("ar") -> "AR"
                    langRaw.startsWith("en") -> "EN"
                    langRaw.startsWith("fr") -> "FR"
                    langRaw.startsWith("es") -> "ES"
                    else -> langRaw.uppercase(Locale.US).take(2).ifBlank { "AR" }
                }
                if (wantLangs.isNotEmpty() && !wantLangs.contains(langCode.lowercase(Locale.US)) && !wantLangs.contains(langRaw)) {
                    continue
                }
                val subId = s.optString("subtitleId", s.optString("subId", s.optString("id", "")))
                val dlUrl = s.optString("downloadUrl", "")
                    .ifBlank { if (subId.isNotBlank()) "https://api.subsource.net/api/v1/subtitles/$subId/download" else "" }
                if (dlUrl.isBlank()) continue
                val relName = s.optString("releaseInfo", s.optString("releaseName", s.optString("title", query)))
                if (episode > 0) {
                    val epTag = String.format(Locale.US, "e%02d", episode)
                    if (!relName.lowercase(Locale.US).contains(epTag) && relName.lowercase(Locale.US).contains("s0")) {
                        // Still allow if not conflicting, just lower priority; keep simple
                    }
                }
                out.add(
                    SubtitleResult(
                        id = "subsource_${i}_${subId.hashCode()}",
                        provider = "SubSource",
                        title = relName,
                        language = langCode,
                        releaseName = relName,
                        downloadUrl = dlUrl,
                        extraToken = apiKey
                    )
                )
            }
            return out.take(25)
        }
    }

    private fun searchSubsourceLegacyId(query: String, apiKey: String): String {
        return try {
            val payload = JSONObject().put("query", query).toString()
            val req = Request.Builder()
                .url("https://api.subsource.net/api/searchMovie")
                .header("X-API-Key", apiKey)
                .header("Content-Type", "application/json")
                .post(payload.toRequestBody("application/json".toMediaType()))
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return ""
                val json = JSONObject(resp.body?.string().orEmpty())
                val arr = json.optJSONArray("found") ?: return ""
                if (arr.length() == 0) return ""
                val first = arr.optJSONObject(0) ?: return ""
                first.optString("linkName", first.optString("id", ""))
            }
        } catch (_: Exception) {
            ""
        }
    }

    /**
     * Downloads a subtitle (.zip, .srt, .vtt, or .ass), extracts from ZIP if needed,
     * auto-fixes Arabic Windows-1256 encoding to clean UTF-8, and writes a local .srt file.
     */
    fun downloadSubtitleToSrt(
        downloadUrl: String,
        provider: String,
        baseName: String = "sub_${System.currentTimeMillis()}",
        apiKeyHeader: String = "",
        targetDir: File = subtitlesDir
    ): File {
        targetDir.mkdirs()
        val reqBuilder = Request.Builder()
            .url(downloadUrl)
            .header("User-Agent", "UltraStalker-Android/1.0")
            .get()
        if (provider.equals("SubSource", true)) {
            val key = apiKeyHeader.ifBlank { getSubsourceKey() }
            if (key.isNotBlank()) reqBuilder.header("X-API-Key", key)
        }

        val rawBytes = client.newCall(reqBuilder.build()).execute().use { resp ->
            if (!resp.isSuccessful) throw RuntimeException("Subtitle download failed: HTTP ${resp.code}")
            resp.body?.bytes() ?: throw RuntimeException("Empty subtitle response")
        }

        val extractedBytes = if (isZipBytes(rawBytes)) {
            extractBestSubtitleFromZip(rawBytes)
                ?: throw RuntimeException("ZIP archive contained no .srt/.vtt/.ass subtitle")
        } else {
            rawBytes
        }

        val cleanText = decodeArabicSafe(extractedBytes)
        val safeName = baseName.replace(Regex("[^a-zA-Z0-9._-]"), "_").take(64)
        val outFile = File(targetDir, "$safeName.srt")
        outFile.writeText(cleanText, Charsets.UTF_8)
        return outFile
    }

    /**
     * Produces a shifted copy of an .srt file (in milliseconds) for live +/- sync inside ExoPlayer.
     */
    fun createShiftedSrt(sourceSrt: File, offsetMs: Long): File {
        if (offsetMs == 0L) return sourceSrt
        val text = sourceSrt.readText(Charsets.UTF_8)
        val regex = Regex("(\\d{2}):(\\d{2}):(\\d{2})[,.](\\d{3})\\s*-->\\s*(\\d{2}):(\\d{2}):(\\d{2})[,.](\\d{3})")
        val shifted = regex.replace(text) { m ->
            val start = toMs(m.groupValues[1], m.groupValues[2], m.groupValues[3], m.groupValues[4]) + offsetMs
            val end = toMs(m.groupValues[5], m.groupValues[6], m.groupValues[7], m.groupValues[8]) + offsetMs
            "${fromMs(start.coerceAtLeast(0L))} --> ${fromMs(end.coerceAtLeast(start.coerceAtLeast(0L) + 100L))}"
        }
        val shiftedFile = File(subtitlesDir, "${sourceSrt.nameWithoutExtension}_shift_${offsetMs}.srt")
        shiftedFile.writeText(shifted, Charsets.UTF_8)
        return shiftedFile
    }

    fun srtToVtt(srtText: String): String {
        val normalized = srtText.replace("\r\n", "\n").replace("\r", "\n").trimStart('\uFEFF')
        if (normalized.startsWith("WEBVTT")) return normalized
        val vttBody = normalized.replace(Regex("(\\d{2}:\\d{2}:\\d{2}),(\\d{3})"), "$1.$2")
        return "WEBVTT\n\n$vttBody\n"
    }

    private fun isZipBytes(bytes: ByteArray): Boolean {
        return bytes.size >= 4 && bytes[0] == 0x50.toByte() && bytes[1] == 0x4B.toByte()
    }

    private fun extractBestSubtitleFromZip(zipBytes: ByteArray): ByteArray? {
        var best: ByteArray? = null
        var bestScore = -1
        ZipInputStream(ByteArrayInputStream(zipBytes)).use { zis ->
            var entry = zis.nextEntry
            while (entry != null) {
                if (!entry.isDirectory) {
                    val name = entry.name.lowercase(Locale.US)
                    val score = when {
                        name.endsWith(".srt") -> 3
                        name.endsWith(".vtt") -> 2
                        name.endsWith(".ass") || name.endsWith(".ssa") -> 1
                        else -> 0
                    }
                    if (score > bestScore) {
                        bestScore = score
                        best = zis.readBytes()
                    }
                }
                zis.closeEntry()
                entry = zis.nextEntry
            }
        }
        return best
    }

    /**
     * Detects UTF-8 vs Windows-1256 (Arabic ANSI) so Arabic subtitles never show garbled characters.
     */
    private fun decodeArabicSafe(bytes: ByteArray): String {
        if (bytes.size >= 3 && bytes[0] == 0xEF.toByte() && bytes[1] == 0xBB.toByte() && bytes[2] == 0xBF.toByte()) {
            return String(bytes, 3, bytes.size - 3, Charsets.UTF_8)
        }
        if (bytes.size >= 2 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xFE.toByte()) {
            return String(bytes, Charsets.UTF_16LE).trimStart('\uFEFF')
        }
        val utf8 = String(bytes, Charsets.UTF_8)
        // If replacement character appears, it's almost certainly Windows-1256 Arabic ANSI
        if (utf8.contains('\uFFFD')) {
            return try {
                String(bytes, Charset.forName("windows-1256"))
            } catch (_: Exception) {
                utf8
            }
        }
        return utf8
    }

    fun cleanMediaTitle(raw: String): String {
        var s = raw.trim()
        s = s.replace(Regex("^\\[[^\\]]+\\]\\s*"), "")
        s = s.replace(Regex("\\((19|20)\\d{2}\\)"), " ")
        s = s.replace(Regex("\\b(4K|UHD|FHD|HD|HEVC|H265|H264|1080p|720p|2160p|WEB-DL|BluRay|AR|EN|FR|MULTI|SUB)\\b", RegexOption.IGNORE_CASE), " ")
        s = s.replace(Regex("[._|]+"), " ")
        s = s.replace(Regex("\\s+"), " ").trim()
        return s.ifBlank { raw.trim() }
    }

    private fun toMs(h: String, m: String, s: String, ms: String): Long {
        return h.toLong() * 3600_000L + m.toLong() * 60_000L + s.toLong() * 1000L + ms.toLong()
    }

    private fun fromMs(total: Long): String {
        val h = total / 3600_000L
        val m = (total % 3600_000L) / 60_000L
        val s = (total % 60_000L) / 1000L
        val ms = total % 1000L
        return String.format(Locale.US, "%02d:%02d:%02d,%03d", h, m, s, ms)
    }

    private fun enc(v: String): String = URLEncoder.encode(v, "UTF-8")
}
