package com.mv.vault.sync

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class MobileUpdateInfo(
    val currentVersion: String,
    val latestVersion: String,
    val updateAvailable: Boolean,
    val releaseUrl: String,
    val apkDownloadUrl: String?,
    val apkSha256: String?,
    val notes: String
)

/**
 * Privacy-First GitHub Releases Updater for MV Mobile.
 * Never phones home silently — only runs when the user clicks "Check for Updates"
 * or explicitly opts in. Sends zero device/vault identifiers.
 */
object GitHubUpdater {
    const val REPO = "barry762vf/matrix-vault"
    const val CURRENT_VERSION = "1.2.0"

    suspend fun checkLatestRelease(): MobileUpdateInfo = withContext(Dispatchers.IO) {
        val conn = (URL("https://api.github.com/repos/$REPO/releases/latest").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 8000
            readTimeout = 12000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "MV-Mobile/$CURRENT_VERSION")
        }
        val code = conn.responseCode
        if (code == 404) {
            return@withContext MobileUpdateInfo(
                currentVersion = CURRENT_VERSION,
                latestVersion = CURRENT_VERSION,
                updateAvailable = false,
                releaseUrl = "https://github.com/$REPO/releases",
                apkDownloadUrl = null,
                apkSha256 = null,
                notes = "No GitHub Releases published yet."
            )
        }
        require(code in 200..299) { "GitHub Releases returned HTTP $code" }
        val json = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
        val latest = json.optString("tag_name", CURRENT_VERSION).trim().removePrefix("v").removePrefix("V")
        val releaseUrl = json.optString("html_url", "https://github.com/$REPO/releases")
        val body = json.optString("body", "")
        val assets = json.optJSONArray("assets")

        var apkUrl: String? = null
        var apkName: String? = null
        var sumsUrl: String? = null
        if (assets != null) {
            for (i in 0 until assets.length()) {
                val a = assets.getJSONObject(i)
                val name = a.optString("name")
                val url = a.optString("browser_download_url")
                if (name.endsWith(".apk", ignoreCase = true)) {
                    apkUrl = url
                    apkName = name
                } else if (name.contains("sha256", ignoreCase = true)) {
                    sumsUrl = url
                }
            }
        }

        var apkSha: String? = null
        if (sumsUrl != null && apkName != null) {
            try {
                val sc = (URL(sumsUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 6000
                    readTimeout = 8000
                    setRequestProperty("User-Agent", "MV-Mobile/$CURRENT_VERSION")
                }
                if (sc.responseCode in 200..299) {
                    val text = sc.inputStream.bufferedReader().use { it.readText() }
                    for (line in text.lines()) {
                        val trimmed = line.trim()
                        if (trimmed.endsWith(apkName) && trimmed.length > 64) {
                            apkSha = trimmed.substring(0, 64).lowercase()
                            break
                        }
                    }
                }
            } catch (_: Exception) {}
        }

        MobileUpdateInfo(
            currentVersion = CURRENT_VERSION,
            latestVersion = latest,
            updateAvailable = compareSemver(latest, CURRENT_VERSION) > 0,
            releaseUrl = releaseUrl,
            apkDownloadUrl = apkUrl,
            apkSha256 = apkSha,
            notes = body
        )
    }

    fun compareSemver(a: String, b: String): Int {
        val pa = a.split(".").map { it.toIntOrNull() ?: 0 }
        val pb = b.split(".").map { it.toIntOrNull() ?: 0 }
        val len = maxOf(pa.size, pb.size, 3)
        for (i in 0 until len) {
            val diff = (pa.getOrElse(i) { 0 }) - (pb.getOrElse(i) { 0 })
            if (diff != 0) return if (diff > 0) 1 else -1
        }
        return 0
    }
}
