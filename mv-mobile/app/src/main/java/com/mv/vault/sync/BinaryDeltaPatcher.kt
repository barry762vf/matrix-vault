package com.mv.vault.sync

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.zip.GZIPInputStream

/**
 * MVPTCH01 Streaming Binary Differential Patcher for Android.
 *
 * Reconstructs an updated APK directly on-device from the installed base APK
 * (`context.applicationInfo.sourceDir`) + a compact `.mvpatch` stream (~3-13 MB vs 36 MB),
 * verifying exact SHA-256 of both the input base APK and reconstructed target APK.
 */
object BinaryDeltaPatcher {
    private const val MAGIC = "MVPTCH01"
    private const val IO_BUF = 64 * 1024

    fun sha256File(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(IO_BUF)
        FileInputStream(file).use { fis ->
            while (true) {
                val n = fis.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun applyPatch(
        baseApk: File,
        patchFile: File,
        outputApk: File,
        expectedTargetSha256: String?,
        onProgress: (Float) -> Unit
    ) {
        require(baseApk.exists()) { "Installed base APK not accessible" }
        val actualBaseSha = sha256File(baseApk)

        outputApk.parentFile?.mkdirs()
        if (outputApk.exists()) outputApk.delete()

        val buf = ByteArray(IO_BUF)
        val outHash = MessageDigest.getInstance("SHA-256")
        var bytesWritten = 0L

        try {
            GZIPInputStream(BufferedInputStream(FileInputStream(patchFile), IO_BUF), IO_BUF).use { gz ->
                val dis = DataInputStream(gz)
                val magicBytes = ByteArray(8)
                dis.readFully(magicBytes)
                require(String(magicBytes, Charsets.US_ASCII) == MAGIC) {
                    "Invalid MVPTCH01 delta patch header"
                }

                val baseShaBytes = ByteArray(32).also { dis.readFully(it) }
                val targetShaBytes = ByteArray(32).also { dis.readFully(it) }
                val targetSize = dis.readLong()

                val expectedBaseSha = baseShaBytes.joinToString("") { "%02x".format(it) }
                val expectedPatchTargetSha = targetShaBytes.joinToString("") { "%02x".format(it) }
                require(actualBaseSha.equals(expectedBaseSha, ignoreCase = true)) {
                    "Installed APK does not match delta base (use full update fallback)"
                }

                RandomAccessFile(baseApk, "r").use { raf ->
                    BufferedOutputStream(FileOutputStream(outputApk), IO_BUF).use { out ->
                        loop@ while (true) {
                            when (val op = dis.read()) {
                                -1, 0 -> break@loop
                                1 -> {
                                    // OP_COPY: int64 BE offset + int32 BE length
                                    val oldOffset = dis.readLong()
                                    val len = dis.readInt()
                                    require(len >= 0) { "Invalid copy length" }
                                    raf.seek(oldOffset)
                                    var rem = len
                                    while (rem > 0) {
                                        val chunk = minOf(rem, buf.size)
                                        raf.readFully(buf, 0, chunk)
                                        out.write(buf, 0, chunk)
                                        outHash.update(buf, 0, chunk)
                                        bytesWritten += chunk
                                        rem -= chunk
                                    }
                                }
                                2 -> {
                                    // OP_INSERT: int32 BE length + literal bytes
                                    val len = dis.readInt()
                                    require(len >= 0) { "Invalid insert length" }
                                    var rem = len
                                    while (rem > 0) {
                                        val chunk = minOf(rem, buf.size)
                                        dis.readFully(buf, 0, chunk)
                                        out.write(buf, 0, chunk)
                                        outHash.update(buf, 0, chunk)
                                        bytesWritten += chunk
                                        rem -= chunk
                                    }
                                }
                                else -> throw IllegalArgumentException("Unknown delta opcode $op")
                            }
                            if (targetSize > 0) {
                                onProgress((bytesWritten.toFloat() / targetSize.toFloat()).coerceIn(0f, 0.99f))
                            }
                        }
                        out.flush()
                    }
                }

                require(bytesWritten == targetSize) {
                    "Patched APK size mismatch ($bytesWritten != $targetSize)"
                }
                val actualTargetSha = outHash.digest().joinToString("") { "%02x".format(it) }
                require(actualTargetSha.equals(expectedPatchTargetSha, ignoreCase = true)) {
                    "Patched APK SHA-256 verification failed"
                }
                if (!expectedTargetSha256.isNullOrBlank()) {
                    require(actualTargetSha.equals(expectedTargetSha256, ignoreCase = true)) {
                        "Patched APK does not match release checksum"
                    }
                }
            }
            onProgress(1f)
        } catch (e: Exception) {
            if (outputApk.exists()) outputApk.delete()
            throw e
        }
    }
}
