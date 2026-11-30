package com.mv.vault.crypto

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

enum class BiometricCapability {
    STRONG_HARDWARE,
    DEVICE_CREDENTIAL_FALLBACK,
    UNAVAILABLE
}

/**
 * Hardware-Backed Zero-Knowledge Biometric Vault Unlock via AndroidKeyStore TEE/StrongBox.
 *
 * - Never stores plaintext Master Password on disk.
 * - Wraps the primary vault MVK inside an AES-256-GCM key bound to OS biometric hardware.
 * - Automatically invalidates the hardware key if new fingerprints are enrolled on the device.
 */
object BiometricVaultAuth {
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private const val KEY_ALIAS = "mv_vault_bio_kek_v1"
    private const val BIO_FILE = "bio_slot.json"

    private fun bioSlotFile(context: Context): File =
        File(File(context.filesDir, "mv_vault").apply { mkdirs() }, BIO_FILE)

    fun checkCapability(context: Context): BiometricCapability {
        val bm = BiometricManager.from(context)
        if (bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) ==
            BiometricManager.BIOMETRIC_SUCCESS
        ) {
            return BiometricCapability.STRONG_HARDWARE
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val res = bm.canAuthenticate(
                BiometricManager.Authenticators.BIOMETRIC_WEAK or
                    BiometricManager.Authenticators.DEVICE_CREDENTIAL
            )
            if (res == BiometricManager.BIOMETRIC_SUCCESS) {
                return BiometricCapability.DEVICE_CREDENTIAL_FALLBACK
            }
        }
        return BiometricCapability.UNAVAILABLE
    }

    fun isEnrolled(context: Context): Boolean {
        val file = bioSlotFile(context)
        if (!file.exists()) return false
        return try {
            val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            ks.containsAlias(KEY_ALIAS)
        } catch (_: Exception) {
            false
        }
    }

    fun clearEnrollment(context: Context) {
        val file = bioSlotFile(context)
        if (file.exists()) {
            try {
                val len = file.length().toInt().coerceIn(64, 4096)
                val noise = ByteArray(len).also { SecureRandom().nextBytes(it) }
                file.writeBytes(noise)
                file.writeBytes(ByteArray(len))
            } catch (_: Exception) {}
            try { file.delete() } catch (_: Exception) {}
        }
        try {
            val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            if (ks.containsAlias(KEY_ALIAS)) {
                ks.deleteEntry(KEY_ALIAS)
            }
        } catch (_: Exception) {}
    }

    private fun generateFreshKey(capability: BiometricCapability): SecretKey {
        try {
            val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS)
        } catch (_: Exception) {}

        val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val builder = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (capability == BiometricCapability.STRONG_HARDWARE) {
                builder.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
            } else {
                builder.setUserAuthenticationParameters(
                    15,
                    KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL
                )
            }
        }

        kg.init(builder.build())
        return kg.generateKey()
    }

    private fun getExistingKey(): SecretKey? {
        return try {
            val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            ks.getKey(KEY_ALIAS, null) as? SecretKey
        } catch (_: Exception) {
            null
        }
    }

    fun promptEnableBiometric(
        activity: FragmentActivity,
        mvk: ByteArray,
        manifestBlobId: String,
        onSuccess: () -> Unit,
        onError: (String) -> Unit
    ) {
        val cap = checkCapability(activity)
        if (cap == BiometricCapability.UNAVAILABLE) {
            onError("No fingerprint sensor or device lock enrolled on this phone.")
            return
        }

        val secretKey = try {
            generateFreshKey(cap)
        } catch (e: Exception) {
            onError("Hardware Keystore setup failed: ${e.message}")
            return
        }

        val executor = ContextCompat.getMainExecutor(activity)

        fun persistSlot(cipher: Cipher, mode: String) {
            val payloadBytes = JSONObject().apply {
                put("mvkBase64", MvVaultCrypto.b64Encode(mvk))
                put("manifestBlobId", manifestBlobId)
                put("mode", mode)
            }.toString().toByteArray(Charsets.UTF_8)
            try {
                val ct = cipher.doFinal(payloadBytes)
                val iv = cipher.iv
                val slotJson = JSONObject().apply {
                    put("mode", mode)
                    put("ivBase64", Base64.encodeToString(iv, Base64.NO_WRAP))
                    put("ctBase64", Base64.encodeToString(ct, Base64.NO_WRAP))
                }.toString()
                bioSlotFile(activity).writeText(slotJson)
            } finally {
                payloadBytes.fill(0)
            }
        }

        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                try {
                    if (cap == BiometricCapability.STRONG_HARDWARE) {
                        val cipher = result.cryptoObject?.cipher
                            ?: error("Hardware CryptoObject missing")
                        persistSlot(cipher, "strong")
                    } else {
                        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
                            init(Cipher.ENCRYPT_MODE, secretKey)
                        }
                        persistSlot(cipher, "credential")
                    }
                    onSuccess()
                } catch (e: Exception) {
                    clearEnrollment(activity)
                    onError("Could not bind biometric slot: ${e.message}")
                }
            }

            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                if (errorCode != BiometricPrompt.ERROR_NEGATIVE_BUTTON &&
                    errorCode != BiometricPrompt.ERROR_USER_CANCELED
                ) {
                    clearEnrollment(activity)
                }
                onError(errString.toString())
            }

            override fun onAuthenticationFailed() {
                // System prompt keeps listening until success or max attempts
            }
        }

        val prompt = BiometricPrompt(activity, executor, callback)

        if (cap == BiometricCapability.STRONG_HARDWARE) {
            try {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
                    init(Cipher.ENCRYPT_MODE, secretKey)
                }
                val info = BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Enable Fingerprint Unlock")
                    .setSubtitle("Bind MV Vault to your phone's hardware fingerprint")
                    .setNegativeButtonText("Cancel")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .build()
                prompt.authenticate(info, BiometricPrompt.CryptoObject(cipher))
            } catch (e: Exception) {
                clearEnrollment(activity)
                onError("Biometric cipher initialization failed: ${e.message}")
            }
        } else {
            val info = BiometricPrompt.PromptInfo.Builder()
                .setTitle("Enable Lock-Screen Unlock")
                .setSubtitle("Bind MV Vault to your device fingerprint or screen lock")
                .setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_WEAK or
                        BiometricManager.Authenticators.DEVICE_CREDENTIAL
                )
                .build()
            prompt.authenticate(info)
        }
    }

    fun promptUnlockWithBiometric(
        activity: FragmentActivity,
        onUnlocked: (ByteArray, String) -> Unit,
        onError: (String) -> Unit
    ) {
        val file = bioSlotFile(activity)
        val key = getExistingKey()
        if (!file.exists() || key == null) {
            clearEnrollment(activity)
            onError("Fingerprint unlock is not enrolled yet. Unlock with Master Password once and enable it in Settings.")
            return
        }

        val slot = try {
            JSONObject(file.readText())
        } catch (_: Exception) {
            clearEnrollment(activity)
            onError("Biometric slot corrupted — please unlock with Master Password.")
            return
        }

        val mode = slot.optString("mode", "strong")
        val iv = Base64.decode(slot.getString("ivBase64"), Base64.DEFAULT)
        val ct = Base64.decode(slot.getString("ctBase64"), Base64.DEFAULT)
        val executor = ContextCompat.getMainExecutor(activity)

        fun decodePayload(cipher: Cipher) {
            val plain = cipher.doFinal(ct)
            try {
                val obj = JSONObject(String(plain, Charsets.UTF_8))
                val mvk = MvVaultCrypto.b64Decode(obj.getString("mvkBase64"))
                val manifestBlobId = obj.getString("manifestBlobId")
                onUnlocked(mvk, manifestBlobId)
            } finally {
                plain.fill(0)
            }
        }

        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                try {
                    if (mode == "strong") {
                        val cipher = result.cryptoObject?.cipher
                            ?: error("Hardware CryptoObject missing")
                        decodePayload(cipher)
                    } else {
                        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
                            init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
                        }
                        decodePayload(cipher)
                    }
                } catch (e: KeyPermanentlyInvalidatedException) {
                    clearEnrollment(activity)
                    onError("Phone fingerprints changed — please unlock with your Master Password once and re-enable Fingerprint Unlock.")
                } catch (e: Exception) {
                    onError("Biometric decryption failed: ${e.message}")
                }
            }

            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                onError(errString.toString())
            }

            override fun onAuthenticationFailed() {
                // Keep listening until OS rejects or user cancels
            }
        }

        val prompt = BiometricPrompt(activity, executor, callback)

        if (mode == "strong") {
            try {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
                    init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
                }
                val info = BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Unlock MV Vault")
                    .setSubtitle("Verify fingerprint to decrypt your vault")
                    .setNegativeButtonText("Use Password")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .build()
                prompt.authenticate(info, BiometricPrompt.CryptoObject(cipher))
            } catch (_: KeyPermanentlyInvalidatedException) {
                clearEnrollment(activity)
                onError("Phone fingerprints changed — please unlock with your Master Password once and re-enable Fingerprint Unlock.")
            } catch (e: Exception) {
                onError("Biometric unlock unavailable: ${e.message}")
            }
        } else {
            val info = BiometricPrompt.PromptInfo.Builder()
                .setTitle("Unlock MV Vault")
                .setSubtitle("Verify fingerprint or screen lock to decrypt your vault")
                .setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_WEAK or
                        BiometricManager.Authenticators.DEVICE_CREDENTIAL
                )
                .build()
            prompt.authenticate(info)
        }
    }
}
