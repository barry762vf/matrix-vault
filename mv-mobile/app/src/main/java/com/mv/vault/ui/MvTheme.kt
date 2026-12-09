package com.mv.vault.ui

import android.graphics.Paint
import android.graphics.Typeface
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import kotlinx.coroutines.delay

data class MvPalette(
    val id: String,
    val name: String,
    val bg: Color,
    val panel: Color,
    val elevated: Color,
    val border: Color,
    val primary: Color,
    val primaryBright: Color,
    val accent: Color,
    val sky: Color = Color(0xFF38BDF8),
    val amber: Color = Color(0xFFF59E0B),
    val danger: Color = Color(0xFFF43F5E),
    val text: Color = Color(0xFFEEF6F2),
    val muted: Color = Color(0xFF81988D)
)

val MV_THEMES = listOf(
    MvPalette(
        id = "phosphor-green",
        name = "Obsidian Matrix",
        bg = Color(0xFF050807),
        panel = Color(0xFF0A100E),
        elevated = Color(0xFF101815),
        border = Color(0xFF192922),
        primary = Color(0xFF10E87A),
        primaryBright = Color(0xFF6EF5AE),
        accent = Color(0xFF2DD4BF),
        text = Color(0xFFEEF5F1),
        muted = Color(0xFF7D9489)
    ),
    MvPalette(
        id = "cyber-cyan",
        name = "Midnight Cobalt",
        bg = Color(0xFF060910),
        panel = Color(0xFF0B111B),
        elevated = Color(0xFF111A28),
        border = Color(0xFF1A2A3E),
        primary = Color(0xFF38BDF8),
        primaryBright = Color(0xFF93DDFD),
        accent = Color(0xFF22D3EE),
        text = Color(0xFFEEF5FC),
        muted = Color(0xFF7F97AE)
    ),
    MvPalette(
        id = "amber-gold",
        name = "Carbon Amber",
        bg = Color(0xFF090806),
        panel = Color(0xFF110F0C),
        elevated = Color(0xFF191611),
        border = Color(0xFF2B2419),
        primary = Color(0xFFF59E0B),
        primaryBright = Color(0xFFFCD34D),
        accent = Color(0xFFFB923C),
        text = Color(0xFFF7F3EB),
        muted = Color(0xFF9E907B)
    ),
    MvPalette(
        id = "crimson-red",
        name = "Crimson Cipher",
        bg = Color(0xFF090607),
        panel = Color(0xFF120C0E),
        elevated = Color(0xFF1A1114),
        border = Color(0xFF2E1B21),
        primary = Color(0xFFF43F5E),
        primaryBright = Color(0xFFFDA4AF),
        accent = Color(0xFFFB7185),
        text = Color(0xFFF8EFF1),
        muted = Color(0xFF9E8188)
    ),
    MvPalette(
        id = "graphite-mono",
        name = "Graphite Mono",
        bg = Color(0xFF08080A),
        panel = Color(0xFF101013),
        elevated = Color(0xFF18181C),
        border = Color(0xFF26262B),
        primary = Color(0xFFE4E4E7),
        primaryBright = Color(0xFFFFFFFF),
        accent = Color(0xFFA1A1AA),
        text = Color(0xFFFAFAFA),
        muted = Color(0xFF8A8A94)
    )
)

val LocalMvPalette = staticCompositionLocalOf { MV_THEMES[0] }

@Composable
fun MvTheme(
    palette: MvPalette = MV_THEMES[0],
    content: @Composable () -> Unit
) {
    val scheme = darkColorScheme(
        primary = palette.primary,
        onPrimary = Color(0xFF04120A),
        secondary = palette.accent,
        background = palette.bg,
        surface = palette.panel,
        surfaceVariant = palette.elevated,
        onBackground = palette.text,
        onSurface = palette.text,
        error = palette.danger
    )
    CompositionLocalProvider(LocalMvPalette provides palette) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}

private val MATRIX_GLYPHS = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄ0123456789MV#X"

/**
 * Dynamic Living Matrix Katakana/Hex Character Rain + Cyber Dot Grid
 * Scales cleanly across every Android phone, foldable, and tablet screen size!
 */
@Composable
fun MvMatrixBackdrop(
    palette: MvPalette,
    intensity: Float = 0.24f
) {
    var tick by remember { mutableLongStateOf(0L) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(70L)
            tick++
        }
    }

    val headPaint = remember(palette.primaryBright) {
        Paint().apply {
            isAntiAlias = true
            typeface = Typeface.MONOSPACE
            textSize = 26f
            color = palette.primaryBright.toArgb()
        }
    }
    val trailPaint = remember(palette.primary) {
        Paint().apply {
            isAntiAlias = true
            typeface = Typeface.MONOSPACE
            textSize = 24f
            color = palette.primary.toArgb()
        }
    }

    Canvas(modifier = Modifier.fillMaxSize()) {
        // Subtle cyber dot-matrix grid
        val dotGap = 48f
        val dotColor = palette.primary.copy(alpha = 0.06f)
        var gx = 24f
        while (gx < size.width) {
            var gy = 24f
            while (gy < size.height) {
                drawCircle(dotColor, radius = 1.6f, center = Offset(gx, gy))
                gy += dotGap
            }
            gx += dotGap
        }

        if (intensity <= 0.01f) return@Canvas

        val cols = (size.width / 44f).toInt().coerceIn(8, 36)
        val colW = size.width / cols

        drawIntoCanvas { canvas ->
            val nc = canvas.nativeCanvas
            for (c in 0 until cols) {
                val speed = 0.9f + (c % 5) * 0.35f
                val yHead = ((tick * speed * 14f + c * 137f) % (size.height + 320f)) - 120f
                val x = c * colW + 10f
                for (seg in 0..9) {
                    val y = yHead - seg * 28f
                    if (y < -20f || y > size.height + 20f) continue
                    val charIdx = ((tick / 2 + c * 7 + seg * 13) % MATRIX_GLYPHS.length).toInt()
                    val ch = MATRIX_GLYPHS[charIdx].toString()
                    val fade = ((1f - seg / 10f) * intensity).coerceIn(0f, 1f)
                    val p = if (seg == 0) headPaint else trailPaint
                    p.alpha = (fade * 255).toInt()
                    nc.drawText(ch, x, y, p)
                }
            }
        }
    }
}
