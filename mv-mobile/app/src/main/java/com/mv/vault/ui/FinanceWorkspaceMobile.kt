package com.mv.vault.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mv.vault.data.MvFinancePayload
import com.mv.vault.data.MvItem
import java.text.NumberFormat
import java.time.Instant
import java.util.Locale
import java.util.UUID

private fun fmtMoney(amount: Double, currency: String): String {
    val nf = NumberFormat.getNumberInstance(Locale.US).apply {
        maximumFractionDigits = if (currency == "IQD") 0 else 2
        minimumFractionDigits = 0
    }
    return "${nf.format(amount)} $currency"
}

@Composable
fun FinanceWorkspaceMobile(
    items: List<MvItem>,
    palette: MvPalette,
    onCreateItem: (MvItem) -> Unit,
    onUpdateItem: (MvItem) -> Unit,
    onDeleteItem: (String) -> Unit
) {
    var entryType by remember { mutableStateOf("owed-to-me") }
    var who by remember { mutableStateOf("") }
    var amountStr by remember { mutableStateOf("") }
    var currency by remember { mutableStateOf("IQD") }
    var filter by remember { mutableStateOf("all") }
    var partialTarget by remember { mutableStateOf<MvItem?>(null) }
    var partialText by remember { mutableStateOf("") }

    val currencies = listOf("IQD", "USD", "EUR", "SAR", "AED", "JOD", "EGP")
    val quickChips = if (currency == "IQD") listOf(5000, 10000, 25000, 50000) else listOf(10, 25, 50, 100)

    val primaryCurr = items.firstOrNull { it.finance?.settled == false }?.finance?.currency ?: currency
    val owedToMe = items.filter { it.finance?.settled == false && it.finance.currency == primaryCurr && it.finance.entryType == "owed-to-me" }
        .sumOf { (it.finance!!.amount - it.finance.paidAmount).coerceAtLeast(0.0) }
    val iOwe = items.filter { it.finance?.settled == false && it.finance.currency == primaryCurr && it.finance.entryType == "i-owe" }
        .sumOf { (it.finance!!.amount - it.finance.paidAmount).coerceAtLeast(0.0) }
    val cashTotal = items.filter { it.finance?.settled == false && it.finance.currency == primaryCurr && it.finance.entryType == "cash" }
        .sumOf { (it.finance!!.amount - it.finance.paidAmount).coerceAtLeast(0.0) }
    val net = owedToMe + cashTotal - iOwe

    val filtered = remember(items, filter) {
        items.filter { it ->
            val f = it.finance ?: return@filter false
            when (filter) {
                "settled" -> f.settled
                "all" -> !f.settled
                else -> !f.settled && f.entryType == filter
            }
        }
    }

    LazyColumn(
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        // Compact Balance Summary
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(14.dp).fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text("OWED TO ME", color = palette.muted, fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                        Text("+${fmtMoney(owedToMe, primaryCurr)}", color = palette.primary, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                    }
                    Column {
                        Text("I OWE", color = palette.muted, fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                        Text("-${fmtMoney(iOwe, primaryCurr)}", color = palette.danger, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text("NET", color = palette.muted, fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                        Text("${if (net >= 0) "+" else ""}${fmtMoney(net, primaryCurr)}", color = Color.White, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                    }
                }
            }
        }

        // Smooth 3-Field Quick-Add Card with IQD Quick-Stack Chips
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                        listOf("owed-to-me" to "Owes Me", "i-owe" to "I Owe", "cash" to "Cash").forEach { (id, lbl) ->
                            FilterChip(
                                selected = entryType == id,
                                onClick = { entryType = id },
                                label = { Text(lbl, fontSize = 12.sp, maxLines = 1) },
                                modifier = Modifier.weight(1f)
                            )
                        }
                    }
                    OutlinedTextField(
                        value = who,
                        onValueChange = { who = it },
                        label = { Text(if (entryType == "cash") "Cash / Savings Label" else "Person or Place") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        OutlinedTextField(
                            value = amountStr,
                            onValueChange = { amountStr = it },
                            label = { Text("Amount ($currency)") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                            modifier = Modifier.weight(1f)
                        )
                        Button(
                            enabled = who.isNotBlank() && (amountStr.toDoubleOrNull() ?: 0.0) > 0.0,
                            onClick = {
                                val amt = amountStr.toDoubleOrNull() ?: return@Button
                                val now = Instant.now().toString()
                                val item = MvItem(
                                    id = "fin-${UUID.randomUUID().toString().take(12)}",
                                    kind = "finance",
                                    folderId = null,
                                    title = who.trim(),
                                    tags = listOf(entryType, currency),
                                    favorite = false,
                                    notes = "",
                                    createdAt = now,
                                    updatedAt = now,
                                    finance = MvFinancePayload(
                                        entryType = entryType,
                                        counterparty = who.trim(),
                                        amount = amt,
                                        paidAmount = 0.0,
                                        currency = currency,
                                        settled = false
                                    )
                                )
                                onCreateItem(item)
                                who = ""
                                amountStr = ""
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.height(54.dp)
                        ) {
                            Icon(Icons.Default.Add, contentDescription = null)
                            Spacer(Modifier.width(4.dp))
                            Text("Add", fontWeight = FontWeight.Bold)
                        }
                    }

                    // 1-Tap Quick Amount Stack Chips (IQD / USD)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(quickChips) { amt ->
                            AssistChip(
                                onClick = {
                                    val cur = amountStr.toDoubleOrNull() ?: 0.0
                                    val next = (cur + amt).toLong()
                                    amountStr = next.toString()
                                },
                                label = { Text("+${NumberFormat.getNumberInstance(Locale.US).format(amt)}", fontSize = 11.5.sp, fontFamily = FontFamily.Monospace) }
                            )
                        }
                    }

                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(currencies) { c ->
                            FilterChip(
                                selected = currency == c,
                                onClick = { currency = c },
                                label = { Text(c, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace) }
                            )
                        }
                    }
                }
            }
        }

        // Filter Chips
        item {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val tabs = listOf("all" to "Active", "owed-to-me" to "Owes Me", "i-owe" to "I Owe", "cash" to "Cash", "settled" to "Settled")
                items(tabs) { (id, lbl) ->
                    FilterChip(
                        selected = filter == id,
                        onClick = { filter = id },
                        label = { Text(lbl, fontSize = 12.sp) }
                    )
                }
            }
        }

        if (filtered.isEmpty()) {
            item {
                Surface(
                    color = palette.panel.copy(alpha = 0.72f),
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        "No entries yet — enter a name and tap a quick IQD chip above.",
                        color = palette.muted,
                        fontSize = 13.sp,
                        modifier = Modifier.padding(20.dp)
                    )
                }
            }
        } else {
            items(filtered, key = { it.id }) { item ->
                val f = item.finance ?: return@items
                val rem = (f.amount - f.paidAmount).coerceAtLeast(0.0)
                val accent = when (f.entryType) {
                    "owed-to-me" -> palette.primary
                    "i-owe" -> palette.danger
                    else -> palette.sky
                }
                Surface(
                    color = palette.elevated.copy(alpha = 0.94f),
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                                Text(
                                    f.counterparty.ifBlank { item.title },
                                    color = if (f.settled) palette.muted else Color.White,
                                    fontWeight = FontWeight.SemiBold,
                                    fontSize = 15.sp,
                                    textDecoration = if (f.settled) TextDecoration.LineThrough else TextDecoration.None,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    when {
                                        f.paidAmount > 0.0 && !f.settled -> "Paid ${fmtMoney(f.paidAmount, f.currency)} of ${fmtMoney(f.amount, f.currency)}"
                                        f.entryType == "owed-to-me" -> "Owes you"
                                        f.entryType == "i-owe" -> "You owe"
                                        else -> "Cash / Savings"
                                    },
                                    color = palette.muted,
                                    fontSize = 12.sp
                                )
                            }
                            Text(
                                "${if (f.entryType == "owed-to-me") "+" else if (f.entryType == "i-owe") "-" else ""}${fmtMoney(if (f.settled) f.amount else rem, f.currency)}",
                                color = if (f.settled) palette.muted else accent,
                                fontWeight = FontWeight.Bold,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 14.5.sp
                            )
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            if (!f.settled && f.entryType != "cash") {
                                OutlinedButton(
                                    onClick = { partialTarget = item; partialText = "" },
                                    border = BorderStroke(1.dp, palette.border),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                    modifier = Modifier.height(34.dp)
                                ) {
                                    Text("+ Pay", color = Color.White, fontSize = 12.sp)
                                }
                            }
                            Button(
                                onClick = {
                                    val nextSettled = !f.settled
                                    onUpdateItem(item.copy(
                                        updatedAt = Instant.now().toString(),
                                        finance = f.copy(
                                            settled = nextSettled,
                                            paidAmount = if (nextSettled) f.amount else f.paidAmount
                                        )
                                    ))
                                },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = if (f.settled) palette.bg else palette.primary.copy(alpha = 0.2f),
                                    contentColor = if (f.settled) palette.muted else palette.primaryBright
                                ),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                                modifier = Modifier.height(34.dp)
                            ) {
                                Text(if (f.settled) "Reopen" else "Mark Settled", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                            }
                            Spacer(Modifier.weight(1f))
                            IconButton(onClick = { onDeleteItem(item.id) }, modifier = Modifier.size(32.dp)) {
                                Icon(Icons.Default.DeleteOutline, contentDescription = "Trash", tint = palette.muted, modifier = Modifier.size(18.dp))
                            }
                        }
                    }
                }
            }
        }
    }

    val pt = partialTarget
    if (pt != null && pt.finance != null) {
        val rem = (pt.finance.amount - pt.finance.paidAmount).coerceAtLeast(0.0)
        AlertDialog(
            onDismissRequest = { partialTarget = null },
            containerColor = palette.panel,
            title = { Text("Record Partial Payment", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = partialText,
                        onValueChange = { partialText = it },
                        label = { Text("Amount (${pt.finance.currency})") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedButton(
                        onClick = { partialText = (rem / 2.0).toLong().coerceAtLeast(1L).toString() },
                        border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.45f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Pay Half (${fmtMoney(rem / 2.0, pt.finance.currency)})", color = palette.primaryBright, fontSize = 12.5.sp)
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        val add = partialText.toDoubleOrNull() ?: return@Button
                        if (add <= 0.0) return@Button
                        val nextPaid = (pt.finance.paidAmount + add).coerceAtMost(pt.finance.amount)
                        onUpdateItem(pt.copy(
                            updatedAt = Instant.now().toString(),
                            finance = pt.finance.copy(paidAmount = nextPaid, settled = nextPaid >= pt.finance.amount)
                        ))
                        partialTarget = null
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                ) { Text("Save", fontWeight = FontWeight.Bold) }
            },
            dismissButton = { TextButton(onClick = { partialTarget = null }) { Text("Cancel", color = palette.muted) } }
        )
    }
}
