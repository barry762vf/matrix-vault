package com.mv.vault.ui

import android.annotation.SuppressLint
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.*
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mv.vault.data.MvManifest
import com.mv.vault.sync.DiscoveredPc
import com.mv.vault.sync.MobileDropSession
import com.mv.vault.sync.MvDropEngine
import com.mv.vault.sync.PendingMobileDrop
import com.mv.vault.sync.TransferProgressState
import com.mv.vault.sync.TrustedPeer
import kotlinx.coroutines.launch

/**
 * Animated Quantum Transfer Beam Visualizer:
 * Displays glowing outgoing (Give ->) and incoming (<- Get) encrypted packets during sync!
 */
@Composable
fun SyncBeamCardMobile(
    state: TransferProgressState,
    palette: MvPalette
) {
    val active = state.phase in setOf("connecting", "handshaking", "sending", "receiving")
    if (state.phase == "idle") return

    val infinite = rememberInfiniteTransition(label = "beam")
    val outProgress by infinite.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(1100, easing = LinearEasing), RepeatMode.Restart),
        label = "out"
    )
    val inProgress by infinite.animateFloat(
        initialValue = 1f,
        targetValue = 0f,
        animationSpec = infiniteRepeatable(tween(1150, easing = LinearEasing), RepeatMode.Restart),
        label = "in"
    )

    val borderCol = when (state.phase) {
        "done" -> palette.primary
        "error" -> palette.danger
        else -> palette.primary.copy(alpha = 0.6f)
    }

    Surface(
        color = palette.panel.copy(alpha = 0.96f),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.5.dp, borderCol),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Default.Smartphone, contentDescription = null, tint = palette.primary, modifier = Modifier.size(22.dp))
                    Text("↑ ${state.sentCount}", color = palette.primaryBright, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace)
                }

                Box(
                    modifier = Modifier.weight(1f).padding(horizontal = 12.dp).height(30.dp),
                    contentAlignment = Alignment.Center
                ) {
                    if (state.phase == "done") {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(Icons.Default.CheckCircle, contentDescription = null, tint = palette.primary, modifier = Modifier.size(18.dp))
                            Text("Encrypted Sync Done", color = palette.primaryBright, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                        }
                    } else if (state.phase == "error") {
                        Text("Sync Interrupted", color = palette.danger, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                    } else if (active) {
                        Canvas(modifier = Modifier.fillMaxSize()) {
                            val cy = size.height / 2f
                            drawLine(
                                color = palette.primary.copy(alpha = 0.28f),
                                start = Offset(0f, cy),
                                end = Offset(size.width, cy),
                                strokeWidth = 4f
                            )
                            if (state.phase == "sending" || state.phase == "handshaking" || state.phase == "connecting") {
                                drawCircle(
                                    color = palette.primary,
                                    radius = 10f,
                                    center = Offset(size.width * outProgress, cy - 5f)
                                )
                                drawCircle(
                                    color = palette.amber,
                                    radius = 6f,
                                    center = Offset(size.width * ((outProgress + 0.45f) % 1f), cy - 5f)
                                )
                            }
                            if (state.phase == "receiving" || state.phase == "handshaking") {
                                drawCircle(
                                    color = palette.sky,
                                    radius = 10f,
                                    center = Offset(size.width * inProgress, cy + 5f)
                                )
                                drawCircle(
                                    color = palette.primaryBright,
                                    radius = 6f,
                                    center = Offset(size.width * ((inProgress + 0.5f) % 1f), cy + 5f)
                                )
                            }
                        }
                    }
                }

                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Default.Devices, contentDescription = null, tint = palette.sky, modifier = Modifier.size(22.dp))
                    Text("↓ ${state.receivedCount}", color = palette.sky, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace)
                }
            }

            if (state.detail.isNotBlank()) {
                Text(
                    state.detail,
                    color = if (state.phase == "error") palette.danger else palette.muted,
                    fontSize = 12.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@SuppressLint("MissingPermission")
@Composable
fun MvDropWorkspaceMobile(
    manifest: MvManifest,
    palette: MvPalette,
    dropEngine: MvDropEngine,
    session: MobileDropSession?,
    pairedBanner: Pair<String, String>?,
    pendingDrop: PendingMobileDrop?,
    lastSyncBanner: String?,
    transferProgress: TransferProgressState,
    syncingNow: Boolean,
    syncDirection: String,
    askBeforeReceiving: Boolean,
    hasBluetoothPermission: Boolean,
    trustedPeers: List<TrustedPeer>,
    onSyncTrustedPeer: (TrustedPeer) -> Unit,
    onForgetTrustedPeer: (TrustedPeer) -> Unit,
    onChangeSyncDirection: (String) -> Unit,
    onToggleAskBeforeReceiving: (Boolean) -> Unit,
    onRequestBluetoothPermission: () -> Unit,
    onScanQr: () -> Unit,
    onSyncWithToken: (String, String?) -> Unit,
    onStartPhoneHost: () -> Unit,
    onStopPhoneHost: () -> Unit,
    onDiscoveredPcSync: (DiscoveredPc, String) -> Unit,
    onManualAutoSync: (String, Int, String) -> Unit,
    onUsbAutoSync: (String) -> Unit,
    onBluetoothAutoSync: (android.bluetooth.BluetoothDevice, String) -> Unit,
    onExportMvDrop: (String) -> Unit,
    onPickMvDropImport: () -> Unit,
    onAcceptDrop: (PendingMobileDrop) -> Unit,
    onDeclineDrop: () -> Unit,
    onCopyText: (String, String) -> Unit,
    onToast: (String) -> Unit
) {
    var mode by remember { mutableStateOf("connect") } // "connect" | "host"
    var showTokenPaste by remember { mutableStateOf(false) }
    var pastedToken by remember { mutableStateOf("") }
    var overrideCode by remember { mutableStateOf("") }
    var showAdvanced by remember { mutableStateOf(false) }
    var pcIp by remember { mutableStateOf("") }
    var pcPort by remember { mutableStateOf(MvDropEngine.DEFAULT_PORT.toString()) }
    var privateCode by remember { mutableStateOf("") }
    var btRefreshTick by remember { mutableIntStateOf(0) }
    var scanningLan by remember { mutableStateOf(false) }
    var discoveredPcs by remember { mutableStateOf<List<DiscoveredPc>>(emptyList()) }
    val bondedBt = remember(btRefreshTick, hasBluetoothPermission) { dropEngine.listPairedBluetoothDevices() }
    val scope = rememberCoroutineScope()

    val hostQrBitmap = remember(session?.qrPayload) {
        session?.qrPayload?.takeIf { it.isNotBlank() }?.let { QrCodeGenerator.generateMatrixQr(it, 600) }
    }

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        // Mode Switcher: Scan / Connect vs Show My QR (Phone <-> Phone & Phone <-> PC!)
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(modifier = Modifier.padding(6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    val isConnect = mode == "connect"
                    Button(
                        onClick = { mode = "connect" },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (isConnect) palette.primary else Color.Transparent,
                            contentColor = if (isConnect) Color(0xFF04120A) else palette.muted
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                        contentPadding = PaddingValues(horizontal = 8.dp)
                    ) {
                        Icon(Icons.Default.QrCodeScanner, contentDescription = null, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Scan & Sync", fontWeight = FontWeight.Bold, fontSize = 13.5.sp, maxLines = 1)
                    }
                    Button(
                        onClick = { mode = "host" },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (!isConnect) palette.primary else Color.Transparent,
                            contentColor = if (!isConnect) Color(0xFF04120A) else palette.muted
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                        contentPadding = PaddingValues(horizontal = 8.dp)
                    ) {
                        Icon(Icons.Default.QrCode2, contentDescription = null, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Show My QR", fontWeight = FontWeight.Bold, fontSize = 13.5.sp, maxLines = 1)
                    }
                }
            }
        }

        // Trusted Devices — 1-Tap Re-Sync Without Re-Scanning QR!
        if (trustedPeers.isNotEmpty()) {
            item {
                Surface(
                    color = palette.panel.copy(alpha = 0.94f),
                    shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.4f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Icon(Icons.Default.VerifiedUser, contentDescription = null, tint = palette.primary, modifier = Modifier.size(16.dp))
                            Text("Trusted Devices", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                            Text("1-tap re-sync", color = palette.muted, fontSize = 11.5.sp)
                        }
                        trustedPeers.forEach { peer ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Button(
                                    onClick = { onSyncTrustedPeer(peer) },
                                    enabled = !syncingNow,
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = palette.primary.copy(alpha = 0.16f),
                                        contentColor = palette.primaryBright
                                    ),
                                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.55f)),
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)
                                ) {
                                    Icon(Icons.Default.Laptop, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.width(8.dp))
                                    Text("Sync ${peer.deviceName}", fontWeight = FontWeight.SemiBold, fontSize = 13.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                                IconButton(
                                    onClick = { onForgetTrustedPeer(peer) },
                                    modifier = Modifier.size(38.dp)
                                ) {
                                    Icon(Icons.Default.Close, contentDescription = "Forget", tint = palette.muted, modifier = Modifier.size(18.dp))
                                }
                            }
                        }
                    }
                }
            }
        }

        // Live Animated Give/Get Transfer Visualizer
        if (transferProgress.phase != "idle") {
            item {
                SyncBeamCardMobile(state = transferProgress, palette = palette)
            }
        }

        // Incoming Approval Card (when Ask Before Saving is ON!)
        if (pendingDrop != null) {
            item {
                Surface(
                    color = palette.panel,
                    shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.5.dp, palette.primary),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Incoming Items from ${pendingDrop.senderDeviceName}", color = palette.primaryBright, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        Text("${pendingDrop.items.size} item(s) · Safety ${pendingDrop.safetyCode}", color = Color.White, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(
                                onClick = { onAcceptDrop(pendingDrop) },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                                modifier = Modifier.weight(1f).heightIn(min = 46.dp)
                            ) { Text("Accept & Save", fontWeight = FontWeight.Bold, fontSize = 14.sp, maxLines = 1) }
                            OutlinedButton(
                                onClick = onDeclineDrop,
                                border = BorderStroke(1.dp, palette.danger),
                                modifier = Modifier.heightIn(min = 46.dp)
                            ) { Text("Decline", color = palette.danger, fontSize = 14.sp, maxLines = 1) }
                        }
                    }
                }
            }
        }

        // Simple 3-Way Direction Selector (Works for both Connect & Host!)
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("What should this phone do?", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        val dirs = listOf(
                            Triple("both", "Two-Way", "Give & Get"),
                            Triple("send-only", "Send Only", "Give only"),
                            Triple("receive-only", "Get Only", "Receive only")
                        )
                        dirs.forEach { (id, title, sub) ->
                            val selected = syncDirection == id
                            Surface(
                                color = if (selected) palette.primary.copy(alpha = 0.18f) else palette.bg.copy(alpha = 0.65f),
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, if (selected) palette.primary else palette.border),
                                modifier = Modifier.weight(1f).clickable { onChangeSyncDirection(id) }
                            ) {
                                Column(
                                    modifier = Modifier.padding(vertical = 10.dp, horizontal = 6.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally
                                ) {
                                    Text(title, color = if (selected) palette.primaryBright else Color.White, fontWeight = FontWeight.Bold, fontSize = 12.5.sp, maxLines = 1)
                                    Text(sub, color = palette.muted, fontSize = 10.5.sp, maxLines = 1)
                                }
                            }
                        }
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Ask me before saving incoming items", color = palette.muted, fontSize = 13.sp, modifier = Modifier.weight(1f))
                        Switch(checked = askBeforeReceiving, onCheckedChange = onToggleAskBeforeReceiving)
                    }
                }
            }
        }

        // MODE 1: SCAN QR OR PASTE SYNC CODE (Connect to PC or another Phone!)
        if (mode == "connect") {
            item {
                Surface(
                    color = palette.panel.copy(alpha = 0.95f),
                    shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("Sync with PC or Phone", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                        Button(
                            enabled = !syncingNow,
                            onClick = onScanQr,
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                            shape = RoundedCornerShape(11.dp),
                            modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)
                        ) {
                            Icon(Icons.Default.QrCodeScanner, contentDescription = null, modifier = Modifier.size(19.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(
                                if (syncingNow) "Syncing..." else "Scan QR Code",
                                fontWeight = FontWeight.Bold,
                                fontSize = 15.sp
                            )
                        }

                        OutlinedButton(
                            onClick = { showTokenPaste = !showTokenPaste },
                            border = BorderStroke(1.dp, palette.border),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp)
                        ) {
                            Icon(Icons.Default.Link, contentDescription = null, tint = palette.sky, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text(if (showTokenPaste) "Hide Sync Code Box" else "Paste Sync Code Instead", color = Color.White, fontSize = 13.5.sp)
                        }

                        AnimatedVisibility(visible = showTokenPaste) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedTextField(
                                    value = pastedToken,
                                    onValueChange = { pastedToken = it },
                                    label = { Text("Paste MV1:... Sync Code") },
                                    minLines = 2,
                                    maxLines = 4,
                                    modifier = Modifier.fillMaxWidth()
                                )
                                OutlinedTextField(
                                    value = overrideCode,
                                    onValueChange = { overrideCode = it.uppercase() },
                                    label = { Text("Private Code (only if required)") },
                                    singleLine = true,
                                    modifier = Modifier.fillMaxWidth()
                                )
                                Button(
                                    enabled = !syncingNow && pastedToken.isNotBlank(),
                                    onClick = {
                                        onSyncWithToken(pastedToken.trim(), overrideCode.trim().ifBlank { null })
                                        pastedToken = ""
                                    },
                                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp)
                                ) {
                                    Text("Connect & Sync", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                                }
                            }
                        }

                        if (lastSyncBanner != null && transferProgress.phase == "idle") {
                            Surface(
                                color = palette.bg.copy(alpha = 0.85f),
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.35f)),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    lastSyncBanner,
                                    color = palette.primaryBright,
                                    fontSize = 12.5.sp,
                                    lineHeight = 18.sp,
                                    modifier = Modifier.padding(12.dp)
                                )
                            }
                        }
                    }
                }
            }
        } else {
            // MODE 2: SHOW MY QR (PHONE <-> PHONE & PHONE <-> PC HOST!)
            item {
                Surface(
                    color = palette.panel.copy(alpha = 0.95f),
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(1.5.dp, palette.primary.copy(alpha = 0.5f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(18.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text("Share This Phone's QR", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                                Text("Scan from another Phone or PC", color = palette.muted, fontSize = 12.5.sp)
                            }
                            if (session != null) {
                                OutlinedButton(
                                    onClick = onStopPhoneHost,
                                    border = BorderStroke(1.dp, palette.danger),
                                    modifier = Modifier.heightIn(min = 40.dp)
                                ) { Text("Stop", color = palette.danger, fontSize = 13.sp) }
                            }
                        }

                        if (session == null) {
                            Text(
                                "Display a one-time QR code so another phone or PC can sync with this vault.",
                                color = palette.muted,
                                fontSize = 13.sp,
                                lineHeight = 19.sp
                            )
                            Button(
                                onClick = onStartPhoneHost,
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                                shape = RoundedCornerShape(11.dp),
                                modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)
                            ) {
                                Icon(Icons.Default.QrCode2, contentDescription = null, modifier = Modifier.size(19.dp))
                                Spacer(Modifier.width(8.dp))
                                Text("Show Sync QR", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                            }
                        } else {
                            if (hostQrBitmap != null) {
                                Surface(
                                    color = Color(0xFF07110D),
                                    shape = RoundedCornerShape(18.dp),
                                    border = BorderStroke(1.5.dp, palette.primary.copy(alpha = 0.65f))
                                ) {
                                    Image(
                                        bitmap = hostQrBitmap.asImageBitmap(),
                                        contentDescription = "Phone Sync QR",
                                        modifier = Modifier.padding(14.dp).size(220.dp).clip(RoundedCornerShape(12.dp))
                                    )
                                }
                            }

                            Surface(
                                color = palette.bg,
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.45f)),
                                modifier = Modifier.fillMaxWidth().clickable { onCopyText(session.pairingCode, "Private Code") }
                            ) {
                                Column(
                                    modifier = Modifier.padding(12.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally
                                ) {
                                    Text("ONE-TIME PRIVATE CODE (TAP TO COPY)", color = palette.muted, fontSize = 11.sp)
                                    Text(
                                        session.pairingCode,
                                        color = palette.primaryBright,
                                        fontFamily = FontFamily.Monospace,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 24.sp
                                    )
                                }
                            }

                            OutlinedButton(
                                onClick = { onCopyText(session.syncToken, "Sync Code") },
                                border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.55f)),
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp)
                            ) {
                                Icon(Icons.Default.ContentCopy, contentDescription = null, tint = palette.primary, modifier = Modifier.size(17.dp))
                                Spacer(Modifier.width(6.dp))
                                Text("Copy Sync Code (for PC / No Camera)", color = Color.White, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                            }

                            if (pairedBanner != null) {
                                Text(
                                    "Paired with ${pairedBanner.first} · Safety ${pairedBanner.second}",
                                    color = palette.primaryBright,
                                    fontSize = 12.5.sp,
                                    fontFamily = FontFamily.Monospace
                                )
                            }
                        }
                    }
                }
            }
        }

        // COLLAPSIBLE ADVANCED / OFFLINE TOOLS (Keeps main screen clean & simple!)
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.9f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth().clickable { showAdvanced = !showAdvanced }.padding(vertical = 4.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column {
                            Text("More Ways to Connect", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.5.sp)
                            Text("Offline Bluetooth, USB cable, manual IP, or .mvdrop file", color = palette.muted, fontSize = 11.5.sp)
                        }
                        Icon(
                            if (showAdvanced) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                            contentDescription = null,
                            tint = palette.muted
                        )
                    }

                    AnimatedVisibility(visible = showAdvanced) {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            HorizontalDivider(color = palette.border)

                            OutlinedTextField(
                                value = privateCode,
                                onValueChange = { privateCode = it.uppercase() },
                                label = { Text("Private Code (XXXX-XXXX)", fontSize = 13.sp) },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )

                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                                OutlinedButton(
                                    enabled = !syncingNow && privateCode.trim().length >= 4,
                                    onClick = { onUsbAutoSync(privateCode.trim()) },
                                    border = BorderStroke(1.dp, palette.amber.copy(alpha = 0.55f)),
                                    shape = RoundedCornerShape(10.dp),
                                    modifier = Modifier.weight(1f).heightIn(min = 44.dp)
                                ) {
                                    Icon(Icons.Default.Usb, contentDescription = null, tint = palette.amber, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.width(5.dp))
                                    Text("USB Sync", color = Color.White, fontSize = 13.sp, maxLines = 1)
                                }
                                OutlinedButton(
                                    enabled = !scanningLan && !syncingNow,
                                    onClick = {
                                        scope.launch {
                                            scanningLan = true
                                            try {
                                                val found = dropEngine.discoverNearbyPcsOnLan()
                                                discoveredPcs = found
                                                onToast(if (found.isEmpty()) "No nearby PCs found on Wi-Fi" else "Found ${found.size} PC(s)")
                                            } finally {
                                                scanningLan = false
                                            }
                                        }
                                    },
                                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.55f)),
                                    shape = RoundedCornerShape(10.dp),
                                    modifier = Modifier.weight(1f).heightIn(min = 44.dp)
                                ) {
                                    Icon(Icons.Default.WifiFind, contentDescription = null, tint = palette.primary, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.width(5.dp))
                                    Text(if (scanningLan) "Scanning..." else "Scan Wi-Fi", color = Color.White, fontSize = 13.sp, maxLines = 1)
                                }
                            }

                            discoveredPcs.forEach { pc ->
                                Button(
                                    enabled = !syncingNow && privateCode.trim().length >= 4,
                                    onClick = { onDiscoveredPcSync(pc, privateCode.trim()) },
                                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary.copy(alpha = 0.18f), contentColor = Color.White),
                                    modifier = Modifier.fillMaxWidth()
                                ) { Text("Sync: ${pc.deviceName}", maxLines = 1, overflow = TextOverflow.Ellipsis) }
                            }

                            // Offline Bluetooth
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Paired Bluetooth Devices", color = palette.sky, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                TextButton(onClick = { btRefreshTick++ }) { Text("Refresh", color = palette.muted, fontSize = 12.sp) }
                            }
                            if (!hasBluetoothPermission) {
                                OutlinedButton(onClick = onRequestBluetoothPermission, modifier = Modifier.fillMaxWidth()) {
                                    Text("Allow Bluetooth Access", color = palette.sky)
                                }
                            } else {
                                bondedBt.take(5).forEach { dev ->
                                    OutlinedButton(
                                        enabled = !syncingNow && privateCode.trim().length >= 4,
                                        onClick = { onBluetoothAutoSync(dev, privateCode.trim()) },
                                        border = BorderStroke(1.dp, palette.sky.copy(alpha = 0.45f)),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Icon(Icons.Default.Bluetooth, contentDescription = null, tint = palette.sky, modifier = Modifier.size(16.dp))
                                        Spacer(Modifier.width(6.dp))
                                        Text(dev.name ?: dev.address, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                }
                            }

                            // Offline .mvdrop file
                            HorizontalDivider(color = palette.border)
                            Text("Offline Encrypted .mvdrop File", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                                OutlinedButton(
                                    onClick = {
                                        if (privateCode.trim().length < 4) onToast("Enter a Private Code above first")
                                        else onExportMvDrop(privateCode.trim())
                                    },
                                    modifier = Modifier.weight(1f)
                                ) { Text("Export File", color = palette.primaryBright, fontSize = 13.sp) }
                                OutlinedButton(
                                    onClick = onPickMvDropImport,
                                    modifier = Modifier.weight(1f)
                                ) { Text("Import File", color = Color.White, fontSize = 13.sp) }
                            }

                            // Manual IP
                            HorizontalDivider(color = palette.border)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedTextField(value = pcIp, onValueChange = { pcIp = it }, label = { Text("IP Address") }, singleLine = true, modifier = Modifier.weight(2f))
                                OutlinedTextField(value = pcPort, onValueChange = { pcPort = it }, label = { Text("Port") }, singleLine = true, modifier = Modifier.weight(1f))
                            }
                            OutlinedButton(
                                enabled = !syncingNow && pcIp.isNotBlank() && privateCode.trim().length >= 4,
                                onClick = { onManualAutoSync(pcIp.trim(), pcPort.trim().toIntOrNull() ?: MvDropEngine.DEFAULT_PORT, privateCode.trim()) },
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Connect Manually", color = palette.primaryBright, fontSize = 13.sp) }
                        }
                    }
                }
            }
        }
    }
}
