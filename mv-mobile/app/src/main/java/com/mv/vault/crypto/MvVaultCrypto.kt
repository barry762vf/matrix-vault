package com.mv.vault.crypto

import android.util.Base64
import java.nio.ByteBuffer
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

    fun randomBytes(len: Int): ByteArray = ByteArray(len).also { rng.nextBytes(it) }

    fun deriveKek(password: String, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(password.toCharArray(), salt, PBKDF2_ITERATIONS, 256)
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        return factory.generateSecret(spec).encoded
    }

    fun encryptAesGcm(key: ByteArray, plaintext: ByteArray, aad: ByteArray? = null): ByteArray {
        val nonce = randomBytes(12)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        if (aad != null) cipher.updateAAD(aad)
        val ct = cipher.doFinal(plaintext)
        return ByteArray(12 + ct.size).apply {
            System.arraycopy(nonce, 0, this, 0, 12)
            System.arraycopy(ct, 0, this, 12, ct.size)
        }
    }

    fun decryptAesGcm(key: ByteArray, framed: ByteArray, aad: ByteArray? = null): ByteArray {
        require(framed.size >= 28) { "Encrypted payload corrupted" }
        val nonce = framed.copyOfRange(0, 12)
        val ct = framed.copyOfRange(12, framed.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        if (aad != null) cipher.updateAAD(aad)
        return cipher.doFinal(ct)
    }

    fun sha256Hex(bytes: ByteArray): String {
        val digest = java.security.MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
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

    /** Offline RFC 6238 TOTP (2FA Authenticator) */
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
