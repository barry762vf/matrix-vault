package com.mv.vault.ui

import android.annotation.SuppressLint
import android.graphics.BitmapFactory
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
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
import com.mv.vault.crypto.BiometricCapability
import com.mv.vault.crypto.MvVaultCrypto
import com.mv.vault.data.*
import com.mv.vault.sync.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.UUID

enum class MvTab(val label: String) {
    OVERVIEW("Overview"),
    PASSWORDS("Passwords"),
    PEOPLE("People"),
    NOTES("Notes"),
    INTEL("Intel Map"),
    DROP("MV Drop")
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
    onRequestCameraPermission: () -> Unit,
    onRequestBluetoothPermission: () -> Unit,
    onOpenUrl: (String) -> Unit,
    onInstallApkFile: (java.io.File) -> Unit,
    externalImportedItem: MvItem?,
    onExternalImportConsumed: () -> Unit,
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
    var showQrScanner by remember { mutableStateOf(false) }
    var qrNeedsCode by remember { mutableStateOf<ParsedQrDrop?>(null) }
    var pendingMvDropFileJson by remember { mutableStateOf<String?>(null) }

    // MV Drop reactive state
    var dropSession by remember { mutableStateOf<MobileDropSession?>(null) }
    var pairedBanner by remember { mutableStateOf<Pair<String, String>?>(null) }
    var pendingDrop by remember { mutableStateOf<PendingMobileDrop?>(null) }
    var lastSyncBanner by remember { mutableStateOf<String?>(null) }
    var syncingNow by remember { mutableStateOf(false) }
    var lastInteractionMs by remember { mutableLongStateOf(System.currentTimeMillis()) }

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
    }

    fun lockVaultImmediate(reason: String? = null) {
        dropEngine.stopHostSession()
        dropSession = null
        showQrScanner = false
        viewerItem = null
        showSettingsModal = false
        showCreateStudio = false
        unlockedFolderIds = emptySet()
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

    // Consume imported file from phone gallery/documents
    LaunchedEffect(externalImportedItem) {
        val it = externalImportedItem
        val cur = manifest
        if (it != null && cur != null) {
            persist(cur.copy(items = listOf(it) + cur.items))
            onExternalImportConsumed()
            showToast("Encrypted \"${it.title}\" via Rust Core")
        }
    }

    /** Idempotent LWW merge matching PC mvDropServer.ts */
    fun mergeIncomingDrop(cur: MvManifest, drop: PendingMobileDrop): Pair<MvManifest, Int> {
        val existingFolders = cur.folders.associateBy { it.id }.toMutableMap()
        for (f in drop.folders) {
            if (!existingFolders.containsKey(f.id)) existingFolders[f.id] = f
        }

        val itemList = cur.items.toMutableList()
        val idxById = itemList.withIndex().associate { it.value.id to it.index }.toMutableMap()
        var mergedCount = 0

        for (incoming in drop.items) {
            val existingIdx = idxById[incoming.id]
            if (existingIdx != null && incoming.updatedAt <= itemList[existingIdx].updatedAt) {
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

            if (existingIdx != null) {
                itemList[existingIdx] = finalItem
            } else {
                itemList.add(0, finalItem)
                idxById[finalItem.id] = 0
            }
            mergedCount++
        }

        return cur.copy(folders = existingFolders.values.toList(), items = itemList) to mergedCount
    }

    fun executeQrAutoSync(parsed: ParsedQrDrop, pairingCode: String) {
        val cur = manifest ?: return
        scope.launch {
            syncingNow = true
            lastSyncBanner = when {
                !parsed.relayChannelId.isNullOrBlank() ->
                    "Connecting via Local Wi-Fi / Encrypted Relay / Bluetooth..."
                !parsed.btMac.isNullOrBlank() ->
                    "Auto-connecting via USB / Wi-Fi / Bluetooth RFCOMM..."
                else ->
                    "Auto-connecting via USB / Wi-Fi & ECDH P-256..."
            }
            try {
                val res = dropEngine.autoSyncWithPc(
                    candidateIps = parsed.ips,
                    port = parsed.port,
                    code = pairingCode,
                    manifest = cur,
                    btMac = parsed.btMac,
                    btChannel = parsed.btChannel,
                    relayChannelId = parsed.relayChannelId,
                    relayUrl = parsed.relayUrl
                )
                val (merged, added) = mergeIncomingDrop(cur, res.receivedDrop)
                persist(merged)
                lastSyncBanner = "Synced via ${res.connectedVia} with ${res.peerDeviceName} · +$added received · ${res.sentCount} sent · Safety ${res.safetyCode}"
                showToast("Synced via ${res.connectedVia} (+$added received)")
            } catch (e: Exception) {
                lastSyncBanner = "Sync failed: ${e.message}"
                showToast(e.message ?: "Sync failed")
            } finally {
                syncingNow = false
            }
        }
    }

    fun executeBluetoothAutoSync(device: android.bluetooth.BluetoothDevice, pairingCode: String) {
        val cur = manifest ?: return
        scope.launch {
            syncingNow = true
            lastSyncBanner = "Connecting over Native Bluetooth RFCOMM..."
            try {
                val res = dropEngine.autoSyncOverBluetoothDevice(device, pairingCode, cur)
                val (merged, added) = mergeIncomingDrop(cur, res.receivedDrop)
                persist(merged)
                lastSyncBanner = "Bluetooth QuickShare OK (${res.peerDeviceName}) · +$added received · ${res.sentCount} sent · Safety ${res.safetyCode}"
                showToast("Bluetooth synced with ${res.peerDeviceName} (+$added received)")
            } catch (e: Exception) {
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
                                        .padding(horizontal = 14.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                        if (!isWideScreen) {
                                            Image(
                                                painter = painterResource(R.drawable.mv_logo),
                                                contentDescription = "MV",
                                                modifier = Modifier.size(38.dp).clip(RoundedCornerShape(10.dp))
                                            )
                                            Spacer(Modifier.width(12.dp))
                                        }
                                        Column {
                                            Text(
                                                currentManifest.vaultName,
                                                color = Color.White,
                                                fontWeight = FontWeight.Bold,
                                                fontSize = 17.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                            Text(
                                                if (screenShieldEnabled) "Rust AES-256-GCM · Shield On" else "Shield Paused",
                                                color = if (screenShieldEnabled) palette.primary else palette.amber,
                                                fontSize = 11.5.sp,
                                                fontFamily = FontFamily.Monospace,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }

                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                        if (clipboardRemainingSec > 0) {
                                            Surface(
                                                color = palette.amber.copy(alpha = 0.16f),
                                                shape = RoundedCornerShape(10.dp),
                                                border = BorderStroke(1.dp, palette.amber.copy(alpha = 0.5f)),
                                                modifier = Modifier
                                                    .padding(end = 4.dp)
                                                    .clickable {
                                                        onClearClipboardNow()
                                                        showToast("Clipboard wiped immediately")
                                                    }
                                            ) {
                                                Text(
                                                    "Clip ${clipboardRemainingSec}s ×",
                                                    color = palette.amber,
                                                    fontSize = 11.5.sp,
                                                    fontFamily = FontFamily.Monospace,
                                                    fontWeight = FontWeight.Bold,
                                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                                )
                                            }
                                        }
                                        IconButton(onClick = {
                                            if (hasCameraPermission) showQrScanner = true
                                            else onRequestCameraPermission()
                                        }) {
                                            Icon(Icons.Default.QrCodeScanner, contentDescription = "Scan PC QR", tint = palette.primary)
                                        }
                                        IconButton(onClick = { showSettingsModal = true }) {
                                            Icon(Icons.Default.Settings, contentDescription = "Settings", tint = palette.muted)
                                        }
                                        IconButton(onClick = { lockVaultImmediate() }) {
                                            Icon(Icons.Default.Lock, contentDescription = "Lock", tint = palette.danger)
                                        }
                                    }
                                }
                            }
                        },
                        floatingActionButton = {
                            if (activeTab != MvTab.DROP && activeTab != MvTab.INTEL) {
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
                                // 5 clean spacious tabs on phones (Intel Map lives right inside Overview quick-pills!)
                                val phoneTabs = listOf(
                                    MvTab.OVERVIEW,
                                    MvTab.PASSWORDS,
                                    MvTab.PEOPLE,
                                    MvTab.NOTES,
                                    MvTab.DROP
                                )
                                NavigationBar(
                                    containerColor = palette.panel.copy(alpha = 0.97f),
                                    tonalElevation = 0.dp
                                ) {
                                    phoneTabs.forEach { t ->
                                        val isSelected = activeTab == t || (t == MvTab.OVERVIEW && activeTab == MvTab.INTEL)
                                        NavigationBarItem(
                                            selected = isSelected,
                                            onClick = { activeTab = t; activeFolderId = null; starredOnly = false },
                                            icon = { Icon(tabIcon(t), contentDescription = t.label, modifier = Modifier.size(22.dp)) },
                                            label = {
                                                Text(
                                                    if (t == MvTab.OVERVIEW) "Vault" else t.label,
                                                    fontSize = 11.sp,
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
                            when (activeTab) {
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
                                    onToggleStarredFilter = { starredOnly = !starredOnly },
                                    onScanQr = {
                                        if (hasCameraPermission) showQrScanner = true
                                        else onRequestCameraPermission()
                                    },
                                    onImportFile = onPickFileToImport,
                                    onOpenDrop = { activeTab = MvTab.DROP },
                                    onOpenIntelMap = { activeTab = MvTab.INTEL },
                                    onOpenItem = { it ->
                                        if (it.kind == "file") viewerItem = it
                                        else if (it.kind == "password") activeTab = MvTab.PASSWORDS
                                        else if (it.kind == "person") activeTab = MvTab.PEOPLE
                                        else if (it.kind == "note") activeTab = MvTab.NOTES
                                    },
                                    onToggleFavorite = { id ->
                                        persist(currentManifest.copy(items = currentManifest.items.map {
                                            if (it.id == id) it.copy(favorite = !it.favorite, updatedAt = Instant.now().toString()) else it
                                        }))
                                    },
                                    onDeleteItem = { id ->
                                        persist(currentManifest.copy(items = currentManifest.items.filterNot { it.id == id }))
                                        showToast("Deleted from encrypted vault")
                                    }
                                )
                                MvTab.PASSWORDS -> PasswordsWorkspaceMobile(
                                    items = currentManifest.items.filter { it.kind == "password" && it.password != null },
                                    palette = palette,
                                    onCopy = { v, lbl ->
                                        onCopySensitive(v, lbl)
                                        showToast("Copied $lbl (auto-clears in 20s)")
                                    },
                                    onToggleFavorite = { id ->
                                        persist(currentManifest.copy(items = currentManifest.items.map {
                                            if (it.id == id) it.copy(favorite = !it.favorite, updatedAt = Instant.now().toString()) else it
                                        }))
                                    }
                                )
                                MvTab.PEOPLE -> PeopleWorkspaceMobile(
                                    items = currentManifest.items.filter { it.kind == "person" && it.person != null },
                                    palette = palette,
                                    onCopy = { v, lbl ->
                                        onCopySensitive(v, lbl)
                                        showToast("Copied $lbl")
                                    }
                                )
                                MvTab.NOTES -> NotesWorkspaceMobile(
                                    items = currentManifest.items.filter { it.kind == "note" && it.note != null },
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
                                        persist(currentManifest.copy(items = currentManifest.items.filterNot { it.id == id }))
                                        showToast("Note deleted from encrypted vault")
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
                                    items = currentManifest.items,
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
                                    syncingNow = syncingNow,
                                    hasBluetoothPermission = hasBluetoothPermission,
                                    onRequestBluetoothPermission = onRequestBluetoothPermission,
                                    onScanQr = {
                                        if (hasCameraPermission) showQrScanner = true
                                        else onRequestCameraPermission()
                                    },
                                    onDiscoveredPcSync = { pc, code ->
                                        executeQrAutoSync(
                                            ParsedQrDrop(pc.ips, pc.port, pc.sessionId, pc.deviceName, code, pc.btMac, pc.btChannel),
                                            code
                                        )
                                    },
                                    onManualAutoSync = { ip, port, code ->
                                        executeQrAutoSync(
                                            ParsedQrDrop(listOf(ip), port, "", "MV PC", code),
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
                                    onSessionChanged = { dropSession = it },
                                    onPaired = { n, c -> pairedBanner = n to c },
                                    onPendingDrop = { pendingDrop = it },
                                    onAcceptDrop = { drop ->
                                        val (merged, added) = mergeIncomingDrop(currentManifest, drop)
                                        persist(merged)
                                        pendingDrop = null
                                        showToast("Encrypted $added item(s) from ${drop.senderDeviceName}")
                                    },
                                    onDeclineDrop = {
                                        pendingDrop = null
                                        showToast("Drop declined & wiped")
                                    },
                                    onCopyCode = { c ->
                                        onCopySensitive(c, "Pairing Code")
                                        showToast("Copied Pairing Code")
                                    },
                                    onToast = { showToast(it) }
                                )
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
                        val parsed = MvDropEngine.parseQrPayload(raw)
                        if (parsed == null) {
                            showToast("Invalid MV Drop QR Code")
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

            // Unified Creation Studio Dialog
            if (showCreateStudio && currentManifest != null) {
                CreationStudioDialogMobile(
                    palette = palette,
                    onDismiss = { showCreateStudio = false },
                    onImportFile = {
                        showCreateStudio = false
                        onPickFileToImport()
                    },
                    onSaveItem = { item ->
                        persist(currentManifest.copy(items = listOf(item) + currentManifest.items))
                        showCreateStudio = false
                        showToast("Encrypted \"${item.title}\"")
                    },
                    onCreateFolder = { folder ->
                        persist(currentManifest.copy(folders = currentManifest.folders + folder))
                        if (!folder.pinHash.isNullOrBlank()) unlockedFolderIds = unlockedFolderIds + folder.id
                        showCreateStudio = false
                        showToast("Created folder \"${folder.name}\"")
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
                    onToast = { showToast(it) },
                    onOpenUrl = onOpenUrl,
                    onInstallApkFile = onInstallApkFile,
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
                    modifier = Modifier.size(76.dp).clip(RoundedCornerShape(18.dp))
                )
                Text(
                    if (vaultExists) "Unlock MV Vault" else "Create Encrypted Vault",
                    color = Color.White,
                    fontWeight = FontWeight.Bold,
                    fontSize = 21.sp
                )
                Text(
                    MvVaultCrypto.engineLabel(),
                    color = palette.primary,
                    fontSize = 11.5.sp,
                    fontFamily = FontFamily.Monospace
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
    onToggleStarredFilter: () -> Unit,
    onScanQr: () -> Unit,
    onImportFile: () -> Unit,
    onOpenDrop: () -> Unit,
    onOpenIntelMap: () -> Unit,
    onOpenItem: (MvItem) -> Unit,
    onToggleFavorite: (String) -> Unit,
    onDeleteItem: (String) -> Unit
) {
    var search by remember { mutableStateOf("") }
    val filteredItems = remember(manifest.items, activeFolderId, starredOnly, search) {
        val q = search.trim().lowercase()
        manifest.items.filter { it ->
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

        // Flagship Command Hero
        if (activeFolderId == null && search.isBlank()) {
            item {
                Surface(
                    color = palette.panel.copy(alpha = 0.92f),
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.4f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text("Command Desk", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 19.sp)
                            Text(MvVaultCrypto.engineLabel(), color = palette.primary, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                        }
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            item {
                                FilterChip(
                                    selected = starredOnly,
                                    onClick = onToggleStarredFilter,
                                    label = { Text("Starred", fontSize = 13.sp, maxLines = 1) },
                                    leadingIcon = { Icon(Icons.Default.Star, contentDescription = null, modifier = Modifier.size(16.dp)) }
                                )
                            }
                            item {
                                FilterChip(
                                    selected = false,
                                    onClick = onOpenIntelMap,
                                    label = { Text("Intel Map", fontSize = 13.sp, maxLines = 1) },
                                    leadingIcon = { Icon(Icons.Default.Hub, contentDescription = null, modifier = Modifier.size(16.dp)) }
                                )
                            }
                            item {
                                FilterChip(
                                    selected = false,
                                    onClick = onOpenDrop,
                                    label = { Text("QuickShare", fontSize = 13.sp, maxLines = 1) },
                                    leadingIcon = { Icon(Icons.Default.Bluetooth, contentDescription = null, modifier = Modifier.size(16.dp)) }
                                )
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                            Button(
                                onClick = onScanQr,
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                                modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                Icon(Icons.Default.QrCodeScanner, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(6.dp))
                                Text("Sync PC", fontSize = 14.sp, fontWeight = FontWeight.Bold, maxLines = 1, softWrap = false)
                            }
                            OutlinedButton(
                                onClick = onImportFile,
                                border = BorderStroke(1.dp, palette.border),
                                modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                Icon(Icons.Default.UploadFile, contentDescription = null, tint = palette.primary, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(6.dp))
                                Text("Import", fontSize = 14.sp, color = Color.White, maxLines = 1, softWrap = false)
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            KpiBox("Files", manifest.items.count { it.kind == "file" }, palette.primary, palette, Modifier.weight(1f))
                            KpiBox("Logins", manifest.items.count { it.kind == "password" }, palette.amber, palette, Modifier.weight(1f))
                            KpiBox("People", manifest.items.count { it.kind == "person" }, palette.sky, palette, Modifier.weight(1f))
                            KpiBox("Notes", manifest.items.count { it.kind == "note" }, palette.accent, palette, Modifier.weight(1f))
                        }
                    }
                }
            }
        }

        // Visual Folders Shelf (with PIN lock indicators)
        if (manifest.folders.isNotEmpty()) {
            item {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        if (activeFolderId != null) "FOLDER: ${manifest.folders.find { it.id == activeFolderId }?.name ?: ""}" else "FOLDERS",
                        color = palette.muted,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    if (activeFolderId != null) {
                        TextButton(onClick = { onSelectFolder(null) }) {
                            Text("All Folders", color = palette.primary, fontSize = 13.sp)
                        }
                    }
                }
                Spacer(Modifier.height(6.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(manifest.folders) { f ->
                        val isSel = activeFolderId == f.id
                        val isSealed = !f.pinHash.isNullOrBlank() && f.id !in unlockedFolderIds
                        Surface(
                            color = if (isSel) palette.primary.copy(alpha = 0.2f) else palette.elevated,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, if (isSel) palette.primary else palette.border),
                            modifier = Modifier.clickable { onSelectFolder(if (isSel) null else f) }
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(7.dp)
                            ) {
                                Icon(Icons.Default.Folder, contentDescription = null, tint = palette.primary, modifier = Modifier.size(18.dp))
                                Text(f.name, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1)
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
                        Text("Tap Sync PC above to sync via Bluetooth, Wi-Fi, or USB, or tap + to add encrypted items.", color = palette.muted, fontSize = 13.5.sp)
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
                            onDelete = { onDeleteItem(item.id) },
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
    onDelete: () -> Unit,
    modifier: Modifier = Modifier
) {
    val isPhoto = item.kind == "file" && item.file?.mimeType?.startsWith("image/") == true
    val thumb = remember(item.id, isPhoto) {
        if (!isPhoto || item.file == null) null
        else try {
            val raw = repo.readBlob(item.file.blobId)
            val opts = BitmapFactory.Options().apply { inSampleSize = 4 }
            BitmapFactory.decodeByteArray(raw, 0, raw.size, opts).also { raw.fill(0) }
        } catch (_: Exception) { null }
    }

    val (icon, tint) = when (item.kind) {
        "password" -> Icons.Default.Key to palette.amber
        "person" -> Icons.Default.Person to palette.sky
        "note" -> Icons.Default.Description to palette.primary
        else -> if (item.file?.extension?.lowercase() == "pdf") Icons.Default.PictureAsPdf to palette.danger
        else Icons.Default.InsertDriveFile to palette.accent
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
                        bitmap = thumb.asImageBitmap(),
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
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(item.title, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.height(2.dp))
                    Text(
                        item.file?.extension?.uppercase() ?: item.kind.uppercase(),
                        color = palette.muted,
                        fontSize = 11.5.sp,
                        maxLines = 1
                    )
                }
                IconButton(onClick = onDelete, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Default.DeleteOutline, contentDescription = "Delete", tint = palette.muted, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}

@Composable
private fun KpiBox(label: String, value: Int, color: Color, palette: MvPalette, modifier: Modifier = Modifier) {
    Surface(
        color = palette.bg.copy(alpha = 0.72f),
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = modifier
    ) {
        Column(modifier = Modifier.padding(vertical = 12.dp, horizontal = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value.toString(), color = color, fontWeight = FontWeight.Bold, fontSize = 20.sp, maxLines = 1)
            Spacer(Modifier.height(2.dp))
            Text(label, color = palette.muted, fontSize = 11.5.sp, maxLines = 1, softWrap = false)
        }
    }
}

@Composable
private fun PasswordsWorkspaceMobile(
    items: List<MvItem>,
    palette: MvPalette,
    onCopy: (String, String) -> Unit,
    onToggleFavorite: (String) -> Unit
) {
    var filter by remember { mutableStateOf("All") }
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var genPwd by remember { mutableStateOf(MvVaultCrypto.generatePassword(20)) }
    var showGen by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        while (true) {
            delay(1000L)
            nowMs = System.currentTimeMillis()
        }
    }

    val filtered = remember(items, filter) {
        when (filter) {
            "2FA" -> items.filter { !it.password?.totpSecret.isNullOrBlank() }
            "Weak" -> items.filter { MvVaultCrypto.scorePassword(it.password?.password ?: "").first < 60 }
            "Starred" -> items.filter { it.favorite }
            else -> items
        }
    }

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Passwords & 2FA", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 20.sp)
                OutlinedButton(
                    onClick = { showGen = !showGen },
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.heightIn(min = 42.dp)
                ) {
                    Icon(Icons.Default.AutoAwesome, contentDescription = null, tint = palette.primary, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(5.dp))
                    Text("Generator", color = Color.White, fontSize = 13.sp, maxLines = 1)
                }
            }
            Spacer(Modifier.height(8.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(listOf("All", "2FA", "Weak", "Starred")) { tab ->
                    FilterChip(
                        selected = filter == tab,
                        onClick = { filter = tab },
                        label = { Text(tab, fontSize = 13.sp) }
                    )
                }
            }
        }

        if (showGen) {
            item {
                Surface(
                    color = palette.panel,
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.5f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(genPwd, color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { genPwd = MvVaultCrypto.generatePassword(20) },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                            ) { Text("Random", fontSize = 12.sp, fontWeight = FontWeight.Bold) }
                            OutlinedButton(onClick = { genPwd = MvVaultCrypto.generatePassphrase(4) }) {
                                Text("Passphrase", fontSize = 12.sp, color = Color.White)
                            }
                            OutlinedButton(onClick = { onCopy(genPwd, "Generated Password") }) {
                                Text("Copy", fontSize = 12.sp, color = palette.primary)
                            }
                        }
                    }
                }
            }
        }

        items(filtered, key = { it.id }) { item ->
            val pwd = item.password!!
            val (score, label) = MvVaultCrypto.scorePassword(pwd.password)
            val totp = if (pwd.totpSecret.isNotBlank()) MvVaultCrypto.generateTotp(pwd.totpSecret, nowMs) else null

            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(item.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(pwd.username.ifBlank { pwd.email }, color = palette.muted, fontSize = 13.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("$label $score%", color = if (score >= 70) palette.primary else palette.amber, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                            IconButton(onClick = { onToggleFavorite(item.id) }) {
                                Icon(if (item.favorite) Icons.Default.Star else Icons.Default.StarBorder, contentDescription = null, tint = if (item.favorite) palette.amber else palette.muted)
                            }
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = { onCopy(pwd.password, "Password") },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.weight(1f).heightIn(min = 46.dp)
                        ) {
                            Icon(Icons.Default.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Copy Password", fontSize = 13.5.sp, fontWeight = FontWeight.Bold, maxLines = 1, softWrap = false)
                        }
                        if (pwd.username.isNotBlank()) {
                            OutlinedButton(
                                onClick = { onCopy(pwd.username, "Username") },
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.heightIn(min = 46.dp)
                            ) {
                                Text("User", fontSize = 13.5.sp, color = Color.White, maxLines = 1)
                            }
                        }
                    }

                    if (totp != null) {
                        Surface(
                            color = palette.primary.copy(alpha = 0.1f),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.45f)),
                            modifier = Modifier.fillMaxWidth().clickable { onCopy(totp.first, "2FA Code") }
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    "${totp.first.substring(0, 3)} ${totp.first.substring(3)}",
                                    color = palette.primaryBright,
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 19.sp
                                )
                                Text("2FA · ${totp.second}s", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PeopleWorkspaceMobile(
    items: List<MvItem>,
    palette: MvPalette,
    onCopy: (String, String) -> Unit
) {
    var relFilter by remember { mutableStateOf("All") }
    val filtered = remember(items, relFilter) {
        if (relFilter == "All") items
        else items.filter { (it.person?.relationship ?: "").contains(relFilter, ignoreCase = true) }
    }

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Text("People Dossiers", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 20.sp)
            Spacer(Modifier.height(8.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(listOf("All", "Family", "Friends", "Work", "VIP")) { g ->
                    FilterChip(selected = relFilter == g, onClick = { relFilter = g }, label = { Text(g, fontSize = 13.sp) })
                }
            }
        }
        items(filtered, key = { it.id }) { item ->
            val p = item.person!!
            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(p.fullName.ifBlank { item.title }, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.5.sp)
                    if (p.relationship.isNotBlank() || p.organization.isNotBlank()) {
                        Text(listOf(p.relationship, p.organization).filter { it.isNotBlank() }.joinToString(" · "), color = palette.sky, fontSize = 13.5.sp)
                    }
                    p.phones.forEach { ph ->
                        Row(
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(palette.bg.copy(alpha = 0.65f)).clickable { onCopy(ph, "Phone") }.padding(12.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(ph, color = Color.White, fontSize = 14.sp, fontFamily = FontFamily.Monospace)
                            Icon(Icons.Default.ContentCopy, contentDescription = null, tint = palette.primary, modifier = Modifier.size(17.dp))
                        }
                    }
                    p.emails.forEach { em ->
                        Row(
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(palette.bg.copy(alpha = 0.65f)).clickable { onCopy(em, "Email") }.padding(12.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(em, color = Color.White, fontSize = 14.sp)
                            Icon(Icons.Default.ContentCopy, contentDescription = null, tint = palette.sky, modifier = Modifier.size(17.dp))
                        }
                    }
                }
            }
        }
    }
}

@SuppressLint("MissingPermission")
@Composable
private fun MvDropWorkspaceMobile(
    manifest: MvManifest,
    palette: MvPalette,
    dropEngine: MvDropEngine,
    session: MobileDropSession?,
    pairedBanner: Pair<String, String>?,
    pendingDrop: PendingMobileDrop?,
    lastSyncBanner: String?,
    syncingNow: Boolean,
    hasBluetoothPermission: Boolean,
    onRequestBluetoothPermission: () -> Unit,
    onScanQr: () -> Unit,
    onDiscoveredPcSync: (DiscoveredPc, String) -> Unit,
    onManualAutoSync: (String, Int, String) -> Unit,
    onUsbAutoSync: (String) -> Unit,
    onBluetoothAutoSync: (android.bluetooth.BluetoothDevice, String) -> Unit,
    onExportMvDrop: (String) -> Unit,
    onPickMvDropImport: () -> Unit,
    onSessionChanged: (MobileDropSession?) -> Unit,
    onPaired: (String, String) -> Unit,
    onPendingDrop: (PendingMobileDrop) -> Unit,
    onAcceptDrop: (PendingMobileDrop) -> Unit,
    onDeclineDrop: () -> Unit,
    onCopyCode: (String) -> Unit,
    onToast: (String) -> Unit
) {
    var showManual by remember { mutableStateOf(false) }
    var pcIp by remember { mutableStateOf("") }
    var pcPort by remember { mutableStateOf(MvDropEngine.DEFAULT_PORT.toString()) }
    var privateCode by remember { mutableStateOf("") }
    var btRefreshTick by remember { mutableIntStateOf(0) }
    var scanningLan by remember { mutableStateOf(false) }
    var discoveredPcs by remember { mutableStateOf<List<DiscoveredPc>>(emptyList()) }
    val bondedBt = remember(btRefreshTick, hasBluetoothPermission) { dropEngine.listPairedBluetoothDevices() }
    val scope = rememberCoroutineScope()

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        // 1. Primary Hero Card: 1-Scan QR Multi-Transport QuickShare Auto-Sync
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.95f),
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.5.dp, palette.primary.copy(alpha = 0.55f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.QrCodeScanner, contentDescription = null, tint = palette.primary, modifier = Modifier.size(28.dp))
                        Spacer(Modifier.width(12.dp))
                        Column {
                            Text("MV Drop QuickShare", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                            Text("Wi-Fi · Encrypted Relay · Bluetooth · USB", color = palette.primary, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                        }
                    }
                    Text(
                        "Scan your PC QR code once — MV Mobile tries local USB/Wi-Fi first, automatically uses the Zero-Knowledge Encrypted Relay through Kaspersky/Firewalls/4G, or falls back to Bluetooth!",
                        color = palette.muted,
                        fontSize = 13.5.sp,
                        lineHeight = 19.sp
                    )
                    Button(
                        enabled = !syncingNow,
                        onClick = onScanQr,
                        colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)
                    ) {
                        Icon(Icons.Default.QrCodeScanner, contentDescription = null, modifier = Modifier.size(20.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(
                            if (syncingNow) "Syncing Encrypted Vaults..." else "Scan PC QR & Auto-Sync",
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp,
                            maxLines = 1
                        )
                    }
                    if (lastSyncBanner != null) {
                        Surface(
                            color = palette.bg.copy(alpha = 0.88f),
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.4f)),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                lastSyncBanner,
                                color = palette.primaryBright,
                                fontSize = 12.5.sp,
                                lineHeight = 18.sp,
                                fontFamily = FontFamily.Monospace,
                                modifier = Modifier.padding(12.dp)
                            )
                        }
                    }
                }
            }
        }

        // Incoming Approval Card
        if (pendingDrop != null) {
            item {
                Surface(
                    color = palette.panel,
                    shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.5.dp, palette.primary),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Incoming Drop from ${pendingDrop.senderDeviceName}", color = palette.primaryBright, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        Text("Safety Code: ${pendingDrop.safetyCode} · ${pendingDrop.items.size} items", color = Color.White, fontFamily = FontFamily.Monospace, fontSize = 13.5.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(
                                onClick = { onAcceptDrop(pendingDrop) },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                                modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                            ) { Text("Accept & Encrypt", fontWeight = FontWeight.Bold, fontSize = 14.sp, maxLines = 1) }
                            OutlinedButton(
                                onClick = onDeclineDrop,
                                border = BorderStroke(1.dp, palette.danger),
                                modifier = Modifier.heightIn(min = 48.dp)
                            ) {
                                Text("Decline", color = palette.danger, fontSize = 14.sp, maxLines = 1)
                            }
                        }
                    }
                }
            }
        }

        // 2. Direct Bluetooth QuickShare (Zero Wi-Fi Needed!) + USB Direct Sync
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, palette.sky.copy(alpha = 0.45f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.Bluetooth, contentDescription = null, tint = palette.sky, modifier = Modifier.size(24.dp))
                            Spacer(Modifier.width(8.dp))
                            Column {
                                Text("Bluetooth & USB QuickShare", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.5.sp)
                                Text("Works with ZERO Wi-Fi or Firewall", color = palette.sky, fontSize = 12.sp)
                            }
                        }
                        IconButton(onClick = { btRefreshTick++; onToast("Refreshed paired Bluetooth devices") }) {
                            Icon(Icons.Default.Refresh, contentDescription = "Refresh Bluetooth", tint = palette.muted)
                        }
                    }

                    OutlinedTextField(
                        value = privateCode,
                        onValueChange = { privateCode = it.uppercase() },
                        label = { Text("PC Private Code (XXXX-XXXX)", fontSize = 13.5.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )

                    // 1-Tap USB Cable Direct Sync + Nearby LAN PC Discovery
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        OutlinedButton(
                            enabled = !syncingNow && privateCode.trim().length >= 4,
                            onClick = { onUsbAutoSync(privateCode.trim()) },
                            border = BorderStroke(1.dp, palette.amber.copy(alpha = 0.6f)),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                        ) {
                            Icon(Icons.Default.Usb, contentDescription = null, tint = palette.amber, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("USB Sync", color = Color.White, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        }
                        OutlinedButton(
                            enabled = !scanningLan && !syncingNow,
                            onClick = {
                                scope.launch {
                                    scanningLan = true
                                    try {
                                        val found = dropEngine.discoverNearbyPcsOnLan()
                                        discoveredPcs = found
                                        onToast(if (found.isEmpty()) "No nearby PCs replied on Wi-Fi :45822" else "Found ${found.size} nearby PC(s)")
                                    } finally {
                                        scanningLan = false
                                    }
                                }
                            },
                            border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.55f)),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                        ) {
                            Icon(Icons.Default.WifiFind, contentDescription = null, tint = palette.primary, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text(if (scanningLan) "Scanning..." else "Scan Wi-Fi PCs", color = Color.White, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        }
                    }

                    if (discoveredPcs.isNotEmpty()) {
                        Text("NEARBY DISCOVERED PCs (ENTER CODE ABOVE & TAP)", color = palette.primary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        discoveredPcs.forEach { pc ->
                            Button(
                                enabled = !syncingNow && privateCode.trim().length >= 4,
                                onClick = { onDiscoveredPcSync(pc, privateCode.trim()) },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary.copy(alpha = 0.18f), contentColor = Color.White),
                                border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.5f)),
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                            ) {
                                Icon(Icons.Default.Computer, contentDescription = null, tint = palette.primary, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(8.dp))
                                Text("Sync: ${pc.deviceName} (${pc.ips.firstOrNull() ?: "BT"})", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }

                    if (!hasBluetoothPermission) {
                        Button(
                            onClick = onRequestBluetoothPermission,
                            colors = ButtonDefaults.buttonColors(containerColor = palette.sky, contentColor = Color(0xFF04120A)),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        ) {
                            Icon(Icons.Default.Bluetooth, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text("Grant Bluetooth Permission", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        }
                    } else if (bondedBt.isEmpty()) {
                        Text(
                            "Pair your Windows PC once in Android Bluetooth Settings, then tap Refresh above to see your PC here.",
                            color = palette.muted,
                            fontSize = 13.sp,
                            lineHeight = 18.sp
                        )
                    } else {
                        Text("PAIRED BLUETOOTH DEVICES (TAP TO SYNC)", color = palette.muted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        bondedBt.take(6).forEach { dev ->
                            Button(
                                enabled = !syncingNow && privateCode.trim().length >= 4,
                                onClick = { onBluetoothAutoSync(dev, privateCode.trim()) },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = palette.sky.copy(alpha = 0.2f),
                                    contentColor = Color.White
                                ),
                                border = BorderStroke(1.dp, palette.sky.copy(alpha = 0.5f)),
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                            ) {
                                Icon(Icons.Default.BluetoothConnected, contentDescription = null, tint = palette.sky, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    "Bluetooth Sync: ${dev.name ?: dev.address}",
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }
        }

        // 3. Air-Gapped Encrypted `.mvdrop` File Transfer (Works via Quick Share / USB / Nearby Share!)
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Offline .mvdrop Encrypted File", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Text(
                        "Export your encrypted vault with a Private Code and send via Windows Quick Share or USB, or import a .mvdrop file from PC.",
                        color = palette.muted,
                        fontSize = 13.sp,
                        lineHeight = 18.sp
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        OutlinedButton(
                            onClick = {
                                if (privateCode.trim().length < 4) onToast("Enter a Private Code (4+ chars) above first")
                                else onExportMvDrop(privateCode.trim())
                            },
                            border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.55f)),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                        ) {
                            Text("Export .mvdrop", color = palette.primaryBright, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        }
                        OutlinedButton(
                            onClick = onPickMvDropImport,
                            border = BorderStroke(1.dp, palette.sky.copy(alpha = 0.55f)),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                        ) {
                            Text("Import .mvdrop", color = Color.White, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        }
                    }
                }
            }
        }

        // 4. Phone Radar (Receive Mode) + Manual Wi-Fi IP
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text("Phone Receive Radar", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        if (session == null) {
                            Button(
                                onClick = {
                                    val s = dropEngine.startHostSession(true, onPaired, onPendingDrop)
                                    onSessionChanged(s)
                                    onToast("Phone Radar active")
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                                modifier = Modifier.heightIn(min = 44.dp)
                            ) { Text("Start", fontSize = 14.sp, fontWeight = FontWeight.Bold) }
                        } else {
                            OutlinedButton(
                                onClick = { dropEngine.stopHostSession(); onSessionChanged(null) },
                                border = BorderStroke(1.dp, palette.danger),
                                modifier = Modifier.heightIn(min = 44.dp)
                            ) {
                                Text("Stop", color = palette.danger, fontSize = 14.sp)
                            }
                        }
                    }
                    if (session != null) {
                        Surface(
                            color = palette.bg,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.5f)),
                            modifier = Modifier.fillMaxWidth().clickable { onCopyCode(session.pairingCode) }
                        ) {
                            Column(modifier = Modifier.padding(14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                Text("PRIVATE CODE (TAP TO COPY)", color = palette.muted, fontSize = 11.5.sp)
                                Text(session.pairingCode, color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 26.sp)
                                Text("${session.localIp}:${session.port} · BT RFCOMM: ${if (session.bluetoothActive) "ON" else "Ready"}", color = palette.sky, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                            }
                        }
                    }
                    TextButton(onClick = { showManual = !showManual }) {
                        Text(if (showManual) "Hide Manual Wi-Fi IP" else "Enter PC Wi-Fi IP & Port Manually", color = palette.muted, fontSize = 13.5.sp)
                    }
                    if (showManual) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(value = pcIp, onValueChange = { pcIp = it }, label = { Text("PC Wi-Fi IP") }, singleLine = true, modifier = Modifier.weight(2f))
                            OutlinedTextField(value = pcPort, onValueChange = { pcPort = it }, label = { Text("Port") }, singleLine = true, modifier = Modifier.weight(1f))
                        }
                        OutlinedButton(
                            enabled = !syncingNow && pcIp.isNotBlank() && pcPort.isNotBlank() && privateCode.isNotBlank(),
                            onClick = { onManualAutoSync(pcIp.trim(), pcPort.trim().toIntOrNull() ?: MvDropEngine.DEFAULT_PORT, privateCode.trim()) },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        ) { Text("Connect & Two-Way Sync", color = palette.primaryBright, fontSize = 14.sp, fontWeight = FontWeight.SemiBold) }
                    }
                }
            }
        }
    }
}

@Composable
private fun CreationStudioDialogMobile(
    palette: MvPalette,
    onDismiss: () -> Unit,
    onImportFile: () -> Unit,
    onSaveItem: (MvItem) -> Unit,
    onCreateFolder: (MvFolder) -> Unit
) {
    var kind by remember { mutableStateOf("password") }
    var title by remember { mutableStateOf("") }
    var f1 by remember { mutableStateOf("") }
    var f2 by remember { mutableStateOf("") }
    var f3 by remember { mutableStateOf("") }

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
                    items(listOf("password" to "Password", "person" to "Person", "note" to "Note", "folder" to "Folder", "file" to "Import File")) { (id, lbl) ->
                        FilterChip(
                            selected = kind == id,
                            onClick = { if (id == "file") onImportFile() else kind = id },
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
                            "password" -> MvItem("itm-${UUID.randomUUID().toString().take(12)}", "password", "fld-passwords", t, emptyList(), false, "", now, now, password = MvPasswordPayload(t, f1, "", f2, "", "other", f3))
                            "person" -> MvItem("itm-${UUID.randomUUID().toString().take(12)}", "person", "fld-people", t, emptyList(), false, "", now, now, person = MvPersonPayload(t, f1, "", listOfNotNull(f2.ifBlank { null }), listOfNotNull(f3.ifBlank { null })))
                            else -> MvItem("itm-${UUID.randomUUID().toString().take(12)}", "note", "fld-docs", t, emptyList(), false, "", now, now, note = MvNotePayload(f1, "markdown"))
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
    onToast: (String) -> Unit,
    onOpenUrl: (String) -> Unit,
    onInstallApkFile: (java.io.File) -> Unit,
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
