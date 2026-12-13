package com.mv.vault.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogProperties
import com.mv.vault.crypto.MvVaultCrypto
import com.mv.vault.data.MvFolder
import com.mv.vault.data.MvItem
import com.mv.vault.data.MvPasswordPayload
import com.mv.vault.data.MvPersonPayload
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.util.UUID

private fun parseMobilePasswordCsv(csvText: String, existing: List<MvItem>): List<MvItem> {
    val clean = csvText.removePrefix("\uFEFF")
    val rows = mutableListOf<List<String>>()
    val row = mutableListOf<String>()
    val sb = StringBuilder()
    var inQuotes = false
    var i = 0
    while (i < clean.length) {
        val ch = clean[i]
        if (inQuotes) {
            if (ch == '"') {
                if (i + 1 < clean.length && clean[i + 1] == '"') { sb.append('"'); i++ }
                else inQuotes = false
            } else sb.append(ch)
        } else when (ch) {
            '"' -> inQuotes = true
            ',' -> { row.add(sb.toString()); sb.clear() }
            '\r', '\n' -> {
                if (ch == '\r' && i + 1 < clean.length && clean[i + 1] == '\n') i++
                row.add(sb.toString()); sb.clear()
                if (row.any { it.isNotBlank() }) rows.add(row.toList())
                row.clear()
            }
            else -> sb.append(ch)
        }
        i++
    }
    row.add(sb.toString())
    if (row.any { it.isNotBlank() }) rows.add(row.toList())
    if (rows.size < 2) return emptyList()

    val headers = rows[0].map { it.trim().lowercase() }
    fun col(vararg names: String): Int = headers.indexOfFirst { h -> names.any { h == it || h.contains(it) } }
    val nameIdx = col("name", "title", "service", "site")
    val urlIdx = col("url", "login_uri", "website", "uri")
    val userIdx = col("username", "login_username", "user", "email")
    val passIdx = col("password", "login_password", "pass")
    val noteIdx = col("note", "notes", "extra")
    val totpIdx = col("totp", "login_totp", "2fa")
    if (passIdx < 0 && userIdx < 0) return emptyList()

    val seen = existing.mapNotNull { it.password?.let { p -> "${p.service.lowercase()}|${p.username.lowercase()}|${p.password}" } }.toHashSet()
    val now = Instant.now().toString()
    val out = mutableListOf<MvItem>()
    for (r in 1 until rows.size) {
        val cols = rows[r]
        val rawName = if (nameIdx in cols.indices) cols[nameIdx].trim() else ""
        val rawUrl = if (urlIdx in cols.indices) cols[urlIdx].trim() else ""
        val rawUser = if (userIdx in cols.indices) cols[userIdx].trim() else ""
        val rawPass = if (passIdx in cols.indices) cols[passIdx].trim() else ""
        val rawNote = if (noteIdx in cols.indices) cols[noteIdx].trim() else ""
        val rawTotp = if (totpIdx in cols.indices) cols[totpIdx].trim() else ""
        if (rawPass.isBlank() && rawUser.isBlank()) continue
        val title = rawName.ifBlank { rawUrl.removePrefix("https://").removePrefix("http://").substringBefore("/").ifBlank { rawUser.ifBlank { "Imported Login" } } }.take(70)
        val key = "${title.lowercase()}|${rawUser.lowercase()}|$rawPass"
        if (!seen.add(key)) continue
        val totp = Regex("[?&]secret=([A-Z2-7=]+)", RegexOption.IGNORE_CASE).find(rawTotp)?.groupValues?.getOrNull(1)?.uppercase()
            ?: rawTotp.replace(Regex("\\s+"), "").uppercase().takeIf { Regex("^[A-Z2-7=]{8,}$").matches(it) } ?: ""
        out.add(
            MvItem(
                id = "csv-${UUID.randomUUID().toString().take(10)}",
                kind = "password",
                folderId = "fld-passwords",
                title = title,
                tags = listOf("imported-csv"),
                favorite = false,
                notes = rawNote,
                createdAt = now,
                updatedAt = now,
                password = MvPasswordPayload(
                    service = title,
                    username = rawUser,
                    email = if (rawUser.contains("@")) rawUser else "",
                    password = rawPass,
                    url = rawUrl,
                    category = "other",
                    totpSecret = totp
                )
            )
        )
    }
    return out
}

@Composable
fun PasswordsWorkspaceMobile(
    items: List<MvItem>,
    folders: List<MvFolder>,
    palette: MvPalette,
    onCopy: (String, String) -> Unit,
    onToggleFavorite: (String) -> Unit,
    onCreateItem: (MvItem) -> Unit,
    onUpdateItem: (MvItem) -> Unit,
    onDeleteItem: (String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var search by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf("All") }
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var genPwd by remember { mutableStateOf(MvVaultCrypto.generatePassword(20)) }
    var showGen by remember { mutableStateOf(false) }
    var revealedIds by remember { mutableStateOf(setOf<String>()) }
    var editingItem by remember { mutableStateOf<MvItem?>(null) }
    var creatingNew by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf<MvItem?>(null) }

    val csvLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val imported = withContext(Dispatchers.IO) {
                try {
                    val txt = context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() } ?: ""
                    parseMobilePasswordCsv(txt, items)
                } catch (_: Exception) { emptyList() }
            }
            imported.forEach { onCreateItem(it) }
        }
    }

    LaunchedEffect(Unit) {
        while (true) {
            delay(1000L)
            nowMs = System.currentTimeMillis()
        }
    }

    val filtered = remember(items, filter, search) {
        val q = search.trim().lowercase()
        items.filter { item ->
            val pwd = item.password ?: return@filter false
            val passFilter = when (filter) {
                "2FA" -> pwd.totpSecret.isNotBlank()
                "Weak" -> MvVaultCrypto.scorePassword(pwd.password).first < 60
                "Starred" -> item.favorite
                else -> true
            }
            if (!passFilter) return@filter false
            if (q.isEmpty()) return@filter true
            "${item.title} ${pwd.service} ${pwd.username} ${pwd.email} ${pwd.url} ${item.notes}"
                .lowercase().contains(q)
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Passwords", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 21.sp)
                        Text("${items.size}", color = palette.muted, fontSize = 14.sp, fontFamily = FontFamily.Monospace)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        OutlinedButton(
                            onClick = { csvLauncher.launch(arrayOf("text/*", "text/csv", "*/*")) },
                            shape = RoundedCornerShape(10.dp),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                            modifier = Modifier.heightIn(min = 42.dp)
                        ) {
                            Icon(Icons.Default.FileUpload, contentDescription = "Import CSV", tint = palette.accent, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(3.dp))
                            Text("CSV", color = Color.White, fontSize = 12.sp, maxLines = 1)
                        }
                        OutlinedButton(
                            onClick = { showGen = !showGen },
                            shape = RoundedCornerShape(10.dp),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                            modifier = Modifier.heightIn(min = 42.dp)
                        ) {
                            Icon(Icons.Default.AutoAwesome, contentDescription = null, tint = palette.primary, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(3.dp))
                            Text("Gen", color = Color.White, fontSize = 12.sp, maxLines = 1)
                        }
                        Button(
                            onClick = { creatingNew = true },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                            shape = RoundedCornerShape(10.dp),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                            modifier = Modifier.heightIn(min = 42.dp)
                        ) {
                            Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(3.dp))
                            Text("Add", fontWeight = FontWeight.Bold, fontSize = 12.5.sp, maxLines = 1)
                        }
                    }
                }
            }

            item {
                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = { Text("Search passwords, emails, sites...", color = palette.muted, fontSize = 14.sp) },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = palette.muted) },
                    trailingIcon = {
                        if (search.isNotEmpty()) {
                            IconButton(onClick = { search = "" }) {
                                Icon(Icons.Default.Close, contentDescription = "Clear", tint = palette.muted)
                            }
                        }
                    },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(8.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(listOf("All", "2FA", "Weak", "Starred")) { tab ->
                        FilterChip(
                            selected = filter == tab,
                            onClick = { filter = tab },
                            label = { Text(tab, fontSize = 13.sp) }
                        )
                    }
                }
            }

            item {
                AnimatedVisibility(visible = showGen) {
                    Surface(
                        color = palette.panel,
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.5f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(
                                genPwd,
                                color = palette.primaryBright,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 14.5.sp,
                                fontWeight = FontWeight.Bold
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = { genPwd = MvVaultCrypto.generatePassword(20) },
                                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                                ) { Text("Random", fontSize = 12.5.sp, fontWeight = FontWeight.Bold) }
                                OutlinedButton(onClick = { genPwd = MvVaultCrypto.generatePassphrase(4) }) {
                                    Text("Passphrase", fontSize = 12.5.sp, color = Color.White)
                                }
                                OutlinedButton(onClick = { onCopy(genPwd, "Generated Password") }) {
                                    Text("Copy", fontSize = 12.5.sp, color = palette.primary)
                                }
                            }
                        }
                    }
                }
            }

            if (filtered.isEmpty()) {
                item {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 40.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text("No passwords yet", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                        Text("Tap + Add to save a login.", color = palette.muted, fontSize = 13.sp)
                    }
                }
            } else {
                items(filtered, key = { it.id }) { item ->
                    val pwd = item.password!!
                    val (score, label) = MvVaultCrypto.scorePassword(pwd.password)
                    val strengthColor = when {
                        score >= 75 -> palette.primary
                        score >= 50 -> palette.amber
                        else -> palette.danger
                    }
                    val totp = if (pwd.totpSecret.isNotBlank()) MvVaultCrypto.generateTotp(pwd.totpSecret, nowMs) else null
                    val isRevealed = item.id in revealedIds
                    val accountLine = listOf(pwd.username, pwd.email).filter { it.isNotBlank() }.distinct().joinToString(" · ")

                    Surface(
                        color = palette.panel.copy(alpha = 0.94f),
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, if (item.favorite) palette.amber.copy(alpha = 0.45f) else palette.border),
                        modifier = Modifier.fillMaxWidth().animateContentSize()
                    ) {
                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        item.title,
                                        color = Color.White,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 16.5.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    if (accountLine.isNotBlank()) {
                                        Text(
                                            accountLine,
                                            color = palette.muted,
                                            fontSize = 13.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    if (pwd.url.isNotBlank()) {
                                        Text(
                                            pwd.url,
                                            color = palette.sky,
                                            fontSize = 12.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                }
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Surface(
                                        color = strengthColor.copy(alpha = 0.14f),
                                        shape = RoundedCornerShape(8.dp),
                                        border = BorderStroke(1.dp, strengthColor.copy(alpha = 0.4f))
                                    ) {
                                        Text(
                                            label,
                                            color = strengthColor,
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
                                        )
                                    }
                                    IconButton(
                                        onClick = { onToggleFavorite(item.id) },
                                        modifier = Modifier.size(36.dp)
                                    ) {
                                        Icon(
                                            if (item.favorite) Icons.Default.Star else Icons.Default.StarBorder,
                                            contentDescription = "Star",
                                            tint = if (item.favorite) palette.amber else palette.muted,
                                            modifier = Modifier.size(20.dp)
                                        )
                                    }
                                }
                            }

                            // Password Reveal / Hide Box (tap eye to inspect password!)
                            Surface(
                                color = palette.bg.copy(alpha = 0.8f),
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, if (isRevealed) palette.primary.copy(alpha = 0.5f) else palette.border),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(
                                        text = if (isRevealed) pwd.password.ifBlank { "(empty)" } else "•".repeat(pwd.password.length.coerceIn(8, 16)),
                                        color = if (isRevealed) palette.primaryBright else Color.White,
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = if (isRevealed) 14.5.sp else 16.sp,
                                        fontWeight = if (isRevealed) FontWeight.SemiBold else FontWeight.Normal,
                                        modifier = Modifier.weight(1f).clickable {
                                            revealedIds = if (isRevealed) revealedIds - item.id else revealedIds + item.id
                                        }
                                    )
                                    IconButton(
                                        onClick = {
                                            revealedIds = if (isRevealed) revealedIds - item.id else revealedIds + item.id
                                        },
                                        modifier = Modifier.size(38.dp)
                                    ) {
                                        Icon(
                                            if (isRevealed) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                            contentDescription = if (isRevealed) "Hide Password" else "Show Password",
                                            tint = if (isRevealed) palette.primary else palette.muted,
                                            modifier = Modifier.size(20.dp)
                                        )
                                    }
                                }
                            }

                            LinearProgressIndicator(
                                progress = { (score / 100f).coerceIn(0.05f, 1f) },
                                color = strengthColor,
                                trackColor = palette.bg,
                                modifier = Modifier.fillMaxWidth().height(3.5.dp).clip(RoundedCornerShape(4.dp))
                            )

                            if (totp != null) {
                                Surface(
                                    color = palette.primary.copy(alpha = 0.1f),
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.45f)),
                                    modifier = Modifier.fillMaxWidth().clickable { onCopy(totp.first, "2FA Code") }
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text(
                                            "${totp.first.substring(0, 3)} ${totp.first.substring(3)}",
                                            color = palette.primaryBright,
                                            fontFamily = FontFamily.Monospace,
                                            fontWeight = FontWeight.Bold,
                                            fontSize = 19.sp
                                        )
                                        Text("2FA · ${totp.second}s · Tap to copy", color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.5.sp)
                                    }
                                }
                            }

                            if (item.notes.isNotBlank()) {
                                Text(item.notes, color = palette.muted, fontSize = 12.5.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }

                            // Crisp Action Row: Copy Password, Copy User, Edit, Delete
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Button(
                                    onClick = { onCopy(pwd.password, "Password") },
                                    colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                                    modifier = Modifier.weight(1f).heightIn(min = 42.dp)
                                ) {
                                    Icon(Icons.Default.ContentCopy, contentDescription = null, modifier = Modifier.size(15.dp))
                                    Spacer(Modifier.width(5.dp))
                                    Text("Copy", fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 1)
                                }
                                val userCopy = pwd.username.ifBlank { pwd.email }
                                if (userCopy.isNotBlank()) {
                                    OutlinedButton(
                                        onClick = { onCopy(userCopy, "Username") },
                                        shape = RoundedCornerShape(10.dp),
                                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                                        modifier = Modifier.heightIn(min = 42.dp)
                                    ) {
                                        Text("User", fontSize = 13.sp, color = Color.White, maxLines = 1)
                                    }
                                }
                                IconButton(
                                    onClick = { editingItem = item },
                                    modifier = Modifier.size(42.dp)
                                ) {
                                    Icon(Icons.Default.Edit, contentDescription = "Edit Password", tint = palette.sky, modifier = Modifier.size(19.dp))
                                }
                                IconButton(
                                    onClick = { confirmDelete = item },
                                    modifier = Modifier.size(42.dp)
                                ) {
                                    Icon(Icons.Default.DeleteOutline, contentDescription = "Delete Password", tint = palette.danger, modifier = Modifier.size(20.dp))
                                }
                            }
                        }
                    }
                }
            }
        }

        // Create / Edit Password Dialog
        if (creatingNew || editingItem != null) {
            PasswordEditorDialog(
                existing = editingItem,
                folders = folders,
                palette = palette,
                onSave = { saved ->
                    if (editingItem != null) onUpdateItem(saved) else onCreateItem(saved)
                    creatingNew = false
                    editingItem = null
                },
                onDismiss = {
                    creatingNew = false
                    editingItem = null
                }
            )
        }

        val toDel = confirmDelete
        if (toDel != null) {
            AlertDialog(
                onDismissRequest = { confirmDelete = null },
                containerColor = palette.panel,
                title = { Text("Delete Password?", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp) },
                text = { Text("Permanently remove \"${toDel.title}\" from your encrypted vault?", color = palette.muted, fontSize = 14.sp) },
                confirmButton = {
                    Button(
                        onClick = {
                            onDeleteItem(toDel.id)
                            confirmDelete = null
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.danger, contentColor = Color.White)
                    ) { Text("Delete", fontWeight = FontWeight.Bold) }
                },
                dismissButton = {
                    TextButton(onClick = { confirmDelete = null }) { Text("Cancel", color = palette.muted) }
                }
            )
        }
    }
}

@Composable
private fun PasswordEditorDialog(
    existing: MvItem?,
    folders: List<MvFolder>,
    palette: MvPalette,
    onSave: (MvItem) -> Unit,
    onDismiss: () -> Unit
) {
    val cur = existing?.password
    var title by remember { mutableStateOf(existing?.title ?: "") }
    var username by remember { mutableStateOf(cur?.username ?: "") }
    var email by remember { mutableStateOf(cur?.email ?: "") }
    var password by remember { mutableStateOf(cur?.password ?: "") }
    var url by remember { mutableStateOf(cur?.url ?: "") }
    var totp by remember { mutableStateOf(cur?.totpSecret ?: "") }
    var notes by remember { mutableStateOf(existing?.notes ?: "") }
    var folderId by remember { mutableStateOf<String?>(existing?.folderId ?: "fld-passwords") }
    var showPwd by remember { mutableStateOf(true) }

    AlertDialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
        modifier = Modifier.fillMaxWidth(0.93f),
        containerColor = palette.panel,
        title = {
            Text(
                if (existing != null) "Edit Password" else "Add Password",
                color = Color.White,
                fontWeight = FontWeight.Bold,
                fontSize = 19.sp
            )
        },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                var showMore by remember { mutableStateOf(existing != null) }
                if (existing == null) {
                    val quickSites = listOf(
                        "Instagram" to "https://www.instagram.com/accounts/login/",
                        "Facebook" to "https://www.facebook.com/login/",
                        "Gmail" to "https://accounts.google.com/",
                        "GitHub" to "https://github.com/login",
                        "Discord" to "https://discord.com/login"
                    )
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(quickSites) { (name, siteUrl) ->
                            FilterChip(
                                selected = title.equals(name, ignoreCase = true),
                                onClick = { title = name; url = siteUrl },
                                label = { Text(name, fontSize = 12.sp) }
                            )
                        }
                    }
                }
                OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("App or Website") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = username, onValueChange = { username = it }, label = { Text("Username or Email") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text("Password") },
                    singleLine = true,
                    visualTransformation = if (showPwd) VisualTransformation.None else PasswordVisualTransformation(),
                    trailingIcon = {
                        Row {
                            IconButton(onClick = { showPwd = !showPwd }) {
                                Icon(if (showPwd) Icons.Default.VisibilityOff else Icons.Default.Visibility, contentDescription = null, tint = palette.muted)
                            }
                            IconButton(onClick = { password = MvVaultCrypto.generatePassword(20) }) {
                                Icon(Icons.Default.Refresh, contentDescription = "Generate", tint = palette.primary)
                            }
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                )
                TextButton(
                    onClick = { showMore = !showMore },
                    contentPadding = PaddingValues(0.dp)
                ) {
                    Text(
                        if (showMore) "Hide extra options" else "+ More options (URL, 2FA, Notes, Folder)",
                        color = palette.primary,
                        fontSize = 12.5.sp
                    )
                }
                if (showMore) {
                    OutlinedTextField(value = email, onValueChange = { email = it }, label = { Text("Secondary Email (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = url, onValueChange = { url = it }, label = { Text("Website URL (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = totp, onValueChange = { totp = it.uppercase() }, label = { Text("2FA Secret Key (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = notes, onValueChange = { notes = it }, label = { Text("Notes (optional)") }, minLines = 2, modifier = Modifier.fillMaxWidth())

                    if (folders.isNotEmpty()) {
                        Text("Folder", color = palette.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            item {
                                FilterChip(selected = folderId == null, onClick = { folderId = null }, label = { Text("None", fontSize = 12.sp) })
                            }
                            items(folders) { f ->
                                FilterChip(selected = folderId == f.id, onClick = { folderId = f.id }, label = { Text(f.name, fontSize = 12.sp) })
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val now = Instant.now().toString()
                    val t = title.trim().ifBlank { "Untitled Login" }
                    val payload = MvPasswordPayload(
                        service = t,
                        username = username.trim(),
                        email = email.trim(),
                        password = password,
                        url = url.trim(),
                        category = cur?.category ?: "other",
                        totpSecret = totp.trim()
                    )
                    val saved = if (existing != null) {
                        existing.copy(title = t, folderId = folderId, notes = notes.trim(), updatedAt = now, password = payload)
                    } else {
                        MvItem(
                            id = "itm-${UUID.randomUUID().toString().take(12)}",
                            kind = "password",
                            folderId = folderId,
                            title = t,
                            tags = emptyList(),
                            favorite = false,
                            notes = notes.trim(),
                            createdAt = now,
                            updatedAt = now,
                            password = payload
                        )
                    }
                    onSave(saved)
                },
                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
            ) { Text("Save", fontWeight = FontWeight.Bold) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = palette.muted) } }
    )
}

@Composable
fun PeopleWorkspaceMobile(
    items: List<MvItem>,
    folders: List<MvFolder>,
    palette: MvPalette,
    onCopy: (String, String) -> Unit,
    onCreateItem: (MvItem) -> Unit,
    onUpdateItem: (MvItem) -> Unit,
    onDeleteItem: (String) -> Unit
) {
    var search by remember { mutableStateOf("") }
    var relFilter by remember { mutableStateOf("All") }
    var editingPerson by remember { mutableStateOf<MvItem?>(null) }
    var creatingNew by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf<MvItem?>(null) }

    val filtered = remember(items, relFilter, search) {
        val q = search.trim().lowercase()
        items.filter { item ->
            val p = item.person ?: return@filter false
            val passRel = relFilter == "All" || p.relationship.contains(relFilter, ignoreCase = true)
            if (!passRel) return@filter false
            if (q.isEmpty()) return@filter true
            "${item.title} ${p.fullName} ${p.relationship} ${p.organization} ${p.phones.joinToString(" ")} ${p.emails.joinToString(" ")} ${item.notes}"
                .lowercase().contains(q)
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("People", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 21.sp)
                        Text("${items.size}", color = palette.muted, fontSize = 14.sp, fontFamily = FontFamily.Monospace)
                    }
                    Button(
                        onClick = { creatingNew = true },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.heightIn(min = 42.dp)
                    ) {
                        Icon(Icons.Default.PersonAdd, contentDescription = null, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("Add", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                    }
                }
            }

            item {
                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = { Text("Search people, phone, email...", color = palette.muted, fontSize = 14.sp) },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = palette.muted) },
                    trailingIcon = {
                        if (search.isNotEmpty()) {
                            IconButton(onClick = { search = "" }) {
                                Icon(Icons.Default.Close, contentDescription = "Clear", tint = palette.muted)
                            }
                        }
                    },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(8.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(listOf("All", "Family", "Friends", "Work", "VIP")) { g ->
                        FilterChip(selected = relFilter == g, onClick = { relFilter = g }, label = { Text(g, fontSize = 13.sp) })
                    }
                }
            }

            if (filtered.isEmpty()) {
                item {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 40.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text("No contacts yet", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                        Text("Tap + Add to save a private contact.", color = palette.muted, fontSize = 13.sp)
                    }
                }
            } else {
                items(filtered, key = { it.id }) { item ->
                    val p = item.person!!
                    Surface(
                        color = palette.panel.copy(alpha = 0.94f),
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(p.fullName.ifBlank { item.title }, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.5.sp)
                                    if (p.relationship.isNotBlank() || p.organization.isNotBlank()) {
                                        Text(
                                            listOf(p.relationship, p.organization).filter { it.isNotBlank() }.joinToString(" · "),
                                            color = palette.sky,
                                            fontSize = 13.sp
                                        )
                                    }
                                }
                                Row {
                                    IconButton(onClick = { editingPerson = item }, modifier = Modifier.size(38.dp)) {
                                        Icon(Icons.Default.Edit, contentDescription = "Edit Person", tint = palette.sky, modifier = Modifier.size(19.dp))
                                    }
                                    IconButton(onClick = { confirmDelete = item }, modifier = Modifier.size(38.dp)) {
                                        Icon(Icons.Default.DeleteOutline, contentDescription = "Delete Person", tint = palette.danger, modifier = Modifier.size(20.dp))
                                    }
                                }
                            }

                            p.phones.forEach { ph ->
                                Row(
                                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(palette.bg.copy(alpha = 0.65f)).clickable { onCopy(ph, "Phone") }.padding(12.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(ph, color = Color.White, fontSize = 14.sp, fontFamily = FontFamily.Monospace)
                                    Icon(Icons.Default.ContentCopy, contentDescription = null, tint = palette.primary, modifier = Modifier.size(17.dp))
                                }
                            }
                            p.emails.forEach { em ->
                                Row(
                                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(palette.bg.copy(alpha = 0.65f)).clickable { onCopy(em, "Email") }.padding(12.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(em, color = Color.White, fontSize = 14.sp)
                                    Icon(Icons.Default.ContentCopy, contentDescription = null, tint = palette.sky, modifier = Modifier.size(17.dp))
                                }
                            }
                            if (item.notes.isNotBlank()) {
                                Text(item.notes, color = palette.muted, fontSize = 13.sp)
                            }
                        }
                    }
                }
            }
        }

        if (creatingNew || editingPerson != null) {
            PersonEditorDialog(
                existing = editingPerson,
                folders = folders,
                palette = palette,
                onSave = { saved ->
                    if (editingPerson != null) onUpdateItem(saved) else onCreateItem(saved)
                    creatingNew = false
                    editingPerson = null
                },
                onDismiss = {
                    creatingNew = false
                    editingPerson = null
                }
            )
        }

        val toDel = confirmDelete
        if (toDel != null) {
            AlertDialog(
                onDismissRequest = { confirmDelete = null },
                containerColor = palette.panel,
                title = { Text("Delete Contact?", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp) },
                text = { Text("Permanently remove \"${toDel.title}\" from your vault?", color = palette.muted, fontSize = 14.sp) },
                confirmButton = {
                    Button(
                        onClick = {
                            onDeleteItem(toDel.id)
                            confirmDelete = null
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.danger, contentColor = Color.White)
                    ) { Text("Delete", fontWeight = FontWeight.Bold) }
                },
                dismissButton = {
                    TextButton(onClick = { confirmDelete = null }) { Text("Cancel", color = palette.muted) }
                }
            )
        }
    }
}

@Composable
private fun PersonEditorDialog(
    existing: MvItem?,
    folders: List<MvFolder>,
    palette: MvPalette,
    onSave: (MvItem) -> Unit,
    onDismiss: () -> Unit
) {
    val cur = existing?.person
    var fullName by remember { mutableStateOf(cur?.fullName ?: existing?.title ?: "") }
    var relationship by remember { mutableStateOf(cur?.relationship ?: "") }
    var organization by remember { mutableStateOf(cur?.organization ?: "") }
    var phones by remember { mutableStateOf(cur?.phones?.joinToString(", ") ?: "") }
    var emails by remember { mutableStateOf(cur?.emails?.joinToString(", ") ?: "") }
    var notes by remember { mutableStateOf(existing?.notes ?: "") }
    var folderId by remember { mutableStateOf<String?>(existing?.folderId ?: "fld-people") }

    AlertDialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
        modifier = Modifier.fillMaxWidth(0.93f),
        containerColor = palette.panel,
        title = {
            Text(
                if (existing != null) "Edit Contact" else "Add Contact",
                color = Color.White,
                fontWeight = FontWeight.Bold,
                fontSize = 19.sp
            )
        },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                OutlinedTextField(value = fullName, onValueChange = { fullName = it }, label = { Text("Full Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = relationship, onValueChange = { relationship = it }, label = { Text("Group / Relationship (Family, Work...)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = organization, onValueChange = { organization = it }, label = { Text("Company / Organization") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = phones, onValueChange = { phones = it }, label = { Text("Phone(s) (comma separated)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = emails, onValueChange = { emails = it }, label = { Text("Email(s) (comma separated)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = notes, onValueChange = { notes = it }, label = { Text("Notes") }, minLines = 2, modifier = Modifier.fillMaxWidth())

                if (folders.isNotEmpty()) {
                    Text("Folder", color = palette.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        item {
                            FilterChip(selected = folderId == null, onClick = { folderId = null }, label = { Text("None", fontSize = 12.sp) })
                        }
                        items(folders) { f ->
                            FilterChip(selected = folderId == f.id, onClick = { folderId = f.id }, label = { Text(f.name, fontSize = 12.sp) })
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val now = Instant.now().toString()
                    val name = fullName.trim().ifBlank { "Unnamed Contact" }
                    val payload = MvPersonPayload(
                        fullName = name,
                        relationship = relationship.trim(),
                        organization = organization.trim(),
                        phones = phones.split(",").map { it.trim() }.filter { it.isNotBlank() },
                        emails = emails.split(",").map { it.trim() }.filter { it.isNotBlank() }
                    )
                    val saved = if (existing != null) {
                        existing.copy(title = name, folderId = folderId, notes = notes.trim(), updatedAt = now, person = payload)
                    } else {
                        MvItem(
                            id = "itm-${UUID.randomUUID().toString().take(12)}",
                            kind = "person",
                            folderId = folderId,
                            title = name,
                            tags = emptyList(),
                            favorite = false,
                            notes = notes.trim(),
                            createdAt = now,
                            updatedAt = now,
                            person = payload
                        )
                    }
                    onSave(saved)
                },
                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
            ) { Text("Save", fontWeight = FontWeight.Bold) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = palette.muted) } }
    )
}
