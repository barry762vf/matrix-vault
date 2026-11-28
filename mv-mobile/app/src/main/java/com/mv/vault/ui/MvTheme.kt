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
        name = "Phosphor Matrix",
        bg = Color(0xFF050A08),
        panel = Color(0xFF0B130F),
        elevated = Color(0xFF111D17),
        border = Color(0xFF1C3328),
        primary = Color(0xFF10E87A),
        primaryBright = Color(0xFF7EFFB8),
        accent = Color(0xFF2DD4BF)
    ),
    MvPalette(
        id = "cyber-cyan",
        name = "Cyber Cyan",
        bg = Color(0xFF05090E),
        panel = Color(0xFF0B121B),
        elevated = Color(0xFF111C29),
        border = Color(0xFF1B3246),
        primary = Color(0xFF22D3EE),
        primaryBright = Color(0xFFA5F3FC),
        accent = Color(0xFF38BDF8)
    ),
    MvPalette(
        id = "crimson-red",
        name = "Crimson Ops",
        bg = Color(0xFF0B0507),
        panel = Color(0xFF150A0E),
        elevated = Color(0xFF211016),
        border = Color(0xFF3B1A26),
        primary = Color(0xFFF43F5E),
        primaryBright = Color(0xFFFDA4AF),
        accent = Color(0xFFFB7185)
    ),
    MvPalette(
        id = "amber-gold",
        name = "Amber Terminal",
        bg = Color(0xFF0A0804),
        panel = Color(0xFF141008),
        elevated = Color(0xFF1F180D),
        border = Color(0xFF3B2D17),
        primary = Color(0xFFF59E0B),
        primaryBright = Color(0xFFFDE68A),
        accent = Color(0xFFFBBF24)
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
