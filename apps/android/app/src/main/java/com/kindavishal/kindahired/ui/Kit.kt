package com.kindavishal.kindahired.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.kindavishal.kindahired.data.ApiError
import com.kindavishal.kindahired.ui.theme.KhIcons
import com.kindavishal.kindahired.ui.theme.LocalKh
import com.kindavishal.kindahired.ui.theme.T

/** True from 600dp wide: tabs become a rail, so nothing sits under a screen's bottom bar. */
val LocalWide = staticCompositionLocalOf { false }

/** "2026-12-02" as "2 Dec". */
fun shortDate(iso: String?): String? = iso?.let {
    runCatching { java.time.LocalDate.parse(it.take(10)).format(java.time.format.DateTimeFormatter.ofPattern("d MMM", java.util.Locale.UK)) }.getOrNull() ?: it.take(10)
}

/** Toasts for the whole app: "Marked as done." with Undo. */
val LocalSnack = staticCompositionLocalOf<SnackbarHostState> { error("no snackbar host") }

enum class Tone { Neutral, Plain, Info, Danger, Warn, Ok }
enum class Variant { Primary, Default, Quiet, Danger }

@Composable
fun KhIcon(icon: ImageVector, modifier: Modifier = Modifier, tint: Color = LocalKh.current.ink, size: Dp = 20.dp) =
    Icon(icon, contentDescription = null, modifier = modifier.size(size), tint = tint)

@Composable
fun KhText(text: String, style: TextStyle = T.base, color: Color = LocalKh.current.ink, modifier: Modifier = Modifier, maxLines: Int = Int.MAX_VALUE, align: TextAlign? = null) =
    Text(text, style = style, color = color, modifier = modifier, maxLines = maxLines, overflow = T.clip, textAlign = align)

@Composable
fun KhButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: Variant = Variant.Default,
    small: Boolean = false,
    icon: ImageVector? = null,
    enabled: Boolean = true,
) {
    val kh = LocalKh.current
    val (bg, fg, border) = when (variant) {
        Variant.Primary -> Triple(kh.accent, kh.accentInk, kh.accent)
        Variant.Default -> Triple(kh.surface, kh.ink, kh.lineStrong)
        Variant.Quiet -> Triple(Color.Transparent, kh.ink, Color.Transparent)
        Variant.Danger -> Triple(Color.Transparent, kh.danger, Color.Transparent)
    }
    Row(
        modifier
            .heightIn(min = if (small) 40.dp else 48.dp)
            .clip(RoundedCornerShape(6.dp))
            .background(if (enabled) bg else bg.copy(alpha = 0.5f))
            .border(BorderStroke(1.dp, border), RoundedCornerShape(6.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = if (small) 14.dp else 18.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) KhIcon(icon, tint = fg, size = 16.dp)
        KhText(text, style = if (small) T.baseMedium.copy(fontSize = T.sm.fontSize.times(14f / 13f)) else T.baseMedium, color = fg, maxLines = 1)
    }
}

@Composable
fun Badge(text: String, tone: Tone = Tone.Neutral) {
    val kh = LocalKh.current
    val (bg, fg) = when (tone) {
        Tone.Info -> kh.infoSoft to kh.info
        Tone.Danger -> kh.dangerSoft to kh.danger
        Tone.Warn -> kh.warnSoft to kh.warn
        Tone.Ok -> kh.okSoft to kh.ok
        else -> kh.surface2 to kh.ink2
    }
    Row(
        Modifier.height(22.dp).clip(RoundedCornerShape(6.dp)).background(bg).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        // Status shows by shape and colour: a dot, never colour alone.
        if (tone != Tone.Plain) Box(Modifier.size(6.dp).clip(CircleShape).background(fg))
        KhText(text, style = T.xs.copy(fontWeight = FontWeight.Medium), color = fg, maxLines = 1)
    }
}

/** A role's fit verdict as a badge. */
@Composable
fun FitBadge(fit: String?) {
    when (fit?.lowercase()) {
        null, "" -> Unit
        "strong" -> Badge("Strong fit", Tone.Ok)
        "good" -> Badge("Good fit", Tone.Info)
        "stretch" -> Badge("Stretch", Tone.Warn)
        else -> Badge(fit.replaceFirstChar { it.uppercase() }.let { if (it.contains("fit", true)) it else "$it fit" }, Tone.Plain)
    }
}

@Composable
fun KhCard(modifier: Modifier = Modifier, emphasis: Boolean = false, onClick: (() -> Unit)? = null, padding: Dp = 16.dp, content: @Composable ColumnScope.() -> Unit) {
    val kh = LocalKh.current
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(kh.surface)
            .border(BorderStroke(if (emphasis) 1.5.dp else 1.dp, if (emphasis) kh.accent else kh.line), RoundedCornerShape(12.dp))
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(padding),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        content = content,
    )
}

/** A list in a bordered box, rows divided by lines. */
@Composable
fun KhList(rows: List<@Composable () -> Unit>, modifier: Modifier = Modifier) {
    if (rows.isEmpty()) return
    val kh = LocalKh.current
    Column(
        modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(kh.surface).border(BorderStroke(1.dp, kh.line), RoundedCornerShape(12.dp)),
    ) {
        rows.forEachIndexed { i, row ->
            if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(kh.line))
            row()
        }
    }
}

@Composable
fun KhRow(
    title: String,
    sub: String? = null,
    modifier: Modifier = Modifier,
    lead: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = { KhIcon(KhIcons.chevron, tint = LocalKh.current.ink3) },
    titleColor: Color = LocalKh.current.ink,
    minHeight: Dp = 64.dp,
    onClick: (() -> Unit)? = null,
    extra: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val kh = LocalKh.current
    Row(
        modifier
            .fillMaxWidth()
            .background(kh.surface)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .heightIn(min = minHeight)
            .padding(start = 16.dp, end = 12.dp, top = 10.dp, bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        lead?.invoke()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            KhText(title, style = T.baseMedium, color = titleColor, maxLines = 2)
            if (!sub.isNullOrBlank()) KhText(sub, style = T.sm, color = kh.ink3, maxLines = 2)
            extra?.invoke(this)
        }
        trailing?.invoke()
    }
}

@Composable
fun Lead(icon: ImageVector, bg: Color = LocalKh.current.surface2, fg: Color = LocalKh.current.ink2) {
    Box(Modifier.size(40.dp).clip(RoundedCornerShape(8.dp)).background(bg), contentAlignment = Alignment.Center) { KhIcon(icon, tint = fg) }
}

@Composable
fun Avatar(name: String, size: Dp = 40.dp) {
    val kh = LocalKh.current
    val initials = name.split(" ").filter { it.isNotBlank() }.take(2).joinToString("") { it.first().uppercase() }
    Box(
        Modifier.size(size).clip(CircleShape).background(kh.surface2).border(1.dp, kh.line, CircleShape),
        contentAlignment = Alignment.Center,
    ) { KhText(initials, style = T.sm.copy(fontWeight = FontWeight.SemiBold), color = kh.ink2) }
}

@Composable
fun Section(title: String, trailing: String? = null, action: (@Composable () -> Unit)? = null) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        KhText(title, style = T.lg, modifier = Modifier.weight(1f))
        if (trailing != null) KhText(trailing, style = T.sm, color = LocalKh.current.ink3)
        action?.invoke()
    }
}

@Composable
fun Callout(icon: ImageVector, title: String, body: String, content: (@Composable ColumnScope.() -> Unit)? = null) {
    val kh = LocalKh.current
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(kh.warnSoft).border(1.dp, kh.warnDot, RoundedCornerShape(12.dp)).padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        KhIcon(icon, tint = kh.warn, modifier = Modifier.padding(top = 1.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            KhText(title, style = T.base.copy(fontWeight = FontWeight.SemiBold))
            KhText(body, style = T.sm, color = kh.ink2)
            content?.invoke(this)
        }
    }
}

@Composable
fun StepNum(n: Int, on: Boolean = false) {
    val kh = LocalKh.current
    Box(
        Modifier.size(28.dp).clip(CircleShape).background(if (on) kh.accent else Color.Transparent).border(1.5.dp, if (on) kh.accent else kh.lineStrong, CircleShape),
        contentAlignment = Alignment.Center,
    ) { KhText("$n", style = T.sm.copy(fontWeight = FontWeight.SemiBold), color = if (on) kh.accentInk else kh.ink2) }
}

@Composable
fun Muted(text: String, modifier: Modifier = Modifier) {
    val kh = LocalKh.current
    KhText(text, style = T.sm, color = kh.ink2, modifier = modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(kh.surface2).padding(12.dp))
}

/** A draft to copy, in monospace. */
@Composable
fun CopyBlock(text: String) {
    val kh = LocalKh.current
    KhText(text, style = T.mono, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(kh.surface2).padding(horizontal = 14.dp, vertical = 12.dp))
}

/** The screen's main action, at the bottom where a thumb reaches it. */
@Composable
fun ActionBar(aboveTabs: Boolean = false, content: @Composable RowScope.() -> Unit) {
    val kh = LocalKh.current
    // On a full screen the bar sits above Android's gesture bar; above the tabs, the tabs take that space.
    Column(Modifier.fillMaxWidth().background(kh.surface).then(if (aboveTabs) Modifier else Modifier.navigationBarsPadding())) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(kh.line))
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

@Composable
fun AppBar(title: String = "", onBack: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) {
    val kh = LocalKh.current
    Row(
        Modifier.fillMaxWidth().background(kh.bg).statusBarsPadding().height(64.dp).padding(start = if (onBack != null) 4.dp else 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) IconButton(onClick = onBack, modifier = Modifier.size(48.dp)) { KhIcon(KhIcons.back, size = 24.dp) }
        KhText(title, style = T.title, maxLines = 1, modifier = Modifier.weight(1f).padding(start = if (onBack != null) 4.dp else 0.dp))
        actions()
    }
}

@Composable
fun BarIcon(icon: ImageVector, label: String, onClick: () -> Unit) {
    IconButton(onClick = onClick, modifier = Modifier.size(48.dp)) { Icon(icon, contentDescription = label, tint = LocalKh.current.ink, modifier = Modifier.size(24.dp)) }
}

/** A screen's scrolling body: 16 from the edges, 16 between blocks. */
@Composable
fun ScreenBody(modifier: Modifier = Modifier, gap: Dp = 16.dp, padding: PaddingValues = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp), content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(padding), verticalArrangement = Arrangement.spacedBy(gap), content = content)
}

@Composable
fun Bar(fraction: Float, modifier: Modifier = Modifier) {
    val kh = LocalKh.current
    Box(modifier.fillMaxWidth().height(8.dp).clip(CircleShape).background(kh.chartTrack)) {
        Box(Modifier.fillMaxWidth(fraction.coerceIn(0f, 1f)).height(8.dp).clip(CircleShape).background(kh.chartStrong))
    }
}

/** Loads a screen's data; `reload()` fetches it again (after an action, or on pull). */
class Loaded<T>(val data: T?, val error: String?, val loading: Boolean, val reload: () -> Unit)

@Composable
fun <T> load(vararg keys: Any?, fetch: suspend () -> T): Loaded<T> {
    var tick by remember { mutableIntStateOf(0) }
    var data by remember(*keys) { mutableStateOf<T?>(null) }
    var error by remember(*keys) { mutableStateOf<String?>(null) }
    var loading by remember(*keys) { mutableStateOf(true) }
    LaunchedEffect(tick, *keys) {
        loading = true
        try { data = fetch(); error = null }
        catch (e: ApiError) { error = e.message }
        catch (e: Exception) { error = "Something went wrong. Try again." }
        loading = false
    }
    return Loaded(data, error, loading) { tick++ }
}

/** Shows the data, a spinner while it first loads, or the error with Try again. */
@Composable
fun <T> Loaded<T>.Show(content: @Composable (T) -> Unit) {
    val d = data
    when {
        d != null -> content(d)
        error != null -> Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically), horizontalAlignment = Alignment.CenterHorizontally) {
            KhText(error, color = LocalKh.current.ink2, align = TextAlign.Center)
            KhButton("Try again", onClick = reload, icon = KhIcons.refresh)
        }
        else -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = LocalKh.current.ink3, strokeWidth = 2.dp, modifier = Modifier.size(28.dp)) }
    }
}

@Composable
fun Gap(h: Dp) = Spacer(Modifier.height(h))

@Composable
fun HGap(w: Dp) = Spacer(Modifier.width(w))

/** Bottom padding for screens drawn edge to edge. */
fun Modifier.navBars() = this.navigationBarsPadding()
