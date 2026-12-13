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
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.time.Instant
import java.util.Date
import java.util.Locale
import java.util.UUID

class MainActivity : FragmentActivity() {
    private val activityScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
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
    private var importedItemsState by mutableStateOf<List<MvItem>>(emptyList())
    private var activityToastState by mutableStateOf<String?>(null)
    private var pendingSharedUris by mutableStateOf<List<Uri>>(emptyList())
    private var importedMvDropJson by mutableStateOf<String?>(null)
    private var pendingExportJson: String? = null
    private var pendingCameraFile: File? = null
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

    /** Multi-file streaming encrypted import on Dispatchers.IO (zero UI freeze, zero OOM!) */
    private val filePickerLauncher =
        registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            suppressNextBackgroundLock = false
            if (uris.isNullOrEmpty() || !repo.isUnlocked()) return@registerForActivityResult
            importUrisInBackground(uris)
        }

    /** In-Vault Private Camera Capture (encrypts straight to Vault, shreds cache, zero DCIM gallery!) */
    private val takePrivatePhotoLauncher =
        registerForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
            suppressNextBackgroundLock = false
            val file = pendingCameraFile
            pendingCameraFile = null
            if (!saved || file == null || !file.exists() || !repo.isUnlocked()) {
                try { file?.delete() } catch (_: Exception) {}
                return@registerForActivityResult
            }
            activityScope.launch(Dispatchers.IO) {
                try {
                    val (blobId, size, sha) = file.inputStream().use { repo.storeBlobStream(it) }
                    // Overwrite & shred ephemeral camera cache immediately
                    try {
                        file.writeBytes(ByteArray(file.length().coerceAtMost(8192L).toInt()))
                        file.delete()
                    } catch (_: Exception) {}
                    val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
                    val name = "MV_Scan_$stamp.jpg"
                    val now = Instant.now().toString()
                    val item = MvItem(
                        id = "itm-${UUID.randomUUID().toString().take(12)}",
                        kind = "file",
                        folderId = "fld-photos",
                        title = name,
                        tags = listOf("jpg", "camera"),
                        createdAt = now,
                        updatedAt = now,
                        file = MvFilePayload(blobId, name, "jpg", "image/jpeg", size, sha)
                    )
                    withContext(Dispatchers.Main) {
                        importedItemsState = importedItemsState + item
                    }
                } catch (e: Exception) {
                    try { file.delete() } catch (_: Exception) {}
                    withContext(Dispatchers.Main) {
                        activityToastState = "Private camera capture failed: ${e.message}"
                    }
                }
            }
        }

    /** Encrypted .mvbackup Export via Android SAF */
    private val backupExportLauncher =
        registerForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { uri ->
            suppressNextBackgroundLock = false
            if (uri == null || !repo.isUnlocked()) return@registerForActivityResult
            activityScope.launch(Dispatchers.IO) {
                try {
                    val (count, bytes) = contentResolver.openOutputStream(uri)?.use {
                        repo.exportEncryptedBackup(it)
                    } ?: error("Cannot open backup destination")
                    val mb = "%.2f".format(bytes / 1048576.0)
                    withContext(Dispatchers.Main) {
                        activityToastState = "Encrypted .mvbackup saved ($count blobs · $mb MB)"
                    }
                } catch (e: Exception) {
                    withContext(Dispatchers.Main) {
                        activityToastState = "Backup export failed: ${e.message}"
                    }
                }
            }
        }

    /** Encrypted .mvbackup Restore via Android SAF */
    private val backupRestoreLauncher =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            suppressNextBackgroundLock = false
            if (uri == null) return@registerForActivityResult
            activityScope.launch(Dispatchers.IO) {
                try {
                    val blobs = contentResolver.openInputStream(uri)?.use {
                        repo.importEncryptedBackup(it)
                    } ?: error("Cannot read backup file")
                    withContext(Dispatchers.Main) {
                        biometricEnrolled = BiometricVaultAuth.isEnrolled(this@MainActivity)
                        lockSignal++
                        activityToastState = "Backup restored ($blobs encrypted blobs) — unlock with your password"
                    }
                } catch (e: Exception) {
                    withContext(Dispatchers.Main) {
                        activityToastState = "Restore failed: ${e.message}"
                    }
                }
            }
        }

    private fun importUrisInBackground(uris: List<Uri>) {
        activityScope.launch(Dispatchers.IO) {
            val created = mutableListOf<MvItem>()
            for (uri in uris) {
                try {
                    var displayName = "imported_file"
                    contentResolver.query(uri, null, null, null, null)?.use { c ->
                        val nameIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (c.moveToFirst() && nameIdx >= 0) {
                            displayName = c.getString(nameIdx) ?: displayName
                        }
                    }
                    val mime = contentResolver.getType(uri) ?: "application/octet-stream"
                    val (blobId, size, sha) = contentResolver.openInputStream(uri)?.use {
                        repo.storeBlobStream(it)
                    } ?: continue
                    val ext = displayName.substringAfterLast('.', "bin").lowercase()
                    val now = Instant.now().toString()
                    val folder = when {
                        mime.startsWith("image/") -> "fld-photos"
                        else -> "fld-docs"
                    }
                    created.add(
                        MvItem(
                            id = "itm-${UUID.randomUUID().toString().take(12)}",
                            kind = "file",
                            folderId = folder,
                            title = displayName,
                            tags = listOf(ext),
                            createdAt = now,
                            updatedAt = now,
                            file = MvFilePayload(blobId, displayName, ext, mime, size, sha)
                        )
                    )
                } catch (_: Exception) {}
            }
            if (created.isNotEmpty()) {
                withContext(Dispatchers.Main) {
                    importedItemsState = importedItemsState + created
                }
            }
        }
    }

    private fun handleShareIntent(intent: Intent?) {
        if (intent == null) return
        val action = intent.action
        val uris = mutableListOf<Uri>()
        if (action == Intent.ACTION_SEND) {
            val u: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(Intent.EXTRA_STREAM)
            }
            if (u != null) uris.add(u)
        } else if (action == Intent.ACTION_SEND_MULTIPLE) {
            val list: ArrayList<Uri>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
            }
            if (!list.isNullOrEmpty()) uris.addAll(list)
        }
        if (uris.isNotEmpty()) {
            if (repo.isUnlocked()) {
                importUrisInBackground(uris)
            } else {
                pendingSharedUris = pendingSharedUris + uris
                activityToastState = "Unlock MV Vault to encrypt ${uris.size} shared file(s)"
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
    }

    private fun launchPrivateCameraCapture() {
        if (!hasCameraPermission) {
            suppressNextBackgroundLock = true
            cameraPermLauncher.launch(Manifest.permission.CAMERA)
            activityToastState = "Allow Camera permission, then tap Take Private Photo again"
            return
        }
        try {
            val camDir = File(cacheDir, "camera").apply { mkdirs() }
            val outFile = File(camDir, "mv_cap_${System.currentTimeMillis()}.jpg")
            pendingCameraFile = outFile
            val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", outFile)
            suppressNextBackgroundLock = true
            takePrivatePhotoLauncher.launch(uri)
        } catch (e: Exception) {
            suppressNextBackgroundLock = false
            activityToastState = "Camera unavailable: ${e.message}"
        }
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
        handleShareIntent(intent)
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
        handleShareIntent(intent)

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
                onCapturePrivatePhoto = { launchPrivateCameraCapture() },
                onExportEncryptedBackup = {
                    val stamp = SimpleDateFormat("yyyyMMdd", Locale.US).format(Date())
                    suppressNextBackgroundLock = true
                    backupExportLauncher.launch("MV-Vault-Backup-$stamp.mvbackup")
                },
                onRestoreEncryptedBackup = {
                    suppressNextBackgroundLock = true
                    backupRestoreLauncher.launch(arrayOf("*/*"))
                },
                onVaultUnlockedCallback = {
                    val queued = pendingSharedUris
                    if (queued.isNotEmpty() && repo.isUnlocked()) {
                        pendingSharedUris = emptyList()
                        importUrisInBackground(queued)
                    }
                },
                externalToast = activityToastState,
                onExternalToastConsumed = { activityToastState = null },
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
                externalImportedItems = importedItemsState,
                onExternalImportsConsumed = { importedItemsState = emptyList() },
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
        handleShareIntent(intent)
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
        activityScope.cancel()
        dropEngine.stopHostSession()
        repo.lock()
        clearClipboardImmediate()
        super.onDestroy()
    }
}
