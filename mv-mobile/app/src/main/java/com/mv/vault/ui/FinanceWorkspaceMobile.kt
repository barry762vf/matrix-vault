package com.mv.vault.ui

import android.content.Context
import android.graphics.BitmapFactory
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.mv.vault.data.MvFinancePayload
import com.mv.vault.data.MvFinancePayment
import com.mv.vault.data.MvItem
import com.mv.vault.data.VaultRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.util.Locale
import java.util.UUID
import kotlin.math.abs
import kotlin.math.roundToInt

private fun fmtMoney(amount: Double, currency: String): String {
    val nf = NumberFormat.getNumberInstance(Locale.US).apply {
        maximumFractionDigits = if (currency == "IQD") 0 else 2
        minimumFractionDigits = 0
    }
    return "${nf.format(amount)} $currency"
}

private fun describeDueMobile(dueDate: String): Pair<String, String>? {
    if (dueDate.isBlank()) return null
    return try {
        val target = LocalDate.parse(dueDate)
        val diff = ChronoUnit.DAYS.between(LocalDate.now(), target)
        when {
            diff < 0L -> "${abs(diff)}d overdue" to "overdue"
            diff == 0L -> "Due today" to "soon"
            diff == 1L -> "Due tomorrow" to "soon"
            diff <= 5L -> "Due in ${diff}d" to "soon"
            else -> "Due $dueDate" to "normal"
        }
    } catch (_: Exception) {
        dueDate to "normal"
    }
}

private data class MobilePersonBalance(
    val name: String,
    val owedToMe: Double,
    val iOwe: Double,
    val totalOriginal: Double,
    val totalPaid: Double,
    val items: List<MvItem>
) {
    val net: Double get() = owedToMe - iOwe
    val paidPct: Int get() = if (totalOriginal > 0.0) ((totalPaid / totalOriginal) * 100.0).roundToInt().coerceIn(0, 100) else 0
}

@Composable
fun FinanceWorkspaceMobile(
    items: List<MvItem>,
    palette: MvPalette,
    onCreateItem: (MvItem) -> Unit,
    onUpdateItem: (MvItem) -> Unit,
    onDeleteItem: (String) -> Unit,
    onCopyText: (String, String) -> Unit = { _, _ -> },
    repo: VaultRepository? = null
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val finPrefs = remember(context) { context.getSharedPreferences("mv_finance_prefs", Context.MODE_PRIVATE) }

    var entryType by remember { mutableStateOf("owed-to-me") }
    var who by remember { mutableStateOf("") }
    var amountStr by remember { mutableStateOf("") }
    var currency by remember { mutableStateOf("IQD") }
    var selectedCurrency by remember { mutableStateOf("IQD") }
    var showOptional by remember { mutableStateOf(false) }
    var dueDate by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }

    // Money 2.0: Offline USD <-> IQD Exchange Rate + Combined Net Worth + Encrypted Receipts
    var usdToIqdRate by remember { mutableDoubleStateOf(finPrefs.getFloat("usd_iqd_rate", 1500f).toDouble()) }
    var showRateDialog by remember { mutableStateOf(false) }
    var showCombinedIqdUsd by remember { mutableStateOf(false) }
    var receiptAttachItem by remember { mutableStateOf<MvItem?>(null) }
    var receiptPreviewBytes by remember { mutableStateOf<ByteArray?>(null) }

    val receiptPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val target = receiptAttachItem
        receiptAttachItem = null
        if (uri == null || target == null || target.finance == null || repo == null) return@rememberLauncherForActivityResult
        scope.launch {
            try {
                val blobId = withContext(Dispatchers.IO) {
                    context.contentResolver.openInputStream(uri)?.use { repo.storeBlobStream(it).first }
                } ?: return@launch
                onUpdateItem(
                    target.copy(
                        updatedAt = Instant.now().toString(),
                        finance = target.finance.copy(receiptBlobId = blobId)
                    )
                )
            } catch (_: Exception) {}
        }
    }

    var viewMode by remember { mutableStateOf("entries") } // "entries" | "people"
    var filter by remember { mutableStateOf("all") }
    var search by remember { mutableStateOf("") }
    var partialTarget by remember { mutableStateOf<MvItem?>(null) }
    var partialText by remember { mutableStateOf("") }
    var editTarget by remember { mutableStateOf<MvItem?>(null) }
    var expandedHistoryId by remember { mutableStateOf<String?>(null) }

    val currencies = listOf("IQD", "USD", "EUR", "SAR", "AED", "JOD", "EGP")
    val activeCurrencies = remember(items) {
        val set = LinkedHashSet<String>()
        set.add("IQD")
        items.forEach { it.finance?.currency?.takeIf { c -> c.isNotBlank() }?.let(set::add) }
        set.toList()
    }
    val effectiveCurr = if (selectedCurrency in activeCurrencies) selectedCurrency else activeCurrencies.first()
    val quickChips = if (currency == "IQD") listOf(5000, 10000, 25000, 50000, 100000) else listOf(10, 25, 50, 100)

    val currItems = remember(items, effectiveCurr) {
        items.filter { (it.finance?.currency?.ifBlank { "IQD" } ?: "IQD") == effectiveCurr }
    }
    val owedToMe = currItems.filter { it.finance?.settled == false && it.finance.entryType == "owed-to-me" }
        .sumOf { (it.finance!!.amount - it.finance.paidAmount).coerceAtLeast(0.0) }
    val iOwe = currItems.filter { it.finance?.settled == false && it.finance.entryType == "i-owe" }
        .sumOf { (it.finance!!.amount - it.finance.paidAmount).coerceAtLeast(0.0) }
    val cashTotal = currItems.filter { it.finance?.settled == false && it.finance.entryType == "cash" }
        .sumOf { (it.finance!!.amount - it.finance.paidAmount).coerceAtLeast(0.0) }
    val expenseTotal = currItems.filter { it.finance?.entryType == "expense" }
        .sumOf { it.finance!!.amount }
    val net = cashTotal + owedToMe - iOwe
    val combinedNetIqd = remember(items, usdToIqdRate) {
        var total = 0.0
        for (it in items) {
            val f = it.finance ?: continue
            if (f.settled || f.entryType == "expense") continue
            val c = f.currency.ifBlank { "IQD" }
            if (c != "IQD" && c != "USD") continue
            val rem = (f.amount - f.paidAmount).coerceAtLeast(0.0)
            val inIqd = if (c == "USD") rem * usdToIqdRate else rem
            total += if (f.entryType == "i-owe") -inIqd else inIqd
        }
        total
    }
    val cashflowMonths = remember(currItems) {
        val nowYm = YearMonth.now()
        val list = (5 downTo 0).map { offset ->
            val ym = nowYm.minusMonths(offset.toLong())
            val key = ym.toString()
            val lbl = ym.month.getDisplayName(TextStyle.SHORT, Locale.US)
            var inflow = 0.0
            var outflow = 0.0
            for (it in currItems) {
                val f = it.finance ?: continue
                if (it.createdAt.take(7) == key) {
                    if (f.entryType == "cash" || f.entryType == "owed-to-me") inflow += f.amount
                    else outflow += f.amount
                }
            }
            Triple(lbl, inflow, outflow)
        }
        list
    }
    val maxFlow = remember(cashflowMonths) {
        cashflowMonths.maxOfOrNull { maxOf(it.second, it.third) }?.coerceAtLeast(1.0) ?: 1.0
    }
    val hasFlowData = remember(cashflowMonths) {
        cashflowMonths.any { it.second > 0.0 || it.third > 0.0 }
    }
    val totalMag = (cashTotal + owedToMe + iOwe).coerceAtLeast(1.0)
    val cashRatio = (cashTotal / totalMag).toFloat().coerceIn(0f, 1f)
    val owedRatio = (owedToMe / totalMag).toFloat().coerceIn(0f, 1f)
    val debtRatio = (iOwe / totalMag).toFloat().coerceIn(0f, 1f)

    val recentPeople = remember(items) {
        items.mapNotNull { it.finance?.takeIf { f -> f.entryType == "owed-to-me" || f.entryType == "i-owe" }?.counterparty?.trim()?.ifBlank { null } }
            .distinctBy { it.lowercase() }
            .take(6)
    }

    val personBalances = remember(currItems, search) {
        val q = search.trim().lowercase()
        val map = LinkedHashMap<String, MutableList<MvItem>>()
        for (it in currItems) {
            val f = it.finance ?: continue
            if (f.settled || (f.entryType != "owed-to-me" && f.entryType != "i-owe")) continue
            val name = f.counterparty.ifBlank { it.title }.trim()
            if (q.isNotEmpty() && !name.lowercase().contains(q)) continue
            map.getOrPut(name.lowercase()) { mutableListOf() }.add(it)
        }
        map.values.map { list ->
            val displayName = list.first().finance!!.counterparty.ifBlank { list.first().title }.trim()
            var om = 0.0; var io = 0.0; var orig = 0.0; var pd = 0.0
            for (it in list) {
                val f = it.finance!!
                val rem = (f.amount - f.paidAmount).coerceAtLeast(0.0)
                if (f.entryType == "owed-to-me") om += rem else io += rem
                orig += f.amount
                pd += f.paidAmount.coerceAtMost(f.amount)
            }
            MobilePersonBalance(displayName, om, io, orig, pd, list)
        }.sortedByDescending { abs(it.net) }
    }

    val filtered = remember(currItems, filter, search) {
        val q = search.trim().lowercase()
        currItems.filter { it ->
            val f = it.finance ?: return@filter false
            val passTab = when (filter) {
                "settled" -> f.settled
                "all" -> !f.settled
                "expense" -> f.entryType == "expense"
                else -> !f.settled && f.entryType == filter
            }
            if (!passTab) return@filter false
            if (q.isEmpty()) true
            else "${f.counterparty} ${it.title} ${f.note} ${f.currency}".lowercase().contains(q)
        }
    }

    fun settleItem(item: MvItem, settled: Boolean) {
        val f = item.finance ?: return
        val rem = (f.amount - f.paidAmount).coerceAtLeast(0.0)
        val nextPayments = if (settled && rem > 0.0) {
            listOf(MvFinancePayment("pay-${UUID.randomUUID().toString().take(8)}", rem, Instant.now().toString(), "Settled in full")) + f.payments
        } else f.payments
        onUpdateItem(
            item.copy(
                updatedAt = Instant.now().toString(),
                finance = f.copy(
                    settled = settled,
                    paidAmount = if (settled) f.amount else f.paidAmount.coerceAtMost(f.amount),
                    payments = nextPayments.take(30)
                )
            )
        )
    }

    LazyColumn(
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        // Currency Switcher + Offline IQD <-> USD Converter Strip
        item {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                items(activeCurrencies) { c ->
                    FilterChip(
                        selected = !showCombinedIqdUsd && effectiveCurr == c,
                        onClick = { showCombinedIqdUsd = false; selectedCurrency = c; currency = c },
                        label = { Text(c, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold) }
                    )
                }
                item {
                    FilterChip(
                        selected = showCombinedIqdUsd,
                        onClick = { showCombinedIqdUsd = !showCombinedIqdUsd },
                        label = { Text("IQD+USD", fontSize = 11.5.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold) }
                    )
                }
                item {
                    AssistChip(
                        onClick = { showRateDialog = true },
                        label = { Text("1$=${usdToIqdRate.toLong()} IQD", fontSize = 11.sp, fontFamily = FontFamily.Monospace) }
                    )
                }
            }
        }

        // HERO BALANCE DASHBOARD CARD
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.96f),
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.fillMaxWidth().padding(15.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.Top) {
                        Column {
                            Text(
                                if (showCombinedIqdUsd) "COMBINED NET (IQD + USD)" else "NET POSITION ($effectiveCurr)",
                                color = palette.muted,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                letterSpacing = 0.8.sp
                            )
                            val shownNet = if (showCombinedIqdUsd) combinedNetIqd else net
                            val shownCurr = if (showCombinedIqdUsd) "IQD" else effectiveCurr
                            Text(
                                "${if (shownNet > 0) "+" else ""}${fmtMoney(shownNet, shownCurr)}",
                                color = when {
                                    shownNet > 0 -> palette.primaryBright
                                    shownNet < 0 -> palette.danger
                                    else -> Color.White
                                },
                                fontWeight = FontWeight.ExtraBold,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 21.sp
                            )
                            val equivText = when {
                                showCombinedIqdUsd || effectiveCurr == "IQD" -> "≈ ${fmtMoney(shownNet / usdToIqdRate, "USD")}"
                                effectiveCurr == "USD" -> "≈ ${fmtMoney(shownNet * usdToIqdRate, "IQD")}"
                                else -> null
                            }
                            if (equivText != null) {
                                Text(equivText, color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                            }
                        }
                        Surface(
                            color = palette.elevated,
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, palette.border)
                        ) {
                            Text(
                                "${personBalances.size} people",
                                color = palette.muted,
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                            )
                        }
                    }

                    // 3 Sub-Metrics Row (Wallet Cash | Owed to Me | I Owe)
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Column(Modifier.weight(1f)) {
                            Text("WALLET CASH", color = palette.accent, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
                            Text(fmtMoney(cashTotal, effectiveCurr), color = Color.White, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                            Text("OWED TO ME", color = palette.primary, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
                            Text("+${fmtMoney(owedToMe, effectiveCurr)}", color = palette.primary, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Column(Modifier.weight(1f), horizontalAlignment = Alignment.End) {
                            Text("I OWE", color = palette.danger, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
                            Text("-${fmtMoney(iOwe, effectiveCurr)}", color = palette.danger, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }

                    // Visual Proportional Balance Bar
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(7.dp)
                            .clip(RoundedCornerShape(4.dp))
                            .background(palette.bg)
                    ) {
                        if (cashRatio > 0f) Box(Modifier.fillMaxHeight().weight(cashRatio).background(palette.accent))
                        if (owedRatio > 0f) Box(Modifier.fillMaxHeight().weight(owedRatio).background(palette.primary))
                        if (debtRatio > 0f) Box(Modifier.fillMaxHeight().weight(debtRatio).background(palette.danger))
                    }

                    if (expenseTotal > 0.0) {
                        Text(
                            "Recorded expenses: ${fmtMoney(expenseTotal, effectiveCurr)}",
                            color = palette.amber,
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace
                        )
                    }

                    // 6-Month Cashflow Mini-Chart
                    if (hasFlowData) {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            HorizontalDivider(color = palette.border)
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text("6-MONTH CASHFLOW", color = palette.muted, fontSize = 9.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.7.sp)
                                Text("Green: In · Red: Out", color = palette.muted, fontSize = 9.5.sp, fontFamily = FontFamily.Monospace)
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth().height(54.dp),
                                horizontalArrangement = Arrangement.SpaceEvenly,
                                verticalAlignment = Alignment.Bottom
                            ) {
                                cashflowMonths.forEach { (lbl, inflow, outflow) ->
                                    val inFrac = if (inflow > 0.0) (inflow / maxFlow).toFloat().coerceIn(0.14f, 1f) else 0.05f
                                    val outFrac = if (outflow > 0.0) (outflow / maxFlow).toFloat().coerceIn(0.14f, 1f) else 0.05f
                                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Bottom) {
                                        Row(
                                            modifier = Modifier.height(36.dp),
                                            horizontalArrangement = Arrangement.spacedBy(3.dp),
                                            verticalAlignment = Alignment.Bottom
                                        ) {
                                            Box(Modifier.width(8.dp).fillMaxHeight(inFrac).clip(RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp)).background(palette.primary))
                                            Box(Modifier.width(8.dp).fillMaxHeight(outFrac).clip(RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp)).background(palette.danger.copy(alpha = 0.85f)))
                                        }
                                        Spacer(Modifier.height(3.dp))
                                        Text(lbl, color = palette.muted, fontSize = 9.sp, fontFamily = FontFamily.Monospace)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // SMART QUICK-ADD CARD (4 Types + Quick Chips + Recent People + Optional Due Date)
        item {
            Surface(
                color = palette.panel.copy(alpha = 0.94f),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        val types = listOf("owed-to-me" to "Owes Me", "i-owe" to "I Owe", "cash" to "Cash", "expense" to "Expense")
                        items(types) { (id, lbl) ->
                            FilterChip(
                                selected = entryType == id,
                                onClick = { entryType = id },
                                label = { Text(lbl, fontSize = 11.5.sp, maxLines = 1) }
                            )
                        }
                    }
                    OutlinedTextField(
                        value = who,
                        onValueChange = { who = it },
                        label = {
                            Text(
                                when (entryType) {
                                    "cash" -> "Wallet / Cash Label"
                                    "expense" -> "Expense (Coffee, Rent...)"
                                    else -> "Person Name"
                                }
                            )
                        },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )

                    if (recentPeople.isNotEmpty() && (entryType == "owed-to-me" || entryType == "i-owe")) {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            items(recentPeople) { name ->
                                AssistChip(
                                    onClick = { who = name },
                                    label = { Text(name, fontSize = 11.sp) }
                                )
                            }
                        }
                    }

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
                                    notes = note.trim(),
                                    createdAt = now,
                                    updatedAt = now,
                                    finance = MvFinancePayload(
                                        entryType = entryType,
                                        counterparty = who.trim(),
                                        amount = amt,
                                        paidAmount = 0.0,
                                        currency = currency,
                                        settled = entryType == "expense",
                                        dueDate = dueDate.trim(),
                                        note = note.trim(),
                                        payments = emptyList()
                                    )
                                )
                                onCreateItem(item)
                                selectedCurrency = currency
                                who = ""
                                amountStr = ""
                                dueDate = ""
                                note = ""
                                showOptional = false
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

                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(quickChips) { amt ->
                            AssistChip(
                                onClick = {
                                    val cur = amountStr.toDoubleOrNull() ?: 0.0
                                    amountStr = (cur + amt).toLong().toString()
                                },
                                label = { Text("+${NumberFormat.getNumberInstance(Locale.US).format(amt)}", fontSize = 11.sp, fontFamily = FontFamily.Monospace) }
                            )
                        }
                        if (amountStr.isNotBlank()) {
                            item {
                                AssistChip(onClick = { amountStr = "" }, label = { Text("Clear", fontSize = 11.sp) })
                            }
                        }
                    }

                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        LazyRow(modifier = Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            items(currencies) { c ->
                                FilterChip(
                                    selected = currency == c,
                                    onClick = { currency = c },
                                    label = { Text(c, fontSize = 11.sp, fontFamily = FontFamily.Monospace) }
                                )
                            }
                        }
                        Text(
                            if (showOptional) "Less" else "+ Details",
                            color = palette.primary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.clickable { showOptional = !showOptional }.padding(start = 8.dp, top = 4.dp, bottom = 4.dp)
                        )
                    }

                    if (showOptional) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                val presets = listOf("Tomorrow" to 1L, "+7d" to 7L, "+30d" to 30L)
                                items(presets) { (lbl, days) ->
                                    val dStr = LocalDate.now().plusDays(days).toString()
                                    FilterChip(
                                        selected = dueDate == dStr,
                                        onClick = { dueDate = if (dueDate == dStr) "" else dStr },
                                        label = { Text(lbl, fontSize = 11.sp) }
                                    )
                                }
                            }
                            OutlinedTextField(
                                value = note,
                                onValueChange = { note = it },
                                label = { Text("Optional Note") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                    }
                }
            }
        }

        // VIEW SWITCHER (Entries vs By Person) + Search
        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    FilterChip(
                        selected = viewMode == "entries",
                        onClick = { viewMode = "entries" },
                        label = { Text("Entries", fontSize = 12.sp) },
                        leadingIcon = { Icon(Icons.AutoMirrored.Filled.List, null, modifier = Modifier.size(15.dp)) },
                        modifier = Modifier.weight(1f)
                    )
                    FilterChip(
                        selected = viewMode == "people",
                        onClick = { viewMode = "people" },
                        label = { Text("By Person (${personBalances.size})", fontSize = 12.sp, maxLines = 1) },
                        leadingIcon = { Icon(Icons.Default.People, null, modifier = Modifier.size(15.dp)) },
                        modifier = Modifier.weight(1f)
                    )
                }

                if (viewMode == "entries") {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        val tabs = listOf("all" to "Active", "owed-to-me" to "Owes Me", "i-owe" to "I Owe", "cash" to "Cash", "expense" to "Expenses", "settled" to "Settled")
                        items(tabs) { (id, lbl) ->
                            FilterChip(
                                selected = filter == id,
                                onClick = { filter = id },
                                label = { Text(lbl, fontSize = 11.5.sp) }
                            )
                        }
                    }
                }

                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = { Text("Search person or note...", fontSize = 13.sp) },
                    leadingIcon = { Icon(Icons.Default.Search, null, tint = palette.muted, modifier = Modifier.size(18.dp)) },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }

        // BY PERSON VIEW
        if (viewMode == "people") {
            if (personBalances.isEmpty()) {
                item {
                    Surface(color = palette.panel.copy(alpha = 0.85f), shape = RoundedCornerShape(14.dp), border = BorderStroke(1.dp, palette.border), modifier = Modifier.fillMaxWidth()) {
                        Text(
                            "No active per-person debts in $effectiveCurr.",
                            color = palette.muted,
                            fontSize = 13.sp,
                            modifier = Modifier.padding(20.dp)
                        )
                    }
                }
            } else {
                items(personBalances, key = { it.name }) { p ->
                    val owedToMeDir = p.net >= 0.0
                    val stmt = "${p.name} — ${
                        if (p.net > 0) "Owes me ${fmtMoney(p.net, effectiveCurr)}"
                        else if (p.net < 0) "I owe ${fmtMoney(abs(p.net), effectiveCurr)}"
                        else "Balanced"
                    } (${p.items.size} open)"
                    Surface(
                        color = palette.panel.copy(alpha = 0.94f),
                        shape = RoundedCornerShape(15.dp),
                        border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.fillMaxWidth().padding(13.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                    Box(
                                        Modifier.size(36.dp).clip(CircleShape).background((if (owedToMeDir) palette.primary else palette.danger).copy(alpha = 0.16f)),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Text(p.name.take(1).uppercase(), color = if (owedToMeDir) palette.primaryBright else palette.danger, fontWeight = FontWeight.Bold)
                                    }
                                    Spacer(Modifier.width(10.dp))
                                    Column {
                                        Text(p.name, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text("${p.items.size} open${if (p.totalPaid > 0) " · ${p.paidPct}% paid" else ""}", color = palette.muted, fontSize = 11.5.sp)
                                    }
                                }
                                Column(horizontalAlignment = Alignment.End) {
                                    Text(
                                        "${if (p.net > 0) "+" else if (p.net < 0) "-" else ""}${fmtMoney(abs(p.net), effectiveCurr)}",
                                        color = if (owedToMeDir) palette.primary else palette.danger,
                                        fontFamily = FontFamily.Monospace,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 14.sp
                                    )
                                    Text(if (p.net > 0) "Owes you" else if (p.net < 0) "You owe" else "Even", color = palette.muted, fontSize = 10.5.sp)
                                }
                            }
                            if (p.totalPaid > 0.0) {
                                LinearProgressIndicator(
                                    progress = { p.paidPct / 100f },
                                    modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(3.dp)),
                                    color = if (owedToMeDir) palette.primary else palette.danger,
                                    trackColor = palette.bg
                                )
                            }
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(
                                    onClick = { onCopyText(stmt, "${p.name} Statement") },
                                    modifier = Modifier.weight(1f),
                                    contentPadding = PaddingValues(vertical = 6.dp)
                                ) {
                                    Icon(Icons.Default.ContentCopy, null, modifier = Modifier.size(14.dp))
                                    Spacer(Modifier.width(4.dp))
                                    Text("Statement", fontSize = 11.5.sp, maxLines = 1)
                                }
                                Button(
                                    onClick = { p.items.forEach { settleItem(it, true) } },
                                    modifier = Modifier.weight(1f),
                                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black),
                                    contentPadding = PaddingValues(vertical = 6.dp)
                                ) {
                                    Text("Settle All", fontWeight = FontWeight.Bold, fontSize = 11.5.sp, maxLines = 1)
                                }
                            }
                        }
                    }
                }
            }
        } else if (filtered.isEmpty()) {
            item {
                Surface(color = palette.panel.copy(alpha = 0.85f), shape = RoundedCornerShape(14.dp), border = BorderStroke(1.dp, palette.border), modifier = Modifier.fillMaxWidth()) {
                    Text(
                        "No entries in this view for $effectiveCurr. Add one above in seconds.",
                        color = palette.muted,
                        fontSize = 13.sp,
                        modifier = Modifier.padding(20.dp)
                    )
                }
            }
        } else {
            items(filtered, key = { it.id }) { item ->
                val f = item.finance!!
                val paid = f.paidAmount.coerceAtMost(f.amount)
                val rem = (f.amount - paid).coerceAtLeast(0.0)
                val paidPct = if (f.amount > 0.0) ((paid / f.amount) * 100.0).roundToInt().coerceIn(0, 100) else 0
                val due = if (!f.settled) describeDueMobile(f.dueDate) else null
                val accent = when (f.entryType) {
                    "i-owe" -> palette.danger
                    "cash" -> palette.accent
                    "expense" -> palette.amber
                    else -> palette.primary
                }
                val histExpanded = expandedHistoryId == item.id
                val stmt = "${f.counterparty.ifBlank { item.title }}: Remaining ${fmtMoney(rem, f.currency)} (Total ${fmtMoney(f.amount, f.currency)})"

                Surface(
                    color = palette.panel.copy(alpha = 0.94f),
                    shape = RoundedCornerShape(15.dp),
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                            Column(modifier = Modifier.weight(1f)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text(
                                        f.counterparty.ifBlank { item.title },
                                        color = if (f.settled && f.entryType != "expense") palette.muted else Color.White,
                                        fontWeight = FontWeight.SemiBold,
                                        fontSize = 14.5.sp,
                                        textDecoration = if (f.settled && f.entryType != "expense") TextDecoration.LineThrough else TextDecoration.None,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    if (due != null) {
                                        val dueCol = when (due.second) {
                                            "overdue" -> palette.danger
                                            "soon" -> palette.amber
                                            else -> palette.muted
                                        }
                                        Surface(color = dueCol.copy(alpha = 0.16f), shape = RoundedCornerShape(6.dp)) {
                                            Text(due.first, color = dueCol, fontSize = 10.sp, fontFamily = FontFamily.Monospace, modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp))
                                        }
                                    }
                                }
                                Text(
                                    buildString {
                                        append(
                                            when (f.entryType) {
                                                "i-owe" -> "I owe"
                                                "cash" -> "Wallet cash"
                                                "expense" -> "Expense"
                                                else -> "Owes me"
                                            }
                                        )
                                        if (paid > 0.0 && !f.settled) append(" · Paid ${fmtMoney(paid, f.currency)} ($paidPct%)")
                                        if (f.note.isNotBlank()) append(" · ${f.note}")
                                    },
                                    color = palette.muted,
                                    fontSize = 11.5.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Spacer(Modifier.width(8.dp))
                            Text(
                                "${if (f.entryType == "i-owe" || f.entryType == "expense") "-" else if (f.entryType == "owed-to-me") "+" else ""}${fmtMoney(if (f.settled || f.entryType == "expense") f.amount else rem, f.currency)}",
                                color = accent,
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.Bold,
                                fontSize = 14.sp
                            )
                        }

                        if (paid > 0.0 && !f.settled) {
                            LinearProgressIndicator(
                                progress = { paidPct / 100f },
                                modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(3.dp)),
                                color = accent,
                                trackColor = palette.bg
                            )
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            if (!f.settled && f.entryType != "expense") {
                                OutlinedButton(
                                    onClick = { partialTarget = item; partialText = "" },
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                                ) {
                                    Text("+ Pay", fontSize = 11.5.sp, maxLines = 1)
                                }
                                Button(
                                    onClick = { settleItem(item, true) },
                                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                                ) {
                                    Text("Settled", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, maxLines = 1)
                                }
                            } else if (f.settled && f.entryType != "expense") {
                                OutlinedButton(
                                    onClick = { settleItem(item, false) },
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                                ) {
                                    Text("Reopen", fontSize = 11.5.sp, maxLines = 1)
                                }
                            }
                            Spacer(Modifier.weight(1f))
                            if (f.payments.isNotEmpty()) {
                                IconButton(onClick = { expandedHistoryId = if (histExpanded) null else item.id }, modifier = Modifier.size(34.dp)) {
                                    Icon(Icons.Default.History, contentDescription = "History", tint = palette.primary, modifier = Modifier.size(18.dp))
                                }
                            }
                            if (repo != null) {
                                IconButton(
                                    onClick = {
                                        if (f.receiptBlobId.isNotBlank()) {
                                            scope.launch {
                                                try {
                                                    val raw = withContext(Dispatchers.IO) { repo.readBlob(f.receiptBlobId) }
                                                    receiptPreviewBytes = raw
                                                } catch (_: Exception) {}
                                            }
                                        } else {
                                            receiptAttachItem = item
                                            receiptPicker.launch("image/*")
                                        }
                                    },
                                    modifier = Modifier.size(34.dp)
                                ) {
                                    Icon(
                                        if (f.receiptBlobId.isNotBlank()) Icons.Default.Image else Icons.Default.AddAPhoto,
                                        contentDescription = "Receipt photo",
                                        tint = if (f.receiptBlobId.isNotBlank()) palette.primary else palette.muted,
                                        modifier = Modifier.size(17.dp)
                                    )
                                }
                            }
                            IconButton(onClick = { onCopyText(stmt, "Statement") }, modifier = Modifier.size(34.dp)) {
                                Icon(Icons.Default.ContentCopy, contentDescription = "Copy", tint = palette.muted, modifier = Modifier.size(17.dp))
                            }
                            IconButton(onClick = { editTarget = item }, modifier = Modifier.size(34.dp)) {
                                Icon(Icons.Default.Edit, contentDescription = "Edit", tint = palette.muted, modifier = Modifier.size(17.dp))
                            }
                            IconButton(onClick = { onDeleteItem(item.id) }, modifier = Modifier.size(34.dp)) {
                                Icon(Icons.Default.DeleteOutline, contentDescription = "Trash", tint = palette.danger, modifier = Modifier.size(18.dp))
                            }
                        }

                        if (histExpanded && f.payments.isNotEmpty()) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(palette.bg)
                                    .padding(8.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Text("PAYMENT HISTORY (${f.payments.size})", color = palette.muted, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                                f.payments.forEach { p ->
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                        Text("+${fmtMoney(p.amount, f.currency)}", color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontSize = 11.5.sp)
                                        Text(p.at.take(10), color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 10.5.sp)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Partial Repayment Dialog
    val pt = partialTarget
    if (pt != null && pt.finance != null) {
        val remAmt = (pt.finance.amount - pt.finance.paidAmount).coerceAtLeast(0.0)
        AlertDialog(
            onDismissRequest = { partialTarget = null },
            containerColor = palette.panel,
            title = { Text("Record Partial Payment", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "Remaining for ${pt.finance.counterparty}: ${fmtMoney(remAmt, pt.finance.currency)}",
                        color = palette.muted,
                        fontSize = 13.sp
                    )
                    OutlinedTextField(
                        value = partialText,
                        onValueChange = { partialText = it },
                        label = { Text("Amount (${pt.finance.currency})") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        AssistChip(
                            onClick = { partialText = (remAmt / 2.0).toLong().coerceAtLeast(1L).toString() },
                            label = { Text("Pay Half", fontSize = 11.5.sp) }
                        )
                        AssistChip(
                            onClick = { partialText = remAmt.toLong().coerceAtLeast(1L).toString() },
                            label = { Text("Full", fontSize = 11.5.sp) }
                        )
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        val add = partialText.toDoubleOrNull() ?: 0.0
                        if (add > 0.0) {
                            val applied = add.coerceAtMost(remAmt)
                            val nextPaid = (pt.finance.paidAmount + applied).coerceAtMost(pt.finance.amount)
                            val payment = MvFinancePayment("pay-${UUID.randomUUID().toString().take(8)}", applied, Instant.now().toString())
                            onUpdateItem(
                                pt.copy(
                                    updatedAt = Instant.now().toString(),
                                    finance = pt.finance.copy(
                                        paidAmount = nextPaid,
                                        settled = nextPaid >= pt.finance.amount,
                                        payments = (listOf(payment) + pt.finance.payments).take(30)
                                    )
                                )
                            )
                        }
                        partialTarget = null
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                ) { Text("Save", fontWeight = FontWeight.Bold) }
            },
            dismissButton = {
                TextButton(onClick = { partialTarget = null }) { Text("Cancel", color = palette.muted) }
            }
        )
    }

    // Inline Edit Dialog
    val et = editTarget
    if (et != null && et.finance != null) {
        var eWho by remember(et.id) { mutableStateOf(et.finance.counterparty.ifBlank { et.title }) }
        var eAmt by remember(et.id) { mutableStateOf(et.finance.amount.toLong().toString()) }
        var eNote by remember(et.id) { mutableStateOf(et.finance.note) }
        AlertDialog(
            onDismissRequest = { editTarget = null },
            containerColor = palette.panel,
            title = { Text("Edit Entry", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = eWho, onValueChange = { eWho = it }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = eAmt, onValueChange = { eAmt = it }, label = { Text("Amount (${et.finance.currency})") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = eNote, onValueChange = { eNote = it }, label = { Text("Note") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        val amt = eAmt.toDoubleOrNull() ?: 0.0
                        if (eWho.isNotBlank() && amt > 0.0) {
                            onUpdateItem(
                                et.copy(
                                    title = eWho.trim(),
                                    notes = eNote.trim(),
                                    updatedAt = Instant.now().toString(),
                                    finance = et.finance.copy(
                                        counterparty = eWho.trim(),
                                        amount = amt,
                                        note = eNote.trim(),
                                        settled = if (et.finance.paidAmount >= amt) true else et.finance.settled
                                    )
                                )
                            )
                        }
                        editTarget = null
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                ) { Text("Save", fontWeight = FontWeight.Bold) }
            },
            dismissButton = {
                TextButton(onClick = { editTarget = null }) { Text("Cancel", color = palette.muted) }
            }
        )
    }

    // Offline USD -> IQD Rate Editor Dialog
    if (showRateDialog) {
        var rInput by remember { mutableStateOf(usdToIqdRate.toLong().toString()) }
        AlertDialog(
            onDismissRequest = { showRateDialog = false },
            containerColor = palette.panel,
            title = { Text("Offline Exchange Rate", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                OutlinedTextField(
                    value = rInput,
                    onValueChange = { rInput = it },
                    label = { Text("1 USD equals how many IQD?") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        val v = rInput.toDoubleOrNull()
                        if (v != null && v > 0.0) {
                            usdToIqdRate = v
                            finPrefs.edit().putFloat("usd_iqd_rate", v.toFloat()).apply()
                        }
                        showRateDialog = false
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black)
                ) { Text("Save Rate", fontWeight = FontWeight.Bold) }
            },
            dismissButton = {
                TextButton(onClick = { showRateDialog = false }) { Text("Cancel", color = palette.muted) }
            }
        )
    }

    // Encrypted Receipt Preview Modal (RAM-only)
    val recBytes = receiptPreviewBytes
    if (recBytes != null) {
        val bmp = remember(recBytes) { BitmapFactory.decodeByteArray(recBytes, 0, recBytes.size)?.asImageBitmap() }
        Dialog(
            onDismissRequest = { recBytes.fill(0); receiptPreviewBytes = null },
            properties = DialogProperties(usePlatformDefaultWidth = false)
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.92f))
                    .clickable { recBytes.fill(0); receiptPreviewBytes = null }
                    .padding(16.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("ENCRYPTED RECEIPT · DECRYPTED IN RAM", color = palette.primaryBright, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                    if (bmp != null) {
                        Image(bitmap = bmp, contentDescription = "Receipt", contentScale = ContentScale.Fit, modifier = Modifier.fillMaxWidth().heightIn(max = 520.dp).clip(RoundedCornerShape(12.dp)))
                    }
                    Button(
                        onClick = { recBytes.fill(0); receiptPreviewBytes = null },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color.Black)
                    ) { Text("Close", fontWeight = FontWeight.Bold) }
                }
            }
        }
    }
}
