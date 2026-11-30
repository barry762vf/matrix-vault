package com.mv.vault.data

import android.content.Context
import com.mv.vault.crypto.BiometricVaultAuth
import com.mv.vault.crypto.MvVaultCrypto
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.util.UUID

data class MobileIntegrityReport(
    val totalBlobs: Int,
    val verifiedBlobs: Int,
    val missingBlobs: Int,
    val corruptedBlobs: Int
)

/**
 * Zero-Knowledge Encrypted Local Vault Repository for MV Mobile.
 * Zero plaintext filenames, folders, notes, or passwords are ever written to Android storage.
 */
class VaultRepository(private val context: Context) {
    private val vaultDir = File(context.filesDir, "mv_vault").apply { mkdirs() }
    private val blobsDir = File(vaultDir, "blobs").apply { mkdirs() }
    private val headerFile = File(vaultDir, "vault_header.json")
    private val prefs = context.getSharedPreferences("mv_security_prefs", Context.MODE_PRIVATE)

    private var activeMvk: ByteArray? = null
    private var activeManifestBlobId: String? = null
    var activeRole: String = "primary"
        private set

    fun vaultExists(): Boolean = headerFile.exists()

    fun isUnlocked(): Boolean = activeMvk != null

    fun lock() {
        activeMvk?.fill(0)
        activeMvk = null
        activeManifestBlobId = null
    }

    fun createVault(vaultName: String, masterPassword: String, duressPassword: String?): MvManifest {
        require(masterPassword.length >= 6) { "Master password must be at least 6 characters" }
        val slots = JSONArray()
        val now = Instant.now().toString()

        // Primary Slot
        val primaryMvk = MvVaultCrypto.randomBytes(32)
        val primaryManifestId = "m-${UUID.randomUUID().toString().take(12)}"
        slots.put(buildEncryptedSlot(masterPassword, primaryMvk, primaryManifestId, "primary"))

        val defaultFolders = listOf(
            MvFolder("fld-passwords", "Passwords", null, "keys", "#f59e0b", null, now, now),
            MvFolder("fld-people", "People", null, "people", "#38bdf8", null, now, now),
            MvFolder("fld-docs", "Documents", null, "docs", "#10e87a", null, now, now),
            MvFolder("fld-photos", "Photo Books", null, "photos", "#2dd4bf", null, now, now)
        )
        val primaryManifest = MvManifest(vaultName.ifBlank { "MV Vault" }, "primary", defaultFolders, emptyList())
        writeEncryptedBlob(primaryMvk, primaryManifestId, primaryManifest.toJson().toString().toByteArray(Charsets.UTF_8))

        // Optional Duress Decoy Slot
        if (!duressPassword.isNullOrBlank()) {
            val duressMvk = MvVaultCrypto.randomBytes(32)
            val duressManifestId = "m-${UUID.randomUUID().toString().take(12)}"
            slots.put(buildEncryptedSlot(duressPassword, duressMvk, duressManifestId, "duress"))
            val decoy = MvManifest("Personal Notes", "duress", emptyList(), emptyList())
            writeEncryptedBlob(duressMvk, duressManifestId, decoy.toJson().toString().toByteArray(Charsets.UTF_8))
            duressMvk.fill(0)
        }

        val header = JSONObject().apply {
            put("format", "MV-VAULT")
            put("schemaVersion", 3)
            put("createdAt", now)
            put("slots", slots)
        }
        headerFile.writeText(header.toString(2))

        activeMvk = primaryMvk
        activeManifestBlobId = primaryManifestId
        activeRole = "primary"
        resetFailedUnlockAttempts()
        return primaryManifest
    }

    fun unlockVault(password: String): MvManifest {
        require(headerFile.exists()) { "No vault found" }
        val remainingMs = getLockoutRemainingMs()
        if (remainingMs > 0) {
            val secs = ((remainingMs + 999L) / 1000L).toInt()
            throw IllegalStateException("Too many failed attempts — wait ${secs}s before trying again")
        }

        val header = JSONObject(headerFile.readText())
        val slots = header.getJSONArray("slots")

        for (i in 0 until slots.length()) {
            val slot = slots.getJSONObject(i)
            val salt = MvVaultCrypto.b64Decode(slot.getString("saltBase64"))
            val framed = MvVaultCrypto.b64Decode(slot.getString("wrappedBase64"))
            val kek = MvVaultCrypto.deriveKek(password, salt)
            try {
                val payloadJson = String(MvVaultCrypto.decryptAesGcm(kek, framed), Charsets.UTF_8)
                val payload = JSONObject(payloadJson)
                val mvk = MvVaultCrypto.b64Decode(payload.getString("mvkBase64"))
                val manifestId = payload.getString("manifestBlobId")
                val role = payload.getString("role")

                val manifestBytes = readEncryptedBlob(mvk, manifestId)
                val manifest = MvManifest.fromJson(JSONObject(String(manifestBytes, Charsets.UTF_8)))
                activeMvk?.fill(0)
                activeMvk = mvk
                activeManifestBlobId = manifestId
                activeRole = role
                resetFailedUnlockAttempts()
                return manifest
            } catch (_: Exception) {
                // Try next slot
            } finally {
                kek.fill(0)
            }
        }
        val (attempts, lockoutMs) = recordFailedUnlockAttempt()
        if (lockoutMs > 0) {
            val secs = (lockoutMs / 1000L).toInt()
            throw IllegalArgumentException("Access denied ($attempts failed) — locked for ${secs}s")
        }
        throw IllegalArgumentException("Access denied — invalid password ($attempts failed)")
    }

    /** Only exports primary vault key for hardware KeyStore wrapping (never exposes duress slot). */
    fun exportPrimarySessionForBiometric(): Pair<ByteArray, String>? {
        val mvk = activeMvk ?: return null
        val id = activeManifestBlobId ?: return null
        if (activeRole != "primary") return null
        return mvk.copyOf() to id
    }

    fun unlockWithRawMvk(mvk: ByteArray, manifestBlobId: String): MvManifest {
        val manifestBytes = readEncryptedBlob(mvk, manifestBlobId)
        val manifest = MvManifest.fromJson(JSONObject(String(manifestBytes, Charsets.UTF_8)))
        manifestBytes.fill(0)
        activeMvk?.fill(0)
        activeMvk = mvk.copyOf()
        activeManifestBlobId = manifestBlobId
        activeRole = "primary"
        resetFailedUnlockAttempts()
        return manifest
    }

    fun getFailedAttempts(): Int = prefs.getInt("failed_attempts", 0)

    fun getLockoutRemainingMs(): Long {
        val until = prefs.getLong("lockout_until_ms", 0L)
        val rem = until - System.currentTimeMillis()
        return if (rem > 0L) rem else 0L
    }

    fun recordFailedUnlockAttempt(): Pair<Int, Long> {
        val attempts = prefs.getInt("failed_attempts", 0) + 1
        val lockoutMs = when {
            attempts >= 8 -> 300_000L
            attempts >= 5 -> 60_000L
            attempts >= 3 -> 15_000L
            else -> 0L
        }
        val until = if (lockoutMs > 0L) System.currentTimeMillis() + lockoutMs else 0L
        prefs.edit()
            .putInt("failed_attempts", attempts)
            .putLong("lockout_until_ms", until)
            .apply()
        if (attempts >= 5) {
            BiometricVaultAuth.clearEnrollment(context)
        }
        return attempts to lockoutMs
    }

    fun resetFailedUnlockAttempts() {
        prefs.edit()
            .putInt("failed_attempts", 0)
            .putLong("lockout_until_ms", 0L)
            .apply()
    }

    fun getAutoLockOnLeave(): Boolean = prefs.getBoolean("auto_lock_leave", true)
    fun setAutoLockOnLeave(enabled: Boolean) {
        prefs.edit().putBoolean("auto_lock_leave", enabled).apply()
    }

    fun getInactivityTimeoutSec(): Int = prefs.getInt("inactivity_sec", 300)
    fun setInactivityTimeoutSec(sec: Int) {
        prefs.edit().putInt("inactivity_sec", sec).apply()
    }

    fun getScreenShieldEnabled(): Boolean = prefs.getBoolean("screen_shield", true)
    fun setScreenShieldEnabled(enabled: Boolean) {
        prefs.edit().putBoolean("screen_shield", enabled).apply()
    }

    fun getAutoPromptBiometric(): Boolean = prefs.getBoolean("auto_prompt_bio", true)
    fun setAutoPromptBiometric(enabled: Boolean) {
        prefs.edit().putBoolean("auto_prompt_bio", enabled).apply()
    }

    fun runIntegrityAudit(manifest: MvManifest): MobileIntegrityReport {
        val mvk = activeMvk ?: error("Vault locked")
        val seen = HashSet<String>()
        var total = 0
        var verified = 0
        var missing = 0
        var corrupted = 0

        for (item in manifest.items) {
            val payload = item.file ?: continue
            if (!seen.add(payload.blobId)) continue
            total++
            val f = File(blobsDir, "${payload.blobId}.mvb")
            if (!f.exists()) {
                missing++
                continue
            }
            try {
                val plain = readEncryptedBlob(mvk, payload.blobId)
                val actualSha = MvVaultCrypto.sha256Hex(plain)
                plain.fill(0)
                if (payload.sha256.isBlank() || actualSha.equals(payload.sha256, ignoreCase = true)) {
                    verified++
                } else {
                    corrupted++
                }
            } catch (_: Exception) {
                corrupted++
            }
        }
        return MobileIntegrityReport(total, verified, missing, corrupted)
    }

    fun saveManifest(manifest: MvManifest) {
        val mvk = activeMvk ?: error("Vault locked")
        val id = activeManifestBlobId ?: error("Vault locked")
        writeEncryptedBlob(mvk, id, manifest.toJson().toString().toByteArray(Charsets.UTF_8))
    }

    fun storeBlob(rawBytes: ByteArray): Triple<String, Long, String> {
        val mvk = activeMvk ?: error("Vault locked")
        val blobId = "b-${UUID.randomUUID().toString().replace("-", "").take(16)}"
        val sha = MvVaultCrypto.sha256Hex(rawBytes)
        writeEncryptedBlob(mvk, blobId, rawBytes)
        return Triple(blobId, rawBytes.size.toLong(), sha)
    }

    fun readBlob(blobId: String): ByteArray {
        val mvk = activeMvk ?: error("Vault locked")
        return readEncryptedBlob(mvk, blobId)
    }

    private fun buildEncryptedSlot(
        password: String,
        mvk: ByteArray,
        manifestBlobId: String,
        role: String
    ): JSONObject {
        val salt = MvVaultCrypto.randomBytes(32)
        val kek = MvVaultCrypto.deriveKek(password, salt)
        val payload = JSONObject().apply {
            put("mvkBase64", MvVaultCrypto.b64Encode(mvk))
            put("manifestBlobId", manifestBlobId)
            put("role", role)
        }.toString().toByteArray(Charsets.UTF_8)
        val wrapped = MvVaultCrypto.encryptAesGcm(kek, payload)
        kek.fill(0)
        return JSONObject().apply {
            put("saltBase64", MvVaultCrypto.b64Encode(salt))
            put("wrappedBase64", MvVaultCrypto.b64Encode(wrapped))
        }
    }

    private fun writeEncryptedBlob(mvk: ByteArray, blobId: String, plain: ByteArray) {
        val aad = "MV-BLOB:$blobId".toByteArray(Charsets.UTF_8)
        val enc = MvVaultCrypto.encryptAesGcm(mvk, plain, aad)
        File(blobsDir, "$blobId.mvb").writeBytes(enc)
    }

    private fun readEncryptedBlob(mvk: ByteArray, blobId: String): ByteArray {
        val f = File(blobsDir, "$blobId.mvb")
        require(f.exists()) { "Encrypted blob missing" }
        val aad = "MV-BLOB:$blobId".toByteArray(Charsets.UTF_8)
        return MvVaultCrypto.decryptAesGcm(mvk, f.readBytes(), aad)
    }
}
