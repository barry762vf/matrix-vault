package com.mv.vault.ui

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.BluetoothSearching
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.Bluetooth
import androidx.compose.material.icons.filled.BluetoothDisabled
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.DeleteForever
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.QrCode
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Timer
import androidx.compose.material.icons.filled.Verified
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material.icons.filled.Wifi
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import com.mv.vault.data.MvItem
import com.mv.vault.data.MvManifest
import com.mv.vault.sync.MobileChatSessionSnapshot
import com.mv.vault.sync.MvChatEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val CHAT_AVATAR_HEX = listOf("#10e87a", "#22d3ee", "#38bdf8", "#a855f7", "#f59e0b", "#f43f5e")
private val CHAT_TTL_OPTIONS = listOf(0 to "Keep", 15 to "15s", 60 to "1m", 300 to "5m", 3600 to "1h")
private val LOCAL_TIME_FMT = DateTimeFormatter.ofPattern("HH:mm")

private fun formatLocalChatTime(iso: String): String = try {
    Instant.parse(iso).atZone(ZoneId.systemDefault()).format(LOCAL_TIME_FMT)
} catch (_: Exception) {
    iso.substringAfter("T").take(5)
}

private fun parseChatColor(hex: String, fallback: Color): Color = try {
    Color(android.graphics.Color.parseColor(hex))
} catch (_: Exception) {
    fallback
}

@Composable
private fun MobileSafetyIdenticon(hex: String, palette: MvPalette) {
    val clean = hex.padEnd(16, '0')
    val colors = listOf(Color(0xFF0B1612), Color(0xFF0F3D28), palette.primary, palette.accent)
    Column(
        modifier = Modifier
            .size(22.dp)
            .clip(RoundedCornerShape(4.dp))
            .border(1.dp, palette.primary.copy(alpha = 0.45f), RoundedCornerShape(4.dp))
    ) {
        for (r in 0 until 4) {
            Row(Modifier.weight(1f).fillMaxWidth()) {
                for (c in 0 until 4) {
                    val idx = r * 4 + c
                    val nib = clean[idx].digitToIntOrNull(16) ?: 0
                    Box(Modifier.weight(1f).fillMaxSize().background(colors[nib % 4]))
                }
            }
        }
    }
}

@Composable
fun SecretChatMobileScreen(
    engine: MvChatEngine,
    manifest: MvManifest,
    palette: MvPalette,
    hasBluetoothPermission: Boolean,
    onRequestBluetoothPermission: () -> Unit,
    onManifestUpdated: (MvManifest) -> Unit,
    onScanQr: () -> Unit,
    onCopyText: (String, String) -> Unit,
    onToast: (String) -> Unit
) {
    val chatState by engine.state.collectAsState()
    val scope = rememberCoroutineScope()

    var activeChatId by remember { mutableStateOf<String?>(null) }
    var editingProfile by remember { mutableStateOf(false) }
    var showQrBox by remember { mutableStateOf(false) }
    var showManualIp by remember { mutableStateOf(false) }
    var manualAddr by remember { mutableStateOf("") }
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var lastSeenNoticeId by remember { mutableIntStateOf(chatState.lastNotice?.id ?: 0) }

    // Battery-safe smart lifecycle: start radar on enter, pause radar on leave (keeps active chats alive, stops completely if idle!)
    DisposableEffect(engine) {
        engine.start()
        onDispose {
            engine.setRadarVisible(false)
        }
    }

    LaunchedEffect(chatState.lastNotice?.id) {
        val n = chatState.lastNotice
        if (n != null && n.id > lastSeenNoticeId) {
            lastSeenNoticeId = n.id
            onToast(n.text)
        }
    }

    LaunchedEffect(Unit) {
        while (true) {
            delay(1000L)
            nowMs = System.currentTimeMillis()
        }
    }

    val openSession = chatState.sessions.firstOrNull { it.chatId == activeChatId }

    LaunchedEffect(openSession?.chatId, openSession?.unreadCount) {
        if (openSession != null && openSession.unreadCount > 0) {
            engine.markChatRead(openSession.chatId)
        }
    }

    if (openSession != null) {
        MobileSecretChatThread(
            session = openSession,
            manifest = manifest,
            palette = palette,
            nowMs = nowMs,
            onBack = { activeChatId = null },
            onSendText = { txt ->
                engine.sendTextMessage(openSession.chatId, txt)
            },
            onTyping = { engine.sendTyping(openSession.chatId) },
            onSendVoiceNote = { bytes, mime, dur ->
                engine.sendVoiceNote(openSession.chatId, bytes, mime, dur)
            },
            onSendPhoto = { bytes, mime, cap, viewOnce ->
                engine.sendPhoto(openSession.chatId, bytes, mime, cap, viewOnce)
            },
            onRevealViewOnce = { msgId ->
                engine.revealViewOncePhoto(openSession.chatId, msgId)
            },
            onToggleVerify = {
                engine.toggleVerifyContact(
                    openSession.peer.profileId,
                    openSession.peer.displayName,
                    openSession.safetyCode
                )
            },
            onSendItems = { chosen ->
                engine.sendVaultItems(openSession.chatId, chosen)
                onToast("Sent ${chosen.size} encrypted item(s)")
            },
            onSaveShared = { msgId ->
                scope.launch {
                    try {
                        val (count, updated) = engine.saveSharedItemsToVault(openSession.chatId, msgId, manifest)
                        onManifestUpdated(updated)
                        onToast("Saved $count item(s) to Vault")
                    } catch (e: Exception) {
                        onToast(e.message ?: "Save failed")
                    }
                }
            },
            onSetTtl = { sec -> engine.setDefaultTtl(openSession.chatId, sec) },
            onBurn = {
                scope.launch {
                    engine.burnChat(openSession.chatId)
                    activeChatId = null
                    onToast("Secret Chat burned & keys wiped")
                }
            },
            onToast = onToast
        )
        return
    }

    // DIRECTORY VIEW
    val incoming = chatState.sessions.filter { it.status == "pending-incoming" }
    val ongoing = chatState.sessions.filter { it.status == "active" || it.status == "pending-outgoing" }

    var pName by remember(chatState.profile.displayName) { mutableStateOf(chatState.profile.displayName) }
    var pHandle by remember(chatState.profile.handle) { mutableStateOf(chatState.profile.handle) }
    var pBio by remember(chatState.profile.bio) { mutableStateOf(chatState.profile.bio) }
    var pColor by remember(chatState.profile.avatarColor) { mutableStateOf(chatState.profile.avatarColor) }

    val qrBitmap = remember(chatState.connectCode, showQrBox) {
        if (showQrBox && chatState.connectCode.isNotBlank()) {
            QrCodeGenerator.generateMatrixQr(chatState.connectCode, sizePx = 420)?.asImageBitmap()
        } else null
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 14.dp),
        contentPadding = PaddingValues(top = 10.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        // Operator Profile + Zero-Idle Radar Card
        item {
            Surface(
                color = palette.elevated,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border)
            ) {
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                            Box(
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(parseChatColor(chatState.profile.avatarColor, palette.primary)),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    chatState.profile.displayName.take(1).uppercase(),
                                    color = Color.Black,
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = 17.sp
                                )
                            }
                            Spacer(Modifier.width(10.dp))
                            Column(Modifier.weight(1f)) {
                                Text(
                                    chatState.profile.displayName,
                                    color = palette.text,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 15.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    chatState.profile.handle,
                                    color = palette.primary,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 12.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            IconButton(onClick = { showQrBox = !showQrBox }, modifier = Modifier.size(36.dp)) {
                                Icon(
                                    Icons.Default.QrCode,
                                    contentDescription = "My QR",
                                    tint = if (showQrBox) palette.primary else palette.muted,
                                    modifier = Modifier.size(19.dp)
                                )
                            }
                            IconButton(onClick = { editingProfile = !editingProfile }, modifier = Modifier.size(36.dp)) {
                                Icon(Icons.Default.Edit, contentDescription = "Edit profile", tint = palette.muted, modifier = Modifier.size(19.dp))
                            }
                            IconButton(
                                onClick = {
                                    if (chatState.active) {
                                        engine.stop()
                                        onToast("Secret Chat offline — keys wiped")
                                    } else {
                                        engine.start()
                                        onToast("Bluetooth radar online")
                                    }
                                },
                                modifier = Modifier.size(36.dp)
                            ) {
                                Icon(
                                    if (chatState.active) Icons.Default.Bluetooth else Icons.Default.BluetoothDisabled,
                                    contentDescription = "Toggle Bluetooth",
                                    tint = if (chatState.btActive) palette.accent else if (chatState.active) palette.primary else palette.muted,
                                    modifier = Modifier.size(20.dp)
                                )
                            }
                        }
                    }

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(palette.bg)
                            .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                            .clickable(enabled = chatState.active && chatState.port > 0) {
                                onCopyText("${chatState.localIp}:${chatState.port}", "Chat Address")
                            }
                            .padding(horizontal = 10.dp, vertical = 7.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                            Icon(
                                if (chatState.btActive) Icons.Default.Bluetooth else Icons.Default.Wifi,
                                contentDescription = null,
                                tint = if (chatState.btActive) palette.accent else palette.primary,
                                modifier = Modifier.size(14.dp)
                            )
                            Text(
                                if (chatState.active) chatState.btStatusText else "Offline",
                                color = if (chatState.btActive) palette.accent else if (chatState.active) palette.primary else palette.muted,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                            Text(
                                if (chatState.active && chatState.port > 0) "${chatState.localIp}:${chatState.port}" else "Paused",
                                color = palette.text,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.sp
                            )
                            if (chatState.active && chatState.port > 0) {
                                Icon(Icons.Default.ContentCopy, contentDescription = "Copy", tint = palette.muted, modifier = Modifier.size(13.dp))
                            }
                        }
                    }

                    // Primary 1-Tap Bluetooth Nearby Search Button
                    Button(
                        onClick = {
                            if (!hasBluetoothPermission) {
                                onRequestBluetoothPermission()
                                return@Button
                            }
                            scope.launch {
                                try {
                                    val found = engine.scanBluetoothNearby()
                                    if (found > 0) onToast("Found $found MV peer(s) over Bluetooth")
                                    else onToast("Scan complete — tap any Bluetooth device below to connect")
                                } catch (e: Exception) {
                                    onToast(e.message ?: "Bluetooth scan failed")
                                }
                            }
                        },
                        enabled = !chatState.btScanning,
                        modifier = Modifier.fillMaxWidth(),
                        colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black),
                        shape = RoundedCornerShape(11.dp)
                    ) {
                        Icon(Icons.AutoMirrored.Filled.BluetoothSearching, null, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(
                            if (!hasBluetoothPermission) "Enable Bluetooth Search"
                            else if (chatState.btScanning) "Searching Bluetooth Nearby..."
                            else "Search Nearby via Bluetooth",
                            fontWeight = FontWeight.Bold,
                            fontSize = 12.5.sp,
                            maxLines = 1
                        )
                    }

                    if (showQrBox && qrBitmap != null) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(palette.bg)
                                .border(1.dp, palette.primary.copy(alpha = 0.35f), RoundedCornerShape(12.dp))
                                .padding(12.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Image(
                                bitmap = qrBitmap,
                                contentDescription = "Secret Chat QR",
                                modifier = Modifier.size(156.dp).clip(RoundedCornerShape(8.dp))
                            )
                            Text(
                                "Scan from another phone or paste ${chatState.localIp}:${chatState.port} on PC",
                                color = palette.muted,
                                fontSize = 11.sp
                            )
                        }
                    }

                    if (editingProfile) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = pName,
                                onValueChange = { pName = it },
                                label = { Text("Display Name") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = pHandle,
                                onValueChange = { pHandle = it },
                                label = { Text("@handle") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = pBio,
                                onValueChange = { pBio = it },
                                label = { Text("Local Status") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    CHAT_AVATAR_HEX.forEach { hex ->
                                        Box(
                                            modifier = Modifier
                                                .size(24.dp)
                                                .clip(CircleShape)
                                                .background(parseChatColor(hex, palette.primary))
                                                .border(
                                                    if (pColor == hex) 2.dp else 0.dp,
                                                    Color.White,
                                                    CircleShape
                                                )
                                                .clickable { pColor = hex }
                                        )
                                    }
                                }
                                Button(
                                    onClick = {
                                        engine.updateProfile(pName, pHandle, pBio, pColor)
                                        editingProfile = false
                                        onToast("Profile saved")
                                    },
                                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black),
                                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                                ) {
                                    Text("Save", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                                }
                            }
                        }
                    }
                }
            }
        }

        // Incoming Invites
        if (incoming.isNotEmpty()) {
            item {
                Text(
                    "INCOMING SECRET CHAT (${incoming.size})",
                    color = palette.primary,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 0.8.sp
                )
            }
            items(incoming, key = { it.chatId }) { req ->
                Surface(
                    color = palette.primary.copy(alpha = 0.09f),
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.4f))
                ) {
                    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)).background(parseChatColor(req.peer.avatarColor, palette.primary)),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(req.peer.displayName.take(1).uppercase(), color = Color.Black, fontWeight = FontWeight.Bold)
                            }
                            Spacer(Modifier.width(10.dp))
                            Column(Modifier.weight(1f)) {
                                Text(req.peer.displayName, color = palette.text, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                                Text(
                                    "${req.peer.handle} · ${if (req.peer.deviceType == "android") "Phone" else "PC"}",
                                    color = palette.primaryBright,
                                    fontSize = 11.5.sp,
                                    fontFamily = FontFamily.Monospace
                                )
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = {
                                    scope.launch {
                                        try {
                                            val id = engine.acceptIncomingChat(req.chatId)
                                            activeChatId = id
                                            onToast("Secret Chat verified")
                                        } catch (e: Exception) {
                                            onToast(e.message ?: "Accept failed")
                                        }
                                    }
                                },
                                modifier = Modifier.weight(1f),
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black)
                            ) {
                                Icon(Icons.Default.Check, null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(4.dp))
                                Text("Accept", fontWeight = FontWeight.Bold, maxLines = 1)
                            }
                            OutlinedButton(
                                onClick = { engine.declineChat(req.chatId) },
                                border = BorderStroke(1.dp, palette.danger.copy(alpha = 0.5f))
                            ) {
                                Icon(Icons.Default.Close, null, tint = palette.danger, modifier = Modifier.size(16.dp))
                            }
                        }
                    }
                }
            }
        }

        // Active Secret Chats
        if (ongoing.isNotEmpty()) {
            item {
                Text(
                    "SECRET CHATS (${ongoing.size})",
                    color = palette.muted,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 0.8.sp
                )
            }
            items(ongoing, key = { it.chatId }) { sess ->
                Surface(
                    onClick = { activeChatId = sess.chatId },
                    color = palette.elevated,
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, palette.border)
                ) {
                    Row(
                        Modifier.fillMaxWidth().padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            Modifier.size(38.dp).clip(RoundedCornerShape(10.dp)).background(parseChatColor(sess.peer.avatarColor, palette.primary)),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(sess.peer.displayName.take(1).uppercase(), color = Color.Black, fontWeight = FontWeight.Bold)
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(sess.peer.displayName, color = palette.text, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(
                                    if (sess.status == "active") sess.safetyCode else "Waiting...",
                                    color = palette.primary,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.sp
                                )
                            }
                            val last = sess.messages.lastOrNull()
                            Text(
                                last?.text?.ifBlank { "Encrypted Vault Share" } ?: "End-to-end encrypted · RAM-only",
                                color = palette.muted,
                                fontSize = 12.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }
        }

        // Nearby Local-Range People Header + Scan QR + Manual IP
        item {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    "NEARBY PEOPLE (${chatState.nearbyPeers.size})",
                    color = palette.muted,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 0.8.sp
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(3.dp),
                        modifier = Modifier.clickable { onScanQr() }.padding(4.dp)
                    ) {
                        Icon(Icons.Default.QrCodeScanner, null, tint = palette.primary, modifier = Modifier.size(14.dp))
                        Text("Scan QR", color = palette.primary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Text(
                        if (showManualIp) "Hide IP" else "+ By IP",
                        color = palette.primary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable { showManualIp = !showManualIp }.padding(4.dp)
                    )
                }
            }
        }

        if (showManualIp) {
            item {
                Surface(color = palette.elevated, shape = RoundedCornerShape(14.dp), border = BorderStroke(1.dp, palette.border)) {
                    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = manualAddr,
                            onValueChange = { manualAddr = it },
                            label = { Text("IP:Port or MVCHAT:...") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        Button(
                            onClick = {
                                scope.launch {
                                    try {
                                        val peer = engine.discoverManualIp(manualAddr.trim())
                                        manualAddr = ""
                                        showManualIp = false
                                        onToast("Found ${peer.displayName}")
                                    } catch (e: Exception) {
                                        onToast(e.message ?: "Peer unreachable")
                                    }
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black)
                        ) {
                            Text("Find Nearby Device", fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }

        if (chatState.nearbyPeers.isEmpty()) {
            item {
                Surface(color = palette.elevated, shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, palette.border)) {
                    Column(
                        Modifier.fillMaxWidth().padding(18.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(Icons.Default.Bluetooth, contentDescription = null, tint = palette.accent, modifier = Modifier.size(28.dp))
                        Text("Bluetooth Secret Chat Ready (Zero Wi-Fi)", color = palette.text, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        Text(
                            "Open Secret Chat on another MV phone or PC nearby, then tap Search Nearby via Bluetooth or pick a device below.",
                            color = palette.muted,
                            fontSize = 12.sp,
                            lineHeight = 17.sp
                        )
                    }
                }
            }
        } else {
            items(chatState.nearbyPeers, key = { it.profileId }) { peer ->
                Surface(color = palette.elevated, shape = RoundedCornerShape(14.dp), border = BorderStroke(1.dp, palette.border)) {
                    Row(
                        Modifier.fillMaxWidth().padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            Modifier.size(38.dp).clip(RoundedCornerShape(10.dp)).background(parseChatColor(peer.avatarColor, palette.primary)),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(peer.displayName.take(1).uppercase(), color = Color.Black, fontWeight = FontWeight.Bold)
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                Text(peer.displayName, color = palette.text, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Icon(
                                    if (peer.deviceType == "android") Icons.Default.PhoneAndroid else Icons.Default.Computer,
                                    contentDescription = null,
                                    tint = if (peer.deviceType == "android") palette.accent else palette.primary,
                                    modifier = Modifier.size(14.dp)
                                )
                            }
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                Icon(
                                    if (peer.transport == "bluetooth") Icons.Default.Bluetooth else Icons.Default.Wifi,
                                    contentDescription = null,
                                    tint = if (peer.transport == "bluetooth") palette.accent else palette.primary,
                                    modifier = Modifier.size(11.dp)
                                )
                                Text(peer.handle, color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.5.sp)
                            }
                        }
                        Button(
                            onClick = {
                                scope.launch {
                                    try {
                                        val id = engine.startChatWithPeer(peer.profileId)
                                        activeChatId = id
                                        onToast("Secret Chat invite sent")
                                    } catch (e: Exception) {
                                        onToast(e.message ?: "Failed to invite")
                                    }
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                        ) {
                            Text("Chat", fontWeight = FontWeight.Bold, fontSize = 12.sp, maxLines = 1)
                        }
                    }
                }
            }
        }

        // Discovered Nearby Bluetooth Devices (1-Tap Direct Bluetooth Connect)
        if (chatState.btDevices.isNotEmpty()) {
            item {
                Text(
                    "BLUETOOTH DEVICES (${chatState.btDevices.size})",
                    color = palette.accent,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 0.8.sp
                )
            }
            items(chatState.btDevices, key = { it.mac }) { dev ->
                Surface(color = palette.elevated, shape = RoundedCornerShape(13.dp), border = BorderStroke(1.dp, palette.border)) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Default.Bluetooth, null, tint = palette.accent, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(dev.name, color = palette.text, fontWeight = FontWeight.Medium, fontSize = 13.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                "${dev.mac} · ${if (dev.paired) "Paired" else "Nearby"}",
                                color = palette.muted,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 10.5.sp
                            )
                        }
                        OutlinedButton(
                            onClick = {
                                scope.launch {
                                    try {
                                        val peer = engine.probeBluetoothMac(dev.mac)
                                        val chatId = engine.startChatWithPeer(peer.profileId)
                                        activeChatId = chatId
                                        onToast("Connected to ${peer.displayName} via Bluetooth")
                                    } catch (e: Exception) {
                                        onToast("${dev.name}: ${e.message ?: "Open Secret Chat on that device"}")
                                    }
                                }
                            },
                            border = BorderStroke(1.dp, palette.accent.copy(alpha = 0.5f)),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                        ) {
                            Text("Connect", color = palette.accent, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MobileSecretChatThread(
    session: MobileChatSessionSnapshot,
    manifest: MvManifest,
    palette: MvPalette,
    nowMs: Long,
    onBack: () -> Unit,
    onSendText: suspend (String) -> Unit,
    onTyping: () -> Unit,
    onSendVoiceNote: suspend (ByteArray, String, Int) -> Unit,
    onSendPhoto: suspend (ByteArray, String, String, Boolean) -> Unit,
    onRevealViewOnce: (String) -> ByteArray?,
    onToggleVerify: () -> Unit,
    onSendItems: suspend (List<MvItem>) -> Unit,
    onSaveShared: (String) -> Unit,
    onSetTtl: (Int) -> Unit,
    onBurn: () -> Unit,
    onToast: (String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    var draft by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var showVaultPicker by remember { mutableStateOf(false) }
    var selectedIds by remember { mutableStateOf(setOf<String>()) }
    var viewOncePhoto by remember { mutableStateOf(true) }
    var revealedPhotoBytes by remember { mutableStateOf<ByteArray?>(null) }

    // Voice note recording & RAM playback
    var recordingVoice by remember { mutableStateOf(false) }
    var recordStartMs by remember { mutableLongStateOf(0L) }
    var recorderRef by remember { mutableStateOf<MediaRecorder?>(null) }
    var tempVoiceFile by remember { mutableStateOf<File?>(null) }
    var playingMsgId by remember { mutableStateOf<String?>(null) }
    var activePlayer by remember { mutableStateOf<MediaPlayer?>(null) }

    DisposableEffect(Unit) {
        onDispose {
            try { recorderRef?.release() } catch (_: Exception) {}
            try { tempVoiceFile?.delete() } catch (_: Exception) {}
            try { activePlayer?.release() } catch (_: Exception) {}
            revealedPhotoBytes?.fill(0)
        }
    }

    val photoPickerLauncher = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null || session.status != "active") return@rememberLauncherForActivityResult
        scope.launch {
            sending = true
            try {
                val bytes = withContext(Dispatchers.IO) {
                    context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                }
                if (bytes == null || bytes.isEmpty()) return@launch
                if (bytes.size > 14 * 1024 * 1024) {
                    onToast("Photo must be under 14 MB")
                    return@launch
                }
                val mime = context.contentResolver.getType(uri) ?: "image/jpeg"
                onSendPhoto(bytes, mime, "Photo", viewOncePhoto)
                bytes.fill(0)
                onToast(if (viewOncePhoto) "View-Once photo sent" else "Encrypted photo sent")
            } catch (e: Exception) {
                onToast(e.message ?: "Photo send failed")
            } finally {
                sending = false
            }
        }
    }

    val micPermLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (!granted) onToast("Microphone permission required for voice notes")
    }

    fun toggleVoiceRecording() {
        if (session.status != "active") return
        if (recordingVoice) {
            val rec = recorderRef
            val file = tempVoiceFile
            val dur = (((System.currentTimeMillis() - recordStartMs) / 1000L).toInt()).coerceAtLeast(1)
            recordingVoice = false
            recorderRef = null
            tempVoiceFile = null
            scope.launch {
                sending = true
                try {
                    withContext(Dispatchers.IO) {
                        try { rec?.stop() } catch (_: Exception) {}
                        try { rec?.release() } catch (_: Exception) {}
                    }
                    if (file != null && file.exists()) {
                        val raw = withContext(Dispatchers.IO) {
                            val b = file.readBytes()
                            try { file.writeBytes(ByteArray(b.size.coerceAtMost(4096))) } catch (_: Exception) {}
                            file.delete()
                            b
                        }
                        if (raw.size > 200) {
                            onSendVoiceNote(raw, "audio/mp4", dur)
                            onToast("Encrypted voice note sent (${dur}s)")
                        }
                        raw.fill(0)
                    }
                } catch (e: Exception) {
                    onToast(e.message ?: "Voice note failed")
                } finally {
                    sending = false
                }
            }
            return
        }
        val hasMic = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!hasMic) {
            micPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
            return
        }
        try {
            val outFile = File(context.cacheDir, "mv_vn_${System.currentTimeMillis()}.m4a")
            val rec = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                MediaRecorder(context)
            } else {
                @Suppress("DEPRECATION")
                MediaRecorder()
            }
            rec.setAudioSource(MediaRecorder.AudioSource.MIC)
            rec.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            rec.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            rec.setAudioEncodingBitRate(64000)
            rec.setAudioSamplingRate(22050)
            rec.setOutputFile(outFile.absolutePath)
            rec.prepare()
            rec.start()
            recorderRef = rec
            tempVoiceFile = outFile
            recordStartMs = System.currentTimeMillis()
            recordingVoice = true
        } catch (e: Exception) {
            onToast(e.message ?: "Microphone unavailable")
        }
    }

    fun togglePlayVoice(msgId: String, audioBytes: ByteArray) {
        if (playingMsgId == msgId) {
            try { activePlayer?.stop(); activePlayer?.release() } catch (_: Exception) {}
            activePlayer = null
            playingMsgId = null
            return
        }
        try { activePlayer?.stop(); activePlayer?.release() } catch (_: Exception) {}
        try {
            val mp = MediaPlayer()
            val copy = audioBytes.copyOf()
            mp.setDataSource(object : MediaDataSource() {
                override fun getSize(): Long = copy.size.toLong()
                override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
                    if (position >= copy.size) return -1
                    val avail = minOf(size, (copy.size - position).toInt())
                    System.arraycopy(copy, position.toInt(), buffer, offset, avail)
                    return avail
                }
                override fun close() { copy.fill(0) }
            })
            mp.setOnCompletionListener {
                playingMsgId = null
                try { it.release() } catch (_: Exception) {}
                activePlayer = null
            }
            mp.prepare()
            mp.start()
            activePlayer = mp
            playingMsgId = msgId
        } catch (e: Exception) {
            onToast("Cannot play voice format on this device")
        }
    }

    val shareable = remember(manifest.items) { manifest.items.filter { it.deletedAt == null }.take(40) }

    // Auto-scroll smoothly whenever a new message arrives or is sent!
    LaunchedEffect(session.messages.size) {
        if (session.messages.isNotEmpty()) {
            listState.animateScrollToItem(session.messages.size - 1)
        }
    }

    fun submitDraft() {
        val txt = draft.trim()
        if (txt.isEmpty() || sending || session.status != "active") return
        scope.launch {
            sending = true
            try {
                onSendText(txt)
                draft = ""
            } catch (e: Exception) {
                onToast(e.message ?: "Send failed")
            } finally {
                sending = false
            }
        }
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        // Thread Security Header
        Surface(color = palette.panel, border = BorderStroke(1.dp, palette.border)) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                        IconButton(onClick = onBack, modifier = Modifier.size(36.dp)) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = palette.text)
                        }
                        Spacer(Modifier.width(4.dp))
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                Text(session.peer.displayName, color = palette.text, fontWeight = FontWeight.Bold, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                if (session.verifiedContact) {
                                    Icon(Icons.Default.Verified, contentDescription = "Verified", tint = palette.primary, modifier = Modifier.size(15.dp))
                                }
                            }
                            Text(
                                when {
                                    session.peerTyping -> "${session.peer.displayName} is typing..."
                                    session.status == "active" -> "${if (session.peer.transport == "bluetooth") "Bluetooth RFCOMM" else "Wi-Fi"} · ECDH Ratchet · RAM-Only"
                                    else -> "Waiting for peer to accept..."
                                },
                                color = if (session.peerTyping) palette.primaryBright else if (session.peer.transport == "bluetooth") palette.accent else palette.primary,
                                fontSize = 11.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                    IconButton(onClick = onBurn, modifier = Modifier.size(36.dp)) {
                        Icon(
                            Icons.Default.DeleteForever,
                            contentDescription = if (session.status == "pending-outgoing") "Cancel invite" else "Burn chat",
                            tint = palette.danger
                        )
                    }
                }

                if (session.status == "active") {
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(palette.primary.copy(alpha = if (session.verifiedContact) 0.2f else 0.1f))
                                .border(1.dp, palette.primary.copy(alpha = if (session.verifiedContact) 0.7f else 0.35f), RoundedCornerShape(8.dp))
                                .clickable { onToggleVerify() }
                                .padding(horizontal = 8.dp, vertical = 4.dp)
                        ) {
                            MobileSafetyIdenticon(session.identiconHex, palette)
                            Text(
                                if (session.verifiedContact) "${session.safetyCode} ✓" else session.safetyCode,
                                color = palette.text,
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.Bold,
                                fontSize = 12.sp
                            )
                        }
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                            modifier = Modifier.horizontalScroll(rememberScrollState())
                        ) {
                            CHAT_TTL_OPTIONS.forEach { (sec, label) ->
                                val active = session.defaultTtlSec == sec
                                Surface(
                                    onClick = { onSetTtl(sec) },
                                    color = if (active) palette.amber.copy(alpha = 0.2f) else palette.elevated,
                                    shape = RoundedCornerShape(8.dp),
                                    border = BorderStroke(1.dp, if (active) palette.amber else palette.border)
                                ) {
                                    Text(
                                        label,
                                        color = if (active) palette.amber else palette.muted,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Messages List (Auto-scrolling!)
        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 12.dp),
            contentPadding = PaddingValues(vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (session.messages.isEmpty()) {
                item {
                    Column(
                        Modifier.fillMaxWidth().padding(28.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(Icons.Default.Lock, null, tint = palette.primary.copy(alpha = 0.7f))
                        Text(
                            if (session.status == "active") "Every message uses a one-time ratcheted key wiped immediately from RAM."
                            else "Invite sent. Ask your peer to tap Accept.",
                            color = palette.muted,
                            fontSize = 12.5.sp
                        )
                    }
                }
            }
            items(session.messages, key = { it.msgId }) { msg ->
                val remSec = msg.expiresAtMs?.let { ((it - nowMs + 999L) / 1000L).coerceAtLeast(0L) }
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = if (msg.fromMe) Arrangement.End else Arrangement.Start
                ) {
                    Surface(
                        color = if (msg.fromMe) palette.primary.copy(alpha = 0.14f) else palette.elevated,
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, if (msg.fromMe) palette.primary.copy(alpha = 0.45f) else palette.border),
                        modifier = Modifier.fillMaxWidth(0.84f)
                    ) {
                        Column(Modifier.padding(11.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            val vs = msg.vaultShareMeta
                            if (msg.kind == "vault-share" && vs != null) {
                                Text(
                                    "Encrypted Vault Share (${vs.itemCount} item${if (vs.itemCount == 1) "" else "s"})",
                                    color = palette.primaryBright,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 12.5.sp
                                )
                                vs.titles.forEach { t ->
                                    Text("• $t", color = palette.text, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                                if (!msg.fromMe) {
                                    Button(
                                        onClick = { onSaveShared(msg.msgId) },
                                        enabled = !vs.saved,
                                        modifier = Modifier.fillMaxWidth(),
                                        colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black),
                                        contentPadding = PaddingValues(vertical = 6.dp)
                                    ) {
                                        Text(
                                            if (vs.saved) "Saved to Vault" else "Save to My Vault",
                                            fontWeight = FontWeight.Bold,
                                            fontSize = 12.sp
                                        )
                                    }
                                }
                            } else if (msg.kind == "voice" && msg.voiceMeta != null) {
                                val vm = msg.voiceMeta
                                val isPlaying = playingMsgId == msg.msgId
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    IconButton(
                                        onClick = { togglePlayVoice(msg.msgId, vm.audioBytes) },
                                        modifier = Modifier.size(34.dp).clip(CircleShape).background(palette.primary.copy(alpha = 0.2f))
                                    ) {
                                        Icon(
                                            if (isPlaying) Icons.Default.Stop else Icons.Default.PlayArrow,
                                            contentDescription = "Play voice note",
                                            tint = palette.primaryBright,
                                            modifier = Modifier.size(18.dp)
                                        )
                                    }
                                    Column {
                                        Text("Encrypted Voice Note", color = palette.primaryBright, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp)
                                        Text("${vm.durationSec}s · RAM playback", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 10.5.sp)
                                    }
                                }
                            } else if (msg.kind == "photo" && msg.photoMeta != null) {
                                val pm = msg.photoMeta
                                if (pm.viewOnce) {
                                    when {
                                        msg.fromMe -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Icon(Icons.Default.VisibilityOff, null, tint = palette.amber, modifier = Modifier.size(15.dp))
                                            Text("View-Once Encrypted Photo sent", color = palette.amber, fontSize = 12.5.sp)
                                        }
                                        pm.consumed -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Icon(Icons.Default.VisibilityOff, null, tint = palette.muted, modifier = Modifier.size(15.dp))
                                            Text("Photo opened & destroyed", color = palette.muted, fontSize = 12.sp)
                                        }
                                        else -> Button(
                                            onClick = {
                                                val raw = onRevealViewOnce(msg.msgId)
                                                if (raw != null) revealedPhotoBytes = raw
                                                else onToast("Already opened & destroyed")
                                            },
                                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black),
                                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                                        ) {
                                            Icon(Icons.Default.Visibility, null, modifier = Modifier.size(15.dp))
                                            Spacer(Modifier.width(5.dp))
                                            Text("Open View-Once Photo", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                                        }
                                    }
                                } else if (pm.photoBytes != null) {
                                    val bmp = remember(msg.msgId) {
                                        BitmapFactory.decodeByteArray(pm.photoBytes, 0, pm.photoBytes.size)?.asImageBitmap()
                                    }
                                    if (bmp != null) {
                                        Image(
                                            bitmap = bmp,
                                            contentDescription = pm.caption,
                                            contentScale = ContentScale.Fit,
                                            modifier = Modifier.fillMaxWidth().heightIn(max = 220.dp).clip(RoundedCornerShape(10.dp))
                                        )
                                    }
                                }
                            } else {
                                Text(msg.text, color = palette.text, fontSize = 14.sp, lineHeight = 19.sp)
                            }
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.End,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                if (remSec != null) {
                                    Icon(Icons.Default.Timer, null, tint = palette.amber, modifier = Modifier.size(11.dp))
                                    Spacer(Modifier.width(2.dp))
                                    Text("${remSec}s", color = palette.amber, fontFamily = FontFamily.Monospace, fontSize = 10.sp)
                                    Spacer(Modifier.width(8.dp))
                                }
                                Text(
                                    formatLocalChatTime(msg.sentAt),
                                    color = palette.muted,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 10.sp
                                )
                                if (msg.fromMe) {
                                    Spacer(Modifier.width(4.dp))
                                    Icon(
                                        if (msg.deliveryStatus == "sent") Icons.Default.Check else Icons.Default.DoneAll,
                                        contentDescription = msg.deliveryStatus,
                                        tint = if (msg.deliveryStatus == "read") palette.primary else palette.muted,
                                        modifier = Modifier.size(13.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Inline Vault QuickShare Picker
        if (showVaultPicker && session.status == "active") {
            Surface(color = palette.panel, border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.4f))) {
                Column(Modifier.fillMaxWidth().padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text("Share from Vault (${selectedIds.size})", color = palette.primaryBright, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                        IconButton(onClick = { showVaultPicker = false }, modifier = Modifier.size(28.dp)) {
                            Icon(Icons.Default.Close, null, tint = palette.muted, modifier = Modifier.size(16.dp))
                        }
                    }
                    LazyColumn(modifier = Modifier.heightIn(max = 150.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        items(shareable, key = { it.id }) { item ->
                            val picked = selectedIds.contains(item.id)
                            Surface(
                                onClick = {
                                    selectedIds = if (picked) selectedIds - item.id else selectedIds + item.id
                                },
                                color = if (picked) palette.primary.copy(alpha = 0.16f) else palette.elevated,
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, if (picked) palette.primary else palette.border)
                            ) {
                                Row(
                                    Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 7.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(item.title, color = palette.text, fontSize = 12.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                                    Spacer(Modifier.width(8.dp))
                                    Text(item.kind.uppercase(), color = palette.muted, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                                }
                            }
                        }
                    }
                    Button(
                        onClick = {
                            val chosen = shareable.filter { selectedIds.contains(it.id) }
                            if (chosen.isNotEmpty() && !sending) {
                                scope.launch {
                                    sending = true
                                    try {
                                        onSendItems(chosen)
                                        selectedIds = emptySet()
                                        showVaultPicker = false
                                    } catch (e: Exception) {
                                        onToast(e.message ?: "Share failed")
                                    } finally {
                                        sending = false
                                    }
                                }
                            }
                        },
                        enabled = selectedIds.isNotEmpty() && !sending,
                        modifier = Modifier.fillMaxWidth(),
                        colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black)
                    ) {
                        Text(if (sending) "Encrypting & Sending..." else "Send Encrypted (${selectedIds.size})", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        // Bottom Composer with Photo, View-Once Toggle, Voice Note, QuickShare & IME Send
        Surface(color = palette.panel, border = BorderStroke(1.dp, palette.border)) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                IconButton(
                    onClick = { showVaultPicker = !showVaultPicker },
                    enabled = session.status == "active" && !sending,
                    modifier = Modifier.size(36.dp)
                ) {
                    Icon(
                        Icons.Default.AttachFile,
                        contentDescription = "Share Vault item",
                        tint = if (showVaultPicker) palette.primary else palette.muted,
                        modifier = Modifier.size(19.dp)
                    )
                }
                IconButton(
                    onClick = { photoPickerLauncher.launch("image/*") },
                    enabled = session.status == "active" && !sending,
                    modifier = Modifier.size(36.dp)
                ) {
                    Icon(
                        Icons.Default.Image,
                        contentDescription = "Send encrypted photo",
                        tint = if (viewOncePhoto) palette.amber else palette.muted,
                        modifier = Modifier.size(19.dp)
                    )
                }
                Surface(
                    onClick = { viewOncePhoto = !viewOncePhoto },
                    color = if (viewOncePhoto) palette.amber.copy(alpha = 0.18f) else palette.elevated,
                    shape = RoundedCornerShape(7.dp),
                    border = BorderStroke(1.dp, if (viewOncePhoto) palette.amber else palette.border)
                ) {
                    Text(
                        "1x",
                        color = if (viewOncePhoto) palette.amber else palette.muted,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Bold,
                        fontSize = 10.5.sp,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 4.dp)
                    )
                }
                IconButton(
                    onClick = { toggleVoiceRecording() },
                    enabled = session.status == "active" && !sending,
                    modifier = Modifier.size(36.dp)
                ) {
                    Icon(
                        if (recordingVoice) Icons.Default.Stop else Icons.Default.Mic,
                        contentDescription = "Voice note",
                        tint = if (recordingVoice) palette.danger else palette.muted,
                        modifier = Modifier.size(19.dp)
                    )
                }
                OutlinedTextField(
                    value = draft,
                    onValueChange = {
                        draft = it
                        if (it.isNotBlank() && session.status == "active") onTyping()
                    },
                    placeholder = {
                        Text(
                            when {
                                recordingVoice -> "Recording voice..."
                                session.status == "active" -> "Encrypted msg..."
                                else -> "Waiting..."
                            },
                            fontSize = 13.sp
                        )
                    },
                    enabled = session.status == "active" && !sending && !recordingVoice,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                    keyboardActions = KeyboardActions(onSend = { submitDraft() }),
                    modifier = Modifier.weight(1f)
                )
                IconButton(
                    onClick = { submitDraft() },
                    enabled = session.status == "active" && draft.isNotBlank() && !sending,
                    modifier = Modifier.size(36.dp)
                ) {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send", tint = palette.primary)
                }
            }
        }

        // Ephemeral View-Once Photo Dialog (destroyed from RAM on dismiss)
        val viewBytes = revealedPhotoBytes
        if (viewBytes != null) {
            val bmp = remember(viewBytes) { BitmapFactory.decodeByteArray(viewBytes, 0, viewBytes.size)?.asImageBitmap() }
            Dialog(
                onDismissRequest = {
                    viewBytes.fill(0)
                    revealedPhotoBytes = null
                },
                properties = DialogProperties(usePlatformDefaultWidth = false)
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color.Black.copy(alpha = 0.94f))
                        .clickable {
                            viewBytes.fill(0)
                            revealedPhotoBytes = null
                        }
                        .padding(16.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Text(
                            "VIEW-ONCE PHOTO · DESTROYED FROM SESSION RAM",
                            color = palette.amber,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold
                        )
                        if (bmp != null) {
                            Image(
                                bitmap = bmp,
                                contentDescription = "View-Once Photo",
                                contentScale = ContentScale.Fit,
                                modifier = Modifier.fillMaxWidth().heightIn(max = 520.dp).clip(RoundedCornerShape(12.dp))
                            )
                        }
                        Button(
                            onClick = {
                                viewBytes.fill(0)
                                revealedPhotoBytes = null
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black)
                        ) {
                            Text("Close & Wipe", fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }
    }
}
