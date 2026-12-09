package com.mv.vault.sync

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

data class MobileUpdateInfo(
    val currentVersion: String,
    val latestVersion: String,
    val updateAvailable: Boolean,
    val releaseUrl: String,
    val apkDownloadUrl: String?,
    val apkSha256: String?,
    val fullApkSize: Long,
    val deltaPatchUrl: String?,
    val deltaPatchSize: Long,
    val deltaPatchSha256: String?,
    val savedPercent: Int,
    val installedApkSha256: String,
    val notes: String
)

/**
 * Privacy-First Smart Differential GitHub Releases Updater for MV Mobile.
 * Never phones home silently — runs only on explicit user action.
 * Automatically selects tiny `.mvpatch` differential updates when installed APK SHA matches!
 */
object GitHubUpdater {
    const val REPO = "barry762vf/matrix-vault"
    const val CURRENT_VERSION = "1.7.0"

    suspend fun checkLatestRelease(context: Context): MobileUpdateInfo = withContext(Dispatchers.IO) {
        val installedSha = try {
            BinaryDeltaPatcher.sha256File(File(context.applicationInfo.sourceDir))
        } catch (_: Exception) {
            ""
        }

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
                fullApkSize = 0L,
                deltaPatchUrl = null,
                deltaPatchSize = 0L,
                deltaPatchSha256 = null,
                savedPercent = 0,
                installedApkSha256 = installedSha,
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
        var apkSize = 0L
        var sumsUrl: String? = null
        var manifestUrl: String? = null
        val assetMap = HashMap<String, Pair<String, Long>>()

        if (assets != null) {
            for (i in 0 until assets.length()) {
                val a = assets.getJSONObject(i)
                val name = a.optString("name")
                val url = a.optString("browser_download_url")
                val sz = a.optLong("size", 0L)
                assetMap[name] = url to sz
                when {
                    name.endsWith(".apk", ignoreCase = true) -> {
                        apkUrl = url
                        apkName = name
                        apkSize = sz
                    }
                    name.contains("sha256", ignoreCase = true) -> sumsUrl = url
                    name == "mv-update-manifest.json" -> manifestUrl = url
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

        var deltaUrl: String? = null
        var deltaSize = 0L
        var deltaSha: String? = null
        if (manifestUrl != null && installedSha.isNotBlank()) {
            try {
                val mc = (URL(manifestUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 6000
                    readTimeout = 8000
                    setRequestProperty("User-Agent", "MV-Mobile/$CURRENT_VERSION")
                }
                if (mc.responseCode in 200..299) {
                    val mJson = JSONObject(mc.inputStream.bufferedReader().use { it.readText() })
                    val andObj = mJson.optJSONObject("android")
                    if (andObj != null) {
                        if (apkSha.isNullOrBlank()) {
                            apkSha = andObj.optString("fullSha256").ifBlank { null }
                        }
                        if (apkSize <= 0L) {
                            apkSize = andObj.optLong("fullSize", 0L)
                        }
                        val deltas = andObj.optJSONArray("deltas")
                        if (deltas != null) {
                            for (i in 0 until deltas.length()) {
                                val d = deltas.getJSONObject(i)
                                if (d.optString("fromSha256").equals(installedSha, ignoreCase = true)) {
                                    val patchName = d.optString("assetName")
                                    val assetEntry = assetMap[patchName]
                                    if (assetEntry != null) {
                                        deltaUrl = assetEntry.first
                                        deltaSize = d.optLong("size", assetEntry.second)
                                        deltaSha = d.optString("sha256").ifBlank { null }
                                        break
                                    }
                                }
                            }
                        }
                    }
                }
            } catch (_: Exception) {}
        }

        val saved = if (deltaUrl != null && apkSize > 0L && deltaSize in 1 until apkSize) {
            (((apkSize - deltaSize) * 100L) / apkSize).toInt().coerceIn(0, 99)
        } else 0

        MobileUpdateInfo(
            currentVersion = CURRENT_VERSION,
            latestVersion = latest,
            updateAvailable = compareSemver(latest, CURRENT_VERSION) > 0,
            releaseUrl = releaseUrl,
            apkDownloadUrl = apkUrl,
            apkSha256 = apkSha,
            fullApkSize = apkSize,
            deltaPatchUrl = deltaUrl,
            deltaPatchSize = deltaSize,
            deltaPatchSha256 = deltaSha,
            savedPercent = saved,
            installedApkSha256 = installedSha,
            notes = body
        )
    }

    suspend fun downloadAndPrepareUpdateApk(
        context: Context,
        info: MobileUpdateInfo,
        onProgress: (String, Float) -> Unit
    ): File = withContext(Dispatchers.IO) {
        val updatesDir = File(context.cacheDir, "updates").apply {
            mkdirs()
            listFiles()?.forEach { it.delete() }
        }
        val targetApk = File(updatesDir, "MV-Mobile-${info.latestVersion}.apk")

        if (info.deltaPatchUrl != null) {
            val patchFile = File(updatesDir, "update.mvpatch")
            try {
                downloadFileWithProgress(
                    url = info.deltaPatchUrl,
                    outFile = patchFile,
                    expectedSize = info.deltaPatchSize,
                    label = "Downloading smart delta",
                    progressStart = 0f,
                    progressEnd = 0.72f,
                    onProgress = onProgress
                )
                if (!info.deltaPatchSha256.isNullOrBlank()) {
                    onProgress("Verifying delta checksum...", 0.75f)
                    val gotPatchSha = BinaryDeltaPatcher.sha256File(patchFile)
                    require(gotPatchSha.equals(info.deltaPatchSha256, ignoreCase = true)) {
                        "Delta patch SHA-256 verification failed"
                    }
                }
                onProgress("Applying delta patch to installed APK...", 0.78f)
                val baseApk = File(context.applicationInfo.sourceDir)
                BinaryDeltaPatcher.applyPatch(
                    baseApk = baseApk,
                    patchFile = patchFile,
                    outputApk = targetApk,
                    expectedTargetSha256 = info.apkSha256
                ) { p ->
                    onProgress("Patching & verifying SHA-256...", 0.78f + p * 0.22f)
                }
                patchFile.delete()
                return@withContext targetApk
            } catch (e: Exception) {
                patchFile.delete()
                if (targetApk.exists()) targetApk.delete()
                // Fallback automatically to full APK if full URL is available
                val fullUrl = info.apkDownloadUrl ?: throw e
                onProgress("Delta fallback — downloading full APK...", 0.05f)
                return@withContext downloadFullAndVerify(fullUrl, targetApk, info, onProgress)
            }
        }

        val fullUrl = info.apkDownloadUrl ?: error("No APK asset found in GitHub release")
        downloadFullAndVerify(fullUrl, targetApk, info, onProgress)
    }

    private fun downloadFullAndVerify(
        url: String,
        targetApk: File,
        info: MobileUpdateInfo,
        onProgress: (String, Float) -> Unit
    ): File {
        downloadFileWithProgress(
            url = url,
            outFile = targetApk,
            expectedSize = info.fullApkSize,
            label = "Downloading APK",
            progressStart = 0f,
            progressEnd = 0.94f,
            onProgress = onProgress
        )
        if (!info.apkSha256.isNullOrBlank()) {
            onProgress("Verifying APK SHA-256...", 0.96f)
            val gotSha = BinaryDeltaPatcher.sha256File(targetApk)
            if (!gotSha.equals(info.apkSha256, ignoreCase = true)) {
                targetApk.delete()
                error("Downloaded APK SHA-256 verification failed!")
            }
        }
        onProgress("Ready to install!", 1f)
        return targetApk
    }

    private fun downloadFileWithProgress(
        url: String,
        outFile: File,
        expectedSize: Long,
        label: String,
        progressStart: Float,
        progressEnd: Float,
        onProgress: (String, Float) -> Unit
    ) {
        var currentUrl = url
        var redirects = 0
        var conn: HttpURLConnection
        while (true) {
            conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 10_000
                readTimeout = 30_000
                setRequestProperty("User-Agent", "MV-Mobile/$CURRENT_VERSION")
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val loc = conn.getHeaderField("Location") ?: error("Redirect missing Location")
                conn.disconnect()
                currentUrl = loc
                redirects++
                require(redirects <= 6) { "Too many redirects" }
            } else {
                require(code in 200..299) { "Download failed (HTTP $code)" }
                break
            }
        }

        val total = conn.contentLengthLong.takeIf { it > 0L } ?: expectedSize
        val buf = ByteArray(64 * 1024)
        var downloaded = 0L
        try {
            conn.inputStream.use { inp ->
                BufferedOutputStream(FileOutputStream(outFile), 64 * 1024).use { out ->
                    while (true) {
                        val n = inp.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                        downloaded += n
                        val frac = if (total > 0L) (downloaded.toFloat() / total.toFloat()).coerceIn(0f, 1f) else 0.5f
                        val overall = progressStart + (progressEnd - progressStart) * frac
                        val mbDone = "%.1f".format(downloaded / 1048576.0)
                        val mbTot = if (total > 0L) " / %.1f MB".format(total / 1048576.0) else " MB"
                        onProgress("$label ($mbDone$mbTot)", overall)
                    }
                    out.flush()
                }
            }
        } finally {
            conn.disconnect()
        }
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
