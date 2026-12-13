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

    val androidV180Guides = remember {
        listOf(
            MobileFeatureGuide(
                title = "Bluetooth-First Secret Chat (Zero Wi-Fi)",
                tag = "NEW BLUETOOTH",
                where = "Bottom Bar > Chat Tab > Search Nearby via Bluetooth",
                steps = listOf(
                    "Secret Chat now searches nearby phones & PCs and delivers encrypted messages & Vault QuickShare over Bluetooth RFCOMM — zero Wi-Fi or router needed.",
                    "Tap Search Nearby via Bluetooth to discover both paired and nearby devices automatically.",
                    "Tap Connect on any Bluetooth device (or scan a QR code) to start a forward-secret chat."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "MV Secret Chat · BT", "ZERO WI-FI") {
                        Surface(color = p.accent.copy(alpha = 0.12f), shape = RoundedCornerShape(9.dp), modifier = Modifier.fillMaxWidth()) {
                            Row(
                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 7.dp).fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Bluetooth RFCOMM ON", color = p.accent, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                Text("ECDH Ratchet", color = p.primaryBright, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                            }
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "Visual Money, Debt & Balance Dashboard",
                tag = "REDESIGNED",
                where = "Bottom Bar > Money Tab",
                steps = listOf(
                    "New Net Position hero card shows Wallet Cash, Owed to Me, and I Owe with a visual balance bar.",
                    "Switch cleanly between currencies (IQD default, USD, SAR, EUR) and track Expenses alongside Cash & Debts.",
                    "Tap Recent People chips and +5k / +10k / +25k / +50k chips to log records in 2 seconds."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "Money & Balance", "IQD DEFAULT") {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("CASH 250k", color = p.accent, fontFamily = FontFamily.Monospace, fontSize = 10.5.sp, fontWeight = FontWeight.Bold)
                            Text("+75k OWED", color = p.primary, fontFamily = FontFamily.Monospace, fontSize = 10.5.sp, fontWeight = FontWeight.Bold)
                            Text("-25k DEBT", color = p.danger, fontFamily = FontFamily.Monospace, fontSize = 10.5.sp, fontWeight = FontWeight.Bold)
                        }
                        Row(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp))) {
                            Box(Modifier.fillMaxHeight().weight(0.6f).background(p.accent))
                            Box(Modifier.fillMaxHeight().weight(0.28f).background(p.primary))
                            Box(Modifier.fillMaxHeight().weight(0.12f).background(p.danger))
                        }
                    }
                }
            ),
            MobileFeatureGuide(
                title = "By Person Balances, Progress Bars & History",
                tag = "SMARTER DEBTS",
                where = "Money Tab > By Person",
                steps = listOf(
                    "Tap By Person to see your exact combined balance with each person, copy a balance statement, or Settle All in one tap.",
                    "Every partial payment records a timestamped Payment History entry and fills a visual progress bar.",
                    "Set Tomorrow / +7d / +30d due dates to get Due Soon & Overdue badges."
                ),
                mockup = { p ->
                    MiniPhoneFrame(p, "By Person · Ali", "50% PAID") {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Ali · 2 open entries", color = Color.White, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                            Text("+75,000 IQD", color = p.primaryBright, fontFamily = FontFamily.Monospace, fontSize = 11.5.sp, fontWeight = FontWeight.Bold)
                        }
                        Row(Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(3.dp)).background(p.elevated)) {
                            Box(Modifier.fillMaxHeight().weight(0.5f).background(p.primary))
                            Spacer(Modifier.weight(0.5f))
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
                    androidV180Guides.forEach { guide ->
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
