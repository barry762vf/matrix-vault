package com.mv.vault.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.LruCache
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.ui.graphics.ImageBitmap
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.DriveFileMove
import androidx.compose.material.icons.automirrored.filled.InsertDriveFile
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogProperties
import com.mv.vault.R
import com.mv.vault.autofill.MvAutofillVaultCache
import com.mv.vault.crypto.BiometricCapability
import com.mv.vault.crypto.MvVaultCrypto
import com.mv.vault.data.*
import com.mv.vault.sync.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.util.UUID

/** Zero-knowledge in-memory thumbnail cache (wiped immediately on vault lock). */
object MobileThumbCache {
    private val cache = LruCache<String, ImageBitmap>(48)
    fun get(key: String): ImageBitmap? = synchronized(cache) { cache.get(key) }
    fun put(key: String, bmp: ImageBitmap) {
        synchronized(cache) { cache.put(key, bmp) }
    }
    fun clear() {
        synchronized(cache) { cache.evictAll() }
    }
}

enum class MvTab(val label: String) {
    OVERVIEW("Vault"),
    PASSWORDS("Passwords"),
    FINANCE("Money"),
    CHAT("Chat"),
    PEOPLE("People"),
    NOTES("Notes"),
    INTEL("Map"),
    DROP("Sync")
}

@Composable
fun MvMobileApp(
    repo: VaultRepository,
    dropEngine: MvDropEngine,
    lockSignal: Int,
    screenShieldEnabled: Boolean,
    autoLockOnLeave: Boolean,
    inactivityTimeoutSec: Int,
    autoPromptBiometric: Boolean,
    biometricCapability: BiometricCapability,
    biometricEnrolled: Boolean,
    hasCameraPermission: Boolean,
    hasBluetoothPermission: Boolean,
    clipboardRemainingSec: Int,
    onToggleScreenShield: (Boolean) -> Unit,
    onToggleAutoLockOnLeave: (Boolean) -> Unit,
    onChangeInactivityTimeout: (Int) -> Unit,
    onToggleAutoPromptBiometric: (Boolean) -> Unit,
    onUnlockWithBiometric: ((MvManifest) -> Unit, (String) -> Unit) -> Unit,
    onToggleBiometricUnlock: (Boolean, (Boolean, String) -> Unit) -> Unit,
    onCopySensitive: (String, String) -> Unit,
    onClearClipboardNow: () -> Unit,
    onPickFileToImport: () -> Unit,
    onCapturePrivatePhoto: () -> Unit = {},
    onExportEncryptedBackup: () -> Unit = {},
    onRestoreEncryptedBackup: () -> Unit = {},
    onVaultUnlockedCallback: () -> Unit = {},
    externalToast: String? = null,
    onExternalToastConsumed: () -> Unit = {},
    onRequestCameraPermission: () -> Unit,
    onRequestBluetoothPermission: () -> Unit,
    onOpenUrl: (String) -> Unit,
    onInstallApkFile: (java.io.File) -> Unit,
    externalImportedItems: List<MvItem> = emptyList(),
    onExternalImportsConsumed: () -> Unit = {},
    importedMvDropJson: String? = null,
    onImportedMvDropConsumed: () -> Unit = {},
    onPickMvDropFileToImport: () -> Unit = {},
    onSaveMvDropFile: (String, String) -> Unit = { _, _ -> }
) {
    var themeId by remember { mutableStateOf("phosphor-green") }
    var fxIntensity by remember { mutableFloatStateOf(0.24f) }
    val palette = remember(themeId) { MV_THEMES.firstOrNull { it.id == themeId } ?: MV_THEMES[0] }

    var manifest by remember { mutableStateOf<MvManifest?>(null) }
    var activeTab by remember { mutableStateOf(MvTab.OVERVIEW) }
    var activeFolderId by remember { mutableStateOf<String?>(null) }
    var starredOnly by remember { mutableStateOf(false) }
    var unlockedFolderIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var pinUnlockFolder by remember { mutableStateOf<MvFolder?>(null) }

    var toastMsg by remember { mutableStateOf<String?>(null) }
    var viewerItem by remember { mutableStateOf<MvItem?>(null) }
    var showCreateStudio by remember { mutableStateOf(false) }
    var showSettingsModal by remember { mutableStateOf(false) }
    var showTrashModal by remember { mutableStateOf(false) }
    var showPatchNotesModal by remember { mutableStateOf(false) }
    var patchNotesAutoOpened by remember { mutableStateOf(false) }
    var showQrScanner by remember { mutableStateOf(false) }
    var qrNeedsCode by remember { mutableStateOf<ParsedQrDrop?>(null) }
    var pendingMvDropFileJson by remember { mutableStateOf<String?>(null) }

    val appContext = LocalContext.current
    val chatEngine = remember(appContext, repo) { MvChatEngine(appContext, repo) }
    val liveChatState by chatEngine.state.collectAsState()
    val uiPrefs = remember(appContext) { appContext.getSharedPreferences("mv_ui_prefs", Context.MODE_PRIVATE) }
    var autoCheckUpdates by remember { mutableStateOf(uiPrefs.getBoolean("auto_check_updates", true)) }
    var updateNotificationsEnabled by remember { mutableStateOf(uiPrefs.getBoolean("update_notifications_enabled", true)) }
    var availableUpdateVersion by remember { mutableStateOf<String?>(null) }
    var trustedPeers by remember { mutableStateOf(TrustedPeerStore.list(appContext)) }

    // MV Drop reactive state
    var dropSession by remember { mutableStateOf<MobileDropSession?>(null) }
    var pairedBanner by remember { mutableStateOf<Pair<String, String>?>(null) }
    var pendingDrop by remember { mutableStateOf<PendingMobileDrop?>(null) }
    var lastSyncBanner by remember { mutableStateOf<String?>(null) }
    var transferProgress by remember { mutableStateOf(TransferProgressState("idle")) }
    var syncDirection by remember { mutableStateOf("both") }
    var askBeforeReceiving by remember { mutableStateOf(false) }
    var syncingNow by remember { mutableStateOf(false) }
    var lastInteractionMs by remember { mutableLongStateOf(System.currentTimeMillis()) }

    // Item & Folder Management Dialogs
    var confirmDeleteItem by remember { mutableStateOf<MvItem?>(null) }
    var renameItemTarget by remember { mutableStateOf<MvItem?>(null) }
    var moveItemTarget by remember { mutableStateOf<MvItem?>(null) }
    var renameFolderTarget by remember { mutableStateOf<MvFolder?>(null) }
    var confirmDeleteFolder by remember { mutableStateOf<MvFolder?>(null) }
    var createFolderDialogOpen by remember { mutableStateOf(false) }

    LaunchedEffect(importedMvDropJson) {
        if (!importedMvDropJson.isNullOrBlank()) {
            pendingMvDropFileJson = importedMvDropJson
            onImportedMvDropConsumed()
        }
    }

    val scope = rememberCoroutineScope()

    fun showToast(msg: String) {
        toastMsg = msg
        scope.launch {
            delay(3200)
            if (toastMsg == msg) toastMsg = null
        }
    }

    fun persist(next: MvManifest) {
        manifest = next
        repo.saveManifest(next)
        MvAutofillVaultCache.updateFromManifest(next)
    }

    // Sync Autofill RAM cache, process Share-Sheet queue, due-date check, patch notes, & GitHub Releases check
    LaunchedEffect(manifest != null) {
        MvAutofillVaultCache.updateFromManifest(manifest)
        if (manifest != null) {
            onVaultUnlockedCallback()
            // Offline Due-Date Alert on unlock for overdue / due-today debts!
            val todayIso = java.time.LocalDate.now().toString()
            val dueDebts = manifest!!.items.filter { it ->
                it.deletedAt == null && it.kind == "finance" && it.finance != null && !it.finance.settled &&
                    it.finance.dueDate.isNotBlank() && it.finance.dueDate <= todayIso
            }
            if (dueDebts.isNotEmpty()) {
                showToast("${dueDebts.size} debt entry(ies) due today or overdue in Money tab")
            }
            val seen = uiPrefs.getString("last_seen_patch_notes_android", null)
            if (seen != GitHubUpdater.CURRENT_VERSION) {
                patchNotesAutoOpened = true
                showPatchNotesModal = true
            }
            if (autoCheckUpdates) {
                try {
                    val upd = GitHubUpdater.checkLatestRelease(appContext)
                    if (upd.updateAvailable) {
                        availableUpdateVersion = upd.latestVersion
                        showToast("MV Mobile v${upd.latestVersion} ready — open Settings to update")
                        val canNotify = updateNotificationsEnabled && (
                            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                                ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
                            )
                        if (canNotify) {
                            val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                            val chId = "mv_updates"
                            nm.createNotificationChannel(
                                NotificationChannel(chId, "MV Updates", NotificationManager.IMPORTANCE_DEFAULT)
                            )
                            val body = if (upd.deltaPatchUrl != null && upd.deltaPatchSize > 0L) {
                                "Smart Delta (${"%.1f".format(upd.deltaPatchSize / 1048576.0)} MB) ready in Settings."
                            } else {
                                "Tap Settings inside MV Vault to install v${upd.latestVersion}."
                            }
                            val notif = NotificationCompat.Builder(appContext, chId)
                                .setSmallIcon(R.drawable.mv_logo)
                                .setContentTitle("MV Vault v${upd.latestVersion} Available")
                                .setContentText(body)
                                .setAutoCancel(true)
                                .build()
                            nm.notify(1601, notif)
                        }
                    }
                } catch (_: Exception) {}
            }
        }
    }

    fun lockVaultImmediate(reason: String? = null) {
        dropEngine.stopHostSession()
        chatEngine.stop()
        dropSession = null
        showQrScanner = false
        viewerItem = null
        showSettingsModal = false
        showTrashModal = false
        showPatchNotesModal = false
        showCreateStudio = false
        unlockedFolderIds = emptySet()
        MobileThumbCache.clear()
        MvAutofillVaultCache.clear()
        onClearClipboardNow()
        repo.lock()
        manifest = null
        if (!reason.isNullOrBlank()) showToast(reason)
    }

    // Inactivity Auto-Lock Watchdog
    LaunchedEffect(manifest != null, inactivityTimeoutSec) {
        if (manifest == null || inactivityTimeoutSec <= 0) return@LaunchedEffect
        while (manifest != null) {
            delay(5000L)
            val idleMs = System.currentTimeMillis() - lastInteractionMs
            if (idleMs >= inactivityTimeoutSec * 1000L) {
                lockVaultImmediate("Auto-locked after ${inactivityTimeoutSec / 60}m inactivity")
                break
            }
        }
    }

    // Instant Auto-Lock when leaving the app (triggered by MainActivity.onStop!)
    LaunchedEffect(lockSignal) {
        if (lockSignal > 0 && manifest != null) {
            lockVaultImmediate()
        }
    }

    // Consume multi-imported files from phone gallery/documents/camera/share-sheet
    LaunchedEffect(externalImportedItems) {
        val cur = manifest
        if (externalImportedItems.isNotEmpty() && cur != null) {
            persist(cur.copy(items = externalImportedItems + cur.items))
            val count = externalImportedItems.size
            val firstTitle = externalImportedItems.first().title
            onExternalImportsConsumed()
            showToast(
                if (count == 1) "Encrypted \"$firstTitle\" via Rust Core"
                else "Encrypted $count files into MV Vault"
            )
        }
    }

    LaunchedEffect(externalToast) {
        if (!externalToast.isNullOrBlank()) {
            showToast(externalToast)
            onExternalToastConsumed()
        }
    }

    /** Idempotent O(1) LWW merge matching PC mvDropServer.ts (zero index-shift bugs!) */
    fun mergeIncomingDrop(cur: MvManifest, drop: PendingMobileDrop): Pair<MvManifest, Int> {
        val existingFolders = cur.folders.associateBy { it.id }.toMutableMap()
        for (f in drop.folders) {
            if (!existingFolders.containsKey(f.id)) existingFolders[f.id] = f
        }

        val byId = LinkedHashMap<String, MvItem>()
        cur.items.forEach { byId[it.id] = it }
        val newlyAdded = mutableListOf<MvItem>()
        var mergedCount = 0

        for (incoming in drop.items) {
            val existing = byId[incoming.id]
            if (existing != null && incoming.updatedAt <= existing.updatedAt) {
                continue
            }
            val finalItem = if (incoming.kind == "file" && incoming.file != null) {
                val b64 = drop.blobsBase64[incoming.file.blobId]
                if (b64 != null) {
                    val raw = MvVaultCrypto.b64Decode(b64)
                    val (newBlobId, size, sha) = repo.storeBlob(raw)
                    raw.fill(0)
                    incoming.copy(file = incoming.file.copy(blobId = newBlobId, size = size, sha256 = sha))
                } else incoming
            } else incoming

            if (existing != null) {
                byId[finalItem.id] = finalItem
            } else {
                byId[finalItem.id] = finalItem
                newlyAdded.add(finalItem)
            }
            mergedCount++
        }

        val updatedExisting = cur.items.map { byId[it.id] ?: it }
        val finalItems = newlyAdded + updatedExisting
        return cur.copy(folders = existingFolders.values.toList(), items = finalItems) to mergedCount
    }

    fun executeQrAutoSync(parsed: ParsedQrDrop, pairingCode: String) {
        val cur = manifest ?: return
        scope.launch {
            syncingNow = true
            transferProgress = TransferProgressState("connecting", peerName = parsed.deviceName, detail = "Connecting to ${parsed.deviceName}...")
            lastSyncBanner = "Connecting securely to ${parsed.deviceName}..."
            try {
                val res = dropEngine.autoSyncWithPc(
                    candidateIps = parsed.ips,
                    port = parsed.port,
                    code = pairingCode,
                    manifest = cur,
                    btMac = parsed.btMac,
                    btChannel = parsed.btChannel,
                    relayChannelId = parsed.relayChannelId,
                    relayUrl = parsed.relayUrl,
                    direction = syncDirection,
                    onProgress = { st -> transferProgress = st }
                )
                res.receivedDrop.trustedGrant?.let { grant ->
                    trustedPeers = TrustedPeerStore.upsert(appContext, grant)
                }
                if (askBeforeReceiving && res.receivedDrop.items.isNotEmpty()) {
                    pendingDrop = res.receivedDrop
                    lastSyncBanner = "Received ${res.receivedDrop.items.size} item(s) from ${res.peerDeviceName} — tap Accept below · ↑ ${res.sentCount} sent"
                    showToast("Approve incoming items from ${res.peerDeviceName}")
                } else {
                    val latestManifest = manifest ?: cur
                    val (merged, added) = mergeIncomingDrop(latestManifest, res.receivedDrop)
                    persist(merged)
                    transferProgress = TransferProgressState("done", peerName = res.peerDeviceName, sentCount = res.sentCount, receivedCount = added, detail = "Synced via ${res.connectedVia} · Safety ${res.safetyCode}")
                    lastSyncBanner = "Synced with ${res.peerDeviceName} (${res.connectedVia}) · ↑ ${res.sentCount} sent · ↓ $added received"
                    showToast("Synced with ${res.peerDeviceName} (↑${res.sentCount} ↓$added)")
                }
            } catch (e: Exception) {
                transferProgress = TransferProgressState("error", detail = e.message ?: "Sync failed")
                lastSyncBanner = "Sync failed: ${e.message}"
                showToast(e.message ?: "Sync failed")
            } finally {
                syncingNow = false
            }
        }
    }

    fun executeTrustedPeerSync(peer: TrustedPeer) {
        val cur = manifest ?: return
        scope.launch {
            syncingNow = true
            transferProgress = TransferProgressState("connecting", peerName = peer.deviceName, detail = "1-Tap syncing with ${peer.deviceName}...")
            lastSyncBanner = "1-Tap re-syncing with ${peer.deviceName}..."
            try {
                val res = dropEngine.autoSyncWithTrustedPeer(
                    peer = peer,
                    manifest = cur,
                    direction = syncDirection,
                    onProgress = { st -> transferProgress = st }
                )
                res.receivedDrop.trustedGrant?.let { grant ->
                    trustedPeers = TrustedPeerStore.upsert(appContext, grant)
                }
                if (askBeforeReceiving && res.receivedDrop.items.isNotEmpty()) {
                    pendingDrop = res.receivedDrop
                    lastSyncBanner = "Received ${res.receivedDrop.items.size} item(s) from ${res.peerDeviceName} — tap Accept below"
                    showToast("Approve incoming items from ${res.peerDeviceName}")
                } else {
                    val latestManifest = manifest ?: cur
                    val (merged, added) = mergeIncomingDrop(latestManifest, res.receivedDrop)
                    persist(merged)
                    transferProgress = TransferProgressState("done", peerName = res.peerDeviceName, sentCount = res.sentCount, receivedCount = added, detail = "1-Tap Sync (${res.connectedVia}) · Safety ${res.safetyCode}")
                    lastSyncBanner = "1-Tap synced with ${res.peerDeviceName} · ↑ ${res.sentCount} · ↓ $added"
                    showToast("1-Tap synced with ${res.peerDeviceName} (↑${res.sentCount} ↓$added)")
                }
            } catch (e: Exception) {
                transferProgress = TransferProgressState("error", detail = e.message ?: "Trusted sync failed")
                lastSyncBanner = "Trusted sync failed: ${e.message}"
                showToast(e.message ?: "Trusted sync failed — make sure Sync is open on PC")
            } finally {
                syncingNow = false
            }
        }
    }

    fun executeBluetoothAutoSync(device: android.bluetooth.BluetoothDevice, pairingCode: String) {
        val cur = manifest ?: return
        scope.launch {
            syncingNow = true
            transferProgress = TransferProgressState("connecting", peerName = device.name ?: "Bluetooth", detail = "Connecting over Bluetooth...")
            try {
                val res = dropEngine.autoSyncOverBluetoothDevice(
                    device = device,
                    code = pairingCode,
                    manifest = cur,
                    direction = syncDirection,
                    onProgress = { st -> transferProgress = st }
                )
                res.receivedDrop.trustedGrant?.let { grant ->
                    trustedPeers = TrustedPeerStore.upsert(appContext, grant)
                }
                if (askBeforeReceiving && res.receivedDrop.items.isNotEmpty()) {
                    pendingDrop = res.receivedDrop
                    showToast("Approve incoming items from ${res.peerDeviceName}")
                } else {
                    val latestManifest = manifest ?: cur
                    val (merged, added) = mergeIncomingDrop(latestManifest, res.receivedDrop)
                    persist(merged)
                    transferProgress = TransferProgressState("done", peerName = res.peerDeviceName, sentCount = res.sentCount, receivedCount = added, detail = "Bluetooth Sync · Safety ${res.safetyCode}")
                    lastSyncBanner = "Bluetooth synced (${res.peerDeviceName}) · ↑ ${res.sentCount} sent · ↓ $added received"
                    showToast("Bluetooth synced (↑${res.sentCount} ↓$added)")
                }
            } catch (e: Exception) {
                transferProgress = TransferProgressState("error", detail = e.message ?: "Bluetooth sync failed")
                lastSyncBanner = "Bluetooth sync failed: ${e.message}"
                showToast(e.message ?: "Bluetooth sync failed")
            } finally {
                syncingNow = false
            }
        }
    }

    MvTheme(palette = palette) {
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxSize()
                .background(palette.bg)
                .pointerInput(Unit) {
                    awaitPointerEventScope {
                        while (true) {
                            awaitPointerEvent(PointerEventPass.Initial)
                            lastInteractionMs = System.currentTimeMillis()
                        }
                    }
                }
        ) {
            val isWideScreen = maxWidth >= 680.dp

            MvMatrixBackdrop(
                palette = palette,
                intensity = if (manifest == null) (fxIntensity * 1.4f).coerceAtMost(0.45f) else fxIntensity
            )

            val currentManifest = manifest
            if (currentManifest == null) {
                LockOrSetupScreen(
                    repo = repo,
                    vaultExists = repo.vaultExists(),
                    palette = palette,
                    biometricAvailable = biometricCapability != BiometricCapability.UNAVAILABLE,
                    biometricEnrolled = biometricEnrolled,
                    autoPromptBiometric = autoPromptBiometric,
                    onRequestBiometricUnlock = onUnlockWithBiometric,
                    onUnlocked = { loaded ->
                        lastInteractionMs = System.currentTimeMillis()
                        manifest = loaded
                    },
                    onCreate = { name, master, duress ->
                        lastInteractionMs = System.currentTimeMillis()
                        manifest = repo.createVault(name, master, duress)
                    }
                )
            } else {
                Row(modifier = Modifier.fillMaxSize()) {
                    // Adaptive Side NavigationRail on Tablets / Foldables / Landscape
                    if (isWideScreen) {
                        NavigationRail(
                            containerColor = palette.panel.copy(alpha = 0.94f),
                            modifier = Modifier.statusBarsPadding().navigationBarsPadding()
                        ) {
                            Spacer(Modifier.height(10.dp))
                            Image(
                                painter = painterResource(R.drawable.mv_logo),
                                contentDescription = "MV",
                                modifier = Modifier.size(38.dp).clip(RoundedCornerShape(10.dp))
                            )
                            Spacer(Modifier.height(14.dp))
                            MvTab.entries.forEach { t ->
                                NavigationRailItem(
                                    selected = activeTab == t,
                                    onClick = { activeTab = t; activeFolderId = null; starredOnly = false },
                                    icon = { Icon(tabIcon(t), contentDescription = t.label) },
                                    label = { Text(t.label, fontSize = 10.sp) },
                                    colors = NavigationRailItemDefaults.colors(
                                        selectedIconColor = palette.primary,
                                        selectedTextColor = palette.primary,
                                        indicatorColor = palette.primary.copy(alpha = 0.16f),
                                        unselectedIconColor = palette.muted,
                                        unselectedTextColor = palette.muted
                                    )
                                )
                            }
                        }
                    }

                    Scaffold(
                        containerColor = Color.Transparent,
                        topBar = {
                            Surface(
                                color = palette.panel.copy(alpha = 0.92f),
                                border = BorderStroke(1.dp, palette.border)
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .statusBarsPadding()
                                        .padding(horizontal = 12.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                        if (!isWideScreen) {
                                            Image(
                                                painter = painterResource(R.drawable.mv_logo),
                                                contentDescription = "MV",
                                                modifier = Modifier.size(34.dp).clip(RoundedCornerShape(9.dp))
                                            )
                                            Spacer(Modifier.width(10.dp))
                                        }
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                currentManifest.vaultName,
                                                color = Color.White,
                                                fontWeight = FontWeight.Bold,
                                                fontSize = 15.5.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                            Text(
                                                if (screenShieldEnabled) "AES-256-GCM · Shield On" else "Shield Paused",
                                                color = if (screenShieldEnabled) palette.primary else palette.amber,
                                                fontSize = 11.sp,
                                                fontFamily = FontFamily.Monospace,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }

                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(0.dp)) {
                                        if (clipboardRemainingSec > 0) {
                                            Surface(
                                                color = palette.amber.copy(alpha = 0.16f),
                                                shape = RoundedCornerShape(9.dp),
                                                border = BorderStroke(1.dp, palette.amber.copy(alpha = 0.5f)),
                                                modifier = Modifier
                                                    .padding(end = 3.dp)
                                                    .clickable {
                                                        onClearClipboardNow()
                                                        showToast("Clipboard wiped immediately")
                                                    }
                                            ) {
                                                Text(
                                                    "Clip ${clipboardRemainingSec}s ×",
                                                    color = palette.amber,
                                                    fontSize = 10.5.sp,
                                                    fontFamily = FontFamily.Monospace,
                                                    fontWeight = FontWeight.Bold,
                                                    maxLines = 1,
                                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 4.dp)
                                                )
                                            }
                                        }
                                        if (availableUpdateVersion != null) {
                                            Surface(
                                                color = palette.primary.copy(alpha = 0.16f),
                                                shape = RoundedCornerShape(9.dp),
                                                border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.5f)),
                                                modifier = Modifier
                                                    .padding(end = 3.dp)
                                                    .clickable { showSettingsModal = true }
                                            ) {
                                                Text(
                                                    "v$availableUpdateVersion",
                                                    color = palette.primaryBright,
                                                    fontSize = 10.5.sp,
                                                    fontFamily = FontFamily.Monospace,
                                                    fontWeight = FontWeight.Bold,
                                                    maxLines = 1,
                                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 4.dp)
                                                )
                                            }
                                        }
                                        val trashedCount = currentManifest.items.count { it.deletedAt != null }
                                        if (trashedCount > 0) {
                                            IconButton(onClick = { showTrashModal = true }, modifier = Modifier.size(38.dp)) {
                                                BadgedBox(
                                                    badge = {
                                                        Badge(containerColor = palette.amber, contentColor = Color(0xFF04120A)) {
                                                            Text(trashedCount.toString(), fontSize = 9.sp)
                                                        }
                                                    }
                                                ) {
                                                    Icon(Icons.Default.DeleteOutline, contentDescription = "Trash", tint = palette.amber, modifier = Modifier.size(20.dp))
                                                }
                                            }
                                        }
                                        IconButton(
                                            onClick = {
                                                if (hasCameraPermission) showQrScanner = true
                                                else onRequestCameraPermission()
                                            },
                                            modifier = Modifier.size(38.dp)
                                        ) {
                                            Icon(Icons.Default.QrCodeScanner, contentDescription = "Scan PC QR", tint = palette.primary, modifier = Modifier.size(20.dp))
                                        }
                                        IconButton(onClick = { showSettingsModal = true }, modifier = Modifier.size(38.dp)) {
                                            Icon(Icons.Default.Settings, contentDescription = "Settings", tint = palette.muted, modifier = Modifier.size(20.dp))
                                        }
                                        IconButton(onClick = { lockVaultImmediate() }, modifier = Modifier.size(38.dp)) {
                                            Icon(Icons.Default.Lock, contentDescription = "Lock", tint = palette.danger, modifier = Modifier.size(20.dp))
                                        }
                                    }
                                }
                            }
                        },
                        floatingActionButton = {
                            if (activeTab != MvTab.DROP && activeTab != MvTab.INTEL && activeTab != MvTab.CHAT) {
                                FloatingActionButton(
                                    onClick = { showCreateStudio = true },
                                    containerColor = palette.primary,
                                    contentColor = Color(0xFF04120A),
                                    shape = RoundedCornerShape(16.dp)
                                ) {
                                    Icon(Icons.Default.Add, contentDescription = "New")
                                }
                            }
                        },
                        bottomBar = {
                            if (!isWideScreen) {
                                // 5 clean spacious tabs on phones (People, Notes, Starred & Intel Map are 1-tap pills in Vault!)
                                val phoneTabs = listOf(
                                    MvTab.OVERVIEW,
                                    MvTab.PASSWORDS,
                                    MvTab.FINANCE,
                                    MvTab.CHAT,
                                    MvTab.DROP
                                )
                                NavigationBar(
                                    containerColor = palette.panel.copy(alpha = 0.97f),
                                    tonalElevation = 0.dp
                                ) {
                                    phoneTabs.forEach { t ->
                                        val isSelected = activeTab == t || (t == MvTab.OVERVIEW && (activeTab == MvTab.INTEL || activeTab == MvTab.PEOPLE || activeTab == MvTab.NOTES))
                                        NavigationBarItem(
                                            selected = isSelected,
                                            onClick = { activeTab = t; activeFolderId = null; starredOnly = false },
                                            icon = {
                                                if (t == MvTab.CHAT && liveChatState.totalUnread > 0) {
                                                    BadgedBox(
                                                        badge = {
                                                            Badge(containerColor = palette.primary, contentColor = Color(0xFF04120A)) {
                                                                Text(liveChatState.totalUnread.toString(), fontSize = 9.sp)
                                                            }
                                                        }
                                                    ) {
                                                        Icon(tabIcon(t), contentDescription = t.label, modifier = Modifier.size(21.dp))
                                                    }
                                                } else {
                                                    Icon(tabIcon(t), contentDescription = t.label, modifier = Modifier.size(21.dp))
                                                }
                                            },
                                            label = {
                                                Text(
                                                    if (t == MvTab.OVERVIEW) "Vault" else t.label,
                                                    fontSize = 10.5.sp,
                                                    fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                                                    maxLines = 1,
                                                    softWrap = false,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            },
                                            colors = NavigationBarItemDefaults.colors(
                                                selectedIconColor = palette.primary,
                                                selectedTextColor = palette.primary,
                                                indicatorColor = palette.primary.copy(alpha = 0.16f),
                                                unselectedIconColor = palette.muted,
                                                unselectedTextColor = palette.muted
                                            )
                                        )
                                    }
                                }
                            }
                        }
                    ) { pad ->
                        Box(modifier = Modifier.fillMaxSize().padding(pad)) {
                            AnimatedContent(
                                targetState = activeTab,
                                transitionSpec = {
                                    (fadeIn(tween(200)) + slideInHorizontally(tween(210)) { it / 10 }) togetherWith
                                        (fadeOut(tween(110)) + slideOutHorizontally(tween(110)) { -it / 16 })
                                },
                                label = "tabTransition"
                            ) { tab ->
                                when (tab) {
                                    MvTab.OVERVIEW -> OverviewWorkspaceMobile(
                                        manifest = currentManifest,
                                        repo = repo,
                                        palette = palette,
                                        isWide = isWideScreen,
                                        activeFolderId = activeFolderId,
                                        starredOnly = starredOnly,
                                        unlockedFolderIds = unlockedFolderIds,
                                        onSelectFolder = { f ->
                                            if (f == null) {
                                                activeFolderId = null
                                            } else if (!f.pinHash.isNullOrBlank() && f.id !in unlockedFolderIds) {
                                                pinUnlockFolder = f
                                            } else {
                                                activeFolderId = f.id
                                            }
                                        },
                                        onNewFolder = { createFolderDialogOpen = true },
                                        onRenameFolder = { f -> renameFolderTarget = f },
                                        onDeleteFolder = { f -> confirmDeleteFolder = f },
                                        onToggleStarredFilter = { starredOnly = !starredOnly },
                                        onScanQr = {
                                            if (hasCameraPermission) showQrScanner = true
                                            else onRequestCameraPermission()
                                        },
                                        onImportFile = onPickFileToImport,
                                        onOpenDrop = { activeTab = MvTab.DROP },
                                        onOpenIntelMap = { activeTab = MvTab.INTEL },
                                        onOpenFinance = { activeTab = MvTab.FINANCE },
                                        onOpenPeople = { activeTab = MvTab.PEOPLE },
                                        onOpenNotes = { activeTab = MvTab.NOTES },
                                        onOpenChat = { activeTab = MvTab.CHAT },
                                        onOpenItem = { it ->
                                            if (it.kind == "file") viewerItem = it
                                            else if (it.kind == "password") activeTab = MvTab.PASSWORDS
                                            else if (it.kind == "finance") activeTab = MvTab.FINANCE
                                            else if (it.kind == "person") activeTab = MvTab.PEOPLE
                                            else if (it.kind == "note") activeTab = MvTab.NOTES
                                        },
                                        onToggleFavorite = { id ->
                                            persist(currentManifest.copy(items = currentManifest.items.map {
                                                if (it.id == id) it.copy(favorite = !it.favorite, updatedAt = Instant.now().toString()) else it
                                            }))
                                        },
                                        onRenameItem = { it -> renameItemTarget = it },
                                        onMoveItem = { it -> moveItemTarget = it },
                                        onRequestDeleteItem = { it -> confirmDeleteItem = it }
                                    )
                                    MvTab.PASSWORDS -> PasswordsWorkspaceMobile(
                                        items = currentManifest.items.filter { it.deletedAt == null && it.kind == "password" && it.password != null },
                                        folders = currentManifest.folders,
                                        palette = palette,
                                        onCopy = { v, lbl ->
                                            onCopySensitive(v, lbl)
                                            showToast("Copied $lbl (auto-clears in 20s)")
                                        },
                                        onToggleFavorite = { id ->
                                            persist(currentManifest.copy(items = currentManifest.items.map {
                                                if (it.id == id) it.copy(favorite = !it.favorite, updatedAt = Instant.now().toString()) else it
                                            }))
                                        },
                                        onCreateItem = { newItem ->
                                            persist(currentManifest.copy(items = listOf(newItem) + currentManifest.items))
                                            showToast("Saved \"${newItem.title}\"")
                                        },
                                        onUpdateItem = { updated ->
                                            persist(currentManifest.copy(items = currentManifest.items.map {
                                                if (it.id == updated.id) updated.copy(updatedAt = Instant.now().toString()) else it
                                            }))
                                            showToast("Updated \"${updated.title}\"")
                                        },
                                        onDeleteItem = { id ->
                                            val now = Instant.now().toString()
                                            persist(currentManifest.copy(items = currentManifest.items.map {
                                                if (it.id == id) it.copy(deletedAt = now, updatedAt = now) else it
                                            }))
                                            showToast("Moved password to Trash")
                                        }
                                    )
                                    MvTab.FINANCE -> FinanceWorkspaceMobile(
                                        items = currentManifest.items.filter { it.deletedAt == null && it.kind == "finance" && it.finance != null },
                                        palette = palette,
                                        onCreateItem = { newItem ->
                                            persist(currentManifest.copy(items = listOf(newItem) + currentManifest.items))
                                            showToast("Saved \"${newItem.title}\"")
                                        },
                                        onUpdateItem = { updated ->
                                            persist(currentManifest.copy(items = currentManifest.items.map {
                                                if (it.id == updated.id) updated else it
                                            }))
                                        },
                                        onDeleteItem = { id ->
                                            val now = Instant.now().toString()
                                            persist(currentManifest.copy(items = currentManifest.items.map {
                                                if (it.id == id) it.copy(deletedAt = now, updatedAt = now) else it
                                            }))
                                            showToast("Moved entry to Trash")
                                        },
                                        onCopyText = { txt, lbl ->
                                            onCopySensitive(txt, lbl)
                                            showToast("Copied $lbl")
                                        },
                                        repo = repo
                                    )
                                    MvTab.CHAT -> SecretChatMobileScreen(
                                        engine = chatEngine,
                                        manifest = currentManifest,
                                        palette = palette,
                                        hasBluetoothPermission = hasBluetoothPermission,
                                        onRequestBluetoothPermission = onRequestBluetoothPermission,
                                        onManifestUpdated = { updated -> persist(updated) },
                                        onScanQr = {
                                            if (hasCameraPermission) showQrScanner = true
                                            else onRequestCameraPermission()
                                        },
                                        onCopyText = { txt, lbl ->
                                            onCopySensitive(txt, lbl)
                                            showToast("Copied $lbl")
                                        },
                                        onToast = { msg -> showToast(msg) }
                                    )
                                    MvTab.PEOPLE -> PeopleWorkspaceMobile(
                                        items = currentManifest.items.filter { it.deletedAt == null && it.kind == "person" && it.person != null },
                                        folders = currentManifest.folders,
                                        palette = palette,
                                        onCopy = { v, lbl ->
                                            onCopySensitive(v, lbl)
                                            showToast("Copied $lbl")
                                        },
                                        onCreateItem = { newItem ->
                                            persist(currentManifest.copy(items = listOf(newItem) + currentManifest.items))
                                            showToast("Added \"${newItem.title}\"")
                                        },
                                        onUpdateItem = { updated ->
                                            persist(currentManifest.copy(items = currentManifest.items.map {
                                                if (it.id == updated.id) updated.copy(updatedAt = Instant.now().toString()) else it
                                            }))
                                            showToast("Updated \"${updated.title}\"")
                                        },
                                        onDeleteItem = { id ->
                                            val now = Instant.now().toString()
                                            persist(currentManifest.copy(items = currentManifest.items.map {
                                                if (it.id == id) it.copy(deletedAt = now, updatedAt = now) else it
                                            }))
                                            showToast("Moved contact to Trash")
                                        }
                                    )
                                    MvTab.NOTES -> NotesWorkspaceMobile(
                                        items = currentManifest.items.filter { it.deletedAt == null && it.kind == "note" && it.note != null },
                                        palette = palette,
                                        onCreateNote = { newNote ->
                                            persist(currentManifest.copy(items = listOf(newNote) + currentManifest.items))
                                        },
                                        onUpdateItem = { updated ->
                                            persist(currentManifest.copy(items = currentManifest.items.map {
                                                if (it.id == updated.id) updated.copy(updatedAt = Instant.now().toString()) else it
                                            }))
                                        },
                                        onDeleteItem = { id ->
                                            val now = Instant.now().toString()
                                            persist(currentManifest.copy(items = currentManifest.items.map {
                                                if (it.id == id) it.copy(deletedAt = now, updatedAt = now) else it
                                            }))
                                            showToast("Moved note to Trash")
                                        },
                                        onDuplicateItem = { src ->
                                            val now = Instant.now().toString()
                                            val copy = src.copy(
                                                id = "itm-${UUID.randomUUID().toString().take(12)}",
                                                title = "${src.title} (Copy)",
                                                createdAt = now,
                                                updatedAt = now
                                            )
                                            persist(currentManifest.copy(items = listOf(copy) + currentManifest.items))
                                            showToast("Duplicated \"${src.title}\"")
                                        },
                                        onCopyText = { text, label ->
                                            onCopySensitive(text, label)
                                            showToast("Copied $label (auto-clears in 20s)")
                                        }
                                    )
                                    MvTab.INTEL -> MobileIntelMapTab(
                                        folders = currentManifest.folders,
                                        items = currentManifest.items.filter { it.deletedAt == null },
                                        palette = palette,
                                        onOpenItem = { it ->
                                            if (it.kind == "file") viewerItem = it
                                            else if (it.kind == "password") activeTab = MvTab.PASSWORDS
                                            else if (it.kind == "person") activeTab = MvTab.PEOPLE
                                            else activeTab = MvTab.NOTES
                                        }
                                    )
                                    MvTab.DROP -> MvDropWorkspaceMobile(
                                        manifest = currentManifest,
                                        palette = palette,
                                        dropEngine = dropEngine,
                                        session = dropSession,
                                        pairedBanner = pairedBanner,
                                        pendingDrop = pendingDrop,
                                        lastSyncBanner = lastSyncBanner,
                                        transferProgress = transferProgress,
                                        syncingNow = syncingNow,
                                        syncDirection = syncDirection,
                                        askBeforeReceiving = askBeforeReceiving,
                                        hasBluetoothPermission = hasBluetoothPermission,
                                        trustedPeers = trustedPeers,
                                        onSyncTrustedPeer = { peer -> executeTrustedPeerSync(peer) },
                                        onForgetTrustedPeer = { peer ->
                                            trustedPeers = TrustedPeerStore.remove(appContext, peer.peerId)
                                            showToast("Removed ${peer.deviceName} from Trusted Devices")
                                        },
                                        onChangeSyncDirection = { dir ->
                                            syncDirection = dir
                                            dropEngine.updateHostOptions(dir, askBeforeReceiving)
                                        },
                                        onToggleAskBeforeReceiving = { ask ->
                                            askBeforeReceiving = ask
                                            dropEngine.updateHostOptions(syncDirection, ask)
                                        },
                                        onRequestBluetoothPermission = onRequestBluetoothPermission,
                                        onScanQr = {
                                            if (hasCameraPermission) showQrScanner = true
                                            else onRequestCameraPermission()
                                        },
                                        onSyncWithToken = { token, override ->
                                            val parsed = MvDropEngine.parseQrPayload(token)
                                            if (parsed == null) {
                                                showToast("Invalid Sync Code")
                                            } else {
                                                val code = override ?: parsed.embeddedCode
                                                if (code.isNullOrBlank()) {
                                                    qrNeedsCode = parsed
                                                } else {
                                                    executeQrAutoSync(parsed, code)
                                                }
                                            }
                                        },
                                        onStartPhoneHost = {
                                            val s = dropEngine.startHostSession(
                                                enableBluetooth = true,
                                                enableRelay = true,
                                                syncDirection = syncDirection,
                                                askBeforeReceiving = askBeforeReceiving,
                                                manifestProvider = { manifest },
                                                onPaired = { n, c -> scope.launch { pairedBanner = n to c } },
                                                onIncomingDrop = { d -> scope.launch { pendingDrop = d; showToast("Incoming items from ${d.senderDeviceName}") } },
                                                onAutoMergedSync = { d, sentCount, peerName ->
                                                    scope.launch {
                                                        val curM = manifest ?: return@launch
                                                        val (merged, added) = mergeIncomingDrop(curM, d)
                                                        if (added > 0 || d.folders.isNotEmpty()) persist(merged)
                                                        lastSyncBanner = "Synced with $peerName · ↑ $sentCount sent · ↓ $added received"
                                                        showToast("Synced with $peerName (↑$sentCount ↓$added)")
                                                    }
                                                },
                                                onTransferProgress = { st -> scope.launch { transferProgress = st } }
                                            )
                                            dropSession = s
                                            showToast("Your QR is ready — scan from another Phone or PC!")
                                        },
                                        onStopPhoneHost = {
                                            dropEngine.stopHostSession()
                                            dropSession = null
                                            pairedBanner = null
                                            transferProgress = TransferProgressState("idle")
                                            showToast("QR sharing stopped")
                                        },
                                        onDiscoveredPcSync = { pc, code ->
                                            executeQrAutoSync(
                                                ParsedQrDrop(pc.ips, pc.port, pc.sessionId, pc.deviceName, code, pc.btMac, pc.btChannel),
                                                code
                                            )
                                        },
                                        onManualAutoSync = { ip, port, code ->
                                            executeQrAutoSync(
                                                ParsedQrDrop(listOf(ip), port, "", "MV Device", code),
                                                code
                                            )
                                        },
                                        onUsbAutoSync = { code ->
                                            executeQrAutoSync(
                                                ParsedQrDrop(listOf("127.0.0.1"), MvDropEngine.DEFAULT_PORT, "", "MV PC (USB)", code),
                                                code
                                            )
                                        },
                                        onBluetoothAutoSync = { dev, code ->
                                            executeBluetoothAutoSync(dev, code)
                                        },
                                        onExportMvDrop = { code ->
                                            scope.launch {
                                                try {
                                                    val encryptedJson = dropEngine.exportOfflineDropFile(code, currentManifest)
                                                    onSaveMvDropFile("MV-Mobile-Transfer.mvdrop", encryptedJson)
                                                    showToast("Choose where to save encrypted .mvdrop file")
                                                } catch (e: Exception) {
                                                    showToast(e.message ?: "Export failed")
                                                }
                                            }
                                        },
                                        onPickMvDropImport = onPickMvDropFileToImport,
                                        onAcceptDrop = { drop ->
                                            val (merged, added) = mergeIncomingDrop(currentManifest, drop)
                                            persist(merged)
                                            pendingDrop = null
                                            showToast("Saved $added item(s) from ${drop.senderDeviceName}")
                                        },
                                        onDeclineDrop = {
                                            pendingDrop = null
                                            showToast("Incoming items declined")
                                        },
                                        onCopyText = { txt, lbl ->
                                            onCopySensitive(txt, lbl)
                                            showToast("Copied $lbl")
                                        },
                                        onToast = { showToast(it) }
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Full-Screen Live CameraX QR Scanner Overlay
            if (showQrScanner && currentManifest != null) {
                MatrixQrScannerOverlay(
                    accentColor = palette.primary,
                    onQrDetected = { raw ->
                        showQrScanner = false
                        val trimmed = raw.trim()
                        if (trimmed.uppercase().startsWith("MVCHAT:")) {
                            activeTab = MvTab.CHAT
                            scope.launch {
                                try {
                                    val peer = chatEngine.discoverManualIp(trimmed)
                                    showToast("Found ${peer.displayName} — tap Chat to connect")
                                } catch (e: Exception) {
                                    showToast(e.message ?: "Could not reach Secret Chat peer")
                                }
                            }
                            return@MatrixQrScannerOverlay
                        }
                        val parsed = MvDropEngine.parseQrPayload(trimmed)
                        if (parsed == null) {
                            showToast("Invalid MV QR Code")
                        } else if (!parsed.embeddedCode.isNullOrBlank()) {
                            activeTab = MvTab.DROP
                            executeQrAutoSync(parsed, parsed.embeddedCode)
                        } else {
                            activeTab = MvTab.DROP
                            qrNeedsCode = parsed
                        }
                    },
                    onClose = { showQrScanner = false }
                )
            }

            // 2-Factor Manual Code Prompt (when PC has "Embed Code in QR" turned OFF)
            val qrManual = qrNeedsCode
            if (qrManual != null) {
                var codeInput by remember { mutableStateOf("") }
                AlertDialog(
                    onDismissRequest = { qrNeedsCode = null },
                    properties = DialogProperties(usePlatformDefaultWidth = false),
                    modifier = Modifier.fillMaxWidth(0.92f),
                    containerColor = palette.panel,
                    title = { Text("Enter PC Private Code", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp) },
                    text = {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Detected ${qrManual.deviceName}. Enter the 8-character Private Code shown on your PC:", color = palette.muted, fontSize = 14.sp)
                            OutlinedTextField(
                                value = codeInput,
                                onValueChange = { codeInput = it.uppercase() },
                                label = { Text("XXXX-XXXX") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                    },
                    confirmButton = {
                        Button(
                            onClick = {
                                val c = codeInput.trim()
                                qrNeedsCode = null
                                if (c.isNotBlank()) executeQrAutoSync(qrManual, c)
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                        ) { Text("Auto-Sync", fontWeight = FontWeight.Bold, fontSize = 14.sp) }
                    },
                    dismissButton = {
                        TextButton(onClick = { qrNeedsCode = null }) { Text("Cancel", color = palette.muted, fontSize = 14.sp) }
                    }
                )
            }

            // Decrypt Imported Air-Gapped `.mvdrop` File Prompt
            val rawDropFile = pendingMvDropFileJson
            if (rawDropFile != null && currentManifest != null) {
                var fileCode by remember { mutableStateOf("") }
                var fileErr by remember { mutableStateOf<String?>(null) }
                AlertDialog(
                    onDismissRequest = { pendingMvDropFileJson = null },
                    properties = DialogProperties(usePlatformDefaultWidth = false),
                    modifier = Modifier.fillMaxWidth(0.92f),
                    containerColor = palette.panel,
                    title = { Text("Decrypt .mvdrop File", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp) },
                    text = {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Enter the Private Transfer Code used when exporting this .mvdrop file:", color = palette.muted, fontSize = 14.sp)
                            OutlinedTextField(
                                value = fileCode,
                                onValueChange = { fileCode = it.uppercase() },
                                label = { Text("Private Transfer Code") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            if (fileErr != null) Text(fileErr!!, color = palette.danger, fontSize = 13.sp)
                        }
                    },
                    confirmButton = {
                        Button(
                            onClick = {
                                scope.launch {
                                    fileErr = null
                                    try {
                                        val drop = dropEngine.importOfflineDropFile(fileCode.trim(), rawDropFile)
                                        val (merged, added) = mergeIncomingDrop(currentManifest, drop)
                                        persist(merged)
                                        pendingMvDropFileJson = null
                                        showToast("Decrypted & imported $added item(s) from .mvdrop!")
                                    } catch (e: Exception) {
                                        fileErr = e.message ?: "Wrong code or invalid file"
                                    }
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                        ) { Text("Decrypt & Import", fontWeight = FontWeight.Bold, fontSize = 14.sp) }
                    },
                    dismissButton = {
                        TextButton(onClick = { pendingMvDropFileJson = null }) { Text("Cancel", color = palette.muted, fontSize = 14.sp) }
                    }
                )
            }

            // Per-Folder PIN Unlock Dialog
            val lockedFolder = pinUnlockFolder
            if (lockedFolder != null) {
                var pinInput by remember { mutableStateOf("") }
                var pinErr by remember { mutableStateOf<String?>(null) }
                AlertDialog(
                    onDismissRequest = { pinUnlockFolder = null },
                    containerColor = palette.panel,
                    title = { Text("Unlock Sealed Folder", color = Color.White, fontWeight = FontWeight.Bold) },
                    text = {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Enter PIN for \"${lockedFolder.name}\"", color = palette.muted, fontSize = 12.sp)
                            OutlinedTextField(
                                value = pinInput,
                                onValueChange = { pinInput = it },
                                visualTransformation = PasswordVisualTransformation(),
                                label = { Text("Folder PIN") },
                                singleLine = true
                            )
                            if (pinErr != null) Text(pinErr!!, color = palette.danger, fontSize = 12.sp)
                        }
                    },
                    confirmButton = {
                        Button(
                            onClick = {
                                if (MvVaultCrypto.verifyFolderPin(lockedFolder.id, pinInput, lockedFolder.pinHash!!)) {
                                    unlockedFolderIds = unlockedFolderIds + lockedFolder.id
                                    activeFolderId = lockedFolder.id
                                    pinUnlockFolder = null
                                } else {
                                    pinErr = "Incorrect PIN"
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                        ) { Text("Unlock", fontWeight = FontWeight.Bold) }
                    },
                    dismissButton = {
                        TextButton(onClick = { pinUnlockFolder = null }) { Text("Cancel", color = palette.muted) }
                    }
                )
            }

            // Full-Screen Artifact Viewer (Photo Book / PDF Book / Text)
            val vItem = viewerItem
            if (vItem != null && currentManifest != null) {
                val album = currentManifest.items.filter {
                    it.kind == "file" && it.file?.mimeType?.startsWith("image/") == true
                }
                EncryptedArtifactViewerOverlay(
                    item = vItem,
                    albumPhotos = album,
                    repo = repo,
                    palette = palette,
                    onClose = { viewerItem = null }
                )
            }

            // Unified Creation Studio Dialog (with Folder Picker & Private Camera!)
            if (showCreateStudio && currentManifest != null) {
                CreationStudioDialogMobile(
                    folders = currentManifest.folders,
                    defaultFolderId = activeFolderId,
                    palette = palette,
                    onDismiss = { showCreateStudio = false },
                    onImportFile = {
                        showCreateStudio = false
                        onPickFileToImport()
                    },
                    onCaptureCamera = {
                        showCreateStudio = false
                        onCapturePrivatePhoto()
                    },
                    onSaveItem = { item ->
                        persist(currentManifest.copy(items = listOf(item) + currentManifest.items))
                        showCreateStudio = false
                        showToast("Saved \"${item.title}\"")
                    },
                    onCreateFolder = { folder ->
                        persist(currentManifest.copy(folders = currentManifest.folders + folder))
                        if (!folder.pinHash.isNullOrBlank()) unlockedFolderIds = unlockedFolderIds + folder.id
                        showCreateStudio = false
                        showToast("Created folder \"${folder.name}\"")
                    }
                )
            }

            // Quick New Folder Dialog
            if (createFolderDialogOpen && currentManifest != null) {
                var newName by remember { mutableStateOf("") }
                var newPin by remember { mutableStateOf("") }
                AlertDialog(
                    onDismissRequest = { createFolderDialogOpen = false },
                    containerColor = palette.panel,
                    title = { Text("New Folder", color = Color.White, fontWeight = FontWeight.Bold) },
                    text = {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            OutlinedTextField(value = newName, onValueChange = { newName = it }, label = { Text("Folder Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                            OutlinedTextField(value = newPin, onValueChange = { newPin = it }, label = { Text("Optional Folder PIN (4+ chars)") }, visualTransformation = PasswordVisualTransformation(), singleLine = true, modifier = Modifier.fillMaxWidth())
                        }
                    },
                    confirmButton = {
                        Button(
                            enabled = newName.isNotBlank(),
                            onClick = {
                                val now = Instant.now().toString()
                                val id = "fld-${UUID.randomUUID().toString().take(10)}"
                                val pinHash = if (newPin.trim().length >= 4) MvVaultCrypto.hashFolderPin(id, newPin.trim()) else null
                                val folder = MvFolder(id, newName.trim(), null, "folder", "#10e87a", pinHash, now, now)
                                persist(currentManifest.copy(folders = currentManifest.folders + folder))
                                if (pinHash != null) unlockedFolderIds = unlockedFolderIds + id
                                createFolderDialogOpen = false
                                showToast("Created folder \"${folder.name}\"")
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                        ) { Text("Create", fontWeight = FontWeight.Bold) }
                    },
                    dismissButton = { TextButton(onClick = { createFolderDialogOpen = false }) { Text("Cancel", color = palette.muted) } }
                )
            }

            // Rename Folder Dialog
            val renFld = renameFolderTarget
            if (renFld != null && currentManifest != null) {
                var draftName by remember(renFld.id) { mutableStateOf(renFld.name) }
                AlertDialog(
                    onDismissRequest = { renameFolderTarget = null },
                    containerColor = palette.panel,
                    title = { Text("Rename Folder", color = Color.White, fontWeight = FontWeight.Bold) },
                    text = {
                        OutlinedTextField(value = draftName, onValueChange = { draftName = it }, label = { Text("Folder Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    },
                    confirmButton = {
                        Button(
                            enabled = draftName.isNotBlank(),
                            onClick = {
                                val now = Instant.now().toString()
                                persist(currentManifest.copy(folders = currentManifest.folders.map {
                                    if (it.id == renFld.id) it.copy(name = draftName.trim(), updatedAt = now) else it
                                }))
                                renameFolderTarget = null
                                showToast("Renamed folder")
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                        ) { Text("Save", fontWeight = FontWeight.Bold) }
                    },
                    dismissButton = { TextButton(onClick = { renameFolderTarget = null }) { Text("Cancel", color = palette.muted) } }
                )
            }

            // Delete Folder Confirmation Dialog (moves items safely back to Root!)
            val delFld = confirmDeleteFolder
            if (delFld != null && currentManifest != null) {
                AlertDialog(
                    onDismissRequest = { confirmDeleteFolder = null },
                    containerColor = palette.panel,
                    title = { Text("Delete Folder?", color = Color.White, fontWeight = FontWeight.Bold) },
                    text = { Text("Remove folder \"${delFld.name}\"? Items inside will stay safely in your vault root.", color = palette.muted, fontSize = 14.sp) },
                    confirmButton = {
                        Button(
                            onClick = {
                                val now = Instant.now().toString()
                                persist(currentManifest.copy(
                                    folders = currentManifest.folders.filterNot { it.id == delFld.id },
                                    items = currentManifest.items.map {
                                        if (it.folderId == delFld.id) it.copy(folderId = null, updatedAt = now) else it
                                    }
                                ))
                                if (activeFolderId == delFld.id) activeFolderId = null
                                confirmDeleteFolder = null
                                showToast("Deleted folder \"${delFld.name}\"")
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.danger, contentColor = Color.White)
                        ) { Text("Delete Folder", fontWeight = FontWeight.Bold) }
                    },
                    dismissButton = { TextButton(onClick = { confirmDeleteFolder = null }) { Text("Cancel", color = palette.muted) } }
                )
            }

            // Rename Item Dialog
            val renItem = renameItemTarget
            if (renItem != null && currentManifest != null) {
                var draftTitle by remember(renItem.id) { mutableStateOf(renItem.title) }
                AlertDialog(
                    onDismissRequest = { renameItemTarget = null },
                    containerColor = palette.panel,
                    title = { Text("Rename Item", color = Color.White, fontWeight = FontWeight.Bold) },
                    text = {
                        OutlinedTextField(value = draftTitle, onValueChange = { draftTitle = it }, label = { Text("Title") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    },
                    confirmButton = {
                        Button(
                            enabled = draftTitle.isNotBlank(),
                            onClick = {
                                val now = Instant.now().toString()
                                persist(currentManifest.copy(items = currentManifest.items.map {
                                    if (it.id == renItem.id) it.copy(title = draftTitle.trim(), updatedAt = now) else it
                                }))
                                renameItemTarget = null
                                showToast("Renamed item")
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                        ) { Text("Save", fontWeight = FontWeight.Bold) }
                    },
                    dismissButton = { TextButton(onClick = { renameItemTarget = null }) { Text("Cancel", color = palette.muted) } }
                )
            }

            // Move Item to Folder Dialog
            val movItem = moveItemTarget
            if (movItem != null && currentManifest != null) {
                AlertDialog(
                    onDismissRequest = { moveItemTarget = null },
                    containerColor = palette.panel,
                    title = { Text("Move \"${movItem.title}\"", color = Color.White, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    text = {
                        Column(
                            modifier = Modifier.verticalScroll(rememberScrollState()),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Surface(
                                color = if (movItem.folderId == null) palette.primary.copy(alpha = 0.2f) else palette.bg,
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, if (movItem.folderId == null) palette.primary else palette.border),
                                modifier = Modifier.fillMaxWidth().clickable {
                                    persist(currentManifest.copy(items = currentManifest.items.map {
                                        if (it.id == movItem.id) it.copy(folderId = null, updatedAt = Instant.now().toString()) else it
                                    }))
                                    moveItemTarget = null
                                    showToast("Moved to Vault Root")
                                }
                            ) {
                                Text("Vault Root (No Folder)", color = Color.White, fontSize = 14.sp, modifier = Modifier.padding(12.dp))
                            }
                            currentManifest.folders.forEach { f ->
                                val isCur = movItem.folderId == f.id
                                Surface(
                                    color = if (isCur) palette.primary.copy(alpha = 0.2f) else palette.bg,
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, if (isCur) palette.primary else palette.border),
                                    modifier = Modifier.fillMaxWidth().clickable {
                                        persist(currentManifest.copy(items = currentManifest.items.map {
                                            if (it.id == movItem.id) it.copy(folderId = f.id, updatedAt = Instant.now().toString()) else it
                                        }))
                                        moveItemTarget = null
                                        showToast("Moved to \"${f.name}\"")
                                    }
                                ) {
                                    Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Icon(Icons.Default.Folder, contentDescription = null, tint = palette.primary, modifier = Modifier.size(18.dp))
                                        Text(f.name, color = Color.White, fontSize = 14.sp)
                                    }
                                }
                            }
                        }
                    },
                    confirmButton = {},
                    dismissButton = { TextButton(onClick = { moveItemTarget = null }) { Text("Close", color = palette.muted) } }
                )
            }

            // Confirm Move Item to Encrypted Trash
            val delItem = confirmDeleteItem
            if (delItem != null && currentManifest != null) {
                AlertDialog(
                    onDismissRequest = { confirmDeleteItem = null },
                    containerColor = palette.panel,
                    title = { Text("Move to Trash?", color = Color.White, fontWeight = FontWeight.Bold) },
                    text = { Text("Move \"${delItem.title}\" to Encrypted Trash? You can restore it anytime from the Trash icon.", color = palette.muted, fontSize = 14.sp) },
                    confirmButton = {
                        Button(
                            onClick = {
                                val now = Instant.now().toString()
                                persist(currentManifest.copy(items = currentManifest.items.map {
                                    if (it.id == delItem.id) it.copy(deletedAt = now, updatedAt = now) else it
                                }))
                                confirmDeleteItem = null
                                showToast("Moved \"${delItem.title}\" to Trash")
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.danger, contentColor = Color.White)
                        ) { Text("Move to Trash", fontWeight = FontWeight.Bold) }
                    },
                    dismissButton = { TextButton(onClick = { confirmDeleteItem = null }) { Text("Cancel", color = palette.muted) } }
                )
            }

            // Encrypted Trash & 1-Tap Restore Dialog
            if (showTrashModal && currentManifest != null) {
                val trashedItems = currentManifest.items.filter { it.deletedAt != null }
                AlertDialog(
                    onDismissRequest = { showTrashModal = false },
                    properties = DialogProperties(usePlatformDefaultWidth = false),
                    modifier = Modifier.fillMaxWidth(0.92f).heightIn(max = 560.dp),
                    containerColor = palette.panel,
                    title = {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Encrypted Trash (${trashedItems.size})", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                            if (trashedItems.isNotEmpty()) {
                                TextButton(onClick = {
                                    persist(currentManifest.copy(items = currentManifest.items.filter { it.deletedAt == null }))
                                    showTrashModal = false
                                    showToast("Trash emptied permanently")
                                }) {
                                    Text("Empty All", color = palette.danger, fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    },
                    text = {
                        if (trashedItems.isEmpty()) {
                            Text("Trash is empty.", color = palette.muted, fontSize = 13.5.sp)
                        } else {
                            Column(
                                modifier = Modifier.verticalScroll(rememberScrollState()),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                trashedItems.forEach { it ->
                                    Surface(
                                        color = palette.elevated,
                                        shape = RoundedCornerShape(12.dp),
                                        border = BorderStroke(1.dp, palette.border),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(10.dp).fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.SpaceBetween
                                        ) {
                                            Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                                                Text(it.title, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                Text(it.kind.uppercase(), color = palette.muted, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
                                            }
                                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                                TextButton(
                                                    onClick = {
                                                        persist(currentManifest.copy(items = currentManifest.items.map { cur ->
                                                            if (cur.id == it.id) cur.copy(deletedAt = null, updatedAt = Instant.now().toString()) else cur
                                                        }))
                                                        showToast("Restored \"${it.title}\"")
                                                    },
                                                    contentPadding = PaddingValues(horizontal = 8.dp)
                                                ) {
                                                    Text("Restore", color = palette.primaryBright, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                                                }
                                                IconButton(
                                                    onClick = {
                                                        persist(currentManifest.copy(items = currentManifest.items.filterNot { cur -> cur.id == it.id }))
                                                        showToast("Deleted forever")
                                                    },
                                                    modifier = Modifier.size(32.dp)
                                                ) {
                                                    Icon(Icons.Default.DeleteForever, contentDescription = "Delete Forever", tint = palette.danger, modifier = Modifier.size(18.dp))
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    confirmButton = {
                        TextButton(onClick = { showTrashModal = false }) { Text("Close", color = palette.muted) }
                    }
                )
            }

            // Android-Specific Visual Patch Notes (Auto-shown once after installing an update!)
            if (showPatchNotesModal && currentManifest != null) {
                PatchNotesModalMobile(
                    palette = palette,
                    autoOpened = patchNotesAutoOpened,
                    onDismiss = {
                        appContext.getSharedPreferences("mv_ui_prefs", Context.MODE_PRIVATE)
                            .edit()
                            .putString("last_seen_patch_notes_android", GitHubUpdater.CURRENT_VERSION)
                            .apply()
                        showPatchNotesModal = false
                        patchNotesAutoOpened = false
                    }
                )
            }

            // Settings, Themes, Security & GitHub Releases Updater Sheet
            if (showSettingsModal && currentManifest != null) {
                SettingsAndUpdaterDialog(
                    repo = repo,
                    manifest = currentManifest,
                    palette = palette,
                    activeThemeId = themeId,
                    fxIntensity = fxIntensity,
                    screenShieldEnabled = screenShieldEnabled,
                    autoLockOnLeave = autoLockOnLeave,
                    inactivityTimeoutSec = inactivityTimeoutSec,
                    autoPromptBiometric = autoPromptBiometric,
                    biometricCapability = biometricCapability,
                    biometricEnrolled = biometricEnrolled,
                    onSelectTheme = { themeId = it },
                    onFxChange = { fxIntensity = it },
                    onToggleScreenShield = onToggleScreenShield,
                    onToggleAutoLock = onToggleAutoLockOnLeave,
                    onChangeInactivityTimeout = onChangeInactivityTimeout,
                    onToggleAutoPromptBiometric = onToggleAutoPromptBiometric,
                    onToggleBiometricUnlock = onToggleBiometricUnlock,
                    autoCheckUpdates = autoCheckUpdates,
                    updateNotificationsEnabled = updateNotificationsEnabled,
                    onToggleAutoCheckUpdates = { next ->
                        autoCheckUpdates = next
                        uiPrefs.edit().putBoolean("auto_check_updates", next).apply()
                    },
                    onToggleUpdateNotifications = { next ->
                        updateNotificationsEnabled = next
                        uiPrefs.edit().putBoolean("update_notifications_enabled", next).apply()
                    },
                    onToast = { showToast(it) },
                    onCopySensitive = onCopySensitive,
                    onExportBackup = onExportEncryptedBackup,
                    onRestoreBackup = onRestoreEncryptedBackup,
                    onOpenUrl = onOpenUrl,
                    onInstallApkFile = onInstallApkFile,
                    onOpenPatchNotes = {
                        showSettingsModal = false
                        patchNotesAutoOpened = false
                        showPatchNotesModal = true
                    },
                    onOpenTrash = {
                        showSettingsModal = false
                        showTrashModal = true
                    },
                    onDismiss = { showSettingsModal = false }
                )
            }

            // Floating Toast
            if (toastMsg != null) {
                Surface(
                    color = palette.elevated,
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.65f)),
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .navigationBarsPadding()
                        .padding(bottom = 86.dp, start = 20.dp, end = 20.dp)
                ) {
                    Text(
                        toastMsg!!,
                        color = Color.White,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp)
                    )
                }
            }
        }
    }
}

private fun tabIcon(t: MvTab) = when (t) {
    MvTab.OVERVIEW -> Icons.Default.Home
    MvTab.PASSWORDS -> Icons.Default.Key
    MvTab.FINANCE -> Icons.Default.AccountBalanceWallet
    MvTab.CHAT -> Icons.Default.Lock
    MvTab.PEOPLE -> Icons.Default.People
    MvTab.NOTES -> Icons.Default.Description
    MvTab.INTEL -> Icons.Default.Hub
    MvTab.DROP -> Icons.Default.QrCodeScanner
}

@Composable
private fun LockOrSetupScreen(
    repo: VaultRepository,
    vaultExists: Boolean,
    palette: MvPalette,
    biometricAvailable: Boolean,
    biometricEnrolled: Boolean,
    autoPromptBiometric: Boolean,
    onRequestBiometricUnlock: ((MvManifest) -> Unit, (String) -> Unit) -> Unit,
    onUnlocked: (MvManifest) -> Unit,
    onCreate: (String, String, String?) -> Unit
) {
    var vaultName by remember { mutableStateOf("MV Vault") }
    var password by remember { mutableStateOf("") }
    var duress by remember { mutableStateOf("") }
    var showPwd by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var lockoutSec by remember { mutableIntStateOf(((repo.getLockoutRemainingMs() + 999L) / 1000L).toInt()) }

    LaunchedEffect(lockoutSec) {
        while (lockoutSec > 0) {
            delay(1000L)
            lockoutSec = ((repo.getLockoutRemainingMs() + 999L) / 1000L).toInt()
        }
    }

    LaunchedEffect(vaultExists, biometricEnrolled, autoPromptBiometric) {
        if (vaultExists && biometricEnrolled && biometricAvailable && autoPromptBiometric && lockoutSec == 0) {
            delay(250L)
            onRequestBiometricUnlock(
                { loaded -> onUnlocked(loaded) },
                { msg -> error = msg }
            )
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .imePadding()
            .padding(24.dp),
        contentAlignment = Alignment.Center
    ) {
        Surface(
            color = palette.panel.copy(alpha = 0.94f),
            shape = RoundedCornerShape(24.dp),
            border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.4f)),
            modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth()
        ) {
            Column(
                modifier = Modifier.padding(24.dp).verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Image(
                    painter = painterResource(R.drawable.mv_logo),
                    contentDescription = "MV",
                    modifier = Modifier.size(64.dp).clip(RoundedCornerShape(16.dp))
                )
                Text(
                    if (vaultExists) "MV Vault" else "Create Vault",
                    color = Color.White,
                    fontWeight = FontWeight.Bold,
                    fontSize = 21.sp
                )
                Text(
                    if (vaultExists) "Local encrypted vault" else "Set your master password",
                    color = palette.muted,
                    fontSize = 13.sp
                )

                if (lockoutSec > 0) {
                    Surface(
                        color = palette.danger.copy(alpha = 0.16f),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, palette.danger.copy(alpha = 0.55f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            "Brute-force cooldown active — try again in ${lockoutSec}s",
                            color = palette.danger,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }

                if (!vaultExists) {
                    OutlinedTextField(
                        value = vaultName,
                        onValueChange = { vaultName = it },
                        label = { Text("Vault Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text("Master Password") },
                    singleLine = true,
                    visualTransformation = if (showPwd) VisualTransformation.None else PasswordVisualTransformation(),
                    trailingIcon = {
                        IconButton(onClick = { showPwd = !showPwd }) {
                            Icon(if (showPwd) Icons.Default.VisibilityOff else Icons.Default.Visibility, contentDescription = null)
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                )

                if (!vaultExists) {
                    OutlinedTextField(
                        value = duress,
                        onValueChange = { duress = it },
                        label = { Text("Optional Duress Decoy Password") },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                if (error != null) Text(error!!, color = palette.danger, fontSize = 13.sp)

                Button(
                    enabled = lockoutSec == 0,
                    onClick = {
                        error = null
                        try {
                            if (vaultExists) onUnlocked(repo.unlockVault(password))
                            else onCreate(vaultName, password, duress.ifBlank { null })
                        } catch (e: Exception) {
                            error = e.message ?: "Access denied"
                            lockoutSec = ((repo.getLockoutRemainingMs() + 999L) / 1000L).toInt()
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth().height(52.dp)
                ) {
                    Icon(Icons.Default.LockOpen, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text(if (vaultExists) "Decrypt & Unlock" else "Initialize Vault", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                }

                if (vaultExists && biometricEnrolled && biometricAvailable) {
                    OutlinedButton(
                        enabled = lockoutSec == 0,
                        onClick = {
                            error = null
                            onRequestBiometricUnlock(
                                { loaded -> onUnlocked(loaded) },
                                { msg -> error = msg }
                            )
                        },
                        border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.65f)),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().height(52.dp)
                    ) {
                        Icon(Icons.Default.Fingerprint, contentDescription = null, tint = palette.primary, modifier = Modifier.size(22.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("Unlock with Fingerprint", color = palette.primaryBright, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun OverviewWorkspaceMobile(
    manifest: MvManifest,
    repo: VaultRepository,
    palette: MvPalette,
    isWide: Boolean,
    activeFolderId: String?,
    starredOnly: Boolean,
    unlockedFolderIds: Set<String>,
    onSelectFolder: (MvFolder?) -> Unit,
    onNewFolder: () -> Unit,
    onRenameFolder: (MvFolder) -> Unit,
    onDeleteFolder: (MvFolder) -> Unit,
    onToggleStarredFilter: () -> Unit,
    onScanQr: () -> Unit,
    onImportFile: () -> Unit,
    onOpenDrop: () -> Unit,
    onOpenIntelMap: () -> Unit,
    onOpenFinance: () -> Unit,
    onOpenPeople: () -> Unit,
    onOpenNotes: () -> Unit,
    onOpenChat: () -> Unit,
    onOpenItem: (MvItem) -> Unit,
    onToggleFavorite: (String) -> Unit,
    onRenameItem: (MvItem) -> Unit,
    onMoveItem: (MvItem) -> Unit,
    onRequestDeleteItem: (MvItem) -> Unit
) {
    var search by remember { mutableStateOf("") }
    val activeItems = remember(manifest.items) { manifest.items.filter { it.deletedAt == null } }
    val filteredItems = remember(activeItems, activeFolderId, starredOnly, search) {
        val q = search.trim().lowercase()
        activeItems.filter { it ->
            if (activeFolderId != null && it.folderId != activeFolderId) return@filter false
            if (starredOnly && !it.favorite) return@filter false
            if (q.isEmpty()) return@filter true
            "${it.title} ${it.kind} ${it.password?.username ?: ""} ${it.person?.fullName ?: ""} ${it.note?.content ?: ""}"
                .lowercase().contains(q)
        }
    }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // Spotlight Search Bar
        item {
            OutlinedTextField(
                value = search,
                onValueChange = { search = it },
                placeholder = { Text("Search vault...", color = palette.muted, fontSize = 15.sp) },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = palette.muted) },
                trailingIcon = {
                    if (search.isNotEmpty()) {
                        IconButton(onClick = { search = "" }) {
                            Icon(Icons.Default.Close, contentDescription = "Clear", tint = palette.muted)
                        }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth()
            )
        }

        // Quiet Inline Quick Actions & Summary (Zero Command-Desk dashboard slop!)
        if (activeFolderId == null && search.isBlank()) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        Button(
                            onClick = onScanQr,
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                            modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Icon(Icons.Default.QrCodeScanner, contentDescription = null, modifier = Modifier.size(17.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Sync", fontSize = 14.sp, fontWeight = FontWeight.Bold, maxLines = 1)
                        }
                        OutlinedButton(
                            onClick = onImportFile,
                            border = BorderStroke(1.dp, palette.border),
                            modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Icon(Icons.Default.UploadFile, contentDescription = null, tint = palette.primary, modifier = Modifier.size(17.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Import", fontSize = 14.sp, color = Color.White, maxLines = 1)
                        }
                    }

                    val fileCount = activeItems.count { it.kind == "file" }
                    val pwdCount = activeItems.count { it.kind == "password" }
                    val noteCount = activeItems.count { it.kind == "note" }
                    val pplCount = activeItems.count { it.kind == "person" }
                    Text(
                        "$fileCount files · $pwdCount logins · $noteCount notes · $pplCount people",
                        color = palette.muted,
                        fontSize = 12.sp,
                        fontFamily = FontFamily.Monospace,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    LazyRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        item {
                            FilterChip(
                                selected = false,
                                onClick = onOpenPeople,
                                label = { Text("People", fontSize = 12.5.sp, maxLines = 1) },
                                leadingIcon = { Icon(Icons.Default.People, contentDescription = null, modifier = Modifier.size(15.dp)) }
                            )
                        }
                        item {
                            FilterChip(
                                selected = false,
                                onClick = onOpenNotes,
                                label = { Text("Notes", fontSize = 12.5.sp, maxLines = 1) },
                                leadingIcon = { Icon(Icons.Default.Description, contentDescription = null, modifier = Modifier.size(15.dp)) }
                            )
                        }
                        item {
                            FilterChip(
                                selected = starredOnly,
                                onClick = onToggleStarredFilter,
                                label = { Text("Starred", fontSize = 12.5.sp, maxLines = 1) },
                                leadingIcon = { Icon(Icons.Default.Star, contentDescription = null, modifier = Modifier.size(15.dp)) }
                            )
                        }
                        item {
                            FilterChip(
                                selected = false,
                                onClick = onOpenIntelMap,
                                label = { Text("Intel Map", fontSize = 12.5.sp, maxLines = 1) },
                                leadingIcon = { Icon(Icons.Default.Hub, contentDescription = null, modifier = Modifier.size(15.dp)) }
                            )
                        }
                        item {
                            FilterChip(
                                selected = false,
                                onClick = onOpenChat,
                                label = { Text("Secret Chat", fontSize = 12.5.sp, maxLines = 1) },
                                leadingIcon = { Icon(Icons.Default.Lock, contentDescription = null, modifier = Modifier.size(15.dp)) }
                            )
                        }
                    }
                }
            }
        }

        // Visual Folders Shelf (with + New Folder, Rename/Delete active folder, and PIN lock indicators)
        item {
            val activeFolderObj = manifest.folders.find { it.id == activeFolderId }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (activeFolderObj != null) "FOLDER: ${activeFolderObj.name}" else "FOLDERS",
                    color = palette.muted,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (activeFolderObj != null) {
                        IconButton(onClick = { onRenameFolder(activeFolderObj) }, modifier = Modifier.size(34.dp)) {
                            Icon(Icons.Default.Edit, contentDescription = "Rename Folder", tint = palette.sky, modifier = Modifier.size(17.dp))
                        }
                        IconButton(onClick = { onDeleteFolder(activeFolderObj) }, modifier = Modifier.size(34.dp)) {
                            Icon(Icons.Default.DeleteOutline, contentDescription = "Delete Folder", tint = palette.danger, modifier = Modifier.size(18.dp))
                        }
                        TextButton(onClick = { onSelectFolder(null) }, contentPadding = PaddingValues(horizontal = 8.dp)) {
                            Text("All", color = palette.primary, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                        }
                    } else {
                        TextButton(onClick = onNewFolder, contentPadding = PaddingValues(horizontal = 8.dp)) {
                            Icon(Icons.Default.CreateNewFolder, contentDescription = null, tint = palette.primary, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("New Folder", color = palette.primary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
            Spacer(Modifier.height(6.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(manifest.folders, key = { it.id }) { f ->
                    val isSel = activeFolderId == f.id
                    val isSealed = !f.pinHash.isNullOrBlank() && f.id !in unlockedFolderIds
                    val itemCount = activeItems.count { it.folderId == f.id }
                    Surface(
                        color = if (isSel) palette.primary.copy(alpha = 0.2f) else palette.elevated,
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, if (isSel) palette.primary else palette.border),
                        modifier = Modifier.clickable { onSelectFolder(if (isSel) null else f) }
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 13.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(7.dp)
                        ) {
                            Icon(Icons.Default.Folder, contentDescription = null, tint = palette.primary, modifier = Modifier.size(18.dp))
                            Text(f.name, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1)
                            if (itemCount > 0) {
                                Text(itemCount.toString(), color = palette.muted, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace)
                            }
                            if (!f.pinHash.isNullOrBlank()) {
                                Icon(
                                    Icons.Default.Lock,
                                    contentDescription = "PIN",
                                    tint = if (isSealed) palette.amber else palette.primary,
                                    modifier = Modifier.size(14.dp)
                                )
                            }
                        }
                    }
                }
                item {
                    Surface(
                        color = palette.bg.copy(alpha = 0.7f),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier.clickable(onClick = onNewFolder)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 13.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp)
                        ) {
                            Icon(Icons.Default.Add, contentDescription = null, tint = palette.primary, modifier = Modifier.size(18.dp))
                            Text("Folder", color = palette.muted, fontSize = 13.5.sp)
                        }
                    }
                }
            }
        }

        // Uniform Responsive Item Cards (2 columns on phones, 3 on tablets)
        if (filteredItems.isEmpty()) {
            item {
                Surface(
                    color = palette.panel.copy(alpha = 0.75f),
                    shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(28.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("No items yet", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                        Spacer(Modifier.height(6.dp))
                        Text("Tap Sync PC above or tap + to add encrypted passwords, notes, contacts, or files.", color = palette.muted, fontSize = 13.5.sp)
                    }
                }
            }
        } else {
            val cols = if (isWide) 3 else 2
            val chunked = filteredItems.chunked(cols)
            items(chunked) { rowItems ->
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                    rowItems.forEach { item ->
                        UniformVaultCard(
                            item = item,
                            repo = repo,
                            palette = palette,
                            onClick = { onOpenItem(item) },
                            onStar = { onToggleFavorite(item.id) },
                            onRename = { onRenameItem(item) },
                            onMove = { onMoveItem(item) },
                            onRequestDelete = { onRequestDeleteItem(item) },
                            modifier = Modifier.weight(1f)
                        )
                    }
                    repeat(cols - rowItems.size) {
                        Spacer(Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

@Composable
private fun UniformVaultCard(
    item: MvItem,
    repo: VaultRepository,
    palette: MvPalette,
    onClick: () -> Unit,
    onStar: () -> Unit,
    onRename: () -> Unit,
    onMove: () -> Unit,
    onRequestDelete: () -> Unit,
    modifier: Modifier = Modifier
) {
    var menuOpen by remember { mutableStateOf(false) }
    val filePayload = item.file
    val isPhoto = item.kind == "file" && filePayload?.mimeType?.startsWith("image/") == true
    val cacheKey = if (isPhoto) filePayload?.let { "${item.id}:${it.blobId}" } else null
    var thumb by remember(cacheKey) { mutableStateOf(cacheKey?.let { MobileThumbCache.get(it) }) }

    LaunchedEffect(cacheKey) {
        if (cacheKey == null || thumb != null || filePayload == null) return@LaunchedEffect
        val loaded = withContext(Dispatchers.IO) {
            try {
                val raw = repo.readBlob(filePayload.blobId)
                try {
                    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeByteArray(raw, 0, raw.size, bounds)
                    var sample = 1
                    while (bounds.outWidth / sample > 360 || bounds.outHeight / sample > 360) {
                        sample *= 2
                    }
                    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                    BitmapFactory.decodeByteArray(raw, 0, raw.size, opts)?.asImageBitmap()
                } finally {
                    raw.fill(0)
                }
            } catch (_: Exception) {
                null
            }
        }
        if (loaded != null) {
            MobileThumbCache.put(cacheKey, loaded)
            thumb = loaded
        }
    }

    val (icon, tint) = when (item.kind) {
        "password" -> Icons.Default.Key to palette.amber
        "person" -> Icons.Default.Person to palette.sky
        "note" -> Icons.Default.Description to palette.primary
        else -> if (filePayload?.extension?.lowercase() == "pdf") Icons.Default.PictureAsPdf to palette.danger
        else Icons.AutoMirrored.Filled.InsertDriveFile to palette.accent
    }

    Surface(
        color = palette.elevated.copy(alpha = 0.94f),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = modifier.clickable(onClick = onClick)
    ) {
        Column {
            // Uniform 108dp Visual Preview Stage
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(108.dp)
                    .background(tint.copy(alpha = 0.11f)),
                contentAlignment = Alignment.Center
            ) {
                if (thumb != null) {
                    Image(
                        bitmap = thumb!!,
                        contentDescription = item.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                } else {
                    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(38.dp))
                }
                IconButton(
                    onClick = onStar,
                    modifier = Modifier.align(Alignment.TopEnd).size(36.dp)
                ) {
                    Icon(
                        if (item.favorite) Icons.Default.Star else Icons.Default.StarBorder,
                        contentDescription = "Star",
                        tint = if (item.favorite) palette.amber else Color.White.copy(alpha = 0.78f),
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(item.title, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.height(2.dp))
                    Text(
                        filePayload?.extension?.uppercase() ?: item.kind.uppercase(),
                        color = palette.muted,
                        fontSize = 11.5.sp,
                        maxLines = 1
                    )
                }
                Box {
                    IconButton(onClick = { menuOpen = true }, modifier = Modifier.size(32.dp)) {
                        Icon(Icons.Default.MoreVert, contentDescription = "Options", tint = palette.muted, modifier = Modifier.size(18.dp))
                    }
                    DropdownMenu(
                        expanded = menuOpen,
                        onDismissRequest = { menuOpen = false }
                    ) {
                        DropdownMenuItem(
                            text = { Text("Rename") },
                            leadingIcon = { Icon(Icons.Default.Edit, contentDescription = null) },
                            onClick = { menuOpen = false; onRename() }
                        )
                        DropdownMenuItem(
                            text = { Text("Move to Folder") },
                            leadingIcon = { Icon(Icons.AutoMirrored.Filled.DriveFileMove, contentDescription = null) },
                            onClick = { menuOpen = false; onMove() }
                        )
                        DropdownMenuItem(
                            text = { Text(if (item.favorite) "Unstar" else "Star") },
                            leadingIcon = { Icon(Icons.Default.Star, contentDescription = null) },
                            onClick = { menuOpen = false; onStar() }
                        )
                        DropdownMenuItem(
                            text = { Text("Delete", color = palette.danger) },
                            leadingIcon = { Icon(Icons.Default.DeleteOutline, contentDescription = null, tint = palette.danger) },
                            onClick = { menuOpen = false; onRequestDelete() }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CreationStudioDialogMobile(
    folders: List<MvFolder>,
    defaultFolderId: String?,
    palette: MvPalette,
    onDismiss: () -> Unit,
    onImportFile: () -> Unit,
    onCaptureCamera: () -> Unit,
    onSaveItem: (MvItem) -> Unit,
    onCreateFolder: (MvFolder) -> Unit
) {
    var kind by remember { mutableStateOf("password") }
    var title by remember { mutableStateOf("") }
    var f1 by remember { mutableStateOf("") }
    var f2 by remember { mutableStateOf("") }
    var f3 by remember { mutableStateOf("") }
    var chosenFolderId by remember { mutableStateOf(defaultFolderId) }

    AlertDialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
        modifier = Modifier.fillMaxWidth(0.92f),
        containerColor = palette.panel,
        title = { Text("Create in Vault", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 19.sp) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(
                        listOf(
                            "password" to "Password",
                            "person" to "Person",
                            "note" to "Note",
                            "wifi" to "Wi-Fi QR",
                            "seed" to "Crypto Seed",
                            "folder" to "Folder",
                            "file" to "Import Files",
                            "camera" to "Private Camera"
                        )
                    ) { (id, lbl) ->
                        FilterChip(
                            selected = kind == id,
                            onClick = {
                                when (id) {
                                    "file" -> onImportFile()
                                    "camera" -> onCaptureCamera()
                                    else -> kind = id
                                }
                            },
                            label = { Text(lbl, fontSize = 13.sp) }
                        )
                    }
                }
                OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text(if (kind == "folder") "Folder Name" else "Title / Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                when (kind) {
                    "password" -> {
                        OutlinedTextField(value = f1, onValueChange = { f1 = it }, label = { Text("Username / Email") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(
                            value = f2,
                            onValueChange = { f2 = it },
                            label = { Text("Password") },
                            trailingIcon = {
                                IconButton(onClick = { f2 = MvVaultCrypto.generatePassword(20) }) {
                                    Icon(Icons.Default.Refresh, contentDescription = "Generate", tint = palette.primary)
                                }
                            },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(value = f3, onValueChange = { f3 = it }, label = { Text("Optional 2FA Secret") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    }
                    "person" -> {
                        OutlinedTextField(value = f1, onValueChange = { f1 = it }, label = { Text("Relationship / Org") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(value = f2, onValueChange = { f2 = it }, label = { Text("Phone") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(value = f3, onValueChange = { f3 = it }, label = { Text("Email") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    }
                    "note" -> {
                        OutlinedTextField(value = f1, onValueChange = { f1 = it }, label = { Text("Content (- [ ] for checklist)") }, minLines = 4, modifier = Modifier.fillMaxWidth())
                    }
                    "folder" -> {
                        OutlinedTextField(value = f1, onValueChange = { f1 = it }, label = { Text("Optional Folder PIN (4+ chars)") }, visualTransformation = PasswordVisualTransformation(), singleLine = true, modifier = Modifier.fillMaxWidth())
                    }
                    "wifi" -> {
                        OutlinedTextField(value = f1, onValueChange = { f1 = it }, label = { Text("Wi-Fi Network Name (SSID)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(value = f2, onValueChange = { f2 = it }, label = { Text("Wi-Fi Password") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(value = f3, onValueChange = { f3 = it }, label = { Text("Security (WPA / WEP / nopass)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    }
                    "seed" -> {
                        OutlinedTextField(value = f1, onValueChange = { f1 = it }, label = { Text("12 or 24 Seed Words (space separated)") }, minLines = 4, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(value = f2, onValueChange = { f2 = it }, label = { Text("Optional BIP-39 Passphrase") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    }
                }

                if (kind != "folder" && folders.isNotEmpty()) {
                    Text("Save in Folder", color = palette.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        item {
                            FilterChip(
                                selected = chosenFolderId == null,
                                onClick = { chosenFolderId = null },
                                label = { Text("Default", fontSize = 12.sp) }
                            )
                        }
                        items(folders) { fld ->
                            FilterChip(
                                selected = chosenFolderId == fld.id,
                                onClick = { chosenFolderId = fld.id },
                                label = { Text(fld.name, fontSize = 12.sp) }
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val now = Instant.now().toString()
                    val t = title.ifBlank { "Untitled" }
                    if (kind == "folder") {
                        val id = "fld-${UUID.randomUUID().toString().take(10)}"
                        val pinHash = if (f1.trim().length >= 4) MvVaultCrypto.hashFolderPin(id, f1.trim()) else null
                        onCreateFolder(MvFolder(id, t, null, "folder", "#10e87a", pinHash, now, now))
                    } else {
                        val item = when (kind) {
                            "password" -> MvItem("itm-${UUID.randomUUID().toString().take(12)}", "password", chosenFolderId ?: "fld-passwords", t, emptyList(), false, "", now, now, password = MvPasswordPayload(t, f1, "", f2, "", "other", f3))
                            "person" -> MvItem("itm-${UUID.randomUUID().toString().take(12)}", "person", chosenFolderId ?: "fld-people", t, emptyList(), false, "", now, now, person = MvPersonPayload(t, f1, "", listOfNotNull(f2.ifBlank { null }), listOfNotNull(f3.ifBlank { null })))
                            "wifi" -> {
                                val ssid = f1.trim().ifBlank { t }
                                val sec = f3.trim().uppercase().let { if (it in listOf("WPA", "WEP", "NOPASS")) it else "WPA" }
                                val qrStr = "WIFI:T:${if (sec == "NOPASS") "nopass" else sec};S:$ssid;P:${f2};;"
                                MvItem("itm-${UUID.randomUUID().toString().take(12)}", "note", chosenFolderId ?: "fld-passwords", "Wi-Fi: $ssid", listOf("wifi"), false, "", now, now, note = MvNotePayload("MV-WIFI-CARD\nSSID: $ssid\nPASSWORD: $f2\nSECURITY: $sec\nQR: $qrStr", "plain"))
                            }
                            "seed" -> {
                                val words = f1.trim().split(Regex("\\s+")).filter { it.isNotBlank() }
                                val numbered = words.mapIndexed { idx, w -> "${idx + 1}. $w" }.joinToString("\n")
                                val extra = if (f2.isNotBlank()) "\n\nPassphrase: $f2" else ""
                                MvItem("itm-${UUID.randomUUID().toString().take(12)}", "note", chosenFolderId ?: "fld-passwords", "Seed: $t", listOf("seed", "crypto"), false, "", now, now, note = MvNotePayload("MV-SEED-PHRASE (${words.size} words)\n$numbered$extra", "plain"))
                            }
                            else -> MvItem("itm-${UUID.randomUUID().toString().take(12)}", "note", chosenFolderId ?: "fld-docs", t, emptyList(), false, "", now, now, note = MvNotePayload(f1, "markdown"))
                        }
                        onSaveItem(item)
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
            ) { Text("Encrypt & Save", fontWeight = FontWeight.Bold) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = palette.muted) } }
    )
}

@Composable
private fun SettingsAndUpdaterDialog(
    repo: VaultRepository,
    manifest: MvManifest,
    palette: MvPalette,
    activeThemeId: String,
    fxIntensity: Float,
    screenShieldEnabled: Boolean,
    autoLockOnLeave: Boolean,
    inactivityTimeoutSec: Int,
    autoPromptBiometric: Boolean,
    biometricCapability: BiometricCapability,
    biometricEnrolled: Boolean,
    onSelectTheme: (String) -> Unit,
    onFxChange: (Float) -> Unit,
    onToggleScreenShield: (Boolean) -> Unit,
    onToggleAutoLock: (Boolean) -> Unit,
    onChangeInactivityTimeout: (Int) -> Unit,
    onToggleAutoPromptBiometric: (Boolean) -> Unit,
    onToggleBiometricUnlock: (Boolean, (Boolean, String) -> Unit) -> Unit,
    autoCheckUpdates: Boolean,
    updateNotificationsEnabled: Boolean,
    onToggleAutoCheckUpdates: (Boolean) -> Unit,
    onToggleUpdateNotifications: (Boolean) -> Unit,
    onToast: (String) -> Unit,
    onCopySensitive: (String, String) -> Unit,
    onExportBackup: () -> Unit,
    onRestoreBackup: () -> Unit,
    onOpenUrl: (String) -> Unit,
    onInstallApkFile: (java.io.File) -> Unit,
    onOpenPatchNotes: () -> Unit,
    onOpenTrash: () -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    var updateInfo by remember { mutableStateOf<MobileUpdateInfo?>(null) }
    var auditReport by remember { mutableStateOf<MobileIntegrityReport?>(null) }
    var auditing by remember { mutableStateOf(false) }
    var checking by remember { mutableStateOf(false) }
    var updatingNow by remember { mutableStateOf(false) }
    var updateStatusText by remember { mutableStateOf<String?>(null) }
    var updateFraction by remember { mutableFloatStateOf(0f) }
    var err by remember { mutableStateOf<String?>(null) }
    var recMasterInput by remember { mutableStateOf("") }
    var showRecDialog by remember { mutableStateOf(false) }
    var generatedRecKey by remember { mutableStateOf<String?>(null) }
    var recBusy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    AlertDialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
        modifier = Modifier.fillMaxWidth(0.92f),
        containerColor = palette.panel,
        title = { Text("MV Security & Settings (v${GitHubUpdater.CURRENT_VERSION})", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                // Hardware Fingerprint / Biometric Unlock
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                        Text("Fingerprint / Screen-Lock Unlock", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                        Text(
                            when {
                                biometricCapability == BiometricCapability.UNAVAILABLE -> "No fingerprint/screen lock enrolled on phone"
                                biometricEnrolled -> "Hardware KeyStore AES-256-GCM active"
                                else -> "Tap to bind phone fingerprint to vault"
                            },
                            color = if (biometricEnrolled) palette.primary else palette.muted,
                            fontSize = 12.5.sp
                        )
                    }
                    Switch(
                        enabled = biometricCapability != BiometricCapability.UNAVAILABLE,
                        checked = biometricEnrolled,
                        onCheckedChange = { wantEnable ->
                            onToggleBiometricUnlock(wantEnable) { _, msg -> onToast(msg) }
                        }
                    )
                }

                if (biometricEnrolled) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                            Text("Auto-Prompt Fingerprint on Lock", color = Color.White, fontSize = 14.5.sp, fontWeight = FontWeight.Medium)
                            Text("Open fingerprint prompt automatically at lock screen", color = palette.muted, fontSize = 12.sp)
                        }
                        Switch(checked = autoPromptBiometric, onCheckedChange = onToggleAutoPromptBiometric)
                    }
                }

                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                        Text("Auto-Lock When Leaving App", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                        Text("Locks & wipes clipboard immediately on app switch", color = palette.muted, fontSize = 12.5.sp)
                    }
                    Switch(checked = autoLockOnLeave, onCheckedChange = onToggleAutoLock)
                }

                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                        Text("Anti-Screenshot Shield", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                        Text("Blocks screenshots & AI vision capture (FLAG_SECURE)", color = palette.muted, fontSize = 12.5.sp)
                    }
                    Switch(checked = screenShieldEnabled, onCheckedChange = onToggleScreenShield)
                }

                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Inactivity Auto-Lock Timer", color = palette.muted, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(listOf(60 to "1m", 120 to "2m", 300 to "5m", 900 to "15m", 0 to "Off")) { (sec, lbl) ->
                            FilterChip(
                                selected = inactivityTimeoutSec == sec,
                                onClick = { onChangeInactivityTimeout(sec) },
                                label = { Text(lbl, fontSize = 13.sp) }
                            )
                        }
                    }
                }

                HorizontalDivider(color = palette.border)

                Text("Matrix Theme", color = palette.muted, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(MV_THEMES) { th ->
                        FilterChip(
                            selected = activeThemeId == th.id,
                            onClick = { onSelectTheme(th.id) },
                            label = { Text(th.name, fontSize = 13.sp) }
                        )
                    }
                }

                Column {
                    Text("Matrix Rain Intensity (${(fxIntensity * 100).toInt()}%)", color = palette.muted, fontSize = 13.sp)
                    Slider(value = fxIntensity, onValueChange = onFxChange, valueRange = 0f..0.42f)
                }

                HorizontalDivider(color = palette.border)

                // What's New (Android Visual Patch Notes) + System Autofill + Trash
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(
                        onClick = onOpenPatchNotes,
                        border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.5f)),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                        contentPadding = PaddingValues(horizontal = 10.dp)
                    ) {
                        Icon(Icons.Default.AutoAwesome, contentDescription = null, tint = palette.primary, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("What's New", color = palette.primaryBright, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                    }
                    val trashedCount = manifest.items.count { it.deletedAt != null }
                    OutlinedButton(
                        onClick = onOpenTrash,
                        border = BorderStroke(1.dp, palette.border),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                        contentPadding = PaddingValues(horizontal = 10.dp)
                    ) {
                        Icon(Icons.Default.DeleteOutline, contentDescription = null, tint = palette.amber, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(if (trashedCount > 0) "Trash ($trashedCount)" else "Trash", color = Color.White, fontSize = 13.sp, maxLines = 1)
                    }
                }

                val notifPermLauncher = rememberLauncherForActivityResult(
                    ActivityResultContracts.RequestPermission()
                ) { granted ->
                    if (granted) {
                        onToggleUpdateNotifications(true)
                        onToast("Update notifications enabled")
                    } else {
                        onToggleUpdateNotifications(false)
                        onToast("Notification permission declined")
                    }
                }

                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                        Text("Auto-Check Updates on Open", color = Color.White, fontSize = 14.5.sp, fontWeight = FontWeight.Medium)
                        Text("Checks GitHub Releases tag automatically when unlocked", color = palette.muted, fontSize = 12.sp)
                    }
                    Switch(checked = autoCheckUpdates, onCheckedChange = onToggleAutoCheckUpdates)
                }

                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                        Text("Update Notifications", color = Color.White, fontSize = 14.5.sp, fontWeight = FontWeight.Medium)
                        Text("Notify when a new MV Mobile update is available", color = palette.muted, fontSize = 12.sp)
                    }
                    Switch(
                        checked = updateNotificationsEnabled,
                        onCheckedChange = { want ->
                            if (want && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                            ) {
                                notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            } else {
                                onToggleUpdateNotifications(want)
                            }
                        }
                    )
                }

                OutlinedButton(
                    onClick = {
                        try {
                            val intent = Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE).apply {
                                data = Uri.parse("package:${context.packageName}")
                            }
                            context.startActivity(intent)
                        } catch (_: Exception) {
                            onToast("Open Android Settings > Passwords & Autofill > select MV Vault")
                        }
                    },
                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.45f)),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp)
                ) {
                    Icon(Icons.Default.Key, contentDescription = null, tint = palette.primary, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Enable Android System Autofill", color = Color.White, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                }

                // Encrypted Backup Export & Restore (.mvbackup ZIP) + Emergency Recovery Key
                HorizontalDivider(color = palette.border)
                Text("Encrypted Vault Backup & Recovery", color = palette.muted, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(
                        onClick = onExportBackup,
                        border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.5f)),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                        contentPadding = PaddingValues(horizontal = 8.dp)
                    ) {
                        Icon(Icons.Default.CloudDownload, contentDescription = null, tint = palette.primary, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("Export .mvbackup", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                    }
                    OutlinedButton(
                        onClick = onRestoreBackup,
                        border = BorderStroke(1.dp, palette.amber.copy(alpha = 0.5f)),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                        contentPadding = PaddingValues(horizontal = 8.dp)
                    ) {
                        Icon(Icons.Default.Restore, contentDescription = null, tint = palette.amber, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("Restore Backup", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                    }
                }

                if (repo.activeRole == "primary") {
                    OutlinedButton(
                        onClick = { showRecDialog = !showRecDialog; generatedRecKey = null },
                        border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.45f)),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp)
                    ) {
                        Icon(Icons.Default.VpnKey, contentDescription = null, tint = palette.primary, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(7.dp))
                        Text("Generate Emergency Recovery Key", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                    if (showRecDialog) {
                        Surface(
                            color = palette.bg,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.4f)),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (generatedRecKey == null) {
                                    Text(
                                        "Creates a 32-char offline recovery code that unlocks your vault if you forget your password.",
                                        color = palette.muted,
                                        fontSize = 11.5.sp
                                    )
                                    OutlinedTextField(
                                        value = recMasterInput,
                                        onValueChange = { recMasterInput = it },
                                        label = { Text("Confirm Master Password") },
                                        visualTransformation = PasswordVisualTransformation(),
                                        singleLine = true,
                                        modifier = Modifier.fillMaxWidth()
                                    )
                                    Button(
                                        enabled = !recBusy && recMasterInput.isNotEmpty(),
                                        onClick = {
                                            scope.launch {
                                                recBusy = true
                                                err = null
                                                try {
                                                    val key = withContext(Dispatchers.IO) { repo.generateRecoveryKey(recMasterInput) }
                                                    generatedRecKey = key
                                                    recMasterInput = ""
                                                    onToast("Recovery Key generated — save it offline now!")
                                                } catch (e: Exception) {
                                                    err = e.message ?: "Could not generate recovery key"
                                                } finally {
                                                    recBusy = false
                                                }
                                            }
                                        },
                                        colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Text(if (recBusy) "Generating..." else "Create Recovery Key", fontWeight = FontWeight.Bold)
                                    }
                                } else {
                                    Text("SHOWN ONCE — WRITE DOWN OR SAVE OFFLINE:", color = palette.amber, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                    Text(
                                        generatedRecKey!!,
                                        color = palette.primaryBright,
                                        fontFamily = FontFamily.Monospace,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 13.sp
                                    )
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Button(
                                            onClick = {
                                                onCopySensitive(generatedRecKey!!, "Recovery Key")
                                                onToast("Recovery Key copied (auto-clears in 20s)")
                                            },
                                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black),
                                            modifier = Modifier.weight(1f)
                                        ) { Text("Copy Key", fontWeight = FontWeight.Bold, fontSize = 12.sp) }
                                        TextButton(onClick = { generatedRecKey = null; showRecDialog = false }) {
                                            Text("Done", color = palette.muted)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Cryptographic Vault Integrity Audit
                OutlinedButton(
                    enabled = !auditing,
                    onClick = {
                        scope.launch {
                            auditing = true
                            try {
                                auditReport = repo.runIntegrityAudit(manifest)
                            } finally {
                                auditing = false
                            }
                        }
                    },
                    border = BorderStroke(1.dp, palette.sky.copy(alpha = 0.5f)),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp)
                ) {
                    Icon(Icons.Default.VerifiedUser, contentDescription = null, tint = palette.sky, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(if (auditing) "Verifying Blobs..." else "Run Vault Integrity Audit", color = Color.White, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                }

                val rep = auditReport
                if (rep != null) {
                    Text(
                        "Audit: ${rep.verifiedBlobs}/${rep.totalBlobs} verified · ${rep.missingBlobs} missing · ${rep.corruptedBlobs} corrupted",
                        color = if (rep.missingBlobs == 0 && rep.corruptedBlobs == 0) palette.primaryBright else palette.danger,
                        fontSize = 12.5.sp,
                        fontFamily = FontFamily.Monospace
                    )
                }

                Text(MvVaultCrypto.engineLabel(), color = palette.primary, fontSize = 12.sp, fontFamily = FontFamily.Monospace)

                if (err != null) Text(err!!, color = palette.danger, fontSize = 13.sp)
                val info = updateInfo
                if (info != null) {
                    Text(
                        if (info.updateAvailable) "New release available: v${info.latestVersion}" else "Up to date (v${info.currentVersion})",
                        color = if (info.updateAvailable) palette.primaryBright else Color.White,
                        fontSize = 14.5.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    if (info.updateAvailable) {
                        if (info.deltaPatchUrl != null && info.deltaPatchSize > 0L) {
                            val deltaMb = "%.1f".format(info.deltaPatchSize / 1048576.0)
                            val fullMb = "%.1f".format(info.fullApkSize / 1048576.0)
                            Surface(
                                color = palette.primary.copy(alpha = 0.14f),
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.45f)),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    "Smart Delta Update: $deltaMb MB (saves ${info.savedPercent}% vs $fullMb MB full APK)",
                                    color = palette.primaryBright,
                                    fontSize = 12.5.sp,
                                    fontFamily = FontFamily.Monospace,
                                    modifier = Modifier.padding(10.dp)
                                )
                            }
                        }
                        if (updatingNow && updateStatusText != null) {
                            LinearProgressIndicator(
                                progress = { updateFraction.coerceIn(0.03f, 1f) },
                                color = palette.primary,
                                trackColor = palette.bg,
                                modifier = Modifier.fillMaxWidth().height(6.dp)
                            )
                            Text(
                                updateStatusText!!,
                                color = palette.primaryBright,
                                fontSize = 12.sp,
                                fontFamily = FontFamily.Monospace
                            )
                        }
                        val btnMb = if (info.deltaPatchUrl != null && info.deltaPatchSize > 0L) {
                            "%.1f MB".format(info.deltaPatchSize / 1048576.0)
                        } else if (info.fullApkSize > 0L) {
                            "%.1f MB".format(info.fullApkSize / 1048576.0)
                        } else ""

                        Button(
                            enabled = !updatingNow,
                            onClick = {
                                scope.launch {
                                    updatingNow = true
                                    err = null
                                    updateFraction = 0.05f
                                    updateStatusText = "Starting update..."
                                    try {
                                        val apkFile = GitHubUpdater.downloadAndPrepareUpdateApk(
                                            context = context,
                                            info = info
                                        ) { status, frac ->
                                            updateStatusText = status
                                            updateFraction = frac
                                        }
                                        updateStatusText = "Launching Android installer..."
                                        onInstallApkFile(apkFile)
                                    } catch (e: Exception) {
                                        err = e.message ?: "Update failed"
                                    } finally {
                                        updatingNow = false
                                    }
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                            modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)
                        ) {
                            Text(
                                if (updatingNow) "Updating..."
                                else if (info.deltaPatchUrl != null) "Install Smart Update ($btnMb)"
                                else "Download & Install v${info.latestVersion} ($btnMb)",
                                fontWeight = FontWeight.Bold,
                                fontSize = 14.sp
                            )
                        }
                        TextButton(onClick = { onOpenUrl(info.releaseUrl) }) {
                            Text("Open GitHub Release Page", color = palette.muted, fontSize = 12.5.sp)
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                enabled = !checking && !updatingNow,
                onClick = {
                    scope.launch {
                        checking = true; err = null
                        try { updateInfo = GitHubUpdater.checkLatestRelease(context) }
                        catch (e: Exception) { err = e.message }
                        finally { checking = false }
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
            ) { Text(if (checking) "Checking..." else "Check Updates", fontWeight = FontWeight.Bold) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Close", color = palette.muted) } }
    )
}
