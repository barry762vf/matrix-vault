package com.mv.vault.crypto

/**
 * JNI Bridge into MV's compiled Native Rust Cryptographic Core (mv-core-rs / libmv_core.so).
 * Provides memory-safe AES-256-GCM, PBKDF2-SHA256, HKDF-SHA256, HMAC-SHA256, and Zeroize key scrubbing.
 */
object RustCryptoBridge {
    val isNativeLoaded: Boolean = try {
        System.loadLibrary("mv_core")
        true
    } catch (_: Throwable) {
        false
    }

    fun engineLabel(): String = if (isNativeLoaded) {
        try {
            nativeEngineVersion()
        } catch (_: Throwable) {
            "Rust Native Core v1.1.0"
        }
    } else {
        "JVM Fallback Crypto v1.1.0"
    }

    external fun nativeEngineVersion(): String
    external fun nativeDerivePbkdf2(password: String, salt: ByteArray, iterations: Int): ByteArray
    external fun nativeEncryptAesGcm(key: ByteArray, plaintext: ByteArray, aad: ByteArray): ByteArray
    external fun nativeDecryptAesGcm(key: ByteArray, framed: ByteArray, aad: ByteArray): ByteArray
    external fun nativeHkdfSha256(ikm: ByteArray, salt: ByteArray, info: ByteArray, outLen: Int): ByteArray
    external fun nativeHmacSha256(key: ByteArray, data: ByteArray): ByteArray
    external fun nativeSha256Hex(data: ByteArray): String
}
