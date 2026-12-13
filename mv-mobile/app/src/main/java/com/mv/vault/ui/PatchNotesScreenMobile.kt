package com.mv.vault.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogProperties
import com.mv.vault.sync.GitHubUpdater

private data class MobileFeatureGuide(
    val title: String,
    val tag: String,
    val where: String,
    val steps: List<String>,
    val mockup: @Composable (MvPalette) -> Unit
)

@Composable
private fun MiniPhoneFrame(
    palette: MvPalette,
    header: String,
    badge: String,
    content: @Composable ColumnScope.() -> Unit
) {
    Surface(
        color = palette.bg,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.28f)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.elevated)
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(header, color = palette.muted, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                Surface(
                    color = palette.primary.copy(alpha = 0.16f),
                    shape = RoundedCornerShape(6.dp)
                ) {
                    Text(
                        badge,
                        color = palette.primaryBright,
                        fontSize = 9.5.sp,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                    )
                }
            }
            Column(
                modifier = Modifier.padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                content = content
            )
        }
    }
}

@Composable
fun PatchNotesModalMobile(
    palette: MvPalette,
    autoOpened: Boolean = false,
    onDismiss: () -> Unit
) {
    var tab by remember { mutableStateOf("latest") }

    val androidV200Guides = remember {
        listOf(
            MobileFeatureGuide(
                title = "Secret Chat 2.0 + Passive BLE Discovery",
                tag = "CHAT 2.0",
                where = "Bottom Bar > Chat Tab",
                steps = listOf(
                    "Android now advertises and scans silently over low-power BLE for instant nearby MV phone discovery alongside Bluetooth RFCOMM.",
                    "Record & play encrypted Voice Notes, send View-Once 1x Photos (wiped from RAM on close), see Typing status & ✓✓ Read Receipts.",
                    "Tap the 6-digit Safety Code pill to mark trusted peers as Verified Contacts."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "Secret Chat · BLE + RFCOMM", "VERIFIED ✓") {
                        Surface(color = p.primary.copy(alpha = 0.14f), shape = RoundedCornerShape(9.dp), modifier = Modifier.fillMaxWidth()) {
                            Row(
                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 7.dp).fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Voice · 1x Photo · Read ✓✓", color = p.primaryBright, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                Text("BLE ON", color = p.accent, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                            }
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "RAM Video/Audio Player + Chunked MVB1 Storage",
                tag = "ZERO OOM",
                where = "Vault Tab > Tap Any Video, Audio or PDF",
                steps = listOf(
                    "Large files (> 1 MB) now encrypt in 1 MB streaming MVB1 chunks on background IO threads — zero crashes or freezes.",
                    "Watch encrypted MP4/MKV videos & listen to audio inside MV via RAM MediaDataSource (zero plaintext temp files on disk).",
                    "PDF Viewer now supports smooth pinch-to-zoom and background page rendering."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "Encrypted Media Player", "RAM STREAM") {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("MVB1 1 MB Chunks", color = p.primary, fontFamily = FontFamily.Monospace, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            Text("Zero Temp Files", color = p.accent, fontFamily = FontFamily.Monospace, fontSize = 10.5.sp)
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "Share-to-Vault, Private Camera & Quick Settings Tile",
                tag = "ANDROID PRO",
                where = "System Share Sheet  |  + Create > Private Camera  |  Quick Settings",
                steps = listOf(
                    "Share photos, PDFs, or files from Gallery/WhatsApp directly into 'Encrypt in MV Vault' and select multiple files at once.",
                    "Capture documents & photos with Private Camera — encrypts directly into MV and shreds temp cache (never touches DCIM gallery).",
                    "Add the MV Vault Quick Settings Tile to your Android shade for 1-tap launch, plus export/restore encrypted .mvbackup archives & Emergency Recovery Keys in Settings."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "Share Sheet + Camera + Backup", "ZERO DCIM") {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Share -> MV", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                            Text("Private Cam", color = p.primaryBright, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                            Text(".mvbackup", color = p.amber, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "Money 2.0 + CSV Password Importer & New Cards",
                tag = "UPGRADED",
                where = "Money Tab  |  Passwords > CSV  |  + Create",
                steps = listOf(
                    "Toggle Combined IQD + USD Net Worth with an editable offline rate (default 1 USD = 1,500 IQD), view the 6-Month Cashflow chart, and attach encrypted Receipt Photos.",
                    "Tap CSV inside Passwords to import Chrome, Bitwarden, 1Password, or Apple exports in one tap.",
                    "Create Wi-Fi QR cards and 12/24-word Crypto Seed backups right from + Create."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "Money 2.0 + CSV Import", "IQD + USD") {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("1$ = 1,500 IQD", color = p.primaryBright, fontFamily = FontFamily.Monospace, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            Text("6M Chart + Receipts", color = p.muted, fontSize = 10.5.sp)
                        }
                    }
                }
            )
        )
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
        modifier = Modifier.fillMaxWidth(0.94f).heightIn(max = 680.dp),
        containerColor = palette.panel,
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Default.AutoAwesome, contentDescription = null, tint = palette.primary, modifier = Modifier.size(20.dp))
                        Text("What's New on Android", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                    }
                    Surface(
                        color = palette.primary.copy(alpha = 0.16f),
                        shape = RoundedCornerShape(8.dp)
                    ) {
                        Text(
                            "v${GitHubUpdater.CURRENT_VERSION}",
                            color = palette.primaryBright,
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                        )
                    }
                }
                Text(
                    if (autoOpened) "Updated successfully — visual guide to what is new on Android."
                    else "Android-only release walkthrough with visual previews.",
                    color = palette.muted,
                    fontSize = 12.sp
                )
            }
        },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = tab == "latest",
                        onClick = { tab = "latest" },
                        label = { Text("v${GitHubUpdater.CURRENT_VERSION}", fontSize = 12.sp) }
                    )
                    FilterChip(
                        selected = tab == "history",
                        onClick = { tab = "history" },
                        label = { Text("Earlier", fontSize = 12.sp) }
                    )
                }

                if (tab == "latest") {
                    androidV200Guides.forEach { guide ->
                        Surface(
                            color = palette.elevated.copy(alpha = 0.72f),
                            shape = RoundedCornerShape(14.dp),
                            border = BorderStroke(1.dp, palette.border),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(13.dp),
                                verticalArrangement = Arrangement.spacedBy(9.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(guide.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp, modifier = Modifier.weight(1f))
                                    Spacer(Modifier.width(6.dp))
                                    Text(guide.tag, color = palette.muted, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                                }

                                guide.mockup(palette)

                                Surface(
                                    color = palette.primary.copy(alpha = 0.1f),
                                    shape = RoundedCornerShape(8.dp),
                                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.28f)),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 9.dp, vertical = 6.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Icon(Icons.Default.Explore, contentDescription = null, tint = palette.primary, modifier = Modifier.size(13.dp))
                                        Text(
                                            "WHERE: ${guide.where}",
                                            color = palette.primaryBright,
                                            fontSize = 11.sp,
                                            fontFamily = FontFamily.Monospace
                                        )
                                    }
                                }

                                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    guide.steps.forEachIndexed { i, step ->
                                        Text(
                                            "${i + 1}. $step",
                                            color = palette.muted,
                                            fontSize = 12.sp,
                                            lineHeight = 16.sp
                                        )
                                    }
                                }
                            }
                        }
                    }
                } else {
                    Surface(
                        color = palette.elevated.copy(alpha = 0.72f),
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("Android Mobile v1.8.0", color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            Text("• Bluetooth-First Secret Chat (zero Wi-Fi) and redesigned Money, Debt & Balance with By Person view, progress bars, and payment history.", color = palette.muted, fontSize = 12.sp)
                            Spacer(Modifier.height(4.dp))
                            Text("Android Mobile v1.7.1", color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            Text("• Hardened Secret Chat ratchet safety, auto-scroll, IME Send, local timestamps, QR connect, and unread badges.", color = palette.muted, fontSize = 12.sp)
                            Spacer(Modifier.height(4.dp))
                            Text("Android Mobile v1.7.0", color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            Text("• Launched Offline MV Secret Chat, 5-tab layout polish, and IQD default Money & Debt.", color = palette.muted, fontSize = 12.sp)
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = onDismiss,
                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                shape = RoundedCornerShape(10.dp)
            ) {
                Text("Got It", fontWeight = FontWeight.Bold)
            }
        }
    )
}
