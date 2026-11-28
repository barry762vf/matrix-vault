package com.mv.vault.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.delay

object MvColors {
    val Bg = Color(0xFF060908)
    val Panel = Color(0xFF0B110E)
    val Elevated = Color(0xFF111A16)
    val Border = Color(0xFF1C2D25)
    val Primary = Color(0xFF10E87A)
    val PrimaryBright = Color(0xFF7EFFB8)
    val Accent = Color(0xFF2DD4BF)
    val Sky = Color(0xFF38BDF8)
    val Amber = Color(0xFFF59E0B)
    val Danger = Color(0xFFF43F5E)
    val Text = Color(0xFFEEF6F2)
    val Muted = Color(0xFF81988D)
}

private val MvDarkScheme = darkColorScheme(
    primary = MvColors.Primary,
    onPrimary = Color(0xFF04120A),
    secondary = MvColors.Accent,
    background = MvColors.Bg,
    surface = MvColors.Panel,
    surfaceVariant = MvColors.Elevated,
    onBackground = MvColors.Text,
    onSurface = MvColors.Text,
    error = MvColors.Danger
)

@Composable
fun MvTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = MvDarkScheme, content = content)
}

/** Subtle Ambient Matrix Stream Background */
@Composable
fun MvMatrixBackdrop(alpha: Float = 0.22f) {
    var tick by remember { mutableLongStateOf(0L) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(90L)
            tick++
        }
    }

    Canvas(modifier = Modifier.fillMaxSize()) {
        val cols = 22
        val stepX = size.width / cols
        for (c in 0 until cols) {
            val speed = 1.2f + (c % 5) * 0.45f
            val yHead = ((tick * speed * 14f + c * 97f) % (size.height + 240f)) - 120f
            val x = c * stepX + stepX * 0.5f
            for (seg in 0..7) {
                val y = yHead - seg * 22f
                if (y < 0f || y > size.height) continue
                val fade = (1f - seg / 8f) * alpha
                drawCircle(
                    color = if (seg == 0) MvColors.PrimaryBright.copy(alpha = fade * 1.4f)
                    else MvColors.Primary.copy(alpha = fade * 0.65f),
                    radius = if (seg == 0) 2.8f else 2.0f,
                    center = Offset(x, y)
                )
            }
        }
    }
}
