package com.mv.vault

import android.Manifest
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.provider.OpenableColumns
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import com.mv.vault.data.MvFilePayload
import com.mv.vault.data.MvItem
import com.mv.vault.data.VaultRepository
import com.mv.vault.sync.MvDropEngine
import com.mv.vault.ui.MvMobileApp
import java.time.Instant
import java.util.UUID

class MainActivity : ComponentActivity() {
    private lateinit var repo: VaultRepository
    private lateinit var dropEngine: MvDropEngine

    private var screenShieldEnabled by mutableStateOf(true)
    private var autoLockOnLeave by mutableStateOf(true)
    private var hasCameraPermission by mutableStateOf(false)
    private var lockSignal by mutableIntStateOf(0)
    private var importedItemState by mutableStateOf<MvItem?>(null)
    private var importedMvDropJson by mutableStateOf<String?>(null)
    private var pendingExportJson: String? = null
    private var suppressNextBackgroundLock = false

    private val clipHandler = Handler(Looper.getMainLooper())
    private var clipClearRunnable: Runnable? = null

    private val mvDropImportLauncher =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            suppressNextBackgroundLock = false
            if (uri == null || !repo.isUnlocked()) return@registerForActivityResult
            try {
                val text = contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
                if (!text.isNullOrBlank()) importedMvDropJson = text
            } catch (_: Exception) {}
        }

    private val mvDropExportLauncher =
        registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
            suppressNextBackgroundLock = false
            val payload = pendingExportJson
            pendingExportJson = null
            if (uri == null || payload == null) return@registerForActivityResult
            try {
                contentResolver.openOutputStream(uri)?.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
            } catch (_: Exception) {}
        }

    private val filePickerLauncher =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            suppressNextBackgroundLock = false
            if (uri == null || !repo.isUnlocked()) return@registerForActivityResult
            try {
                var displayName = "imported_file"
                contentResolver.query(uri, null, null, null, null)?.use { c ->
                    val nameIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (c.moveToFirst() && nameIdx >= 0) {
                        displayName = c.getString(nameIdx) ?: displayName
                    }
                }
                val mime = contentResolver.getType(uri) ?: "application/octet-stream"
                val raw = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return@registerForActivityResult
                val (blobId, size, sha) = repo.storeBlob(raw)
                raw.fill(0)
                val ext = displayName.substringAfterLast('.', "bin").lowercase()
                val now = Instant.now().toString()
                importedItemState = MvItem(
                    id = "itm-${UUID.randomUUID().toString().take(12)}",
                    kind = "file",
                    folderId = if (mime.startsWith("image/")) "fld-photos" else "fld-docs",
                    title = displayName,
                    tags = listOf(ext),
                    createdAt = now,
                    updatedAt = now,
                    file = MvFilePayload(blobId, displayName, ext, mime, size, sha)
                )
            } catch (_: Exception) {}
        }

    private val cameraPermLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            suppressNextBackgroundLock = false
            hasCameraPermission = granted
        }

    private val btPermLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
            suppressNextBackgroundLock = false
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
        )

        repo = VaultRepository(applicationContext)
        dropEngine = MvDropEngine(repo)
        hasCameraPermission = ContextCompat.checkSelfPermission(
            this, Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            suppressNextBackgroundLock = true
            btPermLauncher.launch(
                arrayOf(
                    Manifest.permission.BLUETOOTH_CONNECT,
                    Manifest.permission.BLUETOOTH_SCAN,
                    Manifest.permission.BLUETOOTH_ADVERTISE
                )
            )
        }

        setContent {
            MvMobileApp(
                repo = repo,
                dropEngine = dropEngine,
                lockSignal = lockSignal,
                screenShieldEnabled = screenShieldEnabled,
                autoLockOnLeave = autoLockOnLeave,
                onToggleScreenShield = { enable ->
                    screenShieldEnabled = enable
                    if (enable) {
                        window.setFlags(
                            WindowManager.LayoutParams.FLAG_SECURE,
                            WindowManager.LayoutParams.FLAG_SECURE
                        )
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                    }
                },
                onToggleAutoLockOnLeave = { autoLockOnLeave = it },
                onCopySensitive = { secret, label -> copySensitiveWithAutoWipe(secret, label) },
                onPickFileToImport = {
                    suppressNextBackgroundLock = true
                    filePickerLauncher.launch(arrayOf("*/*"))
                },
                onRequestCameraPermission = {
                    suppressNextBackgroundLock = true
                    cameraPermLauncher.launch(Manifest.permission.CAMERA)
                },
                hasCameraPermission = hasCameraPermission,
                onOpenUrl = { url ->
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    } catch (_: Exception) {}
                },
                externalImportedItem = importedItemState,
                onExternalImportConsumed = { importedItemState = null },
                importedMvDropJson = importedMvDropJson,
                onImportedMvDropConsumed = { importedMvDropJson = null },
                onPickMvDropFileToImport = {
                    suppressNextBackgroundLock = true
                    mvDropImportLauncher.launch(arrayOf("*/*"))
                },
                onSaveMvDropFile = { suggestedName, jsonContent ->
                    pendingExportJson = jsonContent
                    suppressNextBackgroundLock = true
                    mvDropExportLauncher.launch(suggestedName)
                }
            )
        }
    }

    /** Instant Zero-Knowledge Auto-Lock whenever someone leaves MV Mobile or locks the screen! */
    override fun onStop() {
        super.onStop()
        if (autoLockOnLeave && !suppressNextBackgroundLock && !isChangingConfigurations && repo.isUnlocked()) {
            dropEngine.stopHostSession()
            repo.lock()
            clearClipboardImmediate()
            lockSignal++
        }
    }

    private fun clearClipboardImmediate() {
        clipClearRunnable?.let { clipHandler.removeCallbacks(it) }
        try {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                cm.clearPrimaryClip()
            } else {
                cm.setPrimaryClip(ClipData.newPlainText("", ""))
            }
        } catch (_: Exception) {}
    }

    private fun copySensitiveWithAutoWipe(secret: String, label: String) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = ClipData.newPlainText(label, secret).apply {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                description.extras = PersistableBundle().apply {
                    putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
                }
            }
        }
        cm.setPrimaryClip(clip)
        clipClearRunnable?.let { clipHandler.removeCallbacks(it) }
        val r = Runnable { clearClipboardImmediate() }
        clipClearRunnable = r
        clipHandler.postDelayed(r, 20_000L)
    }

    override fun onDestroy() {
        dropEngine.stopHostSession()
        repo.lock()
        super.onDestroy()
    }
}
