package com.mv.vault.crypto

import android.util.Base64
import org.json.JSONObject
import java.nio.ByteBuffer
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * MV Secret Chat Protocol v1 (`MV-CHAT-1`) — 100% Wire-Compatible with PC Desktop (src/shared/mvChatCrypto.ts)
 *
 * - Ephemeral ECDH P-256 (secp256r1) X.509 SPKI DER Base64
 * - Root Key = HKDF-SHA256(ECDH_SharedSecret, salt, "MV-CHAT-v1:" + chatId)
 * - Directional Symmetric Forward-Secret Ratchet:
 *     chainKey_0(senderId) = HMAC-SHA256(rootKey, "CHAIN:" + senderId)
 *     msgKey_n             = HMAC-SHA256(chainKey_n, "MSG:" + seq)
 *     chainKey_{n+1}       = HMAC-SHA256(chainKey_n, "NEXT:" + seq)
 *     Old chain & message keys are zeroed immediately in RAM.
 * - AES-256-GCM + AAD ("MV-CHAT-MSG:" + chatId + ":" + seq + ":" + senderId)
 * - 6-digit Safety Code + 16-char Hex Identicon
 */
object MvChatCrypto {
    private val rng = SecureRandom()

    data class SafetyFingerprint(val safetyCode: String, val identiconHex: String)
    data class RatchetStep(val msgKey: ByteArray, val nextChainKey: ByteArray)

    fun randomBytes(len: Int): ByteArray = ByteArray(len).also { rng.nextBytes(it) }

    fun randomHex(byteLen: Int): String =
        randomBytes(byteLen).joinToString("") { "%02x".format(it) }

    fun generateEcdhKeyPair(): KeyPair {
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"), rng)
        return kpg.generateKeyPair()
    }

    fun publicKeySpkiBase64(kp: KeyPair): String =
        Base64.encodeToString(kp.public.encoded, Base64.NO_WRAP)

    fun deriveRootKey(
        myPrivateKey: PrivateKey,
        peerPubSpkiBase64: String,
        saltBase64: String,
        chatId: String
    ): ByteArray {
        val peerBytes = Base64.decode(peerPubSpkiBase64, Base64.DEFAULT)
        val peerPub = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(peerBytes))
        val ka = KeyAgreement.getInstance("ECDH")
        ka.init(myPrivateKey)
        ka.doPhase(peerPub, true)
        val shared = ka.generateSecret()
        val salt = Base64.decode(saltBase64, Base64.DEFAULT)
        val info = "MV-CHAT-v1:$chatId".toByteArray(Charsets.UTF_8)
        val root = hkdfSha256(shared, salt, info, 32)
        shared.fill(0)
        return root
    }

    fun computeSafetyFingerprint(rootKey: ByteArray, chatId: String): SafetyFingerprint {
        val md = MessageDigest.getInstance("SHA-256")
        md.update("MV-CHAT-SAFETY:$chatId:".toByteArray(Charsets.UTF_8))
        md.update(rootKey)
        val digest = md.digest()
        val unsigned = ByteBuffer.wrap(digest, 0, 4).int.toLong() and 0xFFFFFFFFL
        val padded = (unsigned % 1_000_000L).toString().padStart(6, '0')
        val identicon = digest.copyOfRange(4, 12).joinToString("") { "%02X".format(it) }
        return SafetyFingerprint("${padded.substring(0, 3)}-${padded.substring(3, 6)}", identicon)
    }

    fun computeAuthTag(rootKey: ByteArray, chatId: String, role: String): String {
        val raw = hmacSha256(rootKey, "MV-CHAT-AUTH:$chatId:$role".toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(raw, Base64.NO_WRAP)
    }

    fun verifyAuthTag(rootKey: ByteArray, chatId: String, role: String, providedBase64: String): Boolean {
        val expected = Base64.decode(computeAuthTag(rootKey, chatId, role), Base64.DEFAULT)
        val provided = try {
            Base64.decode(providedBase64, Base64.DEFAULT)
        } catch (_: Exception) {
            return false
        }
        return MessageDigest.isEqual(expected, provided)
    }

    fun deriveInitialChainKey(rootKey: ByteArray, senderProfileId: String): ByteArray =
        hmacSha256(rootKey, "CHAIN:$senderProfileId".toByteArray(Charsets.UTF_8))

    /** Non-destructive ratchet step: caller MUST zero old chainKey after commit! */
    fun deriveRatchetStep(currentChainKey: ByteArray, seq: Int): RatchetStep {
        val msgKey = hmacSha256(currentChainKey, "MSG:$seq".toByteArray(Charsets.UTF_8))
        val nextChainKey = hmacSha256(currentChainKey, "NEXT:$seq".toByteArray(Charsets.UTF_8))
        return RatchetStep(msgKey, nextChainKey)
    }

    /** Advances symmetric ratchet by 1 step and zeroes previous chainKey in RAM */
    fun advanceRatchet(currentChainKey: ByteArray, seq: Int): RatchetStep {
        val step = deriveRatchetStep(currentChainKey, seq)
        currentChainKey.fill(0)
        return step
    }

    fun encryptPacket(
        msgKey: ByteArray,
        chatId: String,
        senderId: String,
        seq: Int,
        payload: JSONObject
    ): JSONObject {
        val nonce = randomBytes(12)
        val aad = "MV-CHAT-MSG:$chatId:$seq:$senderId".toByteArray(Charsets.UTF_8)
        val plain = payload.toString().toByteArray(Charsets.UTF_8)
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(msgKey, "AES"), GCMParameterSpec(128, nonce))
            cipher.updateAAD(aad)
            val combined = cipher.doFinal(plain)
            val ctLen = combined.size - 16
            val ct = combined.copyOfRange(0, ctLen)
            val tag = combined.copyOfRange(ctLen, combined.size)
            return JSONObject().apply {
                put("protocol", "MV-CHAT-1")
                put("chatId", chatId)
                put("senderId", senderId)
                put("seq", seq)
                put("nonceBase64", Base64.encodeToString(nonce, Base64.NO_WRAP))
                put("tagBase64", Base64.encodeToString(tag, Base64.NO_WRAP))
                put("ciphertextBase64", Base64.encodeToString(ct, Base64.NO_WRAP))
            }
        } finally {
            plain.fill(0)
            msgKey.fill(0)
        }
    }

    fun decryptPacket(msgKey: ByteArray, packet: JSONObject): JSONObject {
        try {
            require(packet.optString("protocol") == "MV-CHAT-1") {
                "Unsupported MV Secret Chat protocol"
            }
            val chatId = packet.getString("chatId")
            val senderId = packet.getString("senderId")
            val seq = packet.getInt("seq")
            val nonce = Base64.decode(packet.getString("nonceBase64"), Base64.DEFAULT)
            val tag = Base64.decode(packet.getString("tagBase64"), Base64.DEFAULT)
            val ct = Base64.decode(packet.getString("ciphertextBase64"), Base64.DEFAULT)
            val combined = ByteArray(ct.size + tag.size)
            System.arraycopy(ct, 0, combined, 0, ct.size)
            System.arraycopy(tag, 0, combined, ct.size, tag.size)
            val aad = "MV-CHAT-MSG:$chatId:$seq:$senderId".toByteArray(Charsets.UTF_8)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(msgKey, "AES"), GCMParameterSpec(128, nonce))
            cipher.updateAAD(aad)
            val plain = cipher.doFinal(combined)
            val parsed = JSONObject(String(plain, Charsets.UTF_8))
            plain.fill(0)
            return parsed
        } finally {
            msgKey.fill(0)
        }
    }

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
}
