package com.mv.vault.data

import android.content.Context
import com.mv.vault.crypto.MvVaultCrypto
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.util.UUID

/**
 * Zero-Knowledge Encrypted Local Vault Repository for MV Mobile.
 * Zero plaintext filenames, folders, notes, or passwords are ever written to Android storage.
 */
class VaultRepository(context: Context) {
    private val vaultDir = File(context.filesDir, "mv_vault").apply { mkdirs() }
    private val blobsDir = File(vaultDir, "blobs").apply { mkdirs() }
    private val headerFile = File(vaultDir, "vault_header.json")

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
        return primaryManifest
    }

    fun unlockVault(password: String): MvManifest {
        require(headerFile.exists()) { "No vault found" }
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
                return manifest
            } catch (_: Exception) {
                // Try next slot
            } finally {
                kek.fill(0)
            }
        }
        throw IllegalArgumentException("Access denied — invalid password")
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
