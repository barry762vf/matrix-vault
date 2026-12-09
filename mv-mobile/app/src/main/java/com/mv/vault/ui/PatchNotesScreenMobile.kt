package com.mv.vault.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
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

    val androidV160Guides = remember {
        listOf(
            MobileFeatureGuide(
                title = "Encrypted Money & Debt Ledger",
                tag = "NEW",
                where = "Vault Tab > Money chip",
                steps = listOf(
                    "Tap the Money chip right on your Vault screen.",
                    "Pick Owes Me, I Owe, or Cash, enter a name and amount, and tap Add.",
                    "Record partial payments with + Pay or tap Mark Settled — syncs directly with Windows PC."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "MV Mobile · Money", "SYNCED") {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Column {
                                Text("OWES ME", color = p.muted, fontSize = 9.sp)
                                Text("+450 USD", color = p.primary, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                            }
                            Column {
                                Text("I OWE", color = p.muted, fontSize = 9.sp)
                                Text("-120 USD", color = p.danger, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                            }
                            Column(horizontalAlignment = Alignment.End) {
                                Text("NET", color = p.muted, fontSize = 9.sp)
                                Text("+330 USD", color = Color.White, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                            }
                        }
                        Surface(
                            color = p.elevated,
                            shape = RoundedCornerShape(9.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 7.dp).fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Omar · Dinner Split", color = Color.White, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                                Text("Mark Settled", color = p.primaryBright, fontSize = 10.5.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "Faster 3-Field Passwords & Quick App Chips",
                tag = "EASIER INPUT",
                where = "Passwords Tab > + Add",
                steps = listOf(
                    "Tap Instagram, Facebook, Gmail, GitHub, or Discord to auto-fill the app and login URL.",
                    "Only App, Username, and Password show upfront — extra fields stay tucked under More options.",
                    "Use Android System Autofill in Settings to fill those logins natively in Chrome and apps."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "Add Password", "3 FIELDS") {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("Instagram", "Facebook", "Gmail").forEachIndexed { idx, app ->
                                Surface(
                                    color = if (idx == 0) p.primary.copy(alpha = 0.2f) else p.elevated,
                                    shape = RoundedCornerShape(8.dp),
                                    border = BorderStroke(1.dp, if (idx == 0) p.primary else p.border)
                                ) {
                                    Text(
                                        app,
                                        color = if (idx == 0) p.primaryBright else p.muted,
                                        fontSize = 10.5.sp,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                    )
                                }
                            }
                        }
                        Surface(color = p.elevated, shape = RoundedCornerShape(8.dp), modifier = Modifier.fillMaxWidth()) {
                            Text("@alex.studio · ••••••••••••", color = Color.White, fontSize = 11.sp, fontFamily = FontFamily.Monospace, modifier = Modifier.padding(8.dp))
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "Auto-Check Updates & Android Notifications",
                tag = "UPDATES",
                where = "Top Bar > Settings > Update Notifications",
                steps = listOf(
                    "MV Mobile now checks GitHub Releases automatically when unlocked (ON by default).",
                    "Turn on Update Notifications in Settings to grant Android permission for instant release alerts.",
                    "Smart Delta patches (~2.4 MB) update your phone without re-downloading the full APK."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "Android Notification", "AUTO-CHECK ON") {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Icon(Icons.Default.NotificationsActive, contentDescription = null, tint = p.primary, modifier = Modifier.size(18.dp))
                            Column {
                                Text("MV Vault v${GitHubUpdater.CURRENT_VERSION} Available", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 11.5.sp)
                                Text("Smart Delta (2.4 MB) ready in Settings", color = p.muted, fontSize = 10.sp)
                            }
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "5 Curated Studio Themes & Smooth Motion",
                tag = "VISUALS",
                where = "Top Bar > Settings > Matrix Theme",
                steps = listOf(
                    "Upgraded the flagship Obsidian Matrix theme for deeper OLED contrast and cleaner colors.",
                    "Pick from 5 calibrated palettes: Obsidian Matrix, Midnight Cobalt, Carbon Amber, Crimson, and Mono.",
                    "Enjoy smooth slide-and-fade transitions when moving between tabs."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "Studio Themes", "5 PALETTES") {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            listOf(
                                Color(0xFF10E87A),
                                Color(0xFF38BDF8),
                                Color(0xFFF59E0B),
                                Color(0xFFF43F5E),
                                Color(0xFFE4E4E7)
                            ).forEach { col ->
                                Box(
                                    modifier = Modifier
                                        .size(20.dp)
                                        .clip(CircleShape)
                                        .background(col)
                                )
                            }
                            Spacer(Modifier.weight(1f))
                            Text("OLED Tuned", color = p.muted, fontSize = 10.5.sp, fontFamily = FontFamily.Monospace)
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
                    androidV160Guides.forEach { guide ->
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
