package com.mv.vault.crypto

import android.util.Base64
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

object MvVaultCrypto {
    private const val PBKDF2_ITERATIONS = 210_000
    private val rng = SecureRandom()

    private val PASSPHRASE_WORDS = listOf(
        "obsidian", "cipher", "emerald", "matrix", "vector", "quantum",
        "sentinel", "oracle", "zion", "nebula", "fortress", "prism",
        "cobalt", "phantom", "signal", "vertex", "protocol", "onyx"
    )

    fun engineLabel(): String = RustCryptoBridge.engineLabel()

    fun randomBytes(len: Int): ByteArray = ByteArray(len).also { rng.nextBytes(it) }

    fun deriveKek(password: String, salt: ByteArray, iterations: Int = PBKDF2_ITERATIONS): ByteArray {
        if (RustCryptoBridge.isNativeLoaded) {
            val out = RustCryptoBridge.nativeDerivePbkdf2(password, salt, iterations)
            if (out.size == 32) return out
        }
        val spec = PBEKeySpec(password.toCharArray(), salt, iterations, 256)
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        return factory.generateSecret(spec).encoded
    }

    fun encryptAesGcm(key: ByteArray, plaintext: ByteArray, aad: ByteArray? = null): ByteArray {
        if (RustCryptoBridge.isNativeLoaded) {
            val out = RustCryptoBridge.nativeEncryptAesGcm(key, plaintext, aad ?: ByteArray(0))
            if (out.size >= 28) return out
        }
        val nonce = randomBytes(12)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        if (aad != null && aad.isNotEmpty()) cipher.updateAAD(aad)
        val ct = cipher.doFinal(plaintext)
        return ByteArray(12 + ct.size).apply {
            System.arraycopy(nonce, 0, this, 0, 12)
            System.arraycopy(ct, 0, this, 12, ct.size)
        }
    }

    fun decryptAesGcm(key: ByteArray, framed: ByteArray, aad: ByteArray? = null): ByteArray {
        require(framed.size >= 28) { "Encrypted payload corrupted" }
        if (RustCryptoBridge.isNativeLoaded) {
            val out = RustCryptoBridge.nativeDecryptAesGcm(key, framed, aad ?: ByteArray(0))
            if (out.isNotEmpty()) return out
            throw IllegalArgumentException("AES-256-GCM authentication failed")
        }
        val nonce = framed.copyOfRange(0, 12)
        val ct = framed.copyOfRange(12, framed.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        if (aad != null && aad.isNotEmpty()) cipher.updateAAD(aad)
        return cipher.doFinal(ct)
    }

    fun sha256Hex(bytes: ByteArray): String {
        if (RustCryptoBridge.isNativeLoaded) {
            val hex = RustCryptoBridge.nativeSha256Hex(bytes)
            if (hex.length == 64) return hex
        }
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    /**
     * Hardened salted PBKDF2-SHA256 (100,000 iterations) folder PIN hash.
     * Wire-identical to PC src/shared/folderPin.ts (`v2:<saltHex>:<hashHex>`) with legacy v1 fallback.
     */
    fun hashFolderPin(folderId: String, pin: String): String {
        val salt = randomBytes(16)
        val derived = deriveKek("MV-FOLDER-PIN:v2:$folderId:${pin.trim()}", salt, 100_000)
        return "v2:${bytesToHex(salt)}:${bytesToHex(derived)}"
    }

    fun verifyFolderPin(folderId: String, pin: String, expectedHash: String): Boolean {
        if (expectedHash.isBlank()) return false
        if (expectedHash.startsWith("v2:")) {
            val parts = expectedHash.split(":")
            if (parts.size != 3) return false
            val salt = hexToBytes(parts[1]) ?: return false
            val actual = bytesToHex(deriveKek("MV-FOLDER-PIN:v2:$folderId:${pin.trim()}", salt, 100_000))
            return constantTimeEquals(actual, parts[2].lowercase(Locale.US))
        }
        val legacy = sha256Hex("MV-FOLDER-PIN:v1:$folderId:${pin.trim()}".toByteArray(Charsets.UTF_8))
        return constantTimeEquals(legacy, expectedHash.lowercase(Locale.US))
    }

    fun generateRecoveryKey(): String {
        val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        val raw = randomBytes(32)
        val chars = CharArray(32) { i -> alphabet[(raw[i].toInt() and 0xFF) % alphabet.length] }
        raw.fill(0)
        return (0 until 32 step 4).joinToString("-") { idx -> String(chars, idx, 4) }
    }

    private fun bytesToHex(bytes: ByteArray): String =
        bytes.joinToString("") { "%02x".format(it) }

    private fun hexToBytes(hex: String): ByteArray? {
        if (hex.isEmpty() || hex.length % 2 != 0) return null
        return try {
            ByteArray(hex.length / 2) { i ->
                hex.substring(i * 2, i * 2 + 2).toInt(16).toByte()
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun constantTimeEquals(a: String, b: String): Boolean {
        if (a.length != b.length) return false
        var diff = 0
        for (i in a.indices) diff = diff or (a[i].code xor b[i].code)
        return diff == 0
    }

    fun b64Encode(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)
    fun b64Decode(str: String): ByteArray = Base64.decode(str, Base64.DEFAULT)

    fun generatePassword(length: Int = 20): String {
        val chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#\$%^&*-_=+"
        val bytes = randomBytes(length)
        return buildString(length) {
            for (b in bytes) append(chars[(b.toInt() and 0xFF) % chars.length])
        }
    }

    fun generatePassphrase(words: Int = 4): String {
        val b = randomBytes(words + 1)
        val picked = (0 until words).map { i ->
            PASSPHRASE_WORDS[(b[i].toInt() and 0xFF) % PASSPHRASE_WORDS.size]
        }
        val num = ((b[words].toInt() and 0xFF) % 90) + 10
        return "${picked.joinToString("-")}-$num"
    }

    fun scorePassword(pwd: String): Pair<Int, String> {
        if (pwd.isEmpty()) return 0 to "EMPTY"
        var score = 0
        if (pwd.length >= 8) score += 20
        if (pwd.length >= 12) score += 20
        if (pwd.length >= 16) score += 15
        if (pwd.any { it.isLowerCase() }) score += 10
        if (pwd.any { it.isUpperCase() }) score += 10
        if (pwd.any { it.isDigit() }) score += 10
        if (pwd.any { !it.isLetterOrDigit() }) score += 15
        val clamped = score.coerceIn(0, 100)
        val label = when {
            clamped >= 85 -> "FORTRESS"
            clamped >= 65 -> "STRONG"
            clamped >= 40 -> "FAIR"
            else -> "WEAK"
        }
        return clamped to label
    }

    fun generateTotp(secretBase32: String, nowMs: Long = System.currentTimeMillis()): Pair<String, Int>? {
        val clean = secretBase32.uppercase(Locale.US).replace(Regex("[^A-Z2-7]"), "")
        if (clean.length < 8) return null
        val keyBytes = decodeBase32(clean)
        if (keyBytes.isEmpty()) return null

        val period = 30L
        val counter = (nowMs / 1000L) / period
        val remaining = (period - ((nowMs / 1000L) % period)).toInt()
        val msg = ByteBuffer.allocate(8).putLong(counter).array()
        val mac = Mac.getInstance("HmacSHA1")
        mac.init(SecretKeySpec(keyBytes, "HmacSHA1"))
        val hash = mac.doFinal(msg)
        val offset = hash[hash.size - 1].toInt() and 0x0F
        val binary = ((hash[offset].toInt() and 0x7F) shl 24) or
            ((hash[offset + 1].toInt() and 0xFF) shl 16) or
            ((hash[offset + 2].toInt() and 0xFF) shl 8) or
            (hash[offset + 3].toInt() and 0xFF)
        val code = (binary % 1_000_000).toString().padStart(6, '0')
        return code to remaining
    }

    private fun decodeBase32(input: String): ByteArray {
        val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        var bits = 0
        var value = 0
        val out = ArrayList<Byte>()
        for (ch in input) {
            val idx = alphabet.indexOf(ch)
            if (idx < 0) continue
            value = (value shl 5) or idx
            bits += 5
            if (bits >= 8) {
                out.add(((value ushr (bits - 8)) and 0xFF).toByte())
                bits -= 8
            }
        }
        return out.toByteArray()
    }
}
