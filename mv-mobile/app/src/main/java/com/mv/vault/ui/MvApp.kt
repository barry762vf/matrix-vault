package com.mv.vault.ui

import android.annotation.SuppressLint
import android.graphics.BitmapFactory
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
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
import com.mv.vault.sync.GitHubUpdater
import com.mv.vault.sync.MobileDropSession
import com.mv.vault.sync.MobileUpdateInfo
import com.mv.vault.sync.MvDropEngine
import com.mv.vault.sync.PendingMobileDrop
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.UUID

enum class MvTab(val label: String) {
    OVERVIEW("Overview"),
    PASSWORDS("Passwords"),
    PEOPLE("People"),
    NOTES("Notes"),
    DROP("MV Drop")
}

@Composable
fun MvMobileApp(
    repo: VaultRepository,
    dropEngine: MvDropEngine,
    screenShieldEnabled: Boolean,
    onToggleScreenShield: (Boolean) -> Unit,
    onCopySensitive: (String, String) -> Unit,
    onPickFileToImport: () -> Unit,
    onOpenUrl: (String) -> Unit,
    externalImportedItem: MvItem?,
    onExternalImportConsumed: () -> Unit
) {
    var manifest by remember { mutableStateOf<MvManifest?>(null) }
    var activeTab by remember { mutableStateOf(MvTab.OVERVIEW) }
    var toastMsg by remember { mutableStateOf<String?>(null) }
    var previewPhotoItem by remember { mutableStateOf<MvItem?>(null) }
    var showCreateDialog by remember { mutableStateOf<String?>(null) } // "password" | "person" | "note"
    var showUpdateDialog by remember { mutableStateOf(false) }
    var updateInfo by remember { mutableStateOf<MobileUpdateInfo?>(null) }
    var checkingUpdate by remember { mutableStateOf(false) }
    var updateError by remember { mutableStateOf<String?>(null) }

    // MV Drop reactive state
    var dropSession by remember { mutableStateOf<MobileDropSession?>(null) }
    var pairedBanner by remember { mutableStateOf<Pair<String, String>?>(null) }
    var pendingDrop by remember { mutableStateOf<PendingMobileDrop?>(null) }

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

    LaunchedEffect(externalImportedItem) {
        val it = externalImportedItem
        val cur = manifest
        if (it != null && cur != null) {
            persist(cur.copy(items = listOf(it) + cur.items))
            onExternalImportConsumed()
            showToast("Encrypted \"${it.title}\" into MV")
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MvColors.Bg)
    ) {
        MvMatrixBackdrop(alpha = if (manifest == null) 0.28f else 0.14f)

        val currentManifest = manifest
        if (currentManifest == null) {
            LockOrSetupScreen(
                vaultExists = repo.vaultExists(),
                onUnlock = { pwd ->
                    val m = repo.unlockVault(pwd)
                    manifest = m
                },
                onCreate = { name, master, duress ->
                    val m = repo.createVault(name, master, duress)
                    manifest = m
                }
            )
        } else {
            Scaffold(
                containerColor = Color.Transparent,
                topBar = {
                    Surface(
                        color = MvColors.Panel.copy(alpha = 0.92f),
                        border = BorderStroke(1.dp, MvColors.Border)
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .statusBarsPadding()
                                .padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Image(
                                    painter = painterResource(R.drawable.mv_logo),
                                    contentDescription = "MV",
                                    modifier = Modifier
                                        .size(34.dp)
                                        .clip(RoundedCornerShape(9.dp))
                                )
                                Spacer(Modifier.width(10.dp))
                                Column {
                                    Text(
                                        text = currentManifest.vaultName,
                                        color = Color.White,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 15.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Text(
                                        text = if (screenShieldEnabled) "AES-256-GCM · Shield On" else "Shield Paused",
                                        color = if (screenShieldEnabled) MvColors.Primary else MvColors.Amber,
                                        fontSize = 11.sp,
                                        fontFamily = FontFamily.Monospace
                                    )
                                }
                            }

                            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                IconButton(onClick = { showUpdateDialog = true }) {
                                    Icon(
                                        imageVector = Icons.Default.SystemUpdate,
                                        contentDescription = "Check Updates",
                                        tint = MvColors.Muted
                                    )
                                }
                                IconButton(onClick = { onToggleScreenShield(!screenShieldEnabled) }) {
                                    Icon(
                                        imageVector = if (screenShieldEnabled) Icons.Default.Security else Icons.Default.Warning,
                                        contentDescription = "Screen Shield",
                                        tint = if (screenShieldEnabled) MvColors.Primary else MvColors.Amber
                                    )
                                }
                                IconButton(onClick = {
                                    dropEngine.stopHostSession()
                                    dropSession = null
                                    repo.lock()
                                    manifest = null
                                }) {
                                    Icon(
                                        imageVector = Icons.Default.Lock,
                                        contentDescription = "Lock Vault",
                                        tint = MvColors.Danger
                                    )
                                }
                            }
                        }
                    }
                },
                bottomBar = {
                    NavigationBar(
                        containerColor = MvColors.Panel.copy(alpha = 0.96f),
                        tonalElevation = 0.dp
                    ) {
                        MvTab.entries.forEach { t ->
                            val icon = when (t) {
                                MvTab.OVERVIEW -> Icons.Default.Home
                                MvTab.PASSWORDS -> Icons.Default.Key
                                MvTab.PEOPLE -> Icons.Default.People
                                MvTab.NOTES -> Icons.Default.Description
                                MvTab.DROP -> Icons.Default.BluetoothSearching
                            }
                            NavigationBarItem(
                                selected = activeTab == t,
                                onClick = { activeTab = t },
                                icon = { Icon(icon, contentDescription = t.label) },
                                label = { Text(t.label, fontSize = 10.sp) },
                                colors = NavigationBarItemDefaults.colors(
                                    selectedIconColor = MvColors.Primary,
                                    selectedTextColor = MvColors.Primary,
                                    indicatorColor = MvColors.Primary.copy(alpha = 0.16f),
                                    unselectedIconColor = MvColors.Muted,
                                    unselectedTextColor = MvColors.Muted
                                )
                            )
                        }
                    }
                }
            ) { pad ->
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(pad)
                ) {
                    when (activeTab) {
                        MvTab.OVERVIEW -> OverviewTab(
                            manifest = currentManifest,
                            onImportFile = onPickFileToImport,
                            onNewPassword = { showCreateDialog = "password" },
                            onOpenDrop = { activeTab = MvTab.DROP },
                            onOpenPhoto = { previewPhotoItem = it },
                            onDeleteItem = { id ->
                                persist(currentManifest.copy(items = currentManifest.items.filterNot { it.id == id }))
                                showToast("Removed from vault")
                            }
                        )
                        MvTab.PASSWORDS -> PasswordsTab(
                            items = currentManifest.items.filter { it.kind == "password" && it.password != null },
                            onAdd = { showCreateDialog = "password" },
                            onCopy = { v, lbl ->
                                onCopySensitive(v, lbl)
                                showToast("Copied $lbl (auto-clears in 20s)")
                            }
                        )
                        MvTab.PEOPLE -> PeopleTab(
                            items = currentManifest.items.filter { it.kind == "person" && it.person != null },
                            onAdd = { showCreateDialog = "person" },
                            onCopy = { v, lbl ->
                                onCopySensitive(v, lbl)
                                showToast("Copied $lbl")
                            }
                        )
                        MvTab.NOTES -> NotesTab(
                            items = currentManifest.items.filter { it.kind == "note" && it.note != null },
                            onAdd = { showCreateDialog = "note" },
                            onUpdateItem = { updated ->
                                persist(currentManifest.copy(items = currentManifest.items.map {
                                    if (it.id == updated.id) updated else it
                                }))
                            }
                        )
                        MvTab.DROP -> MvDropTab(
                            manifest = currentManifest,
                            repo = repo,
                            dropEngine = dropEngine,
                            session = dropSession,
                            pairedBanner = pairedBanner,
                            pendingDrop = pendingDrop,
                            onSessionChanged = { dropSession = it },
                            onPaired = { name, code -> pairedBanner = name to code },
                            onPendingDrop = { pendingDrop = it },
                            onAcceptDrop = { drop ->
                                val now = Instant.now().toString()
                                val importedItems = drop.items.map { item ->
                                    if (item.kind == "file" && item.file != null) {
                                        val b64 = drop.blobsBase64[item.file.blobId]
                                        if (b64 != null) {
                                            val raw = MvVaultCrypto.b64Decode(b64)
                                            val (newBlobId, size, sha) = repo.storeBlob(raw)
                                            raw.fill(0)
                                            item.copy(
                                                id = "itm-${UUID.randomUUID().toString().take(12)}",
                                                updatedAt = now,
                                                file = item.file.copy(blobId = newBlobId, size = size, sha256 = sha)
                                            )
                                        } else item
                                    } else {
                                        item.copy(
                                            id = "itm-${UUID.randomUUID().toString().take(12)}",
                                            updatedAt = now
                                        )
                                    }
                                }
                                val existingFolderIds = currentManifest.folders.map { it.id }.toSet()
                                val newFolders = drop.folders.filter { it.id !in existingFolderIds }
                                persist(
                                    currentManifest.copy(
                                        folders = currentManifest.folders + newFolders,
                                        items = importedItems + currentManifest.items
                                    )
                                )
                                pendingDrop = null
                                showToast("Encrypted ${importedItems.size} item(s) from ${drop.senderDeviceName}")
                            },
                            onDeclineDrop = {
                                pendingDrop = null
                                showToast("Drop declined & wiped from RAM")
                            },
                            onCopyCode = { code ->
                                onCopySensitive(code, "Pairing Code")
                                showToast("Pairing code copied")
                            },
                            onToast = { showToast(it) }
                        )
                    }
                }
            }
        }

        // Photo preview modal
        val photo = previewPhotoItem
        if (photo != null && photo.file != null) {
            val bmp = remember(photo.id) {
                try {
                    val raw = repo.readBlob(photo.file.blobId)
                    BitmapFactory.decodeByteArray(raw, 0, raw.size)
                } catch (_: Exception) { null }
            }
            AlertDialog(
                onDismissRequest = { previewPhotoItem = null },
                containerColor = MvColors.Panel,
                title = { Text(photo.title, color = Color.White, fontSize = 15.sp) },
                text = {
                    if (bmp != null) {
                        Image(
                            bitmap = bmp.asImageBitmap(),
                            contentDescription = photo.title,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 360.dp)
                                .clip(RoundedCornerShape(12.dp))
                        )
                    } else {
                        Text("Encrypted binary file (${photo.file.extension.uppercase()})", color = MvColors.Muted)
                    }
                },
                confirmButton = {
                    TextButton(onClick = { previewPhotoItem = null }) {
                        Text("Close", color = MvColors.Primary)
                    }
                }
            )
        }

        // Quick Create Dialogs
        val createKind = showCreateDialog
        if (createKind != null && currentManifest != null) {
            QuickCreateDialog(
                kind = createKind,
                onDismiss = { showCreateDialog = null },
                onSave = { item ->
                    persist(currentManifest.copy(items = listOf(item) + currentManifest.items))
                    showCreateDialog = null
                    showToast("Encrypted & saved \"${item.title}\"")
                }
            )
        }

        // GitHub Releases Privacy-First Update Dialog
        if (showUpdateDialog) {
            AlertDialog(
                onDismissRequest = { showUpdateDialog = false },
                containerColor = MvColors.Panel,
                title = { Text("MV Mobile Updates (v${GitHubUpdater.CURRENT_VERSION})", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(
                            "Privacy-first open source: checks github.com/${GitHubUpdater.REPO} only when you tap Check.",
                            color = MvColors.Muted,
                            fontSize = 12.sp
                        )
                        if (updateError != null) {
                            Text(updateError!!, color = MvColors.Danger, fontSize = 12.sp)
                        }
                        val info = updateInfo
                        if (info != null) {
                            Text(
                                if (info.updateAvailable) "New release available: v${info.latestVersion}"
                                else "You are up to date (v${info.currentVersion})",
                                color = if (info.updateAvailable) MvColors.PrimaryBright else Color.White,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 13.sp
                            )
                            if (info.apkSha256 != null) {
                                Text("APK SHA-256: ${info.apkSha256}", color = MvColors.Muted, fontFamily = FontFamily.Monospace, fontSize = 10.sp)
                            }
                            if (info.updateAvailable) {
                                Button(
                                    onClick = { onOpenUrl(info.apkDownloadUrl ?: info.releaseUrl) },
                                    colors = ButtonDefaults.buttonColors(containerColor = MvColors.Primary, contentColor = Color(0xFF04120A)),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text("Download v${info.latestVersion} APK", fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }
                },
                confirmButton = {
                    Button(
                        enabled = !checkingUpdate,
                        onClick = {
                            scope.launch {
                                checkingUpdate = true
                                updateError = null
                                try {
                                    updateInfo = GitHubUpdater.checkLatestRelease()
                                } catch (e: Exception) {
                                    updateError = e.message ?: "Check failed"
                                } finally {
                                    checkingUpdate = false
                                }
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = MvColors.Primary, contentColor = Color(0xFF04120A))
                    ) { Text(if (checkingUpdate) "Checking..." else "Check GitHub", fontWeight = FontWeight.Bold) }
                },
                dismissButton = {
                    TextButton(onClick = { showUpdateDialog = false }) {
                        Text("Close", color = MvColors.Muted)
                    }
                }
            )
        }

        // Floating Toast
        if (toastMsg != null) {
            Surface(
                color = MvColors.Elevated,
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, MvColors.Primary.copy(alpha = 0.6f)),
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = 92.dp, start = 20.dp, end = 20.dp)
            ) {
                Text(
                    text = toastMsg!!,
                    color = Color.White,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp)
                )
            }
        }
    }
}

@Composable
private fun LockOrSetupScreen(
    vaultExists: Boolean,
    onUnlock: (String) -> Unit,
    onCreate: (String, String, String?) -> Unit
) {
    var vaultName by remember { mutableStateOf("MV Vault") }
    var password by remember { mutableStateOf("") }
    var duress by remember { mutableStateOf("") }
    var showPwd by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Surface(
            color = MvColors.Panel.copy(alpha = 0.94f),
            shape = RoundedCornerShape(22.dp),
            border = BorderStroke(1.dp, MvColors.Border),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Image(
                    painter = painterResource(R.drawable.mv_logo),
                    contentDescription = "MV Shield",
                    modifier = Modifier
                        .size(72.dp)
                        .clip(RoundedCornerShape(18.dp))
                )
                Text(
                    text = if (vaultExists) "Unlock MV Vault" else "Create Encrypted Vault",
                    color = Color.White,
                    fontWeight = FontWeight.Bold,
                    fontSize = 20.sp
                )
                Text(
                    text = "AES-256-GCM · PBKDF2-SHA256 · Zero Cloud · FLAG_SECURE",
                    color = MvColors.Primary,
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
                            Icon(
                                if (showPwd) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                contentDescription = "Toggle password"
                            )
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

                if (error != null) {
                    Text(error!!, color = MvColors.Danger, fontSize = 12.sp)
                }

                Button(
                    onClick = {
                        error = null
                        try {
                            if (vaultExists) onUnlock(password)
                            else onCreate(vaultName, password, duress.ifBlank { null })
                        } catch (e: Exception) {
                            error = e.message ?: "Unlock failed"
                        }
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MvColors.Primary,
                        contentColor = Color(0xFF04120A)
                    ),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp)
                ) {
                    Icon(Icons.Default.LockOpen, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text(
                        if (vaultExists) "Decrypt & Unlock" else "Initialize Vault",
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }
    }
}

@Composable
private fun OverviewTab(
    manifest: MvManifest,
    onImportFile: () -> Unit,
    onNewPassword: () -> Unit,
    onOpenDrop: () -> Unit,
    onOpenPhoto: (MvItem) -> Unit,
    onDeleteItem: (String) -> Unit
) {
    val filesCount = manifest.items.count { it.kind == "file" }
    val pwdCount = manifest.items.count { it.kind == "password" }
    val peopleCount = manifest.items.count { it.kind == "person" }
    val noteCount = manifest.items.count { it.kind == "note" }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Surface(
                color = MvColors.Panel.copy(alpha = 0.92f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, MvColors.Primary.copy(alpha = 0.35f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Encrypted Command Desk", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        Button(
                            onClick = onImportFile,
                            colors = ButtonDefaults.buttonColors(containerColor = MvColors.Primary, contentColor = Color(0xFF04120A)),
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Import File", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                        OutlinedButton(
                            onClick = onOpenDrop,
                            border = BorderStroke(1.dp, MvColors.Primary.copy(alpha = 0.5f)),
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Icon(Icons.Default.BluetoothSearching, contentDescription = null, tint = MvColors.Primary, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("MV Drop", fontSize = 12.sp, color = MvColors.PrimaryBright)
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        KpiPill("Files", filesCount, MvColors.Primary, Modifier.weight(1f))
                        KpiPill("Logins", pwdCount, MvColors.Amber, Modifier.weight(1f))
                        KpiPill("People", peopleCount, MvColors.Sky, Modifier.weight(1f))
                        KpiPill("Notes", noteCount, MvColors.Accent, Modifier.weight(1f))
                    }
                }
            }
        }

        if (manifest.folders.isNotEmpty()) {
            item {
                Text("FOLDERS", color = MvColors.Muted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(6.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(manifest.folders) { f ->
                        Surface(
                            color = MvColors.Elevated,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, MvColors.Border)
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(Icons.Default.Folder, contentDescription = null, tint = MvColors.Primary, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                Text(f.name, color = Color.White, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("ENCRYPTED ITEMS", color = MvColors.Muted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                TextButton(onClick = onNewPassword) {
                    Text("+ Password", color = MvColors.Primary, fontSize = 12.sp)
                }
            }
        }

        if (manifest.items.isEmpty()) {
            item {
                Surface(
                    color = MvColors.Panel.copy(alpha = 0.7f),
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, MvColors.Border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text("Vault is empty", color = Color.White, fontWeight = FontWeight.SemiBold)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            "Import photos/files from your phone or open MV Drop to sync encrypted items from your PC.",
                            color = MvColors.Muted,
                            fontSize = 12.sp
                        )
                    }
                }
            }
        } else {
            items(manifest.items, key = { it.id }) { item ->
                Surface(
                    color = MvColors.Elevated.copy(alpha = 0.92f),
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, MvColors.Border),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { if (item.kind == "file") onOpenPhoto(item) }
                ) {
                    Row(
                        modifier = Modifier.padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                            val (icon, tint) = when (item.kind) {
                                "password" -> Icons.Default.Key to MvColors.Amber
                                "person" -> Icons.Default.Person to MvColors.Sky
                                "note" -> Icons.Default.Description to MvColors.Primary
                                else -> Icons.Default.InsertDriveFile to MvColors.Accent
                            }
                            Box(
                                modifier = Modifier
                                    .size(38.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(tint.copy(alpha = 0.14f)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(18.dp))
                            }
                            Spacer(Modifier.width(12.dp))
                            Column {
                                Text(item.title, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(
                                    text = item.file?.let { "${it.extension.uppercase()} · ${it.size / 1024} KB" }
                                        ?: item.password?.username
                                        ?: item.person?.organization
                                        ?: item.kind.uppercase(),
                                    color = MvColors.Muted,
                                    fontSize = 11.sp
                                )
                            }
                        }
                        IconButton(onClick = { onDeleteItem(item.id) }) {
                            Icon(Icons.Default.DeleteOutline, contentDescription = "Delete", tint = MvColors.Muted, modifier = Modifier.size(18.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun KpiPill(label: String, value: Int, color: Color, modifier: Modifier = Modifier) {
    Surface(
        color = MvColors.Bg.copy(alpha = 0.7f),
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, MvColors.Border),
        modifier = modifier
    ) {
        Column(modifier = Modifier.padding(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value.toString(), color = color, fontWeight = FontWeight.Bold, fontSize = 18.sp)
            Text(label, color = MvColors.Muted, fontSize = 10.sp)
        }
    }
}

@Composable
private fun PasswordsTab(
    items: List<MvItem>,
    onAdd: () -> Unit,
    onCopy: (String, String) -> Unit
) {
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(1000L)
            nowMs = System.currentTimeMillis()
        }
    }

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Passwords & 2FA", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                Button(
                    onClick = onAdd,
                    colors = ButtonDefaults.buttonColors(containerColor = MvColors.Primary, contentColor = Color(0xFF04120A)),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                    Text("Add", fontWeight = FontWeight.SemiBold)
                }
            }
        }

        items(items, key = { it.id }) { item ->
            val pwd = item.password!!
            val (score, label) = MvVaultCrypto.scorePassword(pwd.password)
            val totp = if (pwd.totpSecret.isNotBlank()) MvVaultCrypto.generateTotp(pwd.totpSecret, nowMs) else null

            Surface(
                color = MvColors.Panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, MvColors.Border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(item.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                            Text(pwd.username.ifBlank { pwd.email }, color = MvColors.Muted, fontSize = 12.sp)
                        }
                        Text(
                            "$label $score%",
                            color = if (score >= 70) MvColors.Primary else MvColors.Amber,
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace
                        )
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = { onCopy(pwd.password, "Password") },
                            colors = ButtonDefaults.buttonColors(containerColor = MvColors.Primary, contentColor = Color(0xFF04120A)),
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Icon(Icons.Default.ContentCopy, contentDescription = null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Copy Password", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                        if (pwd.username.isNotBlank()) {
                            OutlinedButton(
                                onClick = { onCopy(pwd.username, "Username") },
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("User", fontSize = 12.sp, color = Color.White)
                            }
                        }
                    }

                    if (totp != null) {
                        Surface(
                            color = MvColors.Primary.copy(alpha = 0.1f),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, MvColors.Primary.copy(alpha = 0.4f)),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onCopy(totp.first, "2FA Code") }
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    "${totp.first.substring(0, 3)} ${totp.first.substring(3)}",
                                    color = MvColors.PrimaryBright,
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 18.sp
                                )
                                Text("2FA · ${totp.second}s", color = MvColors.Muted, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PeopleTab(
    items: List<MvItem>,
    onAdd: () -> Unit,
    onCopy: (String, String) -> Unit
) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("People Dossiers", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                Button(
                    onClick = onAdd,
                    colors = ButtonDefaults.buttonColors(containerColor = MvColors.Primary, contentColor = Color(0xFF04120A)),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Icon(Icons.Default.PersonAdd, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Add")
                }
            }
        }
        items(items, key = { it.id }) { item ->
            val p = item.person!!
            Surface(
                color = MvColors.Panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, MvColors.Border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(p.fullName.ifBlank { item.title }, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                    if (p.relationship.isNotBlank() || p.organization.isNotBlank()) {
                        Text(listOf(p.relationship, p.organization).filter { it.isNotBlank() }.joinToString(" · "), color = MvColors.Sky, fontSize = 12.sp)
                    }
                    p.phones.forEach { ph ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(MvColors.Bg.copy(alpha = 0.6f))
                                .clickable { onCopy(ph, "Phone") }
                                .padding(10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(ph, color = Color.White, fontSize = 13.sp, fontFamily = FontFamily.Monospace)
                            Icon(Icons.Default.ContentCopy, contentDescription = null, tint = MvColors.Primary, modifier = Modifier.size(15.dp))
                        }
                    }
                    p.emails.forEach { em ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(MvColors.Bg.copy(alpha = 0.6f))
                                .clickable { onCopy(em, "Email") }
                                .padding(10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(em, color = Color.White, fontSize = 13.sp)
                            Icon(Icons.Default.ContentCopy, contentDescription = null, tint = MvColors.Sky, modifier = Modifier.size(15.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NotesTab(
    items: List<MvItem>,
    onAdd: () -> Unit,
    onUpdateItem: (MvItem) -> Unit
) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Encrypted Notes", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                Button(
                    onClick = onAdd,
                    colors = ButtonDefaults.buttonColors(containerColor = MvColors.Primary, contentColor = Color(0xFF04120A)),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                    Text("Note")
                }
            }
        }
        items(items, key = { it.id }) { item ->
            val note = item.note!!
            val lines = note.content.split("\n")
            Surface(
                color = MvColors.Panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, MvColors.Border),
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
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        val nextLines = lines.toMutableList()
                                        nextLines[idx] = if (isDone) "- [ ] $label" else "- [x] $label"
                                        onUpdateItem(item.copy(note = note.copy(content = nextLines.joinToString("\n"))))
                                    }
                            ) {
                                Checkbox(checked = isDone, onCheckedChange = null)
                                Text(label, color = if (isDone) MvColors.Muted else Color.White, fontSize = 13.sp)
                            }
                        } else if (line.isNotBlank()) {
                            Text(line, color = MvColors.Text, fontSize = 13.sp)
                        }
                    }
                }
            }
        }
    }
}

@SuppressLint("MissingPermission")
@Composable
private fun MvDropTab(
    manifest: MvManifest,
    repo: VaultRepository,
    dropEngine: MvDropEngine,
    session: MobileDropSession?,
    pairedBanner: Pair<String, String>?,
    pendingDrop: PendingMobileDrop?,
    onSessionChanged: (MobileDropSession?) -> Unit,
    onPaired: (String, String) -> Unit,
    onPendingDrop: (PendingMobileDrop) -> Unit,
    onAcceptDrop: (PendingMobileDrop) -> Unit,
    onDeclineDrop: () -> Unit,
    onCopyCode: (String) -> Unit,
    onToast: (String) -> Unit
) {
    var pcIp by remember { mutableStateOf("") }
    var pcPort by remember { mutableStateOf("") }
    var privateCode by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var statusText by remember { mutableStateOf<String?>(null) }
    val bondedBt = remember { dropEngine.listPairedBluetoothDevices() }
    val scope = rememberCoroutineScope()

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        // Incoming approval card
        if (pendingDrop != null) {
            item {
                Surface(
                    color = MvColors.Panel,
                    shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.5.dp, MvColors.Primary),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Incoming Encrypted MV Drop", color = MvColors.PrimaryBright, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        Text(
                            "From ${pendingDrop.senderDeviceName} · Safety Code: ${pendingDrop.safetyCode}",
                            color = Color.White,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 12.sp
                        )
                        Text(
                            "${pendingDrop.items.size} items · ${pendingDrop.folders.size} folders ready to encrypt into your vault",
                            color = MvColors.Muted,
                            fontSize = 12.sp
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(
                                onClick = { onAcceptDrop(pendingDrop) },
                                colors = ButtonDefaults.buttonColors(containerColor = MvColors.Primary, contentColor = Color(0xFF04120A)),
                                modifier = Modifier.weight(1f)
                            ) {
                                Text("Accept & Encrypt", fontWeight = FontWeight.Bold)
                            }
                            OutlinedButton(
                                onClick = onDeclineDrop,
                                border = BorderStroke(1.dp, MvColors.Danger)
                            ) {
                                Text("Decline", color = MvColors.Danger)
                            }
                        }
                    }
                }
            }
        }

        // Card 1: Connect to PC (Pull OR Send with Private Pairing Code)
        item {
            Surface(
                color = MvColors.Panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, MvColors.Border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.Computer, contentDescription = null, tint = MvColors.Primary)
                        Spacer(Modifier.width(8.dp))
                        Text("Connect to MV PC (Private Code)", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                    }
                    Text(
                        "Open MV Drop on your PC to see its Local IP, Port, and 8-character Private Pairing Code. Works offline over Wi-Fi, Hotspot, or Bluetooth Tether.",
                        color = MvColors.Muted,
                        fontSize = 12.sp
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = pcIp,
                            onValueChange = { pcIp = it },
                            label = { Text("PC Local IP") },
                            placeholder = { Text("192.168.1.10") },
                            singleLine = true,
                            modifier = Modifier.weight(2f)
                        )
                        OutlinedTextField(
                            value = pcPort,
                            onValueChange = { pcPort = it },
                            label = { Text("Port") },
                            singleLine = true,
                            modifier = Modifier.weight(1f)
                        )
                    }
                    OutlinedTextField(
                        value = privateCode,
                        onValueChange = { privateCode = it.uppercase() },
                        label = { Text("Private Pairing Code (XXXX-XXXX)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )

                    if (statusText != null) {
                        Text(statusText!!, color = MvColors.PrimaryBright, fontSize = 12.sp)
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            enabled = !busy && pcIp.isNotBlank() && pcPort.isNotBlank() && privateCode.isNotBlank(),
                            onClick = {
                                scope.launch {
                                    busy = true
                                    statusText = "Authenticating ECDH P-256 + Private Code..."
                                    try {
                                        val drop = dropEngine.pullFromPc(pcIp, pcPort.toInt(), privateCode)
                                        onPendingDrop(drop)
                                        statusText = "Decrypted bundle ready · Verify Safety Code ${drop.safetyCode}"
                                    } catch (e: Exception) {
                                        statusText = e.message ?: "Pull failed"
                                    } finally {
                                        busy = false
                                    }
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = MvColors.Primary, contentColor = Color(0xFF04120A)),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Pull from PC", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                        OutlinedButton(
                            enabled = !busy && pcIp.isNotBlank() && pcPort.isNotBlank() && privateCode.isNotBlank() && manifest.items.isNotEmpty(),
                            onClick = {
                                scope.launch {
                                    busy = true
                                    statusText = "Encrypting & beaming to PC..."
                                    try {
                                        val (safety, count) = dropEngine.pushToPc(pcIp, pcPort.toInt(), privateCode, manifest, emptySet())
                                        statusText = "Sent $count encrypted item(s) to PC · Safety Code $safety"
                                        onToast("Beamed $count items to PC")
                                    } catch (e: Exception) {
                                        statusText = e.message ?: "Push failed"
                                    } finally {
                                        busy = false
                                    }
                                }
                            },
                            border = BorderStroke(1.dp, MvColors.Primary.copy(alpha = 0.6f)),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Send to PC", fontSize = 12.sp, color = MvColors.PrimaryBright)
                        }
                    }
                }
            }
        }

        // Card 2: Host Phone Radar (Local Direct + Native Bluetooth RFCOMM)
        item {
            Surface(
                color = MvColors.Panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, MvColors.Border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.Bluetooth, contentDescription = null, tint = MvColors.Sky)
                            Spacer(Modifier.width(8.dp))
                            Text("Phone QuickShare Radar", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        }
                        if (session == null) {
                            Button(
                                onClick = {
                                    val s = dropEngine.startHostSession(
                                        enableBluetooth = true,
                                        onPaired = onPaired,
                                        onIncomingDrop = onPendingDrop
                                    )
                                    onSessionChanged(s)
                                    onToast("Phone MV Drop Radar active")
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = MvColors.Primary, contentColor = Color(0xFF04120A))
                            ) { Text("Start", fontSize = 12.sp, fontWeight = FontWeight.Bold) }
                        } else {
                            OutlinedButton(
                                onClick = {
                                    dropEngine.stopHostSession()
                                    onSessionChanged(null)
                                    onToast("Radar stopped")
                                },
                                border = BorderStroke(1.dp, MvColors.Danger)
                            ) { Text("Stop", color = MvColors.Danger, fontSize = 12.sp) }
                        }
                    }

                    if (session != null) {
                        Surface(
                            color = MvColors.Bg,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, MvColors.Primary.copy(alpha = 0.5f)),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onCopyCode(session.pairingCode) }
                        ) {
                            Column(modifier = Modifier.padding(14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                Text("PRIVATE PAIRING CODE", color = MvColors.Muted, fontSize = 10.sp)
                                Text(
                                    session.pairingCode,
                                    color = MvColors.PrimaryBright,
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 26.sp
                                )
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    "${session.localIp}:${session.port} · BT RFCOMM: ${if (session.bluetoothActive) "ON" else "Ready"}",
                                    color = MvColors.Sky,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.sp
                                )
                            }
                        }
                        if (pairedBanner != null) {
                            Text(
                                "Paired with ${pairedBanner.first} · Safety Code: ${pairedBanner.second}",
                                color = MvColors.Primary,
                                fontSize = 12.sp,
                                fontFamily = FontFamily.Monospace
                            )
                        }
                    }

                    if (bondedBt.isNotEmpty() && privateCode.isNotBlank()) {
                        Text("DIRECT BLUETOOTH PEERS", color = MvColors.Muted, fontSize = 11.sp)
                        bondedBt.take(5).forEach { dev ->
                            OutlinedButton(
                                onClick = {
                                    scope.launch {
                                        busy = true
                                        try {
                                            val (safety, count) = dropEngine.pushOverBluetooth(dev, privateCode, manifest, emptySet())
                                            onToast("Sent $count items via Bluetooth · Safety $safety")
                                        } catch (e: Exception) {
                                            onToast(e.message ?: "Bluetooth drop failed")
                                        } finally {
                                            busy = false
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Icon(Icons.Default.Bluetooth, contentDescription = null, tint = MvColors.Sky, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                Text("Beam via Bluetooth to ${dev.name ?: dev.address}", color = Color.White, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun QuickCreateDialog(
    kind: String,
    onDismiss: () -> Unit,
    onSave: (MvItem) -> Unit
) {
    var title by remember { mutableStateOf("") }
    var field1 by remember { mutableStateOf("") }
    var field2 by remember { mutableStateOf("") }
    var field3 by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MvColors.Panel,
        title = {
            Text(
                when (kind) {
                    "password" -> "New Password & 2FA"
                    "person" -> "New Person Dossier"
                    else -> "New Encrypted Note"
                },
                color = Color.White,
                fontWeight = FontWeight.Bold
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Title / Name") }, singleLine = true)
                when (kind) {
                    "password" -> {
                        OutlinedTextField(value = field1, onValueChange = { field1 = it }, label = { Text("Username / Email") }, singleLine = true)
                        OutlinedTextField(
                            value = field2,
                            onValueChange = { field2 = it },
                            label = { Text("Password") },
                            trailingIcon = {
                                IconButton(onClick = { field2 = MvVaultCrypto.generatePassword(20) }) {
                                    Icon(Icons.Default.Refresh, contentDescription = "Generate", tint = MvColors.Primary)
                                }
                            },
                            singleLine = true
                        )
                        OutlinedTextField(value = field3, onValueChange = { field3 = it }, label = { Text("Optional 2FA Secret") }, singleLine = true)
                    }
                    "person" -> {
                        OutlinedTextField(value = field1, onValueChange = { field1 = it }, label = { Text("Relationship / Organization") }, singleLine = true)
                        OutlinedTextField(value = field2, onValueChange = { field2 = it }, label = { Text("Phone") }, singleLine = true)
                        OutlinedTextField(value = field3, onValueChange = { field3 = it }, label = { Text("Email") }, singleLine = true)
                    }
                    else -> {
                        OutlinedTextField(
                            value = field1,
                            onValueChange = { field1 = it },
                            label = { Text("Encrypted Content (- [ ] for checklists)") },
                            minLines = 4
                        )
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val now = Instant.now().toString()
                    val resolved = title.ifBlank { "Untitled" }
                    val item = when (kind) {
                        "password" -> MvItem(
                            id = "itm-${UUID.randomUUID().toString().take(12)}",
                            kind = "password",
                            folderId = "fld-passwords",
                            title = resolved,
                            createdAt = now,
                            updatedAt = now,
                            password = MvPasswordPayload(resolved, field1, "", field2, "", "other", field3)
                        )
                        "person" -> MvItem(
                            id = "itm-${UUID.randomUUID().toString().take(12)}",
                            kind = "person",
                            folderId = "fld-people",
                            title = resolved,
                            createdAt = now,
                            updatedAt = now,
                            person = MvPersonPayload(resolved, field1, "", listOfNotNull(field2.ifBlank { null }), listOfNotNull(field3.ifBlank { null }))
                        )
                        else -> MvItem(
                            id = "itm-${UUID.randomUUID().toString().take(12)}",
                            kind = "note",
                            folderId = "fld-docs",
                            title = resolved,
                            createdAt = now,
                            updatedAt = now,
                            note = MvNotePayload(field1, "markdown")
                        )
                    }
                    onSave(item)
                },
                colors = ButtonDefaults.buttonColors(containerColor = MvColors.Primary, contentColor = Color(0xFF04120A))
            ) { Text("Encrypt & Save", fontWeight = FontWeight.Bold) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = MvColors.Muted) }
        }
    )
}
