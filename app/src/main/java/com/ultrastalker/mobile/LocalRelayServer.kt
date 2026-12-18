package com.ultrastalker.mobile

import android.annotation.SuppressLint
import android.content.Context
import android.util.Base64
import okhttp3.Dispatcher
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

class LocalRelayServer(
    private val context: Context,
    private val subtitleEngine: SubtitleEngine
) {
    companion object {
        @Volatile
        var lastStreamError: String = ""

        const val DEFAULT_TMDB_API_KEY = "2208020ff9a4a8cf342d479c71495b10"
        const val DEFAULT_TMDB_READ_TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiIyMjA4MDIwZmY5YTRhOGNmMzQyZDQ3OWM3MTQ5NWIxMCIsIm5iZiI6MTc5NzU5MTQzNS4xNiwic3ViIjoiNmIyNTExOGI3NDU4MDlhMTM1NDA1MDIxIiwic2NvcGVzIjpbImFwaV9yZWFkIl0sInZlcnNpb24iOjF9._hOkzUzncb7sE0jGpA1YOg24qOTE3QqqP89RgXeV8Zg"
    }

    private val tmdbCache = ConcurrentHashMap<String, ByteArray>()

    private var serverSocket: ServerSocket? = null
    private val acceptExec = Executors.newSingleThreadExecutor()
    private val apiPool = Executors.newFixedThreadPool(16)
    private val streamPool = Executors.newCachedThreadPool()

    @Volatile
    private var running = false

    val port: Int
        get() = serverSocket?.localPort ?: 0

    val baseUrl: String
        get() = "http://127.0.0.1:$port"

    private val tickets = ConcurrentHashMap<String, JSONObject>()

    private fun buildPermissiveOkHttp(isStream: Boolean): OkHttpClient {
        val builder = OkHttpClient.Builder()
            .followRedirects(true)
            .followSslRedirects(true)

        if (isStream) {
            builder
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(0, TimeUnit.SECONDS)
                .writeTimeout(0, TimeUnit.SECONDS)
        } else {
            builder
                .dispatcher(Dispatcher().apply { maxRequests = 24; maxRequestsPerHost = 8 })
                .connectTimeout(8, TimeUnit.SECONDS)
                .readTimeout(15, TimeUnit.SECONDS)
                .writeTimeout(10, TimeUnit.SECONDS)
        }

        try {
            val trustAll = @SuppressLint("CustomX509TrustManager") object : X509TrustManager {
                @SuppressLint("TrustAllX509TrustManager")
                override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
                @SuppressLint("TrustAllX509TrustManager")
                override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
                override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            }
            val sslContext = SSLContext.getInstance("TLS")
            sslContext.init(null, arrayOf<TrustManager>(trustAll), SecureRandom())
            builder.sslSocketFactory(sslContext.socketFactory, trustAll)
            builder.hostnameVerifier { _, _ -> true }
        } catch (_: Exception) {}

        return builder.build()
    }

    // Short-timeout client for API/metadata/picons
    private val okHttp: OkHttpClient = buildPermissiveOkHttp(isStream = false)

    // Dedicated streaming client with NO read timeout for Live TV & long VOD playback
    private val streamOkHttp: OkHttpClient = buildPermissiveOkHttp(isStream = true)

    fun start(): Int {
        if (running && serverSocket != null) return port
        val ss = try {
            ServerSocket().apply {
                reuseAddress = true
                bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 18745), 64)
            }
        } catch (_: Exception) {
            ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"))
        }
        serverSocket = ss
        running = true
        acceptExec.execute {
            while (running && !ss.isClosed) {
                try {
                    val client = ss.accept()
                    client.soTimeout = 60_000
                    // Route via streamPool so heavy WebView picons never starve playback connections
                    streamPool.execute { try { handleClient(client) } catch (_: Exception) {} }
                } catch (_: Exception) {
                    if (!running) break
                }
            }
        }
        return ss.localPort
    }

    fun stop() {
        running = false
        try { serverSocket?.close() } catch (_: Exception) {}
        acceptExec.shutdownNow()
        apiPool.shutdownNow()
        streamPool.shutdownNow()
    }

    private fun handleClient(socket: Socket) {
        socket.use { s ->
            val input = BufferedInputStream(s.getInputStream(), 16 * 1024)
            val output = s.getOutputStream()

            val requestLine = readLine(input) ?: return
            val parts = requestLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase()
            val rawTarget = parts[1]

            val reqHeaders = HashMap<String, String>()
            while (true) {
                val line = readLine(input) ?: break
                if (line.isEmpty()) break
                val idx = line.indexOf(':')
                if (idx > 0) {
                    val k = line.substring(0, idx).trim().lowercase()
                    val v = line.substring(idx + 1).trim()
                    reqHeaders[k] = v
                }
            }

            if (method == "OPTIONS") {
                sendSimple(output, 204, "No Content", "text/plain", ByteArray(0))
                return
            }

            val contentLength = reqHeaders["content-length"]?.toIntOrNull() ?: 0
            val bodyBytes = if (contentLength > 0 && contentLength < 8 * 1024 * 1024) {
                readExact(input, contentLength)
            } else {
                ByteArray(0)
            }

            val qIdx = rawTarget.indexOf('?')
            val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
            val queryStr = if (qIdx >= 0) rawTarget.substring(qIdx + 1) else ""
            val query = parseQuery(queryStr)

            try {
                when {
                    path == "/p" -> handleProxy(output, method, query, reqHeaders, s)
                    path == "/ticket" && method == "POST" -> handleMintTicket(output, bodyBytes)
                    path.startsWith("/s/") -> handleStreamTicket(output, method, path, reqHeaders, s)
                    path.startsWith("/tmdb/") -> handleTmdbProxy(output, path, queryStr)
                    path == "/__api/subtitles/search" -> handleSubSearch(output, query)
                    path == "/__api/subtitles/download" && method == "POST" -> handleSubDownload(output, bodyBytes)
                    path == "/__api/subtitles/vtt" -> handleSubVtt(output, query)
                    path == "/__api/downloads/list" -> handleDownloadsList(output)
                    path == "/__api/downloads/start" && method == "POST" -> handleDownloadsStart(output, bodyBytes)
                    path == "/__api/downloads/pause" && method == "POST" -> handleDownloadsAction(output, bodyBytes, "pause")
                    path == "/__api/downloads/resume" && method == "POST" -> handleDownloadsAction(output, bodyBytes, "resume")
                    path == "/__api/downloads/delete" && method == "POST" -> handleDownloadsAction(output, bodyBytes, "delete")
                    else -> handleStaticAsset(output, path)
                }
            } catch (e: Exception) {
                if (path.startsWith("/s/")) {
                    lastStreamError = e.message ?: e.javaClass.simpleName
                }
                try {
                    val errJson = JSONObject().put("ok", false).put("error", e.message ?: "server_error").toString()
                    sendSimple(output, 502, "Bad Gateway", "application/json; charset=utf-8", errJson.toByteArray(Charsets.UTF_8))
                } catch (_: Exception) {}
            }
        }
    }

    private fun handleProxy(output: OutputStream, method: String, query: Map<String, String>, reqHeaders: Map<String, String>, socket: Socket) {
        val targetUrl = query["u"].orEmpty()
        if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
            val err = JSONObject().put("error", "invalid_url").toString()
            sendSimple(output, 400, "Bad Request", "application/json", err.toByteArray())
            return
        }

        val customHeaders = decodeBase64Headers(query["h"])
        val isMedia = targetUrl.contains(".ts", true) || targetUrl.contains(".m3u8", true) ||
            targetUrl.contains(".mp4", true) || targetUrl.contains(".mkv", true) || reqHeaders["range"] != null
        if (isMedia) socket.soTimeout = 0
        streamRemoteUrl(output, method, targetUrl, customHeaders, reqHeaders["range"], isStream = isMedia)
    }

    private fun handleMintTicket(output: OutputStream, bodyBytes: ByteArray) {
        val data = JSONObject(String(bodyBytes, Charsets.UTF_8))
        val id = UUID.randomUUID().toString().replace("-", "").take(16)
        tickets[id] = data
        val ext = data.optString("ext", "ts").replace(Regex("[^a-zA-Z0-9]"), "").ifBlank { "ts" }
        val resp = JSONObject().put("url", "$baseUrl/s/$id.$ext")
        sendSimple(output, 200, "OK", "application/json; charset=utf-8", resp.toString().toByteArray(Charsets.UTF_8))
    }

    private fun handleStreamTicket(output: OutputStream, method: String, path: String, reqHeaders: Map<String, String>, socket: Socket) {
        socket.soTimeout = 0
        val filePart = path.removePrefix("/s/")
        val id = filePart.substringBefore('.')
        val ext = filePart.substringAfter('.', "ts").lowercase()
        val ticket = tickets[id]
        if (ticket == null) {
            lastStreamError = "انتهت صلاحية تذكرة البث (404)"
            sendSimple(output, 404, "Not Found", "text/plain", "Ticket expired".toByteArray())
            return
        }

        // Do NOT burn one-time Stalker play_token on LibVLC HEAD probes!
        if (method == "HEAD") {
            val ct = when (ext) {
                "m3u8" -> "application/vnd.apple.mpegurl"
                "mp4", "m4v" -> "video/mp4"
                "mkv" -> "video/x-matroska"
                else -> "video/mp2t"
            }
            val hdr = "HTTP/1.1 200 OK\r\nContent-Type: $ct\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n"
            output.write(hdr.toByteArray(Charsets.ISO_8859_1))
            output.flush()
            return
        }

        val mode = ticket.optString("mode", "direct")
        if (mode == "direct") {
            val url = ticket.optString("u")
            val hdrs = jsonToMap(ticket.optJSONObject("h"))
            streamRemoteUrl(output, method, url, hdrs, reqHeaders["range"], isStream = true)
            return
        }

        // Stalker dynamic create_link resolution with per-ticket caching
        // (MP4/MKV players send 3-5 rapid Range requests; caching avoids 60s+ portal rate-limit stalls!)
        val endpoint = ticket.optString("endpoint")
        val streamHeaders = jsonToMap(ticket.optJSONObject("streamHeaders"))
        val createParams = jsonToMap(ticket.optJSONObject("create")).toMutableMap()
        val isLiveTicket = createParams["type"].equals("itv", ignoreCase = true)
        val cacheTtlMs = if (isLiveTicket) 12_000L else 600_000L

        fun resolveFresh(forceRefresh: Boolean): String {
            synchronized(ticket) {
                val now = System.currentTimeMillis()
                val cachedUrl = ticket.optString("_resolvedUrl").trim()
                val cachedAt = ticket.optLong("_resolvedAt", 0L)
                if (!forceRefresh && cachedUrl.isNotBlank() && (now - cachedAt) < cacheTtlMs) {
                    return cachedUrl
                }
                val hdrs = jsonToMap(ticket.optJSONObject("headers")).toMutableMap()
                val savedToken = ticket.optString("token").trim()
                if (savedToken.isNotBlank() && !hdrs.keys.any { it.equals("Authorization", true) }) {
                    hdrs["Authorization"] = "Bearer $savedToken"
                }
                val altSeries = ticket.optString("altSeries").trim()
                var url = resolveStalkerLinkWithAlts(endpoint, createParams, altSeries, hdrs)
                if (url.isBlank()) {
                    val newToken = refreshStalkerToken(endpoint, ticket, hdrs)
                    if (newToken.isNotBlank()) {
                        ticket.put("token", newToken)
                        hdrs["Authorization"] = "Bearer $newToken"
                        url = resolveStalkerLinkWithAlts(endpoint, createParams, altSeries, hdrs)
                    }
                }
                if (url.isBlank()) {
                    url = ticket.optString("fallback").trim()
                }
                if (url.isNotBlank()) {
                    ticket.put("_resolvedUrl", url)
                    ticket.put("_resolvedAt", System.currentTimeMillis())
                }
                return url
            }
        }

        val usedCache = synchronized(ticket) {
            val c = ticket.optString("_resolvedUrl").trim()
            val t = ticket.optLong("_resolvedAt", 0L)
            c.isNotBlank() && (System.currentTimeMillis() - t) < cacheTtlMs
        }
        val resolvedUrl = resolveFresh(forceRefresh = false)

        if (resolvedUrl.isBlank()) {
            lastStreamError = "السيرفر لم يرجع رابط بث صالح (create_link فارغ)"
            sendSimple(output, 502, "Bad Gateway", "text/plain", "Could not resolve Stalker stream".toByteArray())
            return
        }

        val ok = streamRemoteUrl(output, method, resolvedUrl, streamHeaders, reqHeaders["range"], isStream = true, allowRetryOnAuth = usedCache)
        if (!ok && usedCache) {
            // Cached link expired upstream — resolve fresh once and retry
            val freshUrl = resolveFresh(forceRefresh = true)
            if (freshUrl.isNotBlank()) {
                streamRemoteUrl(output, method, freshUrl, streamHeaders, reqHeaders["range"], isStream = true, allowRetryOnAuth = false)
            } else {
                sendSimple(output, 502, "Bad Gateway", "text/plain", "Could not refresh Stalker stream".toByteArray())
            }
        }
    }

    private fun resolveStalkerLinkWithAlts(
        endpoint: String,
        createParams: Map<String, String>,
        altSeries: String,
        headers: Map<String, String>
    ): String {
        val first = callStalkerCreateLink(endpoint, createParams, headers)
        if (first.isNotBlank()) return first
        if (altSeries.isNotBlank()) {
            val alt = createParams.toMutableMap()
            alt["series"] = altSeries
            val second = callStalkerCreateLink(endpoint, alt, headers)
            if (second.isNotBlank()) return second
        }
        return ""
    }

    private fun callStalkerCreateLink(endpoint: String, params: Map<String, String>, headers: Map<String, String>): String {
        return try {
            val url = appendQuery(endpoint, params)
            val rb = Request.Builder().url(url).get()
            headers.forEach { (k, v) -> if (k.isNotBlank() && v.isNotBlank()) rb.header(k, v) }
            okHttp.newCall(rb.build()).execute().use { resp ->
                if (!resp.isSuccessful) {
                    lastStreamError = "create_link HTTP ${resp.code}"
                    return ""
                }
                val rawText = resp.body?.string().orEmpty().trimStart('\uFEFF').trim()
                val jsonStart = rawText.indexOf('{')
                if (jsonStart < 0) return ""
                val json = JSONObject(rawText.substring(jsonStart))
                val jsAny = json.opt("js")
                val rawCmd = when (jsAny) {
                    is JSONObject -> jsAny.optString("cmd").ifBlank {
                        jsAny.optString("url").ifBlank { jsAny.optString("link") }
                    }
                    is String -> jsAny
                    else -> json.optString("cmd").ifBlank { json.optString("url") }
                }
                cleanStalkerCmd(rawCmd, endpoint)
            }
        } catch (e: Exception) {
            lastStreamError = "create_link: ${e.message ?: e.javaClass.simpleName}"
            ""
        }
    }

    private fun refreshStalkerToken(endpoint: String, ticket: JSONObject, headers: MutableMap<String, String>): String {
        return try {
            val hsParams = jsonToMap(ticket.optJSONObject("handshake"))
            val hsUrl = appendQuery(endpoint, hsParams)
            val rb = Request.Builder().url(hsUrl).get()
            headers.forEach { (k, v) -> if (!k.equals("Authorization", true) && v.isNotBlank()) rb.header(k, v) }
            val token = okHttp.newCall(rb.build()).execute().use { resp ->
                val rawText = resp.body?.string().orEmpty().trimStart('\uFEFF').trim()
                val jsonStart = rawText.indexOf('{')
                if (jsonStart < 0) return ""
                val json = JSONObject(rawText.substring(jsonStart))
                json.optJSONObject("js")?.optString("token", "").orEmpty()
            }
            if (token.isNotBlank()) {
                headers["Authorization"] = "Bearer $token"
                val profParams = jsonToMap(ticket.optJSONObject("profile"))
                if (profParams.isNotEmpty()) {
                    val prb = Request.Builder().url(appendQuery(endpoint, profParams)).get()
                    headers.forEach { (k, v) -> if (v.isNotBlank()) prb.header(k, v) }
                    try { okHttp.newCall(prb.build()).execute().close() } catch (_: Exception) {}
                }
                val accParams = jsonToMap(ticket.optJSONObject("accountInfo"))
                if (accParams.isNotEmpty()) {
                    val arb = Request.Builder().url(appendQuery(endpoint, accParams)).get()
                    headers.forEach { (k, v) -> if (v.isNotBlank()) arb.header(k, v) }
                    try { okHttp.newCall(arb.build()).execute().close() } catch (_: Exception) {}
                }
            }
            token
        } catch (e: Exception) {
            lastStreamError = "handshake: ${e.message ?: e.javaClass.simpleName}"
            ""
        }
    }

    private fun cleanStalkerCmd(raw: String, endpoint: String): String {
        var s = raw.trim().trim('"', '\'')
        if (s.isBlank()) return ""
        s = s.replace(Regex("^(ffmpeg|ffrt\\d*|auto|solution)\\s+", RegexOption.IGNORE_CASE), "").trim()
        val httpIdx = s.indexOf("http://").let { if (it >= 0) it else s.indexOf("https://") }
        if (httpIdx > 0) {
            s = s.substring(httpIdx)
        } else if (httpIdx < 0 && s.startsWith("/")) {
            val ep = endpoint.toHttpUrlOrNull()
            if (ep != null) {
                s = ep.resolve(s)?.toString().orEmpty()
            }
        }
        val cleaned = s.substringBefore(' ').trim()
        return if (cleaned.startsWith("http://") || cleaned.startsWith("https://")) cleaned else ""
    }

    private fun streamRemoteUrl(
        output: OutputStream,
        method: String,
        targetUrl: String,
        customHeaders: Map<String, String>,
        rangeHeader: String?,
        isStream: Boolean,
        allowUaFallback: Boolean = true,
        allowRetryOnAuth: Boolean = false
    ): Boolean {
        val rb = Request.Builder().url(targetUrl)
        if (method == "HEAD") rb.head() else rb.get()
        if (customHeaders.isEmpty() && isStream) {
            rb.header("User-Agent", "VLC/3.0.20 LibVLC/3.0.20")
        } else {
            customHeaders.forEach { (k, v) ->
                if (k.isNotBlank() && v.isNotBlank()) {
                    try { rb.header(k, v) } catch (_: Exception) {}
                }
            }
        }
        val isLiveLike = targetUrl.substringBefore('?').endsWith(".ts", true) ||
            targetUrl.substringBefore('?').endsWith(".m3u8", true)
        if (!rangeHeader.isNullOrBlank() && !(isLiveLike && rangeHeader.trim().equals("bytes=0-", true))) {
            rb.header("Range", rangeHeader)
        }

        val httpClient = if (isStream) streamOkHttp else okHttp
        httpClient.newCall(rb.build()).execute().use { resp ->
            if (isStream && allowRetryOnAuth && (resp.code == 401 || resp.code == 403 || resp.code == 410)) {
                return false
            }
            if (isStream && allowUaFallback && customHeaders.isNotEmpty() && (resp.code == 401 || resp.code == 403 || resp.code == 404)) {
                return streamRemoteUrl(
                    output, method, targetUrl,
                    mapOf("User-Agent" to "VLC/3.0.20 LibVLC/3.0.20"),
                    rangeHeader, isStream = true, allowUaFallback = false, allowRetryOnAuth = allowRetryOnAuth
                )
            }
            val code = resp.code
            val msg = resp.message.ifBlank { "OK" }
            val ct = resp.header("Content-Type") ?: "application/octet-stream"
            val finalUrl = resp.request.url.toString()

            if (isStream && code !in 200..299) {
                lastStreamError = "السيرفر رد بكود HTTP $code ($msg)"
            }

            // Rewrite HLS .m3u8 playlists so relative segment/key URIs route cleanly through /p
            val isHls = method != "HEAD" && code in 200..299 && (
                ct.contains("mpegurl", true) ||
                    finalUrl.substringBefore('?').endsWith(".m3u8", true) ||
                    targetUrl.substringBefore('?').endsWith(".m3u8", true)
                )

            if (isHls) {
                val rawPlaylist = resp.body?.string().orEmpty()
                if (rawPlaylist.trimStart().startsWith("#EXTM3U")) {
                    val rewritten = rewriteM3u8(rawPlaylist, finalUrl, customHeaders)
                    sendSimple(output, 200, "OK", "application/vnd.apple.mpegurl; charset=utf-8", rewritten.toByteArray(Charsets.UTF_8))
                    return true
                }
                sendSimple(output, code, msg, ct, rawPlaylist.toByteArray(Charsets.UTF_8))
                return true
            }

            val cl = resp.header("Content-Length")
            val cr = resp.header("Content-Range")
            val ar = resp.header("Accept-Ranges")

            val hdr = StringBuilder()
            hdr.append("HTTP/1.1 $code $msg\r\n")
            hdr.append("Content-Type: $ct\r\n")
            hdr.append("Access-Control-Allow-Origin: *\r\n")
            hdr.append("Access-Control-Allow-Headers: *\r\n")
            if (!cl.isNullOrBlank()) hdr.append("Content-Length: $cl\r\n")
            if (!cr.isNullOrBlank()) hdr.append("Content-Range: $cr\r\n")
            if (!ar.isNullOrBlank()) hdr.append("Accept-Ranges: $ar\r\n")
            hdr.append("Connection: close\r\n\r\n")
            output.write(hdr.toString().toByteArray(Charsets.ISO_8859_1))
            output.flush()

            if (method == "HEAD") {
                return true
            }

            val body = resp.body?.byteStream() ?: return true
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = body.read(buf)
                if (n <= 0) break
                output.write(buf, 0, n)
            }
            output.flush()
            return true
        }
    }

    private fun rewriteM3u8(playlist: String, baseHttpUrl: String, headers: Map<String, String>): String {
        val baseParsed = baseHttpUrl.toHttpUrlOrNull() ?: return playlist
        val hdrB64 = if (headers.isNotEmpty()) {
            val json = JSONObject().apply { headers.forEach { (k, v) -> put(k, v) } }.toString()
            "&h=" + Base64.encodeToString(json.toByteArray(Charsets.UTF_8), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        } else ""

        fun proxify(ref: String): String {
            val resolved = baseParsed.resolve(ref.trim())?.toString() ?: return ref
            return "$baseUrl/p?u=${URLEncoder.encode(resolved, "UTF-8")}$hdrB64"
        }

        val uriAttrRegex = Regex("""URI="([^"]+)"""")
        return playlist.lines().joinToString("\n") { line ->
            val trimmed = line.trim()
            when {
                trimmed.isEmpty() -> line
                trimmed.startsWith("#") -> {
                    if (trimmed.contains("URI=\"")) {
                        uriAttrRegex.replace(line) { m -> """URI="${proxify(m.groupValues[1])}"""" }
                    } else line
                }
                else -> proxify(trimmed)
            }
        }
    }

    private fun handleTmdbProxy(output: OutputStream, path: String, queryStr: String) {
        val subPath = path.removePrefix("/tmdb/").trimStart('/')
        if (subPath.isBlank() || subPath.contains("..")) {
            sendSimple(output, 400, "Bad Request", "application/json", "{\"error\":\"invalid_tmdb_path\"}".toByteArray())
            return
        }
        val cacheKey = "$subPath?$queryStr"
        tmdbCache[cacheKey]?.let { cached ->
            sendSimple(output, 200, "OK", "application/json; charset=utf-8", cached)
            return
        }

        val sep = if (queryStr.isBlank()) "" else "&"
        val hasApiKey = queryStr.contains("api_key=")
        val fullQuery = if (hasApiKey) queryStr else "$queryStr${sep}api_key=$DEFAULT_TMDB_API_KEY"
        val targetUrl = "https://api.themoviedb.org/3/$subPath?$fullQuery"

        val rb = Request.Builder()
            .url(targetUrl)
            .get()
            .header("Accept", "application/json")
            .header("Authorization", "Bearer $DEFAULT_TMDB_READ_TOKEN")

        okHttp.newCall(rb.build()).execute().use { resp ->
            val bytes = resp.body?.bytes() ?: ByteArray(0)
            if (resp.isSuccessful && bytes.isNotEmpty()) {
                if (tmdbCache.size > 400) tmdbCache.clear()
                tmdbCache[cacheKey] = bytes
            }
            sendSimple(output, resp.code, resp.message.ifBlank { "OK" }, "application/json; charset=utf-8", bytes)
        }
    }

    private fun handleSubSearch(output: OutputStream, query: Map<String, String>) {
        val q = query["q"].orEmpty().ifBlank { query["title"].orEmpty() }
        val lang = query["lang"].orEmpty().ifBlank { query["languages"].orEmpty() }.ifBlank { "AR,EN" }
        val season = query["season"]?.toIntOrNull() ?: 0
        val episode = query["episode"]?.toIntOrNull() ?: 0
        val (results, errors) = subtitleEngine.searchAll(q, lang, season, episode)
        val arr = JSONArray()
        results.forEach { r ->
            arr.put(JSONObject().apply {
                put("id", r.id)
                put("provider", r.provider)
                put("title", r.title)
                put("lang", r.language)
                put("release", r.releaseName)
                put("url", r.downloadUrl)
            })
        }
        val out = JSONObject().apply {
            put("ok", results.isNotEmpty())
            put("results", arr)
            put("errors", JSONArray(errors))
            put("hasKey", subtitleEngine.getSubdlKey().isNotBlank() || subtitleEngine.getSubsourceKey().isNotBlank())
        }
        sendSimple(output, 200, "OK", "application/json; charset=utf-8", out.toString().toByteArray(Charsets.UTF_8))
    }

    private fun handleSubDownload(output: OutputStream, bodyBytes: ByteArray) {
        val body = JSONObject(String(bodyBytes, Charsets.UTF_8))
        val url = body.optString("url")
        val provider = body.optString("provider", "SubDL")
        val title = body.optString("title", "sub_${System.currentTimeMillis()}")
        val srtFile = subtitleEngine.downloadSubtitleToSrt(url, provider, title)
        val out = JSONObject().apply {
            put("ok", true)
            put("file", srtFile.name)
            put("path", srtFile.absolutePath)
            put("vttUrl", "/__api/subtitles/vtt?file=${URLEncoder.encode(srtFile.name, "UTF-8")}")
        }
        sendSimple(output, 200, "OK", "application/json; charset=utf-8", out.toString().toByteArray(Charsets.UTF_8))
    }

    private fun handleSubVtt(output: OutputStream, query: Map<String, String>) {
        val name = File(query["file"].orEmpty()).name
        val f = File(subtitleEngine.subtitlesDir, name)
        if (!f.exists()) {
            sendSimple(output, 404, "Not Found", "text/plain", "Subtitle not found".toByteArray())
            return
        }
        val vtt = subtitleEngine.srtToVtt(f.readText(Charsets.UTF_8))
        sendSimple(output, 200, "OK", "text/vtt; charset=utf-8", vtt.toByteArray(Charsets.UTF_8))
    }

    private fun handleDownloadsList(output: OutputStream) {
        val out = JSONObject().put("ok", true).put("items", DownloadStore.toJsonArray(context))
        sendSimple(output, 200, "OK", "application/json; charset=utf-8", out.toString().toByteArray(Charsets.UTF_8))
    }

    private fun handleDownloadsStart(output: OutputStream, bodyBytes: ByteArray) {
        val body = JSONObject(String(bodyBytes, Charsets.UTF_8))
        val id = body.optString("id").ifBlank { UUID.randomUUID().toString() }
        val title = body.optString("title", "Video")
        val url = body.optString("url")
        val poster = body.optString("poster", "")
        val mediaType = body.optString("mediaType", "vod")
        DownloadService.enqueueDownload(context, id, title, url, poster, mediaType)
        val out = JSONObject().put("ok", true).put("id", id)
        sendSimple(output, 200, "OK", "application/json; charset=utf-8", out.toString().toByteArray(Charsets.UTF_8))
    }

    private fun handleDownloadsAction(output: OutputStream, bodyBytes: ByteArray, action: String) {
        val body = JSONObject(String(bodyBytes, Charsets.UTF_8))
        val id = body.optString("id")
        when (action) {
            "pause" -> DownloadService.pauseDownload(context, id)
            "resume" -> DownloadService.resumeDownload(context, id)
            "delete" -> DownloadService.deleteDownload(context, id)
        }
        sendSimple(output, 200, "OK", "application/json; charset=utf-8", "{\"ok\":true}".toByteArray())
    }

    private fun handleStaticAsset(output: OutputStream, rawPath: String) {
        var rel = rawPath.removePrefix("/")
        if (rel.isBlank()) rel = "index.html"
        if (rel.contains("..")) {
            sendSimple(output, 403, "Forbidden", "text/plain", "Forbidden".toByteArray())
            return
        }
        try {
            val bytes = context.assets.open("web/$rel").use { it.readBytes() }
            sendSimple(output, 200, "OK", guessMime(rel), bytes)
        } catch (_: Exception) {
            sendSimple(output, 404, "Not Found", "text/plain", "Not found: $rel".toByteArray())
        }
    }

    private fun sendSimple(output: OutputStream, code: Int, reason: String, contentType: String, body: ByteArray) {
        val sb = StringBuilder()
        sb.append("HTTP/1.1 $code $reason\r\n")
        sb.append("Content-Type: $contentType\r\n")
        sb.append("Content-Length: ${body.size}\r\n")
        sb.append("Access-Control-Allow-Origin: *\r\n")
        sb.append("Cache-Control: no-store\r\n")
        sb.append("Connection: close\r\n\r\n")
        output.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
        if (body.isNotEmpty()) output.write(body)
        output.flush()
    }

    private fun guessMime(path: String): String = when {
        path.endsWith(".html") -> "text/html; charset=utf-8"
        path.endsWith(".js") -> "application/javascript; charset=utf-8"
        path.endsWith(".css") -> "text/css; charset=utf-8"
        path.endsWith(".json") || path.endsWith(".webmanifest") -> "application/json; charset=utf-8"
        path.endsWith(".png") -> "image/png"
        path.endsWith(".jpg") || path.endsWith(".jpeg") -> "image/jpeg"
        path.endsWith(".svg") -> "image/svg+xml"
        path.endsWith(".webp") -> "image/webp"
        path.endsWith(".woff2") -> "font/woff2"
        path.endsWith(".woff") -> "font/woff"
        path.endsWith(".ttf") -> "font/ttf"
        path.endsWith(".ico") -> "image/x-icon"
        else -> "application/octet-stream"
    }

    private fun readLine(input: BufferedInputStream): String? {
        val baos = ByteArrayOutputStream()
        var prev = -1
        while (true) {
            val b = input.read()
            if (b == -1) {
                return if (baos.size() == 0) null else baos.toString("ISO-8859-1")
            }
            if (b == '\n'.code) {
                val arr = baos.toByteArray()
                val len = if (prev == '\r'.code && arr.isNotEmpty()) arr.size - 1 else arr.size
                return String(arr, 0, len, Charsets.ISO_8859_1)
            }
            baos.write(b)
            prev = b
        }
    }

    private fun readExact(input: BufferedInputStream, length: Int): ByteArray {
        val out = ByteArray(length)
        var off = 0
        while (off < length) {
            val n = input.read(out, off, length - off)
            if (n <= 0) break
            off += n
        }
        return out
    }

    private fun parseQuery(qs: String): Map<String, String> {
        if (qs.isBlank()) return emptyMap()
        val map = LinkedHashMap<String, String>()
        qs.split("&").forEach { pair ->
            if (pair.isBlank()) return@forEach
            val eq = pair.indexOf('=')
            val k = if (eq >= 0) URLDecoder.decode(pair.substring(0, eq), "UTF-8") else URLDecoder.decode(pair, "UTF-8")
            val v = if (eq >= 0) URLDecoder.decode(pair.substring(eq + 1), "UTF-8") else ""
            map[k] = v
        }
        return map
    }

    private fun decodeBase64Headers(b64: String?): Map<String, String> {
        if (b64.isNullOrBlank()) return emptyMap()
        return try {
            val raw = Base64.decode(b64, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
            jsonToMap(JSONObject(String(raw, Charsets.UTF_8)))
        } catch (_: Exception) {
            emptyMap()
        }
    }

    private fun jsonToMap(obj: JSONObject?): Map<String, String> {
        if (obj == null) return emptyMap()
        val map = LinkedHashMap<String, String>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            map[k] = obj.optString(k, "")
        }
        return map
    }

    private fun appendQuery(base: String, params: Map<String, String>): String {
        if (params.isEmpty()) return base
        val parsed = base.toHttpUrlOrNull()
        if (parsed != null) {
            val b = parsed.newBuilder()
            params.forEach { (k, v) -> b.addQueryParameter(k, v) }
            return b.build().toString()
        }
        val sep = if (base.contains('?')) "&" else "?"
        val qs = params.entries.joinToString("&") { (k, v) ->
            "${URLEncoder.encode(k, "UTF-8").replace("+", "%20")}=${URLEncoder.encode(v, "UTF-8").replace("+", "%20")}"
        }
        return "$base$sep$qs"
    }
}
