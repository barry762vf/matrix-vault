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

/**
 * Platform-specific Visual "What's New" Patch Notes for MV Mobile (Android ONLY).
 * Completely separate from Windows Desktop patch notes — every card shows an in-app
 * Android UI mockup, exact navigation path, and step-by-step instructions.
 */
@Composable
fun PatchNotesModalMobile(
    palette: MvPalette,
    autoOpened: Boolean = false,
    onDismiss: () -> Unit
) {
    var tab by remember { mutableStateOf("latest") }

    val androidV150Guides = remember {
        listOf(
            MobileFeatureGuide(
                title = "1-Tap Trusted Re-Sync",
                tag = "SYNC",
                where = "Bottom Bar > Sync > Trusted Devices",
                steps = listOf(
                    "Scan your PC QR code once to establish an encrypted 256-bit device trust key.",
                    "Next time, open Sync and tap your saved PC button under Trusted Devices.",
                    "Syncs over Wi-Fi or Encrypted Relay automatically with zero camera scan."
                ),
                mockup = { p ->
                    Surface(
                        color = p.bg.copy(alpha = 0.85f),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, p.primary.copy(alpha = 0.4f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Icon(Icons.Default.VerifiedUser, contentDescription = null, tint = p.primary, modifier = Modifier.size(14.dp))
                                Text("Trusted Devices", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                                Text("1-tap", color = p.muted, fontSize = 10.5.sp)
                            }
                            Surface(
                                color = p.primary.copy(alpha = 0.16f),
                                shape = RoundedCornerShape(9.dp),
                                border = BorderStroke(1.dp, p.primary.copy(alpha = 0.5f)),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Icon(Icons.Default.Laptop, contentDescription = null, tint = p.primaryBright, modifier = Modifier.size(15.dp))
                                    Text("Sync OMEN-PC", color = p.primaryBright, fontWeight = FontWeight.SemiBold, fontSize = 12.sp)
                                }
                            }
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "Android System Autofill",
                tag = "ANDROID ONLY",
                where = "Top Bar > Settings > Enable System Autofill",
                steps = listOf(
                    "Open Settings and tap Enable System Autofill to select MV Vault in Android settings.",
                    "When MV Vault is unlocked, tap any login box in Chrome or another app.",
                    "Pick your saved MV Vault login right above your keyboard. Wipes from RAM on lock."
                ),
                mockup = { p ->
                    Surface(
                        color = p.bg.copy(alpha = 0.85f),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, p.border),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Surface(
                                color = p.elevated,
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    "Username or email...",
                                    color = p.muted,
                                    fontSize = 11.sp,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp)
                                )
                            }
                            Surface(
                                color = p.primary.copy(alpha = 0.18f),
                                shape = RoundedCornerShape(8.dp),
                                border = BorderStroke(1.dp, p.primary.copy(alpha = 0.5f)),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Icon(Icons.Default.Key, contentDescription = null, tint = p.primary, modifier = Modifier.size(14.dp))
                                    Text("MV Vault: GitHub (personal)", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 11.5.sp)
                                }
                            }
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "Encrypted Trash & 1-Tap Restore",
                tag = "SAFETY",
                where = "Vault Tab > Top Bar > Trash",
                steps = listOf(
                    "Deleting any password, file, contact, or note moves it safely to Encrypted Trash.",
                    "Tap the Trash icon in the top bar whenever you want to review deleted items.",
                    "Tap Restore to bring an item back immediately, or Empty Trash to shred forever."
                ),
                mockup = { p ->
                    Surface(
                        color = p.bg.copy(alpha = 0.85f),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, p.border),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(10.dp).fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Icon(Icons.Default.DeleteOutline, contentDescription = null, tint = p.amber, modifier = Modifier.size(16.dp))
                                Column {
                                    Text("Recovery Codes", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                    Text("In Trash · Encrypted", color = p.muted, fontSize = 10.sp)
                                }
                            }
                            Surface(
                                color = p.primary.copy(alpha = 0.18f),
                                shape = RoundedCornerShape(7.dp)
                            ) {
                                Text(
                                    "Restore",
                                    color = p.primaryBright,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 11.sp,
                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp)
                                )
                            }
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "120fps Async Photo Thumbnails",
                tag = "SPEED",
                where = "Vault Tab > Photos & Files Grid",
                steps = listOf(
                    "Encrypted photo thumbnails now decrypt off the UI thread with an in-memory LRU cache.",
                    "Scroll smoothly at 120fps even with dozens of encrypted photos in your vault.",
                    "The thumbnail RAM cache is wiped immediately whenever your vault locks."
                ),
                mockup = { p ->
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        listOf("IMG_4021.JPG", "DOC_SCAN.PNG").forEach { name ->
                            Surface(
                                color = p.bg.copy(alpha = 0.85f),
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, p.border),
                                modifier = Modifier.weight(1f)
                            ) {
                                Column {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(44.dp)
                                            .background(p.primary.copy(alpha = 0.14f)),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Icon(Icons.Default.Image, contentDescription = null, tint = p.primary, modifier = Modifier.size(20.dp))
                                    }
                                    Text(
                                        name,
                                        color = Color.White,
                                        fontSize = 10.5.sp,
                                        fontFamily = FontFamily.Monospace,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "100 MB Smart Media Sync",
                tag = "FAST SYNC",
                where = "Bottom Bar > Sync (Automatic)",
                steps = listOf(
                    "Single-file sync size increased 4x from 25 MB up to 100 MB.",
                    "Pre-compressed photos, videos, and PDFs automatically skip wasted GZIP compression.",
                    "Smart Delta APK updates still download only the small patch instead of the full APK."
                ),
                mockup = { p ->
                    Surface(
                        color = p.bg.copy(alpha = 0.85f),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, p.border),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(10.dp).fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Icon(Icons.Default.Bolt, contentDescription = null, tint = p.primary, modifier = Modifier.size(16.dp))
                                Column {
                                    Text("Up to 100 MB per file", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                    Text("Smart media bypass · AES-256-GCM", color = p.muted, fontSize = 10.sp)
                                }
                            }
                            Text("4x", color = p.primaryBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 13.sp)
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
                    if (autoOpened) "Updated successfully — see how to reach and use the new mobile features."
                    else "Android-specific release guide with visual previews.",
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
                    androidV150Guides.forEach { guide ->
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
                                    Text(guide.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.5.sp)
                                    Text(guide.tag, color = palette.muted, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                                }

                                // In-app miniature Android UI preview
                                guide.mockup(palette)

                                // Where to find it badge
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

                                // Step-by-step instructions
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
                            Text("Android Mobile v1.4.1", color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            Text("• Anti-Slop mobile redesign: removed bloated hero banners and technical jargon.", color = palette.muted, fontSize = 12.sp)
                            Text("• Smart Delta APK updater (~2.3 MB patches vs full 23 MB APK).", color = palette.muted, fontSize = 12.sp)
                            Spacer(Modifier.height(4.dp))
                            Text("Android Mobile v1.4.0", color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            Text("• Phone <-> Phone on-screen QR hosting, 3-way Sync direction, and live animated transfer beams.", color = palette.muted, fontSize = 12.sp)
                            Text("• Full Passwords Show/Edit/Delete, People Edit/Delete, and Folder CRUD.", color = palette.muted, fontSize = 12.sp)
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
