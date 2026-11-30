package com.kindavishal.kindahired.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The dashboard's tokens (src/web/ui.ts and DESIGN.md), carried to the phone. Colour carries state, never decoration. */
@Immutable
data class Kh(
    val bg: Color, val surface: Color, val surface2: Color, val hover: Color, val selected: Color,
    val ink: Color, val ink2: Color, val ink3: Color, val line: Color, val lineStrong: Color,
    val accent: Color, val accentInk: Color,
    val info: Color, val infoSoft: Color,
    val danger: Color, val dangerSoft: Color, val dangerSolid: Color,
    val warn: Color, val warnSoft: Color, val warnDot: Color,
    val ok: Color, val okSoft: Color, val okDot: Color,
    val chartStrong: Color, val chartMid: Color, val chartTrack: Color,
    val dark: Boolean,
)

val LightKh = Kh(
    bg = Color(0xFFFAFAFA), surface = Color.White, surface2 = Color(0xFFF5F5F5), hover = Color(0xFFF0F0F0), selected = Color(0xFFECECEC),
    ink = Color(0xFF0A0A0A), ink2 = Color(0xFF525252), ink3 = Color(0xFF6B6B6B), line = Color(0xFFE5E5E5), lineStrong = Color(0xFFD4D4D4),
    accent = Color(0xFF171717), accentInk = Color(0xFFFAFAFA),
    info = Color(0xFF1D4ED8), infoSoft = Color(0xFFEFF6FF),
    danger = Color(0xFFC10007), dangerSoft = Color(0xFFFEF2F2), dangerSolid = Color(0xFFE7000B),
    warn = Color(0xFF92400E), warnSoft = Color(0xFFFEF3C7), warnDot = Color(0xFFF59E0B),
    ok = Color(0xFF15803D), okSoft = Color(0xFFF0FDF4), okDot = Color(0xFF16A34A),
    chartStrong = Color(0xFF171717), chartMid = Color(0xFFA3A3A3), chartTrack = Color(0xFFF5F5F5),
    dark = false,
)

val DarkKh = Kh(
    bg = Color(0xFF0A0A0A), surface = Color(0xFF171717), surface2 = Color(0xFF262626), hover = Color(0xFF262626), selected = Color(0xFF2E2E2E),
    ink = Color(0xFFFAFAFA), ink2 = Color(0xFFD4D4D4), ink3 = Color(0xFFA3A3A3), line = Color(0xFF2E2E2E), lineStrong = Color(0xFF404040),
    accent = Color(0xFFFAFAFA), accentInk = Color(0xFF171717),
    info = Color(0xFF93C5FD), infoSoft = Color(0xFF172554),
    danger = Color(0xFFFCA5A5), dangerSoft = Color(0xFF2A1215), dangerSolid = Color(0xFFDC2626),
    warn = Color(0xFFFCD34D), warnSoft = Color(0xFF2A2108), warnDot = Color(0xFFF59E0B),
    ok = Color(0xFF86EFAC), okSoft = Color(0xFF0F2A17), okDot = Color(0xFF4ADE80),
    chartStrong = Color(0xFFFAFAFA), chartMid = Color(0xFF737373), chartTrack = Color(0xFF262626),
    dark = true,
)

val LocalKh = staticCompositionLocalOf { LightKh }

/** The type scale, one step up from the dashboard's for a phone: body 15, row titles 15/500. */
object T {
    private val sans = FontFamily.Default
    val xs = TextStyle(fontFamily = sans, fontSize = 12.sp, lineHeight = 16.sp)
    val sm = TextStyle(fontFamily = sans, fontSize = 13.sp, lineHeight = 20.sp)
    val base = TextStyle(fontFamily = sans, fontSize = 15.sp, lineHeight = 22.sp)
    val baseMedium = base.copy(fontWeight = FontWeight.Medium)
    val md = TextStyle(fontFamily = sans, fontSize = 16.sp, lineHeight = 24.sp)
    val lg = TextStyle(fontFamily = sans, fontSize = 18.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold)
    val title = TextStyle(fontFamily = sans, fontSize = 20.sp, lineHeight = 28.sp, fontWeight = FontWeight.SemiBold)
    val xl = TextStyle(fontFamily = sans, fontSize = 24.sp, lineHeight = 30.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.24).sp)
    val display = TextStyle(fontFamily = sans, fontSize = 32.sp, lineHeight = 38.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.64).sp)
    val stat = TextStyle(fontFamily = sans, fontSize = 28.sp, lineHeight = 34.sp, fontWeight = FontWeight.SemiBold)
    val mono = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, lineHeight = 20.sp)
    val clip = TextOverflow.Ellipsis
}

@Composable
fun KindahiredTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val kh = if (dark) DarkKh else LightKh
    val scheme = if (dark) darkColorScheme(
        primary = kh.accent, onPrimary = kh.accentInk, background = kh.bg, onBackground = kh.ink,
        surface = kh.surface, onSurface = kh.ink, surfaceVariant = kh.surface2, onSurfaceVariant = kh.ink2,
        outline = kh.lineStrong, outlineVariant = kh.line, error = kh.danger, surfaceContainerLow = kh.surface,
        surfaceContainer = kh.surface, surfaceContainerHigh = kh.surface, secondaryContainer = kh.selected, onSecondaryContainer = kh.ink,
    ) else lightColorScheme(
        primary = kh.accent, onPrimary = kh.accentInk, background = kh.bg, onBackground = kh.ink,
        surface = kh.surface, onSurface = kh.ink, surfaceVariant = kh.surface2, onSurfaceVariant = kh.ink2,
        outline = kh.lineStrong, outlineVariant = kh.line, error = kh.danger, surfaceContainerLow = kh.surface,
        surfaceContainer = kh.surface, surfaceContainerHigh = kh.surface, secondaryContainer = kh.selected, onSecondaryContainer = kh.ink,
    )
    CompositionLocalProvider(LocalKh provides kh) {
        MaterialTheme(
            colorScheme = scheme,
            typography = Typography(bodyLarge = T.base, bodyMedium = T.base, bodySmall = T.sm, labelLarge = T.baseMedium, titleLarge = T.title),
            shapes = Shapes(small = RoundedCornerShape(6.dp), medium = RoundedCornerShape(8.dp), large = RoundedCornerShape(12.dp)),
            content = content,
        )
    }
}
