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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mv.vault.R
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
    onToggleScreenShield: (Boolean) -> Unit,
    onToggleAutoLockOnLeave: (Boolean) -> Unit,
    onCopySensitive: (String, String) -> Unit,
    onPickFileToImport: () -> Unit,
    onRequestCameraPermission: () -> Unit,
    hasCameraPermission: Boolean,
    onOpenUrl: (String) -> Unit,
    externalImportedItem: MvItem?,
    onExternalImportConsumed: () -> Unit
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

    // MV Drop reactive state
    var dropSession by remember { mutableStateOf<MobileDropSession?>(null) }
    var pairedBanner by remember { mutableStateOf<Pair<String, String>?>(null) }
    var pendingDrop by remember { mutableStateOf<PendingMobileDrop?>(null) }
    var lastSyncBanner by remember { mutableStateOf<String?>(null) }
    var syncingNow by remember { mutableStateOf(false) }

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

    // Instant Auto-Lock when leaving the app (triggered by MainActivity.onStop!)
    LaunchedEffect(lockSignal) {
        if (lockSignal > 0 && manifest != null) {
            dropEngine.stopHostSession()
            dropSession = null
            showQrScanner = false
            viewerItem = null
            unlockedFolderIds = emptySet()
            repo.lock()
            manifest = null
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
            lastSyncBanner = "Probing PC Wi-Fi & negotiating ECDH P-256..."
            try {
                val res = dropEngine.autoSyncWithPc(parsed.ips, parsed.port, pairingCode, cur)
                val (merged, added) = mergeIncomingDrop(cur, res.receivedDrop)
                persist(merged)
                lastSyncBanner = "Auto-Synced with ${res.peerDeviceName} (${res.connectedIp}) · Received $added · Sent ${res.sentCount} · Safety ${res.safetyCode}"
                showToast("Synced with ${res.peerDeviceName} ($added received, ${res.sentCount} sent)")
            } catch (e: Exception) {
                lastSyncBanner = "Sync failed: ${e.message}"
                showToast(e.message ?: "Sync failed")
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
        ) {
            val isWideScreen = maxWidth >= 680.dp

            MvMatrixBackdrop(
                palette = palette,
                intensity = if (manifest == null) (fxIntensity * 1.4f).coerceAtMost(0.45f) else fxIntensity
            )

            val currentManifest = manifest
            if (currentManifest == null) {
                LockOrSetupScreen(
                    vaultExists = repo.vaultExists(),
                    palette = palette,
                    onUnlock = { pwd -> manifest = repo.unlockVault(pwd) },
                    onCreate = { name, master, duress -> manifest = repo.createVault(name, master, duress) }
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
                                                modifier = Modifier.size(34.dp).clip(RoundedCornerShape(9.dp))
                                            )
                                            Spacer(Modifier.width(10.dp))
                                        }
                                        Column {
                                            Text(
                                                currentManifest.vaultName,
                                                color = Color.White,
                                                fontWeight = FontWeight.Bold,
                                                fontSize = 15.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                            Text(
                                                if (screenShieldEnabled) "Rust AES-256-GCM · Shield On" else "Shield Paused",
                                                color = if (screenShieldEnabled) palette.primary else palette.amber,
                                                fontSize = 10.sp,
                                                fontFamily = FontFamily.Monospace
                                            )
                                        }
                                    }

                                    Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                        IconButton(onClick = {
                                            if (hasCameraPermission) showQrScanner = true
                                            else onRequestCameraPermission()
                                        }) {
                                            Icon(Icons.Default.QrCodeScanner, contentDescription = "Scan PC QR", tint = palette.primary)
                                        }
                                        IconButton(onClick = { showSettingsModal = true }) {
                                            Icon(Icons.Default.Settings, contentDescription = "Settings", tint = palette.muted)
                                        }
                                        IconButton(onClick = {
                                            dropEngine.stopHostSession()
                                            dropSession = null
                                            unlockedFolderIds = emptySet()
                                            repo.lock()
                                            manifest = null
                                        }) {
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
                                NavigationBar(
                                    containerColor = palette.panel.copy(alpha = 0.96f),
                                    tonalElevation = 0.dp
                                ) {
                                    MvTab.entries.forEach { t ->
                                        NavigationBarItem(
                                            selected = activeTab == t,
                                            onClick = { activeTab = t; activeFolderId = null; starredOnly = false },
                                            icon = { Icon(tabIcon(t), contentDescription = t.label, modifier = Modifier.size(20.dp)) },
                                            label = { Text(t.label, fontSize = 9.sp, maxLines = 1) },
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
                                    onUpdateItem = { updated ->
                                        persist(currentManifest.copy(items = currentManifest.items.map {
                                            if (it.id == updated.id) updated.copy(updatedAt = Instant.now().toString()) else it
                                        }))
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
                                    onScanQr = {
                                        if (hasCameraPermission) showQrScanner = true
                                        else onRequestCameraPermission()
                                    },
                                    onManualAutoSync = { ip, port, code ->
                                        executeQrAutoSync(
                                            ParsedQrDrop(listOf(ip), port, "", "MV PC", code),
                                            code
                                        )
                                    },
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
                    containerColor = palette.panel,
                    title = { Text("Enter PC Private Code", color = Color.White, fontWeight = FontWeight.Bold) },
                    text = {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Detected ${qrManual.deviceName}. Enter the 8-character Private Code shown on your PC:", color = palette.muted, fontSize = 12.sp)
                            OutlinedTextField(
                                value = codeInput,
                                onValueChange = { codeInput = it.uppercase() },
                                label = { Text("XXXX-XXXX") },
                                singleLine = true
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
                        ) { Text("Auto-Sync", fontWeight = FontWeight.Bold) }
                    },
                    dismissButton = {
                        TextButton(onClick = { qrNeedsCode = null }) { Text("Cancel", color = palette.muted) }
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
            if (showSettingsModal) {
                SettingsAndUpdaterDialog(
                    palette = palette,
                    activeThemeId = themeId,
                    fxIntensity = fxIntensity,
                    screenShieldEnabled = screenShieldEnabled,
                    autoLockOnLeave = autoLockOnLeave,
                    onSelectTheme = { themeId = it },
                    onFxChange = { fxIntensity = it },
                    onToggleScreenShield = onToggleScreenShield,
                    onToggleAutoLock = onToggleAutoLockOnLeave,
                    onOpenUrl = onOpenUrl,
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
    vaultExists: Boolean,
    palette: MvPalette,
    onUnlock: (String) -> Unit,
    onCreate: (String, String, String?) -> Unit
) {
    var vaultName by remember { mutableStateOf("MV Vault") }
    var password by remember { mutableStateOf("") }
    var duress by remember { mutableStateOf("") }
    var showPwd by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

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
                modifier = Modifier.padding(24.dp),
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
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace
                )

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

                if (error != null) Text(error!!, color = palette.danger, fontSize = 12.sp)

                Button(
                    onClick = {
                        error = null
                        try {
                            if (vaultExists) onUnlock(password)
                            else onCreate(vaultName, password, duress.ifBlank { null })
                        } catch (e: Exception) {
                            error = e.message ?: "Access denied"
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth().height(50.dp)
                ) {
                    Icon(Icons.Default.LockOpen, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text(if (vaultExists) "Decrypt & Unlock" else "Initialize Vault", fontWeight = FontWeight.Bold)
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
                placeholder = { Text("Search vault...", color = palette.muted, fontSize = 13.sp) },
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
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                            Column {
                                Text("Command Desk", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                                Text(MvVaultCrypto.engineLabel(), color = palette.primary, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                            }
                            FilterChip(
                                selected = starredOnly,
                                onClick = onToggleStarredFilter,
                                label = { Text("Starred", fontSize = 11.sp) },
                                leadingIcon = { Icon(Icons.Default.Star, contentDescription = null, modifier = Modifier.size(14.dp)) }
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            Button(
                                onClick = onScanQr,
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(11.dp)
                            ) {
                                Icon(Icons.Default.QrCodeScanner, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(5.dp))
                                Text("Sync PC QR", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                            OutlinedButton(
                                onClick = onImportFile,
                                border = BorderStroke(1.dp, palette.border),
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(11.dp)
                            ) {
                                Icon(Icons.Default.UploadFile, contentDescription = null, tint = palette.primary, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(5.dp))
                                Text("Import File", fontSize = 12.sp, color = Color.White)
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
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    if (activeFolderId != null) {
                        TextButton(onClick = { onSelectFolder(null) }) {
                            Text("All Folders", color = palette.primary, fontSize = 12.sp)
                        }
                    }
                }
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
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Icon(Icons.Default.Folder, contentDescription = null, tint = palette.primary, modifier = Modifier.size(16.dp))
                                Text(f.name, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                                if (!f.pinHash.isNullOrBlank()) {
                                    Icon(
                                        Icons.Default.Lock,
                                        contentDescription = "PIN",
                                        tint = if (isSealed) palette.amber else palette.primary,
                                        modifier = Modifier.size(12.dp)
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
                        Text("No items yet", color = Color.White, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(4.dp))
                        Text("Tap Sync PC QR above to pull your PC vault, or tap + to add encrypted items.", color = palette.muted, fontSize = 12.sp)
                    }
                }
            }
        } else {
            val cols = if (isWide) 3 else 2
            val chunked = filteredItems.chunked(cols)
            items(chunked) { rowItems ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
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
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = modifier.clickable(onClick = onClick)
    ) {
        Column {
            // Uniform 96dp Visual Preview Stage
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(96.dp)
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
                    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(34.dp))
                }
                IconButton(
                    onClick = onStar,
                    modifier = Modifier.align(Alignment.TopEnd).size(30.dp)
                ) {
                    Icon(
                        if (item.favorite) Icons.Default.Star else Icons.Default.StarBorder,
                        contentDescription = "Star",
                        tint = if (item.favorite) palette.amber else Color.White.copy(alpha = 0.7f),
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(item.title, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        item.file?.extension?.uppercase() ?: item.kind.uppercase(),
                        color = palette.muted,
                        fontSize = 10.sp
                    )
                }
                IconButton(onClick = onDelete, modifier = Modifier.size(26.dp)) {
                    Icon(Icons.Default.DeleteOutline, contentDescription = "Delete", tint = palette.muted, modifier = Modifier.size(15.dp))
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
        Column(modifier = Modifier.padding(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value.toString(), color = color, fontWeight = FontWeight.Bold, fontSize = 18.sp)
            Text(label, color = palette.muted, fontSize = 10.sp)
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
                Text("Passwords & 2FA", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                OutlinedButton(onClick = { showGen = !showGen }, shape = RoundedCornerShape(10.dp)) {
                    Icon(Icons.Default.AutoAwesome, contentDescription = null, tint = palette.primary, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Generator", color = Color.White, fontSize = 12.sp)
                }
            }
            Spacer(Modifier.height(8.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(listOf("All", "2FA", "Weak", "Starred")) { tab ->
                    FilterChip(
                        selected = filter == tab,
                        onClick = { filter = tab },
                        label = { Text(tab, fontSize = 12.sp) }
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
                            Text(item.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                            Text(pwd.username.ifBlank { pwd.email }, color = palette.muted, fontSize = 12.sp)
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("$label $score%", color = if (score >= 70) palette.primary else palette.amber, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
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
                            modifier = Modifier.weight(1f)
                        ) {
                            Icon(Icons.Default.ContentCopy, contentDescription = null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Copy Password", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                        if (pwd.username.isNotBlank()) {
                            OutlinedButton(onClick = { onCopy(pwd.username, "Username") }, shape = RoundedCornerShape(10.dp)) {
                                Text("User", fontSize = 12.sp, color = Color.White)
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
            Text("People Dossiers", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
            Spacer(Modifier.height(8.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(listOf("All", "Family", "Friends", "Work", "VIP")) { g ->
                    FilterChip(selected = relFilter == g, onClick = { relFilter = g }, label = { Text(g, fontSize = 12.sp) })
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
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(p.fullName.ifBlank { item.title }, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                    if (p.relationship.isNotBlank() || p.organization.isNotBlank()) {
                        Text(listOf(p.relationship, p.organization).filter { it.isNotBlank() }.joinToString(" · "), color = palette.sky, fontSize = 12.sp)
                    }
                    p.phones.forEach { ph ->
                        Row(
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(palette.bg.copy(alpha = 0.65f)).clickable { onCopy(ph, "Phone") }.padding(10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(ph, color = Color.White, fontSize = 13.sp, fontFamily = FontFamily.Monospace)
                            Icon(Icons.Default.ContentCopy, contentDescription = null, tint = palette.primary, modifier = Modifier.size(15.dp))
                        }
                    }
                    p.emails.forEach { em ->
                        Row(
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(palette.bg.copy(alpha = 0.65f)).clickable { onCopy(em, "Email") }.padding(10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(em, color = Color.White, fontSize = 13.sp)
                            Icon(Icons.Default.ContentCopy, contentDescription = null, tint = palette.sky, modifier = Modifier.size(15.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NotesWorkspaceMobile(
    items: List<MvItem>,
    palette: MvPalette,
    onUpdateItem: (MvItem) -> Unit
) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Text("Encrypted Notes & Checklists", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
        }
        items(items, key = { it.id }) { item ->
            val note = item.note!!
            val lines = note.content.split("\n")
            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(item.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                    lines.forEachIndexed { idx, line ->
                        val unchecked = Regex("^\\s*-\\s*\\[\\s\\]\\s*(.*)$").find(line)
                        val checked = Regex("^\\s*-\\s*\\[[xX]\\]\\s*(.*)$").find(line)
                        if (unchecked != null || checked != null) {
                            val isDone = checked != null
                            val label = (checked ?: unchecked)!!.groupValues[1]
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.fillMaxWidth().clickable {
                                    val nextLines = lines.toMutableList()
                                    nextLines[idx] = if (isDone) "- [ ] $label" else "- [x] $label"
                                    onUpdateItem(item.copy(note = note.copy(content = nextLines.joinToString("\n"))))
                                }
                            ) {
                                Checkbox(checked = isDone, onCheckedChange = null)
                                Text(label, color = if (isDone) palette.muted else Color.White, fontSize = 13.sp)
                            }
                        } else if (line.isNotBlank()) {
                            Text(line, color = palette.text, fontSize = 13.sp)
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
    onScanQr: () -> Unit,
    onManualAutoSync: (String, Int, String) -> Unit,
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
    var pcPort by remember { mutableStateOf("") }
    var privateCode by remember { mutableStateOf("") }
    val bondedBt = remember { dropEngine.listPairedBluetoothDevices() }
    val scope = rememberCoroutineScope()

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        // Primary Hero Card: 1-Scan QR Bidirectional Auto-Sync
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.95f),
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.5.dp, palette.primary.copy(alpha = 0.55f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.QrCodeScanner, contentDescription = null, tint = palette.primary, modifier = Modifier.size(26.dp))
                        Spacer(Modifier.width(10.dp))
                        Column {
                            Text("1-Scan QR Auto-Sync (PC ↔ Phone)", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                            Text("ECDH P-256 · Rust AES-256-GCM · Zero Cloud", color = palette.primary, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
                        }
                    }
                    Text(
                        "Open MV Drop on your PC and scan its QR code. Both devices automatically discover the right Wi-Fi IP and sync files, folders, passwords, people, and notes in both directions!",
                        color = palette.muted,
                        fontSize = 12.sp
                    )
                    Button(
                        enabled = !syncingNow,
                        onClick = onScanQr,
                        colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().height(50.dp)
                    ) {
                        Icon(Icons.Default.QrCodeScanner, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text(if (syncingNow) "Syncing Encrypted Vaults..." else "Scan PC QR & Auto-Sync", fontWeight = FontWeight.Bold)
                    }
                    if (lastSyncBanner != null) {
                        Surface(
                            color = palette.bg.copy(alpha = 0.8f),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.35f)),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(lastSyncBanner, color = palette.primaryBright, fontSize = 11.sp, fontFamily = FontFamily.Monospace, modifier = Modifier.padding(10.dp))
                        }
                    }
                    TextButton(onClick = { showManual = !showManual }) {
                        Text(if (showManual) "Hide Manual IP Connection" else "Enter PC IP & Code Manually", color = palette.muted, fontSize = 12.sp)
                    }
                    if (showManual) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(value = pcIp, onValueChange = { pcIp = it }, label = { Text("PC Wi-Fi IP") }, singleLine = true, modifier = Modifier.weight(2f))
                            OutlinedTextField(value = pcPort, onValueChange = { pcPort = it }, label = { Text("Port") }, singleLine = true, modifier = Modifier.weight(1f))
                        }
                        OutlinedTextField(value = privateCode, onValueChange = { privateCode = it.uppercase() }, label = { Text("Private Code (XXXX-XXXX)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                        OutlinedButton(
                            enabled = !syncingNow && pcIp.isNotBlank() && pcPort.isNotBlank() && privateCode.isNotBlank(),
                            onClick = { onManualAutoSync(pcIp.trim(), pcPort.trim().toIntOrNull() ?: 0, privateCode.trim()) },
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("Connect & Two-Way Auto-Sync", color = palette.primaryBright) }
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
                        Text("Incoming Drop from ${pendingDrop.senderDeviceName}", color = palette.primaryBright, fontWeight = FontWeight.Bold)
                        Text("Safety Code: ${pendingDrop.safetyCode} · ${pendingDrop.items.size} items", color = Color.White, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { onAcceptDrop(pendingDrop) },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                                modifier = Modifier.weight(1f)
                            ) { Text("Accept & Encrypt", fontWeight = FontWeight.Bold) }
                            OutlinedButton(onClick = onDeclineDrop, border = BorderStroke(1.dp, palette.danger)) {
                                Text("Decline", color = palette.danger)
                            }
                        }
                    }
                }
            }
        }

        // Phone QuickShare Radar + Bluetooth RFCOMM
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.Bluetooth, contentDescription = null, tint = palette.sky)
                            Spacer(Modifier.width(8.dp))
                            Text("Phone Radar & Bluetooth", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        }
                        if (session == null) {
                            Button(
                                onClick = {
                                    val s = dropEngine.startHostSession(true, onPaired, onPendingDrop)
                                    onSessionChanged(s)
                                    onToast("Phone Radar active")
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                            ) { Text("Start", fontSize = 12.sp, fontWeight = FontWeight.Bold) }
                        } else {
                            OutlinedButton(onClick = { dropEngine.stopHostSession(); onSessionChanged(null) }, border = BorderStroke(1.dp, palette.danger)) {
                                Text("Stop", color = palette.danger, fontSize = 12.sp)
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
                                Text("PRIVATE CODE", color = palette.muted, fontSize = 10.sp)
                                Text(session.pairingCode, color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 24.sp)
                                Text("${session.localIp}:${session.port} · BT RFCOMM: ${if (session.bluetoothActive) "ON" else "Ready"}", color = palette.sky, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                            }
                        }
                    }
                    if (bondedBt.isNotEmpty() && privateCode.isNotBlank()) {
                        bondedBt.take(4).forEach { dev ->
                            OutlinedButton(
                                onClick = {
                                    scope.launch {
                                        try {
                                            val (safety, cnt) = dropEngine.pushOverBluetooth(dev, privateCode, manifest, emptySet())
                                            onToast("Sent $cnt items via Bluetooth · Safety $safety")
                                        } catch (e: Exception) {
                                            onToast(e.message ?: "Bluetooth drop failed")
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Beam via Bluetooth to ${dev.name ?: dev.address}", color = Color.White, fontSize = 12.sp) }
                        }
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
        containerColor = palette.panel,
        title = { Text("Create in Vault", color = Color.White, fontWeight = FontWeight.Bold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(listOf("password" to "Password", "person" to "Person", "note" to "Note", "folder" to "Folder", "file" to "Import File")) { (id, lbl) ->
                        FilterChip(
                            selected = kind == id,
                            onClick = { if (id == "file") onImportFile() else kind = id },
                            label = { Text(lbl, fontSize = 11.sp) }
                        )
                    }
                }
                OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text(if (kind == "folder") "Folder Name" else "Title / Name") }, singleLine = true)
                when (kind) {
                    "password" -> {
                        OutlinedTextField(value = f1, onValueChange = { f1 = it }, label = { Text("Username / Email") }, singleLine = true)
                        OutlinedTextField(
                            value = f2,
                            onValueChange = { f2 = it },
                            label = { Text("Password") },
                            trailingIcon = {
                                IconButton(onClick = { f2 = MvVaultCrypto.generatePassword(20) }) {
                                    Icon(Icons.Default.Refresh, contentDescription = "Generate", tint = palette.primary)
                                }
                            },
                            singleLine = true
                        )
                        OutlinedTextField(value = f3, onValueChange = { f3 = it }, label = { Text("Optional 2FA Secret") }, singleLine = true)
                    }
                    "person" -> {
                        OutlinedTextField(value = f1, onValueChange = { f1 = it }, label = { Text("Relationship / Org") }, singleLine = true)
                        OutlinedTextField(value = f2, onValueChange = { f2 = it }, label = { Text("Phone") }, singleLine = true)
                        OutlinedTextField(value = f3, onValueChange = { f3 = it }, label = { Text("Email") }, singleLine = true)
                    }
                    "note" -> {
                        OutlinedTextField(value = f1, onValueChange = { f1 = it }, label = { Text("Content (- [ ] for checklist)") }, minLines = 3)
                    }
                    "folder" -> {
                        OutlinedTextField(value = f1, onValueChange = { f1 = it }, label = { Text("Optional Folder PIN (4+ chars)") }, visualTransformation = PasswordVisualTransformation(), singleLine = true)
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
    palette: MvPalette,
    activeThemeId: String,
    fxIntensity: Float,
    screenShieldEnabled: Boolean,
    autoLockOnLeave: Boolean,
    onSelectTheme: (String) -> Unit,
    onFxChange: (Float) -> Unit,
    onToggleScreenShield: (Boolean) -> Unit,
    onToggleAutoLock: (Boolean) -> Unit,
    onOpenUrl: (String) -> Unit,
    onDismiss: () -> Unit
) {
    var updateInfo by remember { mutableStateOf<MobileUpdateInfo?>(null) }
    var checking by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.panel,
        title = { Text("MV Mobile Settings (v${GitHubUpdater.CURRENT_VERSION})", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Matrix Theme", color = palette.muted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(MV_THEMES) { th ->
                        FilterChip(
                            selected = activeThemeId == th.id,
                            onClick = { onSelectTheme(th.id) },
                            label = { Text(th.name, fontSize = 11.sp) }
                        )
                    }
                }

                Column {
                    Text("Matrix Rain Intensity (${(fxIntensity * 100).toInt()}%)", color = palette.muted, fontSize = 11.sp)
                    Slider(value = fxIntensity, onValueChange = onFxChange, valueRange = 0f..0.42f)
                }

                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Auto-Lock When Leaving App", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                        Text("Locks immediately when switching apps or locking screen", color = palette.muted, fontSize = 11.sp)
                    }
                    Switch(checked = autoLockOnLeave, onCheckedChange = onToggleAutoLock)
                }

                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Anti-Screenshot Shield", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                        Text("Blocks screenshots & AI vision capture (FLAG_SECURE)", color = palette.muted, fontSize = 11.sp)
                    }
                    Switch(checked = screenShieldEnabled, onCheckedChange = onToggleScreenShield)
                }

                HorizontalDivider(color = palette.border)
                Text(MvVaultCrypto.engineLabel(), color = palette.primary, fontSize = 11.sp, fontFamily = FontFamily.Monospace)

                if (err != null) Text(err!!, color = palette.danger, fontSize = 11.sp)
                val info = updateInfo
                if (info != null) {
                    Text(
                        if (info.updateAvailable) "New release available: v${info.latestVersion}" else "Up to date (v${info.currentVersion})",
                        color = if (info.updateAvailable) palette.primaryBright else Color.White,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    if (info.updateAvailable) {
                        Button(
                            onClick = { onOpenUrl(info.apkDownloadUrl ?: info.releaseUrl) },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("Download v${info.latestVersion} APK", fontWeight = FontWeight.Bold) }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                enabled = !checking,
                onClick = {
                    scope.launch {
                        checking = true; err = null
                        try { updateInfo = GitHubUpdater.checkLatestRelease() }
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
