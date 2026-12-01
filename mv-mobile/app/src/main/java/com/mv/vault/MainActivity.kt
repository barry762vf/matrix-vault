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
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.fragment.app.FragmentActivity
import com.mv.vault.crypto.BiometricCapability
import com.mv.vault.crypto.BiometricVaultAuth
import com.mv.vault.data.MvFilePayload
import com.mv.vault.data.MvItem
import com.mv.vault.data.MvManifest
import com.mv.vault.data.VaultRepository
import com.mv.vault.sync.MvDropEngine
import com.mv.vault.ui.MvMobileApp
import java.io.File
import java.time.Instant
import java.util.UUID

class MainActivity : FragmentActivity() {
    private lateinit var repo: VaultRepository
    private lateinit var dropEngine: MvDropEngine

    private var screenShieldEnabled by mutableStateOf(true)
    private var autoLockOnLeave by mutableStateOf(true)
    private var inactivityTimeoutSec by mutableIntStateOf(300)
    private var autoPromptBiometric by mutableStateOf(true)

    private var biometricCapability by mutableStateOf(BiometricCapability.UNAVAILABLE)
    private var biometricEnrolled by mutableStateOf(false)

    private var hasCameraPermission by mutableStateOf(false)
    private var hasBluetoothPermission by mutableStateOf(true)
    private var clipboardRemainingSec by mutableIntStateOf(0)

    private var lockSignal by mutableIntStateOf(0)
    private var importedItemState by mutableStateOf<MvItem?>(null)
    private var importedMvDropJson by mutableStateOf<String?>(null)
    private var pendingExportJson: String? = null
    private var suppressNextBackgroundLock = false

    private val clipHandler = Handler(Looper.getMainLooper())
    private var clipTickRunnable: Runnable? = null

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
            refreshPermissions()
        }

    private fun refreshPermissions() {
        hasCameraPermission = ContextCompat.checkSelfPermission(
            this, Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
        hasBluetoothPermission = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(
                this, Manifest.permission.BLUETOOTH_CONNECT
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        biometricCapability = BiometricVaultAuth.checkCapability(this)
        biometricEnrolled = BiometricVaultAuth.isEnrolled(this)
    }

    private fun applyScreenShield(enable: Boolean) {
        screenShieldEnabled = enable
        repo.setScreenShieldEnabled(enable)
        if (enable) {
            window.setFlags(
                WindowManager.LayoutParams.FLAG_SECURE,
                WindowManager.LayoutParams.FLAG_SECURE
            )
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        repo = VaultRepository(applicationContext)
        dropEngine = MvDropEngine(repo)

        screenShieldEnabled = repo.getScreenShieldEnabled()
        autoLockOnLeave = repo.getAutoLockOnLeave()
        inactivityTimeoutSec = repo.getInactivityTimeoutSec()
        autoPromptBiometric = repo.getAutoPromptBiometric()
        applyScreenShield(screenShieldEnabled)

        refreshPermissions()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !hasBluetoothPermission) {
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
                inactivityTimeoutSec = inactivityTimeoutSec,
                autoPromptBiometric = autoPromptBiometric,
                biometricCapability = biometricCapability,
                biometricEnrolled = biometricEnrolled,
                hasCameraPermission = hasCameraPermission,
                hasBluetoothPermission = hasBluetoothPermission,
                clipboardRemainingSec = clipboardRemainingSec,
                onToggleScreenShield = { applyScreenShield(it) },
                onToggleAutoLockOnLeave = {
                    autoLockOnLeave = it
                    repo.setAutoLockOnLeave(it)
                },
                onChangeInactivityTimeout = { sec ->
                    inactivityTimeoutSec = sec
                    repo.setInactivityTimeoutSec(sec)
                },
                onToggleAutoPromptBiometric = { en ->
                    autoPromptBiometric = en
                    repo.setAutoPromptBiometric(en)
                },
                onUnlockWithBiometric = { onUnlocked, onErr ->
                    suppressNextBackgroundLock = true
                    BiometricVaultAuth.promptUnlockWithBiometric(
                        activity = this,
                        onUnlocked = { mvk, blobId ->
                            suppressNextBackgroundLock = false
                            try {
                                val loaded = repo.unlockWithRawMvk(mvk, blobId)
                                mvk.fill(0)
                                onUnlocked(loaded)
                            } catch (e: Exception) {
                                mvk.fill(0)
                                onErr(e.message ?: "Could not decrypt vault")
                            }
                        },
                        onError = { msg ->
                            suppressNextBackgroundLock = false
                            biometricEnrolled = BiometricVaultAuth.isEnrolled(this)
                            onErr(msg)
                        }
                    )
                },
                onToggleBiometricUnlock = { enable, onResult ->
                    if (!enable) {
                        BiometricVaultAuth.clearEnrollment(this)
                        biometricEnrolled = false
                        onResult(false, "Fingerprint unlock disabled & KeyStore key wiped")
                    } else {
                        val exported = repo.exportPrimarySessionForBiometric()
                        if (exported == null) {
                            onResult(false, "Fingerprint unlock requires primary vault unlock")
                        } else {
                            val (mvk, manifestBlobId) = exported
                            suppressNextBackgroundLock = true
                            BiometricVaultAuth.promptEnableBiometric(
                                activity = this,
                                mvk = mvk,
                                manifestBlobId = manifestBlobId,
                                onSuccess = {
                                    mvk.fill(0)
                                    suppressNextBackgroundLock = false
                                    biometricEnrolled = BiometricVaultAuth.isEnrolled(this)
                                    onResult(true, "Fingerprint unlock enabled via hardware KeyStore")
                                },
                                onError = { msg ->
                                    mvk.fill(0)
                                    suppressNextBackgroundLock = false
                                    biometricEnrolled = BiometricVaultAuth.isEnrolled(this)
                                    onResult(false, msg)
                                }
                            )
                        }
                    }
                },
                onCopySensitive = { secret, label -> copySensitiveWithAutoWipe(secret, label) },
                onClearClipboardNow = { clearClipboardImmediate() },
                onPickFileToImport = {
                    suppressNextBackgroundLock = true
                    filePickerLauncher.launch(arrayOf("*/*"))
                },
                onRequestCameraPermission = {
                    suppressNextBackgroundLock = true
                    cameraPermLauncher.launch(Manifest.permission.CAMERA)
                },
                onRequestBluetoothPermission = {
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
                },
                onOpenUrl = { url ->
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    } catch (_: Exception) {}
                },
                onInstallApkFile = { apkFile -> installUpdateApk(apkFile) },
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

    private fun installUpdateApk(apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            suppressNextBackgroundLock = true
            startActivity(
                Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:$packageName")
                )
            )
            return
        }
        val contentUri = FileProvider.getUriForFile(
            this,
            "$packageName.fileprovider",
            apkFile
        )
        suppressNextBackgroundLock = true
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(contentUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(intent)
    }

    override fun onResume() {
        super.onResume()
        refreshPermissions()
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
        clipTickRunnable?.let { clipHandler.removeCallbacks(it) }
        clipTickRunnable = null
        clipboardRemainingSec = 0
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
        clipTickRunnable?.let { clipHandler.removeCallbacks(it) }
        clipboardRemainingSec = 20
        val ticker = object : Runnable {
            override fun run() {
                if (clipboardRemainingSec <= 1) {
                    clearClipboardImmediate()
                } else {
                    clipboardRemainingSec -= 1
                    clipHandler.postDelayed(this, 1000L)
                }
            }
        }
        clipTickRunnable = ticker
        clipHandler.postDelayed(ticker, 1000L)
    }

    override fun onDestroy() {
        dropEngine.stopHostSession()
        repo.lock()
        clearClipboardImmediate()
        super.onDestroy()
    }
}
