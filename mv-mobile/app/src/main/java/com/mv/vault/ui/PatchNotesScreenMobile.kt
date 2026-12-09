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

/** Framed mobile semi-photo UI preview card for crisp Android visual walkthroughs */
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

/**
 * Platform-specific Visual "What's New" Patch Notes for MV Mobile (Android ONLY).
 * Completely separate from Windows Desktop patch notes.
 */
@Composable
fun PatchNotesModalMobile(
    palette: MvPalette,
    autoOpened: Boolean = false,
    onDismiss: () -> Unit
) {
    var tab by remember { mutableStateOf("latest") }

    val androidV170Guides = remember {
        listOf(
            MobileFeatureGuide(
                title = "Offline MV Secret Chat + QuickShare",
                tag = "NEW FLAGSHIP",
                where = "Bottom Bar > Chat Tab",
                steps = listOf(
                    "Open the new Chat tab to set your Operator Profile (@handle & color) and discover nearby phones or PCs on the same Wi-Fi/hotspot.",
                    "Tap any nearby person to start a Telegram-grade ECDH P-256 + Forward-Secret Ratchet chat with a 6-digit Safety Code and Self-Destruct timer.",
                    "Tap the paperclip icon inside chat to QuickShare encrypted files, photos, passwords, or money records with 1-tap Save to Vault."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "MV Secret Chat", "SAFETY 482-910") {
                        Surface(color = p.primary.copy(alpha = 0.12f), shape = RoundedCornerShape(9.dp), modifier = Modifier.fillMaxWidth()) {
                            Row(
                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 7.dp).fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("@omar · PC Nearby", color = Color.White, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                                Text("ECDH Ratchet", color = p.primaryBright, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                            }
                        }
                        Surface(color = p.elevated, shape = RoundedCornerShape(9.dp), modifier = Modifier.fillMaxWidth()) {
                            Row(
                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 7.dp).fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Encrypted Vault Share (2)", color = Color.White, fontSize = 11.sp)
                                Text("Save to Vault", color = p.primaryBright, fontSize = 10.5.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "Cleaner Phone Sizing & 5-Tab Navigation",
                tag = "REDESIGNED",
                where = "Bottom Bar + Vault Quick-Jump Pills",
                steps = listOf(
                    "Rebalanced the top bar and 5-tab bottom bar (Vault, Passwords, Money, Chat, Sync) so labels never wrap or clip on smaller screens.",
                    "People, Notes, Starred, Intel Map, and Secret Chat sit in a spacious full-width quick-jump strip right inside Vault.",
                    "Added crisp horizontal Matrix scan-sweep transitions when moving between sections."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "Phone Bottom Bar", "5 CLEAN TABS") {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            listOf("Vault", "Passwords", "Money", "Chat", "Sync").forEachIndexed { idx, label ->
                                Text(
                                    label,
                                    color = if (idx == 3) p.primaryBright else p.muted,
                                    fontSize = 10.5.sp,
                                    fontWeight = if (idx == 3) FontWeight.Bold else FontWeight.Medium
                                )
                            }
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "IQD Default Money & Debt + Quick Chips",
                tag = "MONEY & DEBT",
                where = "Bottom Bar > Money Tab",
                steps = listOf(
                    "Iraqi Dinar (IQD) is now the default currency when adding a new debt or cash record.",
                    "Tap +5k, +10k, +25k, or +50k chips to enter amounts in one tap without typing zeros.",
                    "Use Pay Half for instant 50% partial repayments or Mark Settled to close a record."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "Money & Debt", "IQD DEFAULT") {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("+5,000", "+10,000", "+25,000").forEach { chip ->
                                Surface(
                                    color = p.primary.copy(alpha = 0.14f),
                                    shape = RoundedCornerShape(7.dp),
                                    border = BorderStroke(1.dp, p.primary.copy(alpha = 0.35f))
                                ) {
                                    Text(chip, color = p.primaryBright, fontSize = 10.sp, fontFamily = FontFamily.Monospace, modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp))
                                }
                            }
                        }
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Ali · 50,000 IQD", color = Color.White, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                            Text("Pay Half", color = p.amber, fontSize = 10.5.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "Zero-Battery Idle Nearby Radar",
                tag = "LIGHTWEIGHT",
                where = "Automatic · Chat Tab",
                steps = listOf(
                    "Secret Chat's local Wi-Fi radar only runs while the Chat tab is open.",
                    "Leaving the tab or locking the vault immediately closes sockets, cancels coroutines, and zeroes all chat keys in RAM.",
                    "Zero background wake locks and zero idle battery drain."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "Power & Security", "0% IDLE DRAIN") {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Default.BatteryChargingFull, contentDescription = null, tint = p.primary, modifier = Modifier.size(18.dp))
                            Column {
                                Text("Active Only While Chat Is Open", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 11.5.sp)
                                Text("Instant RAM key zeroing on leave or vault lock", color = p.muted, fontSize = 10.sp)
                            }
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
                    androidV170Guides.forEach { guide ->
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
                            Text("Android Mobile v1.6.0", color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            Text("• Encrypted Money & Debt Ledger, 3-Field Passwords with quick app chips, Auto-Check Updates with Android notifications, and 5 curated OLED themes.", color = palette.muted, fontSize = 12.sp)
                            Spacer(Modifier.height(4.dp))
                            Text("Android Mobile v1.5.0", color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            Text("• 1-Tap Trusted Re-Sync, Android System Autofill, Encrypted Trash & Restore, and 120fps Async Thumbnails.", color = palette.muted, fontSize = 12.sp)
                            Spacer(Modifier.height(4.dp))
                            Text("Android Mobile v1.4.1", color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            Text("• Anti-Slop mobile redesign and Smart Delta APK updater.", color = palette.muted, fontSize = 12.sp)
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
