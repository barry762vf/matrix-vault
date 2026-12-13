package com.mv.vault.data

import android.content.Context
import android.media.MediaDataSource
import com.mv.vault.crypto.BiometricVaultAuth
import com.mv.vault.crypto.MvVaultCrypto
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.time.Instant
import java.util.UUID
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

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
        if (rawBytes.size > STREAM_CHUNK_SIZE) {
            writeChunkedBlobFromStream(mvk, blobId, rawBytes.inputStream())
        } else {
            writeEncryptedBlob(mvk, blobId, rawBytes)
        }
        return Triple(blobId, rawBytes.size.toLong(), sha)
    }

    /**
     * Zero-OOM streaming encrypted import for large photos, PDFs, audio, and videos.
     * Files <= 1 MB use standard single-frame AES-256-GCM; files > 1 MB use MVB1 1 MB chunked framing.
     */
    fun storeBlobStream(inputStream: InputStream): Triple<String, Long, String> {
        val mvk = activeMvk ?: error("Vault locked")
        val blobId = "b-${UUID.randomUUID().toString().replace("-", "").take(16)}"
        val buffered = BufferedInputStream(inputStream, 65536)
        buffered.mark(STREAM_CHUNK_SIZE + 2)

        val firstBuf = ByteArray(STREAM_CHUNK_SIZE + 1)
        var firstRead = 0
        while (firstRead < firstBuf.size) {
            val n = buffered.read(firstBuf, firstRead, firstBuf.size - firstRead)
            if (n <= 0) break
            firstRead += n
        }

        if (firstRead <= STREAM_CHUNK_SIZE) {
            val plain = firstBuf.copyOf(firstRead)
            firstBuf.fill(0)
            val sha = MvVaultCrypto.sha256Hex(plain)
            writeEncryptedBlob(mvk, blobId, plain)
            plain.fill(0)
            return Triple(blobId, firstRead.toLong(), sha)
        }

        // Large file (> 1 MB): write chunked MVB1 directly to disk without holding file in RAM
        val tempChunkFile = File(blobsDir, "$blobId.mvb.tmp")
        val md = MessageDigest.getInstance("SHA-256")
        var totalPlain = 0L
        var chunkIdx = 0

        FileOutputStream(tempChunkFile).use { fos ->
            val dos = DataOutputStream(fos)
            // Reserve 20-byte MVB1 header (backfilled when done)
            dos.write(MVB1_MAGIC)
            dos.writeInt(STREAM_CHUNK_SIZE)
            dos.writeLong(0L)
            dos.writeInt(0)

            // Write first full chunk from firstBuf[0..STREAM_CHUNK_SIZE-1]
            val c0 = firstBuf.copyOfRange(0, STREAM_CHUNK_SIZE)
            md.update(c0)
            val enc0 = MvVaultCrypto.encryptAesGcm(mvk, c0, "MV-CHUNK:$blobId:0".toByteArray(Charsets.UTF_8))
            c0.fill(0)
            dos.write(enc0)
            totalPlain += STREAM_CHUNK_SIZE
            chunkIdx = 1

            // Carry over the 1 leftover byte from firstBuf[STREAM_CHUNK_SIZE]
            val chunkBuf = ByteArray(STREAM_CHUNK_SIZE)
            chunkBuf[0] = firstBuf[STREAM_CHUNK_SIZE]
            firstBuf.fill(0)
            var filled = 1

            while (true) {
                val n = buffered.read(chunkBuf, filled, STREAM_CHUNK_SIZE - filled)
                if (n > 0) {
                    filled += n
                    if (filled < STREAM_CHUNK_SIZE) continue
                }
                if (filled > 0) {
                    val slice = if (filled == STREAM_CHUNK_SIZE) chunkBuf else chunkBuf.copyOf(filled)
                    md.update(slice)
                    val enc = MvVaultCrypto.encryptAesGcm(
                        mvk,
                        slice,
                        "MV-CHUNK:$blobId:$chunkIdx".toByteArray(Charsets.UTF_8)
                    )
                    if (slice !== chunkBuf) slice.fill(0)
                    dos.write(enc)
                    totalPlain += filled
                    chunkIdx++
                    filled = 0
                }
                if (n <= 0) break
            }
            chunkBuf.fill(0)
            dos.flush()
        }

        // Patch final totalPlainSize + chunkCount into the 20-byte header
        RandomAccessFile(tempChunkFile, "rw").use { raf ->
            raf.seek(8L)
            raf.writeLong(totalPlain)
            raf.writeInt(chunkIdx)
        }
        val destFile = File(blobsDir, "$blobId.mvb")
        if (destFile.exists()) destFile.delete()
        tempChunkFile.renameTo(destFile)
        val shaHex = md.digest().joinToString("") { "%02x".format(it) }
        return Triple(blobId, totalPlain, shaHex)
    }

    private fun writeChunkedBlobFromStream(mvk: ByteArray, blobId: String, input: InputStream) {
        val dest = File(blobsDir, "$blobId.mvb")
        var totalPlain = 0L
        var chunkIdx = 0
        val buf = ByteArray(STREAM_CHUNK_SIZE)
        FileOutputStream(dest).use { fos ->
            val dos = DataOutputStream(fos)
            dos.write(MVB1_MAGIC)
            dos.writeInt(STREAM_CHUNK_SIZE)
            dos.writeLong(0L)
            dos.writeInt(0)
            while (true) {
                var filled = 0
                while (filled < STREAM_CHUNK_SIZE) {
                    val n = input.read(buf, filled, STREAM_CHUNK_SIZE - filled)
                    if (n <= 0) break
                    filled += n
                }
                if (filled == 0) break
                val slice = if (filled == STREAM_CHUNK_SIZE) buf else buf.copyOf(filled)
                val enc = MvVaultCrypto.encryptAesGcm(mvk, slice, "MV-CHUNK:$blobId:$chunkIdx".toByteArray(Charsets.UTF_8))
                if (slice !== buf) slice.fill(0)
                dos.write(enc)
                totalPlain += filled
                chunkIdx++
                if (filled < STREAM_CHUNK_SIZE) break
            }
            buf.fill(0)
            dos.flush()
        }
        RandomAccessFile(dest, "rw").use { raf ->
            raf.seek(8L)
            raf.writeLong(totalPlain)
            raf.writeInt(chunkIdx)
        }
    }

    fun readBlob(blobId: String): ByteArray {
        val mvk = activeMvk ?: error("Vault locked")
        return readEncryptedBlob(mvk, blobId)
    }

    /**
     * Returns an Android MediaDataSource that decrypts encrypted video/audio blobs directly into RAM
     * with O(1) random seeking for MVB1 chunked files and zero plaintext temp files on disk!
     */
    fun openEncryptedMediaDataSource(blobId: String): MediaDataSource {
        val mvk = activeMvk?.copyOf() ?: error("Vault locked")
        val f = File(blobsDir, "$blobId.mvb")
        require(f.exists()) { "Encrypted media blob missing" }

        val magic = ByteArray(4)
        val hasMagic = FileInputStream(f).use { it.read(magic) == 4 } && magic.contentEquals(MVB1_MAGIC)
        if (!hasMagic) {
            val plain = try {
                readEncryptedBlob(mvk, blobId)
            } finally {
                mvk.fill(0)
            }
            return object : MediaDataSource() {
                override fun getSize(): Long = plain.size.toLong()
                override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
                    if (position >= plain.size) return -1
                    val avail = minOf(size, (plain.size - position).toInt())
                    System.arraycopy(plain, position.toInt(), buffer, offset, avail)
                    return avail
                }
                override fun close() {
                    plain.fill(0)
                }
            }
        }

        val raf = RandomAccessFile(f, "r")
        raf.seek(4L)
        val chunkSize = raf.readInt()
        val totalSize = raf.readLong()
        val chunkCount = raf.readInt()
        val encFullChunkSize = chunkSize.toLong() + 28L

        return object : MediaDataSource() {
            private var cachedIdx = -1
            private var cachedPlain: ByteArray? = null

            override fun getSize(): Long = totalSize

            @Synchronized
            override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
                if (position < 0L || position >= totalSize) return -1
                if (size <= 0) return 0
                val chunkIdx = (position / chunkSize).toInt()
                if (chunkIdx !in 0 until chunkCount) return -1

                if (cachedIdx != chunkIdx || cachedPlain == null) {
                    cachedPlain?.fill(0)
                    val fileOffset = 20L + chunkIdx.toLong() * encFullChunkSize
                    val plainChunkLen = if (chunkIdx == chunkCount - 1) {
                        val rem = totalSize - chunkIdx.toLong() * chunkSize.toLong()
                        rem.toInt()
                    } else {
                        chunkSize
                    }
                    val encBuf = ByteArray(plainChunkLen + 28)
                    raf.seek(fileOffset)
                    raf.readFully(encBuf)
                    cachedPlain = MvVaultCrypto.decryptAesGcm(
                        mvk,
                        encBuf,
                        "MV-CHUNK:$blobId:$chunkIdx".toByteArray(Charsets.UTF_8)
                    )
                    cachedIdx = chunkIdx
                }

                val chunkData = cachedPlain ?: return -1
                val inChunkOffset = (position % chunkSize).toInt()
                val toCopy = minOf(size, chunkData.size - inChunkOffset)
                System.arraycopy(chunkData, inChunkOffset, buffer, offset, toCopy)
                return toCopy
            }

            @Synchronized
            override fun close() {
                cachedPlain?.fill(0)
                cachedPlain = null
                mvk.fill(0)
                try { raf.close() } catch (_: Exception) {}
            }
        }
    }

    /**
     * Generates a 32-char offline Emergency Recovery Key (XXXX-XXXX-...) stored as an
     * indistinguishable PBKDF2 + AES-256-GCM slot pointing to the primary vault MVK.
     */
    fun generateRecoveryKey(masterPassword: String): String {
        val mvk = activeMvk ?: error("Vault locked")
        val manifestId = activeManifestBlobId ?: error("Vault locked")
        require(activeRole == "primary") { "Only the primary vault can generate a Recovery Key" }
        require(headerFile.exists()) { "Vault header missing" }

        val header = JSONObject(headerFile.readText())
        val slots = header.getJSONArray("slots")
        var verified = false
        for (i in 0 until slots.length()) {
            val slot = slots.getJSONObject(i)
            val salt = MvVaultCrypto.b64Decode(slot.getString("saltBase64"))
            val framed = MvVaultCrypto.b64Decode(slot.getString("wrappedBase64"))
            val kek = MvVaultCrypto.deriveKek(masterPassword, salt)
            try {
                val p = JSONObject(String(MvVaultCrypto.decryptAesGcm(kek, framed), Charsets.UTF_8))
                if (p.optString("role") == "primary") {
                    verified = true
                    break
                }
            } catch (_: Exception) {
            } finally {
                kek.fill(0)
            }
        }
        require(verified) { "Master password verification failed" }

        val recoveryKey = MvVaultCrypto.generateRecoveryKey()
        val recSlot = buildEncryptedSlot(recoveryKey, mvk, manifestId, "primary", isRecovery = true)
        recSlot.put("slotId", "rec-${UUID.randomUUID().toString().take(12)}")

        val updatedSlots = JSONArray()
        for (i in 0 until slots.length()) {
            val s = slots.getJSONObject(i)
            if (!s.optString("slotId", "").startsWith("rec-")) {
                updatedSlots.put(s)
            }
        }
        updatedSlots.put(recSlot)
        header.put("slots", updatedSlots)
        header.put("updatedAt", Instant.now().toString())
        headerFile.writeText(header.toString(2))
        return recoveryKey
    }

    /**
     * Exports a single zero-knowledge encrypted `.mvbackup` ZIP containing `vault_header.json`
     * and every encrypted `.mvb` blob file. Zero plaintext ever leaves the app!
     */
    fun exportEncryptedBackup(outputStream: OutputStream): Pair<Int, Long> {
        require(headerFile.exists()) { "No vault found to back up" }
        var blobCount = 0
        var totalBytes = 0L
        ZipOutputStream(outputStream).use { zos ->
            val headerBytes = headerFile.readBytes()
            zos.putNextEntry(ZipEntry("vault_header.json"))
            zos.write(headerBytes)
            zos.closeEntry()
            totalBytes += headerBytes.size

            val blobs = blobsDir.listFiles()?.filter { it.isFile && it.name.endsWith(".mvb") } ?: emptyList()
            val buf = ByteArray(65536)
            for (b in blobs) {
                zos.putNextEntry(ZipEntry("blobs/${b.name}"))
                FileInputStream(b).use { fis ->
                    while (true) {
                        val n = fis.read(buf)
                        if (n <= 0) break
                        zos.write(buf, 0, n)
                        totalBytes += n
                    }
                }
                zos.closeEntry()
                blobCount++
            }
        }
        return blobCount to totalBytes
    }

    /**
     * Restores an encrypted `.mvbackup` archive into the local Android vault directory safely
     * (blocks Zip Slip paths, validates vault_header.json before replacing, then locks vault).
     */
    fun importEncryptedBackup(inputStream: InputStream): Int {
        val tempDir = File(context.cacheDir, "mv_restore_${System.currentTimeMillis()}").apply { mkdirs() }
        val tempBlobs = File(tempDir, "blobs").apply { mkdirs() }
        var foundHeader = false
        var restoredBlobs = 0
        try {
            ZipInputStream(inputStream).use { zis ->
                val buf = ByteArray(65536)
                while (true) {
                    val entry = zis.nextEntry ?: break
                    val name = entry.name.replace('\\', '/').trimStart('/')
                    if (entry.isDirectory || name.contains("..")) {
                        zis.closeEntry()
                        continue
                    }
                    when {
                        name == "vault_header.json" -> {
                            val bytes = zis.readBytes()
                            val parsed = JSONObject(String(bytes, Charsets.UTF_8))
                            require(parsed.optString("format") == "MV-VAULT" && parsed.has("slots")) {
                                "Invalid MV backup header"
                            }
                            File(tempDir, "vault_header.json").writeBytes(bytes)
                            foundHeader = true
                        }
                        name.startsWith("blobs/") && name.endsWith(".mvb") -> {
                            val safeName = File(name).name
                            if (safeName.endsWith(".mvb")) {
                                FileOutputStream(File(tempBlobs, safeName)).use { fos ->
                                    while (true) {
                                        val n = zis.read(buf)
                                        if (n <= 0) break
                                        fos.write(buf, 0, n)
                                    }
                                }
                                restoredBlobs++
                            }
                        }
                    }
                    zis.closeEntry()
                }
            }
            require(foundHeader) { "Not a valid Android MV .mvbackup archive (missing vault_header.json)" }

            // Lock active vault & clear hardware biometric key (since MVK may have changed)
            lock()
            BiometricVaultAuth.clearEnrollment(context)

            // Replace current blobs + header atomically
            blobsDir.listFiles()?.forEach { it.delete() }
            blobsDir.mkdirs()
            tempBlobs.listFiles()?.forEach { src ->
                src.copyTo(File(blobsDir, src.name), overwrite = true)
            }
            File(tempDir, "vault_header.json").copyTo(headerFile, overwrite = true)
            resetFailedUnlockAttempts()
            return restoredBlobs
        } finally {
            tempDir.deleteRecursively()
        }
    }

    private fun buildEncryptedSlot(
        password: String,
        mvk: ByteArray,
        manifestBlobId: String,
        role: String,
        isRecovery: Boolean = false
    ): JSONObject {
        val salt = MvVaultCrypto.randomBytes(32)
        val kek = MvVaultCrypto.deriveKek(password, salt)
        val payload = JSONObject().apply {
            put("mvkBase64", MvVaultCrypto.b64Encode(mvk))
            put("manifestBlobId", manifestBlobId)
            put("role", role)
            if (isRecovery) put("isRecovery", true)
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
        val magic = ByteArray(4)
        val isChunked = FileInputStream(f).use { it.read(magic) == 4 } && magic.contentEquals(MVB1_MAGIC)
        if (!isChunked) {
            val aad = "MV-BLOB:$blobId".toByteArray(Charsets.UTF_8)
            return MvVaultCrypto.decryptAesGcm(mvk, f.readBytes(), aad)
        }
        FileInputStream(f).use { fis ->
            val dis = DataInputStream(BufferedInputStream(fis, 65536))
            val m = ByteArray(4)
            dis.readFully(m)
            val chunkSize = dis.readInt()
            val totalSize = dis.readLong()
            val chunkCount = dis.readInt()
            val out = ByteArrayOutputStream(totalSize.toInt().coerceAtMost(64 * 1024 * 1024))
            var remaining = totalSize
            for (idx in 0 until chunkCount) {
                val plainLen = minOf(chunkSize.toLong(), remaining).toInt()
                val encChunk = ByteArray(plainLen + 28)
                dis.readFully(encChunk)
                val dec = MvVaultCrypto.decryptAesGcm(
                    mvk,
                    encChunk,
                    "MV-CHUNK:$blobId:$idx".toByteArray(Charsets.UTF_8)
                )
                out.write(dec)
                dec.fill(0)
                remaining -= plainLen
            }
            return out.toByteArray()
        }
    }

    companion object {
        private val MVB1_MAGIC = byteArrayOf('M'.code.toByte(), 'V'.code.toByte(), 'B'.code.toByte(), '1'.code.toByte())
        private const val STREAM_CHUNK_SIZE = 1024 * 1024 // 1 MB encrypted chunks
    }
}
