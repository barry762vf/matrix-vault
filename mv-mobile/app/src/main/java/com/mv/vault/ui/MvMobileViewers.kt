package com.mv.vault.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.pdf.PdfRenderer
import android.media.MediaPlayer
import android.os.ParcelFileDescriptor
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.mv.vault.data.MvFolder
import com.mv.vault.data.MvItem
import com.mv.vault.data.VaultRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/**
 * Full-Screen Encrypted Artifact Viewer (Photo Book, PDF Book with Night Ink, Text/Code/HTML)
 */
@Composable
fun EncryptedArtifactViewerOverlay(
    item: MvItem,
    albumPhotos: List<MvItem>,
    repo: VaultRepository,
    palette: MvPalette,
    onClose: () -> Unit
) {
    val file = item.file ?: return
    val ext = file.extension.lowercase()
    val isImage = file.mimeType.startsWith("image/") || ext in listOf("jpg", "jpeg", "png", "webp", "gif", "bmp")
    val isPdf = ext == "pdf" || file.mimeType == "application/pdf"
    val isVideo = file.mimeType.startsWith("video/") || ext in listOf("mp4", "mkv", "webm", "mov", "3gp", "m4v")
    val isAudio = file.mimeType.startsWith("audio/") || ext in listOf("mp3", "m4a", "wav", "ogg", "aac", "flac", "opus")
    val isText = ext in listOf("txt", "md", "json", "csv", "html", "htm", "xml", "js", "ts", "py", "kt", "rs", "log") || file.mimeType.startsWith("text/")

    Surface(
        color = palette.bg,
        modifier = Modifier.fillMaxSize()
    ) {
        Column(modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            // Viewer Header
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.panel)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                    IconButton(onClick = onClose) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                    }
                    Column {
                        Text(item.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp, maxLines = 1)
                        Text(
                            "${ext.uppercase()} · ${(file.size / 1024).coerceAtLeast(1)} KB · AES-256-GCM RAM",
                            color = palette.primary,
                            fontSize = 12.sp,
                            fontFamily = FontFamily.Monospace
                        )
                    }
                }
            }

            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                when {
                    isImage -> PhotoBookOverlayContent(item, albumPhotos, repo, palette)
                    isPdf -> PdfBookOverlayContent(item, repo, palette)
                    isVideo || isAudio -> VideoAudioOverlayContent(item, isVideo = isVideo, repo = repo, palette = palette)
                    isText -> TextDocOverlayContent(item, repo, palette)
                    else -> {
                        Column(
                            modifier = Modifier.align(Alignment.Center).padding(24.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Icon(Icons.Default.Shield, contentDescription = null, tint = palette.primary, modifier = Modifier.size(48.dp))
                            Text("Encrypted Data Cartridge", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                            Text("Format: .${ext.uppercase()} · Size: ${file.size} bytes", color = palette.muted, fontSize = 12.sp)
                            Text("SHA-256: ${file.sha256.take(24)}…", color = palette.primary, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PhotoBookOverlayContent(
    initialItem: MvItem,
    albumPhotos: List<MvItem>,
    repo: VaultRepository,
    palette: MvPalette
) {
    val photos = if (albumPhotos.isNotEmpty()) albumPhotos else listOf(initialItem)
    var index by remember { mutableIntStateOf(photos.indexOfFirst { it.id == initialItem.id }.coerceAtLeast(0)) }
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }

    val current = photos[index.coerceIn(0, photos.lastIndex)]
    val bitmap = remember(current.id) {
        try {
            val bytes = repo.readBlob(current.file!!.blobId)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size).also { bytes.fill(0) }
        } catch (_: Exception) { null }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .background(Color.Black)
                .pointerInput(current.id) {
                    detectTransformGestures { _, pan, zoom, _ ->
                        scale = (scale * zoom).coerceIn(1f, 4f)
                        offset = if (scale > 1f) offset + pan else Offset.Zero
                    }
                },
            contentAlignment = Alignment.Center
        ) {
            if (bitmap != null) {
                Image(
                    bitmap = bitmap.asImageBitmap(),
                    contentDescription = current.title,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer(
                            scaleX = scale,
                            scaleY = scale,
                            translationX = offset.x,
                            translationY = offset.y
                        )
                )
            } else {
                Text("Unable to decode image", color = palette.danger)
            }
        }

        if (photos.size > 1) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.panel)
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedButton(
                    enabled = index > 0,
                    onClick = { index--; scale = 1f; offset = Offset.Zero }
                ) { Text("Prev", color = Color.White) }
                Text("Photo ${index + 1} / ${photos.size}", color = palette.primary, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                OutlinedButton(
                    enabled = index < photos.lastIndex,
                    onClick = { index++; scale = 1f; offset = Offset.Zero }
                ) { Text("Next", color = Color.White) }
            }
        }
    }
}

@Composable
private fun VideoAudioOverlayContent(
    item: MvItem,
    isVideo: Boolean,
    repo: VaultRepository,
    palette: MvPalette
) {
    val blobId = item.file?.blobId ?: return
    var player by remember { mutableStateOf<MediaPlayer?>(null) }
    var isPrepared by remember { mutableStateOf(false) }
    var isPlaying by remember { mutableStateOf(false) }
    var durationMs by remember { mutableIntStateOf(0) }
    var positionMs by remember { mutableIntStateOf(0) }
    var errMsg by remember { mutableStateOf<String?>(null) }

    fun fmtMs(ms: Int): String {
        val totalSec = (ms / 1000).coerceAtLeast(0)
        return "%d:%02d".format(totalSec / 60, totalSec % 60)
    }

    DisposableEffect(item.id) {
        var mp: MediaPlayer? = null
        try {
            val ds = repo.openEncryptedMediaDataSource(blobId)
            mp = MediaPlayer().apply {
                setDataSource(ds)
                setOnPreparedListener { ready ->
                    isPrepared = true
                    durationMs = ready.duration.coerceAtLeast(1)
                    ready.start()
                    isPlaying = true
                }
                setOnCompletionListener {
                    isPlaying = false
                }
                setOnErrorListener { _, what, extra ->
                    errMsg = "Playback error ($what/$extra)"
                    true
                }
                prepareAsync()
            }
            player = mp
        } catch (e: Exception) {
            errMsg = e.message ?: "Unable to stream encrypted media"
        }
        onDispose {
            try { mp?.stop() } catch (_: Exception) {}
            try { mp?.release() } catch (_: Exception) {}
            player = null
        }
    }

    LaunchedEffect(isPrepared, isPlaying) {
        while (isPrepared) {
            try {
                player?.let { p ->
                    positionMs = p.currentPosition.coerceAtLeast(0)
                    isPlaying = p.isPlaying
                }
            } catch (_: Exception) {}
            delay(350L)
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Box(
            modifier = Modifier.weight(1f).fillMaxWidth().background(Color.Black),
            contentAlignment = Alignment.Center
        ) {
            if (errMsg != null) {
                Text(errMsg!!, color = palette.danger, fontSize = 13.sp, modifier = Modifier.padding(20.dp))
            } else if (isVideo) {
                AndroidView(
                    factory = { ctx ->
                        SurfaceView(ctx).apply {
                            holder.addCallback(object : SurfaceHolder.Callback {
                                override fun surfaceCreated(holder: SurfaceHolder) {
                                    try { player?.setDisplay(holder) } catch (_: Exception) {}
                                }
                                override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {}
                                override fun surfaceDestroyed(holder: SurfaceHolder) {
                                    try { player?.setDisplay(null) } catch (_: Exception) {}
                                }
                            })
                        }
                    },
                    update = { sv ->
                        if (sv.holder.surface?.isValid == true) {
                            try { player?.setDisplay(sv.holder) } catch (_: Exception) {}
                        }
                    },
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.padding(24.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(92.dp)
                            .clip(CircleShape)
                            .background(palette.primary.copy(alpha = 0.16f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Default.GraphicEq, contentDescription = null, tint = palette.primaryBright, modifier = Modifier.size(44.dp))
                    }
                    Text(item.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Text(
                        "RAM-ONLY AES-256-GCM STREAM · ZERO DISK TEMP",
                        color = palette.primary,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp
                    )
                }
            }
            if (!isPrepared && errMsg == null) {
                CircularProgressIndicator(color = palette.primary)
            }
        }

        // Media Scrubber & Play/Pause Controls
        Surface(color = palette.panel, border = BorderStroke(1.dp, palette.border)) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Slider(
                    value = if (durationMs > 0) (positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f) else 0f,
                    onValueChange = { frac ->
                        if (isPrepared && durationMs > 0) {
                            val target = (frac * durationMs).toInt()
                            positionMs = target
                            try { player?.seekTo(target) } catch (_: Exception) {}
                        }
                    },
                    colors = SliderDefaults.colors(thumbColor = palette.primary, activeTrackColor = palette.primary)
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(fmtMs(positionMs), color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                    IconButton(
                        enabled = isPrepared,
                        onClick = {
                            val p = player ?: return@IconButton
                            try {
                                if (p.isPlaying) {
                                    p.pause()
                                    isPlaying = false
                                } else {
                                    p.start()
                                    isPlaying = true
                                }
                            } catch (_: Exception) {}
                        },
                        modifier = Modifier.size(44.dp).clip(CircleShape).background(palette.primary)
                    ) {
                        Icon(
                            if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                            contentDescription = "Play/Pause",
                            tint = Color.Black
                        )
                    }
                    Text(fmtMs(durationMs), color = palette.muted, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                }
            }
        }
    }
}

@Composable
private fun PdfBookOverlayContent(
    item: MvItem,
    repo: VaultRepository,
    palette: MvPalette
) {
    val context = LocalContext.current
    var pageIndex by remember { mutableIntStateOf(0) }
    var pageCount by remember { mutableIntStateOf(0) }
    var nightInk by remember { mutableStateOf(false) }
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var renderedBitmap by remember { mutableStateOf<Bitmap?>(null) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    // Background IO rendering + immediate temp shred
    LaunchedEffect(item.id, pageIndex) {
        scale = 1f
        offset = Offset.Zero
        errorMsg = null
        val result = withContext(Dispatchers.IO) {
            var tmpFile: File? = null
            var pfd: ParcelFileDescriptor? = null
            var renderer: PdfRenderer? = null
            try {
                val raw = repo.readBlob(item.file!!.blobId)
                tmpFile = File.createTempFile("mv_pdf_", ".tmp", context.cacheDir)
                tmpFile.writeBytes(raw)
                raw.fill(0)
                pfd = ParcelFileDescriptor.open(tmpFile, ParcelFileDescriptor.MODE_READ_ONLY)
                renderer = PdfRenderer(pfd)
                val count = renderer.pageCount
                var bmp: Bitmap? = null
                if (count > 0) {
                    val safeIdx = pageIndex.coerceIn(0, count - 1)
                    renderer.openPage(safeIdx).use { page ->
                        val w = (page.width * 2).coerceIn(600, 1600)
                        val h = (page.height * 2).coerceIn(800, 2200)
                        bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply {
                            eraseColor(android.graphics.Color.WHITE)
                            page.render(this, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        }
                    }
                }
                Triple(count, bmp, null as String?)
            } catch (e: Exception) {
                Triple(0, null as Bitmap?, e.message ?: "PDF render failed")
            } finally {
                try { renderer?.close() } catch (_: Exception) {}
                try { pfd?.close() } catch (_: Exception) {}
                tmpFile?.let { f ->
                    try {
                        f.writeBytes(ByteArray(64))
                        f.delete()
                    } catch (_: Exception) {}
                }
            }
        }
        pageCount = result.first
        renderedBitmap = result.second
        errorMsg = result.third
    }

    val nightMatrix = remember {
        ColorMatrix(
            floatArrayOf(
                -0.88f, 0f, 0f, 0f, 235f,
                0f, -0.82f, 0f, 0f, 245f,
                0f, 0f, -0.88f, 0f, 235f,
                0f, 0f, 0f, 1f, 0f
            )
        )
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .background(Color.Black)
                .pointerInput(item.id, pageIndex) {
                    detectTransformGestures { _, pan, zoom, _ ->
                        scale = (scale * zoom).coerceIn(1f, 4f)
                        offset = if (scale > 1f) offset + pan else Offset.Zero
                    }
                },
            contentAlignment = Alignment.Center
        ) {
            if (errorMsg != null) {
                Text(errorMsg!!, color = palette.danger, fontSize = 13.sp)
            } else if (renderedBitmap != null) {
                Image(
                    bitmap = renderedBitmap!!.asImageBitmap(),
                    contentDescription = "PDF Page",
                    contentScale = ContentScale.Fit,
                    colorFilter = if (nightInk) ColorFilter.colorMatrix(nightMatrix) else null,
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(8.dp)
                        .graphicsLayer(
                            scaleX = scale,
                            scaleY = scale,
                            translationX = offset.x,
                            translationY = offset.y
                        )
                )
            } else {
                CircularProgressIndicator(color = palette.primary)
            }
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(palette.panel)
                .padding(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            OutlinedButton(enabled = pageIndex > 0, onClick = { pageIndex-- }) {
                Text("Prev", color = Color.White, fontSize = 12.sp)
            }
            TextButton(onClick = { nightInk = !nightInk }) {
                Text(
                    if (nightInk) "Matrix Ink: ON" else "Paper Ink",
                    color = palette.primary,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp
                )
            }
            Text(
                "${if (pageCount > 0) pageIndex + 1 else 0} / $pageCount",
                color = Color.White,
                fontFamily = FontFamily.Monospace,
                fontSize = 12.sp
            )
            OutlinedButton(enabled = pageIndex < pageCount - 1, onClick = { pageIndex++ }) {
                Text("Next", color = Color.White, fontSize = 12.sp)
            }
        }
    }
}

@Composable
private fun TextDocOverlayContent(
    item: MvItem,
    repo: VaultRepository,
    palette: MvPalette
) {
    val text = remember(item.id) {
        try {
            val raw = repo.readBlob(item.file!!.blobId)
            String(raw, Charsets.UTF_8).also { raw.fill(0) }
        } catch (e: Exception) {
            "Could not decrypt text: ${e.message}"
        }
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp)
    ) {
        Text(
            text = text,
            color = palette.text,
            fontFamily = FontFamily.Monospace,
            fontSize = 14.sp,
            lineHeight = 22.sp
        )
    }
}

/**
 * Interactive Touch Pan & Zoom Intel Map (PC Replica Knowledge Graph for Android!)
 */
@Composable
fun MobileIntelMapTab(
    folders: List<MvFolder>,
    items: List<MvItem>,
    palette: MvPalette,
    onOpenItem: (MvItem) -> Unit
) {
    var pan by remember { mutableStateOf(Offset.Zero) }
    var zoom by remember { mutableFloatStateOf(1f) }
    var selectedItem by remember { mutableStateOf<MvItem?>(null) }

    data class NodePos(val id: String, val label: String, val pos: Offset, val color: Color, val isFolder: Boolean, val item: MvItem? = null)

    val nodes = remember(folders, items, palette) {
        val list = mutableListOf<NodePos>()
        val fCenters = HashMap<String, Offset>()
        val fCount = folders.size.coerceAtLeast(1)
        folders.forEachIndexed { idx, f ->
            val angle = (idx.toFloat() / fCount) * (2f * PI.toFloat()) - PI.toFloat() / 2f
            val pt = Offset(cos(angle) * 230f, sin(angle) * 230f)
            fCenters[f.id] = pt
            list.add(NodePos("f:${f.id}", f.name, pt, palette.primary, true))
        }
        items.forEachIndexed { idx, it ->
            val center = it.folderId?.let { fCenters[it] } ?: Offset.Zero
            val angle = (idx.toFloat() / items.size.coerceAtLeast(1)) * (2f * PI.toFloat())
            val r = if (it.folderId != null) 115f else 95f
            val pt = center + Offset(cos(angle) * r, sin(angle) * r)
            val col = when (it.kind) {
                "password" -> palette.amber
                "person" -> palette.sky
                "note" -> palette.primaryBright
                else -> palette.accent
            }
            list.add(NodePos(it.id, it.title, pt, col, false, it))
        }
        list
    }

    Box(modifier = Modifier.fillMaxSize()) {
        if (items.isEmpty()) {
            Column(
                modifier = Modifier.align(Alignment.Center).padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Icon(Icons.Default.Hub, contentDescription = null, tint = palette.primary, modifier = Modifier.size(44.dp))
                Spacer(Modifier.height(8.dp))
                Text("Intel Map Ready", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text("Add or sync items to explore your live encrypted knowledge network.", color = palette.muted, fontSize = 12.sp)
            }
        } else {
            val nodeMap = remember(nodes) { nodes.associateBy { it.id } }
            Canvas(
                modifier = Modifier
                    .fillMaxSize()
                    .pointerInput(Unit) {
                        detectTransformGestures { _, drag, gestureZoom, _ ->
                            zoom = (zoom * gestureZoom).coerceIn(0.45f, 2.4f)
                            pan += drag
                        }
                    }
                    .pointerInput(nodes, pan, zoom) {
                        detectTapGestures { tap ->
                            val cx = size.width / 2f + pan.x
                            val cy = size.height / 2f + pan.y
                            val worldTap = Offset((tap.x - cx) / zoom, (tap.y - cy) / zoom)
                            val hit = nodes.firstOrNull { !it.isFolder && hypot(it.pos.x - worldTap.x, it.pos.y - worldTap.y) < 36f }
                            selectedItem = hit?.item
                        }
                    }
            ) {
                val cx = size.width / 2f + pan.x
                val cy = size.height / 2f + pan.y

                // Radar rings
                drawCircle(palette.primary.copy(alpha = 0.08f), 140f * zoom, Offset(cx, cy), style = androidx.compose.ui.graphics.drawscope.Stroke(2f))
                drawCircle(palette.primary.copy(alpha = 0.06f), 260f * zoom, Offset(cx, cy), style = androidx.compose.ui.graphics.drawscope.Stroke(2f))

                // Folder-to-item edges
                for (n in nodes) {
                    val fid = n.item?.folderId ?: continue
                    val fn = nodeMap["f:$fid"] ?: continue
                    val a = Offset(cx + fn.pos.x * zoom, cy + fn.pos.y * zoom)
                    val b = Offset(cx + n.pos.x * zoom, cy + n.pos.y * zoom)
                    drawLine(palette.primary.copy(alpha = 0.32f), a, b, strokeWidth = 2.5f)
                }

                // Nodes
                for (n in nodes) {
                    val screen = Offset(cx + n.pos.x * zoom, cy + n.pos.y * zoom)
                    val r = (if (n.isFolder) 20f else 15f) * zoom
                    val isSel = selectedItem != null && n.item?.id == selectedItem?.id
                    if (isSel) {
                        drawCircle(n.color.copy(alpha = 0.32f), r + 12f, screen)
                    }
                    drawCircle(palette.panel, r, screen)
                    drawCircle(n.color, r * 0.55f, screen)
                    drawCircle(if (isSel) Color.White else n.color, r, screen, style = androidx.compose.ui.graphics.drawscope.Stroke(3f))
                }
            }

            // Floating HUD top pill
            Surface(
                color = palette.panel.copy(alpha = 0.9f),
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.align(Alignment.TopStart).padding(14.dp)
            ) {
                Text(
                    "Intel Map · ${nodes.size} nodes · Pinch & Drag",
                    color = palette.primaryBright,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp)
                )
            }

            // Floating Inspector Card
            val sel = selectedItem
            if (sel != null) {
                Surface(
                    color = palette.panel.copy(alpha = 0.95f),
                    shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.dp, palette.primary.copy(alpha = 0.6f)),
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .padding(16.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(sel.kind.uppercase(), color = palette.primary, fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                            Text(sel.title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp, maxLines = 1)
                        }
                        Button(
                            onClick = { onOpenItem(sel) },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.primary, contentColor = Color(0xFF04120A))
                        ) { Text("Open", fontWeight = FontWeight.Bold, fontSize = 12.sp) }
                    }
                }
            }
        }
    }
}
