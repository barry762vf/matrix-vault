package com.mv.vault.ui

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
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mv.vault.data.MvItem
import com.mv.vault.data.MvNotePayload
import java.time.Instant
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.UUID

private val UNCHECKED_REGEX = Regex("^\\s*-\\s*\\[\\s\\]\\s*(.*)$")
private val CHECKED_REGEX = Regex("^\\s*-\\s*\\[[xX]\\]\\s*(.*)$")

private fun countChecklistStats(content: String): Pair<Int, Int> {
    var done = 0
    var total = 0
    for (line in content.split("\n")) {
        if (CHECKED_REGEX.matches(line)) {
            done++
            total++
        } else if (UNCHECKED_REGEX.matches(line)) {
            total++
        }
    }
    return done to total
}

private fun extractChecklistText(content: String): String {
    return content.split("\n").filter {
        CHECKED_REGEX.matches(it) || UNCHECKED_REGEX.matches(it)
    }.joinToString("\n")
}

@Composable
fun NotesWorkspaceMobile(
    items: List<MvItem>,
    palette: MvPalette,
    onCreateNote: (MvItem) -> Unit,
    onUpdateItem: (MvItem) -> Unit,
    onDeleteItem: (String) -> Unit,
    onDuplicateItem: (MvItem) -> Unit,
    onCopyText: (String, String) -> Unit
) {
    var search by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf("All") }
    var activeNoteId by remember { mutableStateOf<String?>(null) }
    var startInEditMode by remember { mutableStateOf(false) }
    var confirmDeleteNote by remember { mutableStateOf<MvItem?>(null) }

    val filtered = remember(items, search, filter) {
        val q = search.trim().lowercase()
        items.filter { item ->
            val note = item.note ?: return@filter false
            val stats = countChecklistStats(note.content)
            val passFilter = when (filter) {
                "Starred" -> item.favorite
                "Checklists" -> stats.second > 0
                else -> true
            }
            if (!passFilter) return@filter false
            if (q.isEmpty()) return@filter true
            "${item.title} ${note.content} ${item.tags.joinToString(" ")}".lowercase().contains(q)
        }
    }

    val openNote = activeNoteId?.let { id -> items.firstOrNull { it.id == id } }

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
                    Column {
                        Text(
                            "Encrypted Notes",
                            color = Color.White,
                            fontWeight = FontWeight.Bold,
                            fontSize = 20.sp
                        )
                        Text(
                            "${items.size} note(s) · Zero-knowledge RAM editor",
                            color = palette.muted,
                            fontSize = 12.sp
                        )
                    }
                    Button(
                        onClick = {
                            val now = Instant.now().toString()
                            val newNote = MvItem(
                                id = "itm-${UUID.randomUUID().toString().take(12)}",
                                kind = "note",
                                folderId = "fld-docs",
                                title = "Untitled Note",
                                tags = emptyList(),
                                favorite = false,
                                notes = "",
                                createdAt = now,
                                updatedAt = now,
                                note = MvNotePayload("", "markdown")
                            )
                            onCreateNote(newNote)
                            activeNoteId = newNote.id
                            startInEditMode = true
                        },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = palette.primary,
                            contentColor = Color(0xFF04120A)
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.heightIn(min = 44.dp)
                    ) {
                        Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("New Note", fontWeight = FontWeight.Bold, fontSize = 13.5.sp, maxLines = 1)
                    }
                }
            }

            item {
                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = { Text("Search notes, checklists, tags...", color = palette.muted, fontSize = 14.sp) },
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
                    items(listOf("All", "Starred", "Checklists")) { tab ->
                        FilterChip(
                            selected = filter == tab,
                            onClick = { filter = tab },
                            label = { Text(tab, fontSize = 13.sp) }
                        )
                    }
                }
            }

            if (filtered.isEmpty()) {
                item {
                    Surface(
                        color = palette.panel.copy(alpha = 0.85f),
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(28.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Icon(Icons.Default.Description, contentDescription = null, tint = palette.primary, modifier = Modifier.size(36.dp))
                            Text("No matching notes", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                            Text(
                                "Tap + New Note above to write encrypted markdown notes or checklists.",
                                color = palette.muted,
                                fontSize = 13.5.sp
                            )
                        }
                    }
                }
            } else {
                items(filtered, key = { it.id }) { item ->
                    val note = item.note!!
                    val lines = note.content.split("\n")
                    val (doneCount, totalTasks) = countChecklistStats(note.content)
                    val dateLabel = item.updatedAt.take(10).ifBlank { "Today" }

                    Surface(
                        color = palette.panel.copy(alpha = 0.94f),
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(
                            1.dp,
                            if (item.favorite) palette.amber.copy(alpha = 0.45f) else palette.border
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                activeNoteId = item.id
                                startInEditMode = false
                            }
                    ) {
                        Column(
                            modifier = Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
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
                                    Text(
                                        dateLabel,
                                        color = palette.muted,
                                        fontSize = 11.5.sp,
                                        fontFamily = FontFamily.Monospace
                                    )
                                }
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    if (totalTasks > 0) {
                                        Surface(
                                            color = palette.primary.copy(alpha = 0.14f),
                                            shape = RoundedCornerShape(8.dp),
                                            border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.4f))
                                        ) {
                                            Text(
                                                "$doneCount/$totalTasks",
                                                color = palette.primaryBright,
                                                fontFamily = FontFamily.Monospace,
                                                fontSize = 11.5.sp,
                                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                            )
                                        }
                                        Spacer(Modifier.width(4.dp))
                                    }
                                    IconButton(
                                        onClick = { onUpdateItem(item.copy(favorite = !item.favorite)) },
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

                            if (totalTasks > 0) {
                                LinearProgressIndicator(
                                    progress = { doneCount.toFloat() / totalTasks.coerceAtLeast(1) },
                                    color = palette.primary,
                                    trackColor = palette.bg,
                                    modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(4.dp))
                                )
                            }

                            if (item.tags.isNotEmpty()) {
                                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    items(item.tags.take(5)) { tag ->
                                        Surface(
                                            color = palette.bg.copy(alpha = 0.7f),
                                            shape = RoundedCornerShape(6.dp),
                                            border = BorderStroke(1.dp, palette.border)
                                        ) {
                                            Text(
                                                "#$tag",
                                                color = palette.sky,
                                                fontSize = 11.5.sp,
                                                fontFamily = FontFamily.Monospace,
                                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
                                            )
                                        }
                                    }
                                }
                            }

                            val previewLines = lines.mapIndexedNotNull { idx, raw ->
                                if (raw.isBlank()) null else idx to raw
                            }.take(4)

                            if (previewLines.isEmpty()) {
                                Text(
                                    "Empty note — tap to write",
                                    color = palette.muted,
                                    fontSize = 13.5.sp
                                )
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    previewLines.forEach { (idx, line) ->
                                        val unchecked = UNCHECKED_REGEX.find(line)
                                        val checked = CHECKED_REGEX.find(line)
                                        if (unchecked != null || checked != null) {
                                            val isDone = checked != null
                                            val label = (checked ?: unchecked)!!.groupValues[1]
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                modifier = Modifier.fillMaxWidth().clickable {
                                                    val nextLines = lines.toMutableList()
                                                    nextLines[idx] = if (isDone) "- [ ] $label" else "- [x] $label"
                                                    onUpdateItem(item.copy(note = note.copy(content = nextLines.joinToString("\n"))))
                                                }
                                            ) {
                                                Checkbox(checked = isDone, onCheckedChange = null, modifier = Modifier.size(30.dp))
                                                Spacer(Modifier.width(4.dp))
                                                Text(
                                                    label,
                                                    color = if (isDone) palette.muted else Color.White,
                                                    textDecoration = if (isDone) TextDecoration.LineThrough else TextDecoration.None,
                                                    fontSize = 14.sp,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            }
                                        } else {
                                            Text(
                                                line.removePrefix("# ").removePrefix("## ").trim(),
                                                color = palette.text,
                                                fontSize = 14.sp,
                                                lineHeight = 20.sp,
                                                maxLines = 2,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }
                                }
                            }

                            HorizontalDivider(color = palette.border)

                            // Crisp Action Row: Edit, Copy, Duplicate, Delete
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                OutlinedButton(
                                    onClick = {
                                        activeNoteId = item.id
                                        startInEditMode = true
                                    },
                                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.5f)),
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                                    modifier = Modifier.weight(1f).heightIn(min = 42.dp)
                                ) {
                                    Icon(Icons.Default.Edit, contentDescription = null, tint = palette.primary, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.width(5.dp))
                                    Text("Edit", color = Color.White, fontSize = 13.sp, maxLines = 1)
                                }
                                OutlinedButton(
                                    onClick = {
                                        val copyText = if (note.content.isNotBlank()) "${item.title}\n\n${note.content}" else item.title
                                        onCopyText(copyText, "Note")
                                    },
                                    border = BorderStroke(1.dp, palette.sky.copy(alpha = 0.5f)),
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                                    modifier = Modifier.weight(1f).heightIn(min = 42.dp)
                                ) {
                                    Icon(Icons.Default.ContentCopy, contentDescription = null, tint = palette.sky, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.width(5.dp))
                                    Text("Copy", color = Color.White, fontSize = 13.sp, maxLines = 1)
                                }
                                IconButton(
                                    onClick = { onDuplicateItem(item) },
                                    modifier = Modifier.size(42.dp)
                                ) {
                                    Icon(Icons.Default.FileCopy, contentDescription = "Duplicate Note", tint = palette.muted, modifier = Modifier.size(19.dp))
                                }
                                IconButton(
                                    onClick = { confirmDeleteNote = item },
                                    modifier = Modifier.size(42.dp)
                                ) {
                                    Icon(Icons.Default.DeleteOutline, contentDescription = "Delete Note", tint = palette.danger, modifier = Modifier.size(20.dp))
                                }
                            }
                        }
                    }
                }
            }
        }

        // Full-Screen Note Reader & Editor Overlay
        if (openNote != null) {
            NoteReaderEditorOverlay(
                item = openNote,
                initialEditMode = startInEditMode,
                palette = palette,
                onSave = { updated -> onUpdateItem(updated) },
                onCopyText = onCopyText,
                onDuplicate = {
                    onDuplicateItem(openNote)
                    activeNoteId = null
                },
                onDelete = {
                    confirmDeleteNote = openNote
                },
                onClose = { activeNoteId = null }
            )
        }

        // Delete Confirmation Dialog
        val toDel = confirmDeleteNote
        if (toDel != null) {
            AlertDialog(
                onDismissRequest = { confirmDeleteNote = null },
                containerColor = palette.panel,
                title = { Text("Delete Encrypted Note?", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp) },
                text = { Text("Permanently remove \"${toDel.title}\" from your vault?", color = palette.muted, fontSize = 14.sp) },
                confirmButton = {
                    Button(
                        onClick = {
                            if (activeNoteId == toDel.id) activeNoteId = null
                            onDeleteItem(toDel.id)
                            confirmDeleteNote = null
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.danger, contentColor = Color.White)
                    ) { Text("Delete", fontWeight = FontWeight.Bold) }
                },
                dismissButton = {
                    TextButton(onClick = { confirmDeleteNote = null }) { Text("Cancel", color = palette.muted) }
                }
            )
        }
    }
}

@Composable
private fun NoteReaderEditorOverlay(
    item: MvItem,
    initialEditMode: Boolean,
    palette: MvPalette,
    onSave: (MvItem) -> Unit,
    onCopyText: (String, String) -> Unit,
    onDuplicate: () -> Unit,
    onDelete: () -> Unit,
    onClose: () -> Unit
) {
    val note = item.note ?: MvNotePayload("")
    var isEditing by remember(item.id) { mutableStateOf(initialEditMode) }
    var draftTitle by remember(item.id) { mutableStateOf(item.title) }
    var draftContent by remember(item.id) { mutableStateOf(note.content) }
    var draftTagsText by remember(item.id) { mutableStateOf(item.tags.joinToString(", ")) }
    var newTaskInput by remember { mutableStateOf("") }

    // Keep reader synchronized when live checkbox updates occur
    LaunchedEffect(item.note?.content) {
        if (!isEditing) {
            draftContent = item.note?.content ?: ""
        }
    }

    fun commitChanges() {
        val parsedTags = draftTagsText.split(",")
            .map { it.trim().removePrefix("#") }
            .filter { it.isNotBlank() }
        onSave(
            item.copy(
                title = draftTitle.trim().ifBlank { "Untitled Note" },
                tags = parsedTags,
                note = note.copy(content = draftContent)
            )
        )
    }

    val currentContent = if (isEditing) draftContent else note.content
    val wordCount = remember(currentContent) {
        currentContent.trim().split(Regex("\\s+")).count { it.isNotBlank() }
    }
    val (doneCount, totalTasks) = remember(currentContent) { countChecklistStats(currentContent) }

    Surface(
        color = palette.bg,
        modifier = Modifier.fillMaxSize().imePadding()
    ) {
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            // Top Bar
            Surface(color = palette.panel, border = BorderStroke(1.dp, palette.border)) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = {
                            if (isEditing) commitChanges()
                            onClose()
                        }) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                        }
                        FilterChip(
                            selected = isEditing,
                            onClick = {
                                if (isEditing) {
                                    commitChanges()
                                    isEditing = false
                                } else {
                                    draftTitle = item.title
                                    draftContent = note.content
                                    draftTagsText = item.tags.joinToString(", ")
                                    isEditing = true
                                }
                            },
                            label = {
                                Text(if (isEditing) "Editing" else "Read Mode", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                            },
                            leadingIcon = {
                                Icon(
                                    if (isEditing) Icons.Default.Visibility else Icons.Default.Edit,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        )
                    }

                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                        IconButton(onClick = { onSave(item.copy(favorite = !item.favorite)) }) {
                            Icon(
                                if (item.favorite) Icons.Default.Star else Icons.Default.StarBorder,
                                contentDescription = "Star",
                                tint = if (item.favorite) palette.amber else palette.muted
                            )
                        }
                        IconButton(onClick = {
                            val txt = if (currentContent.isNotBlank()) "${draftTitle.ifBlank { item.title }}\n\n$currentContent" else item.title
                            onCopyText(txt, "Full Note")
                        }) {
                            Icon(Icons.Default.ContentCopy, contentDescription = "Copy Note", tint = palette.sky)
                        }
                        if (isEditing) {
                            Button(
                                onClick = {
                                    commitChanges()
                                    isEditing = false
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                                shape = RoundedCornerShape(10.dp),
                                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                            ) {
                                Text("Save", fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                            }
                        }
                    }
                }
            }

            if (isEditing) {
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .verticalScroll(rememberScrollState())
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    OutlinedTextField(
                        value = draftTitle,
                        onValueChange = { draftTitle = it },
                        label = { Text("Note Title") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = draftTagsText,
                        onValueChange = { draftTagsText = it },
                        label = { Text("Tags (comma separated)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )

                    // Markdown Quick-Insert Bar
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val stamp = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))
                        val snippets = listOf(
                            "+ Task" to "\n- [ ] ",
                            "Bullet" to "\n- ",
                            "# Heading" to "\n## ",
                            "**Bold**" to "**text**",
                            "Code" to "\n```\n\n```",
                            "Divider" to "\n---\n",
                            "Timestamp" to "\n[$stamp] "
                        )
                        items(snippets) { (label, snip) ->
                            AssistChip(
                                onClick = {
                                    draftContent = if (draftContent.isEmpty()) snip.trimStart('\n') else draftContent + snip
                                },
                                label = { Text(label, fontSize = 12.5.sp, fontFamily = FontFamily.Monospace) }
                            )
                        }
                    }

                    OutlinedTextField(
                        value = draftContent,
                        onValueChange = { draftContent = it },
                        label = { Text("Encrypted Content (Markdown & Checklists)") },
                        minLines = 12,
                        textStyle = LocalTextStyle.current.copy(
                            fontSize = 15.sp,
                            lineHeight = 22.sp,
                            fontFamily = FontFamily.Monospace
                        ),
                        modifier = Modifier.fillMaxWidth()
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            "$wordCount words · ${draftContent.length} chars",
                            color = palette.muted,
                            fontSize = 12.sp,
                            fontFamily = FontFamily.Monospace
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            TextButton(onClick = onDuplicate) {
                                Text("Duplicate", color = palette.sky, fontSize = 13.sp)
                            }
                            TextButton(onClick = onDelete) {
                                Text("Delete", color = palette.danger, fontSize = 13.sp)
                            }
                        }
                    }
                }
            } else {
                // Interactive Read + Checklist Mode
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .verticalScroll(rememberScrollState())
                        .padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(item.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 22.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            "$wordCount words · ${note.content.length} chars",
                            color = palette.muted,
                            fontSize = 12.sp,
                            fontFamily = FontFamily.Monospace
                        )
                        if (totalTasks > 0) {
                            Text(
                                "· $doneCount/$totalTasks tasks done",
                                color = palette.primary,
                                fontSize = 12.sp,
                                fontFamily = FontFamily.Monospace
                            )
                        }
                    }

                    HorizontalDivider(color = palette.border)

                    val lines = note.content.split("\n")
                    if (note.content.isBlank()) {
                        Text(
                            "This encrypted note is empty. Tap Read Mode pill or Edit Note below to write.",
                            color = palette.muted,
                            fontSize = 14.5.sp
                        )
                    } else {
                        lines.forEachIndexed { idx, line ->
                            val unchecked = UNCHECKED_REGEX.find(line)
                            val checked = CHECKED_REGEX.find(line)
                            when {
                                unchecked != null || checked != null -> {
                                    val isDone = checked != null
                                    val label = (checked ?: unchecked)!!.groupValues[1]
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(8.dp))
                                            .clickable {
                                                val next = lines.toMutableList()
                                                next[idx] = if (isDone) "- [ ] $label" else "- [x] $label"
                                                onSave(item.copy(note = note.copy(content = next.joinToString("\n"))))
                                            }
                                            .padding(vertical = 4.dp)
                                    ) {
                                        Checkbox(checked = isDone, onCheckedChange = null)
                                        Spacer(Modifier.width(4.dp))
                                        Text(
                                            label,
                                            color = if (isDone) palette.muted else Color.White,
                                            textDecoration = if (isDone) TextDecoration.LineThrough else TextDecoration.None,
                                            fontSize = 15.5.sp
                                        )
                                    }
                                }
                                line.startsWith("# ") -> {
                                    Text(
                                        line.removePrefix("# ").trim(),
                                        color = palette.primaryBright,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 19.sp
                                    )
                                }
                                line.startsWith("## ") || line.startsWith("### ") -> {
                                    Text(
                                        line.removePrefix("### ").removePrefix("## ").trim(),
                                        color = Color.White,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 17.sp
                                    )
                                }
                                line.trim() == "---" -> {
                                    HorizontalDivider(color = palette.border)
                                }
                                line.startsWith("- ") -> {
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Text("•", color = palette.primary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                                        Text(line.removePrefix("- ").trim(), color = palette.text, fontSize = 15.sp, lineHeight = 22.sp)
                                    }
                                }
                                line.isNotBlank() -> {
                                    Text(line, color = palette.text, fontSize = 15.sp, lineHeight = 22.sp)
                                }
                                else -> Spacer(Modifier.height(4.dp))
                            }
                        }
                    }

                    Spacer(Modifier.height(6.dp))
                    // Quick inline + Add checklist task
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        OutlinedTextField(
                            value = newTaskInput,
                            onValueChange = { newTaskInput = it },
                            placeholder = { Text("Quick add checklist item...", fontSize = 14.sp) },
                            singleLine = true,
                            modifier = Modifier.weight(1f)
                        )
                        Button(
                            enabled = newTaskInput.isNotBlank(),
                            onClick = {
                                val taskLine = "- [ ] ${newTaskInput.trim()}"
                                val updatedBody = if (note.content.isBlank()) taskLine else "${note.content.trimEnd()}\n$taskLine"
                                onSave(item.copy(note = note.copy(content = updatedBody)))
                                newTaskInput = ""
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                            modifier = Modifier.heightIn(min = 50.dp)
                        ) {
                            Text("Add", fontWeight = FontWeight.Bold)
                        }
                    }
                }

                // Bottom Read-Mode Action Bar
                Surface(color = palette.panel, border = BorderStroke(1.dp, palette.border)) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Button(
                            onClick = {
                                draftTitle = item.title
                                draftContent = note.content
                                draftTagsText = item.tags.joinToString(", ")
                                isEditing = true
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A)),
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.weight(1f).heightIn(min = 46.dp)
                        ) {
                            Icon(Icons.Default.Edit, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(5.dp))
                            Text("Edit Note", fontWeight = FontWeight.Bold, fontSize = 13.5.sp, maxLines = 1)
                        }
                        if (totalTasks > 0) {
                            OutlinedButton(
                                onClick = {
                                    val checklistOnly = extractChecklistText(note.content)
                                    if (checklistOnly.isNotBlank()) onCopyText(checklistOnly, "Checklist")
                                },
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.heightIn(min = 46.dp)
                            ) {
                                Text("Copy Tasks", color = Color.White, fontSize = 13.sp, maxLines = 1)
                            }
                        }
                    }
                }
            }
        }
    }
}
