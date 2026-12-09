package com.mv.vault.crypto

import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.Locale
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * MV Drop Protocol v1 — 100% Wire-Compatible with PC Desktop (src/shared/mvDropCrypto.ts)
 *
 * - Ephemeral ECDH P-256 (secp256r1) with X.509 SPKI DER Base64 public keys
 * - One-Time 8-char Private Pairing Code (XXXX-XXXX)
 * - RFC 5869 HKDF-SHA256(ikm = ECDH_Shared, salt = sessionSalt, info = "MV-DROP-v1:" + cleanCode)
 * - Mutual HMAC-SHA256 proof ("MV-PAIR-PROOF:$sessionId:$role")
 * - 6-digit Visual Safety Code (SHA-256("MV-SAFETY:$sessionId:" + sessionKey))
 * - AES-256-GCM authenticated envelope (AAD = "MV-DROP-ENVELOPE:$sessionId")
 */
object MvDropCrypto {
    private const val CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    private val rng = SecureRandom()

    fun normalizePairingCode(code: String): String =
        code.uppercase(Locale.US).replace(Regex("[^A-Z0-9]"), "")

    fun generatePrivatePairingCode(): String {
        val bytes = ByteArray(8).also { rng.nextBytes(it) }
        val raw = buildString(8) {
            for (b in bytes) append(CODE_ALPHABET[(b.toInt() and 0xFF) % CODE_ALPHABET.length])
        }
        return "${raw.substring(0, 4)}-${raw.substring(4, 8)}"
    }

    fun generateEphemeralKeyPair(): KeyPair {
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"), rng)
        return kpg.generateKeyPair()
    }

    fun publicKeyToSpkiBase64(kp: KeyPair): String =
        Base64.encodeToString(kp.public.encoded, Base64.NO_WRAP)

    fun deriveSessionKey(
        myPrivateKey: PrivateKey,
        peerPublicSpkiBase64: String,
        pairingCode: String,
        sessionSaltBase64: String
    ): ByteArray {
        val peerBytes = Base64.decode(peerPublicSpkiBase64, Base64.DEFAULT)
        val peerPub = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(peerBytes))
        val ka = KeyAgreement.getInstance("ECDH")
        ka.init(myPrivateKey)
        ka.doPhase(peerPub, true)
        val sharedSecret = ka.generateSecret()

        val salt = Base64.decode(sessionSaltBase64, Base64.DEFAULT)
        val cleanCode = normalizePairingCode(pairingCode)
        val info = "MV-DROP-v1:$cleanCode".toByteArray(Charsets.UTF_8)
        val derived = hkdfSha256(sharedSecret, salt, info, 32)
        sharedSecret.fill(0)
        return derived
    }

    /** RFC 5869 HKDF-SHA256 — backed by Native Rust Core when loaded */
    private fun hkdfSha256(ikm: ByteArray, salt: ByteArray, info: ByteArray, outLen: Int): ByteArray {
        if (RustCryptoBridge.isNativeLoaded) {
            val nativeOut = RustCryptoBridge.nativeHkdfSha256(ikm, salt, info, outLen)
            if (nativeOut.size == outLen) return nativeOut
        }
        val effectiveSalt = if (salt.isEmpty()) ByteArray(32) else salt
        val prk = hmacSha256(effectiveSalt, ikm)
        val result = ByteArray(outLen)
        var t = ByteArray(0)
        var offset = 0
        var counter: Byte = 1
        while (offset < outLen) {
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(prk, "HmacSHA256"))
            mac.update(t)
            mac.update(info)
            mac.update(counter)
            t = mac.doFinal()
            val copyLen = minOf(t.size, outLen - offset)
            System.arraycopy(t, 0, result, offset, copyLen)
            offset += copyLen
            counter++
        }
        prk.fill(0)
        return result
    }

    private fun hmacSha256(key: ByteArray, data: ByteArray): ByteArray {
        if (RustCryptoBridge.isNativeLoaded) {
            val nativeOut = RustCryptoBridge.nativeHmacSha256(key, data)
            if (nativeOut.size == 32) return nativeOut
        }
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(data)
    }

    fun computePairProof(sessionKey: ByteArray, sessionId: String, role: String): String {
        val raw = hmacSha256(sessionKey, "MV-PAIR-PROOF:$sessionId:$role".toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(raw, Base64.NO_WRAP)
    }

    fun verifyPairProof(
        sessionKey: ByteArray,
        sessionId: String,
        role: String,
        providedBase64: String
    ): Boolean {
        val expected = Base64.decode(computePairProof(sessionKey, sessionId, role), Base64.DEFAULT)
        val provided = try {
            Base64.decode(providedBase64, Base64.DEFAULT)
        } catch (_: Exception) {
            return false
        }
        return MessageDigest.isEqual(expected, provided)
    }

    fun computeSafetyCode(sessionKey: ByteArray, sessionId: String): String {
        val md = MessageDigest.getInstance("SHA-256")
        md.update("MV-SAFETY:$sessionId:".toByteArray(Charsets.UTF_8))
        md.update(sessionKey)
        val digest = md.digest()
        val unsigned = ByteBuffer.wrap(digest, 0, 4).int.toLong() and 0xFFFFFFFFL
        val padded = (unsigned % 1_000_000L).toString().padStart(6, '0')
        return "${padded.substring(0, 3)}-${padded.substring(3, 6)}"
    }

    fun deriveTrustedRelayChannel(trustedKeyBase64: String): String {
        val md = MessageDigest.getInstance("SHA-256")
        val digest = md.digest("MV-TRUST-CH:${trustedKeyBase64.trim()}".toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }.take(32)
    }

    private val PRECOMPRESSED_EXTS = setOf(
        "jpg", "jpeg", "png", "webp", "gif", "heic", "avif",
        "mp4", "mov", "mkv", "webm", "avi",
        "mp3", "aac", "m4a", "ogg", "opus", "flac",
        "zip", "gz", "bz2", "xz", "7z", "rar", "apk",
        "pdf", "docx", "xlsx", "pptx"
    )

    fun shouldCompressBundle(bundle: JSONObject): Boolean {
        val items = bundle.optJSONArray("items") ?: return true
        val blobs = bundle.optJSONObject("blobs") ?: return true
        var totalBlobBytes = 0L
        var precompressedBytes = 0L
        for (i in 0 until items.length()) {
            val it = items.optJSONObject(i) ?: continue
            if (it.optString("kind") != "file") continue
            val f = it.optJSONObject("file") ?: continue
            val bid = f.optString("blobId")
            if (bid.isBlank() || !blobs.has(bid)) continue
            val sz = f.optLong("size", 0L).let { if (it > 0L) it else (blobs.optString(bid).length * 3L) / 4L }
            totalBlobBytes += sz
            val ext = f.optString("extension").lowercase(Locale.US).trimStart('.')
            if (ext in PRECOMPRESSED_EXTS) precompressedBytes += sz
        }
        return !(totalBlobBytes >= 1024L * 1024L && precompressedBytes.toDouble() / totalBlobBytes.toDouble() >= 0.75)
    }

    fun encodeSyncToken(qrJson: String): String {
        val b64 = Base64.encodeToString(
            qrJson.toByteArray(Charsets.UTF_8),
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
        )
        return "MV1:$b64"
    }

    fun decodeSyncToken(rawInput: String): String {
        val trimmed = rawInput.trim()
        if (trimmed.startsWith("MV1:")) {
            val bytes = Base64.decode(trimmed.substring(4).trim(), Base64.URL_SAFE)
            return String(bytes, Charsets.UTF_8)
        }
        return trimmed
    }

    private fun gzipBytes(input: ByteArray): ByteArray {
        val bos = ByteArrayOutputStream(input.size)
        GZIPOutputStream(bos).use { it.write(input) }
        return bos.toByteArray()
    }

    private fun gunzipBytes(input: ByteArray): ByteArray {
        return GZIPInputStream(ByteArrayInputStream(input)).use { it.readBytes() }
    }

    fun encryptEnvelope(
        sessionKey: ByteArray,
        sessionId: String,
        bundleJson: String,
        enableCompression: Boolean = true
    ): JSONObject {
        val nonce = ByteArray(12).also { rng.nextBytes(it) }
        val aad = "MV-DROP-ENVELOPE:$sessionId".toByteArray(Charsets.UTF_8)
        val rawPlain = bundleJson.toByteArray(Charsets.UTF_8)
        var payload = rawPlain
        var cmp = "none"
        if (enableCompression && rawPlain.size >= 128) {
            val zipped = gzipBytes(rawPlain)
            if (zipped.size < rawPlain.size) {
                payload = zipped
                cmp = "gzip"
            }
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(sessionKey, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(aad)
        val full = cipher.doFinal(payload)
        rawPlain.fill(0)
        if (payload !== rawPlain) payload.fill(0)
        val ct = full.copyOfRange(0, full.size - 16)
        val tag = full.copyOfRange(full.size - 16, full.size)
        return JSONObject().apply {
            put("protocol", "MV-DROP-1")
            put("sessionId", sessionId)
            put("nonceBase64", Base64.encodeToString(nonce, Base64.NO_WRAP))
            put("tagBase64", Base64.encodeToString(tag, Base64.NO_WRAP))
            put("ciphertextBase64", Base64.encodeToString(ct, Base64.NO_WRAP))
            put("cmp", cmp)
            put("rawBytes", rawPlain.size)
        }
    }

    fun decryptEnvelope(sessionKey: ByteArray, envelope: JSONObject): String {
        require(envelope.optString("protocol") == "MV-DROP-1") { "Unsupported MV Drop protocol" }
        val sessionId = envelope.getString("sessionId")
        val nonce = Base64.decode(envelope.getString("nonceBase64"), Base64.DEFAULT)
        val tag = Base64.decode(envelope.getString("tagBase64"), Base64.DEFAULT)
        val ct = Base64.decode(envelope.getString("ciphertextBase64"), Base64.DEFAULT)
        val combined = ByteArray(ct.size + tag.size).apply {
            System.arraycopy(ct, 0, this, 0, ct.size)
            System.arraycopy(tag, 0, this, ct.size, tag.size)
        }
        val aad = "MV-DROP-ENVELOPE:$sessionId".toByteArray(Charsets.UTF_8)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(sessionKey, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(aad)
        val decrypted = cipher.doFinal(combined)
        val plain = if (envelope.optString("cmp") == "gzip") gunzipBytes(decrypted) else decrypted
        val text = String(plain, Charsets.UTF_8)
        decrypted.fill(0)
        if (plain !== decrypted) plain.fill(0)
        return text
    }

    /**
     * Air-gapped offline `.mvdrop` file encryption (PBKDF2-SHA256 + AES-256-GCM).
     * 100% wire-compatible with PC Desktop's encryptOfflineDropFile / decryptOfflineDropFile.
     */
    fun encryptOfflineDropFile(pairingCode: String, bundleJson: String): String {
        val cleanCode = normalizePairingCode(pairingCode)
        require(cleanCode.length >= 4) { "Private Transfer Code must be at least 4 characters" }
        val salt = ByteArray(16).also { rng.nextBytes(it) }
        val iterations = 120_000
        val key = MvVaultCrypto.deriveKek(cleanCode, salt, iterations)
        val nonce = ByteArray(12).also { rng.nextBytes(it) }
        val aad = "MV-DROP-FILE-1".toByteArray(Charsets.UTF_8)
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            cipher.updateAAD(aad)
            val full = cipher.doFinal(bundleJson.toByteArray(Charsets.UTF_8))
            val ct = full.copyOfRange(0, full.size - 16)
            val tag = full.copyOfRange(full.size - 16, full.size)
            return JSONObject().apply {
                put("protocol", "MV-DROP-FILE-1")
                put("saltBase64", Base64.encodeToString(salt, Base64.NO_WRAP))
                put("iterations", iterations)
                put("nonceBase64", Base64.encodeToString(nonce, Base64.NO_WRAP))
                put("tagBase64", Base64.encodeToString(tag, Base64.NO_WRAP))
                put("ciphertextBase64", Base64.encodeToString(ct, Base64.NO_WRAP))
            }.toString()
        } finally {
            key.fill(0)
        }
    }

    fun decryptOfflineDropFile(pairingCode: String, fileJson: String): String {
        val obj = JSONObject(fileJson)
        require(obj.optString("protocol") == "MV-DROP-FILE-1") {
            "Not a valid MV Drop encrypted transfer file"
        }
        val cleanCode = normalizePairingCode(pairingCode)
        val salt = Base64.decode(obj.getString("saltBase64"), Base64.DEFAULT)
        val iterations = obj.optInt("iterations", 120_000).coerceIn(10_000, 600_000)
        val key = MvVaultCrypto.deriveKek(cleanCode, salt, iterations)
        val nonce = Base64.decode(obj.getString("nonceBase64"), Base64.DEFAULT)
        val tag = Base64.decode(obj.getString("tagBase64"), Base64.DEFAULT)
        val ct = Base64.decode(obj.getString("ciphertextBase64"), Base64.DEFAULT)
        val combined = ByteArray(ct.size + tag.size).apply {
            System.arraycopy(ct, 0, this, 0, ct.size)
            System.arraycopy(tag, 0, this, ct.size, tag.size)
        }
        val aad = "MV-DROP-FILE-1".toByteArray(Charsets.UTF_8)
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            cipher.updateAAD(aad)
            val plain = cipher.doFinal(combined)
            return String(plain, Charsets.UTF_8)
        } catch (_: Exception) {
            throw IllegalArgumentException("Wrong Private Transfer Code or corrupted .mvdrop file")
        } finally {
            key.fill(0)
        }
    }
}
