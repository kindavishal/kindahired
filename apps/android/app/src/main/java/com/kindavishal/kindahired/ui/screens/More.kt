package com.kindavishal.kindahired.ui.screens

import android.content.Intent
import android.net.Uri
import android.provider.Settings as AndroidSettings
import android.view.autofill.AutofillManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.kindavishal.kindahired.BuildConfig
import com.kindavishal.kindahired.Links
import com.kindavishal.kindahired.api
import com.kindavishal.kindahired.data.Computer
import com.kindavishal.kindahired.data.WatchCodes
import com.kindavishal.kindahired.ui.ActionBar
import com.kindavishal.kindahired.ui.AppBar
import com.kindavishal.kindahired.ui.Badge
import com.kindavishal.kindahired.ui.BarIcon
import com.kindavishal.kindahired.ui.Doer
import com.kindavishal.kindahired.ui.KhButton
import com.kindavishal.kindahired.ui.KhCard
import com.kindavishal.kindahired.ui.KhIcon
import com.kindavishal.kindahired.ui.KhList
import com.kindavishal.kindahired.ui.KhRow
import com.kindavishal.kindahired.ui.KhText
import com.kindavishal.kindahired.ui.Lead
import com.kindavishal.kindahired.ui.ScreenBody
import com.kindavishal.kindahired.ui.Section
import com.kindavishal.kindahired.ui.Show
import com.kindavishal.kindahired.ui.Tone
import com.kindavishal.kindahired.ui.Variant
import com.kindavishal.kindahired.ui.load
import com.kindavishal.kindahired.ui.rememberDoer
import com.kindavishal.kindahired.ui.theme.KhIcons
import com.kindavishal.kindahired.ui.theme.LocalKh
import com.kindavishal.kindahired.ui.theme.T
import kotlinx.coroutines.launch

fun computerLine(c: Computer) = when (c.state) {
    "ready" -> "Connected · prepares your applications"
    "offline" -> "Closed or asleep · work waits for it"
    else -> "Not set up yet · nothing is prepared until it is"
}

@Composable
fun ComputerBadge(c: Computer) = when (c.state) {
    "ready" -> Badge("Ready", Tone.Ok)
    "offline" -> Badge("Asleep", Tone.Warn)
    else -> Badge("Not set up", Tone.Danger)
}

@Composable
fun MoreScreen(onProgress: () -> Unit, onInterviews: () -> Unit, onCompanies: (pages: Boolean) -> Unit, onSettings: () -> Unit, onComputerSetup: () -> Unit) {
    val ctx = LocalContext.current
    val settings = load(Unit) { ctx.api.settings() }
    val kh = LocalKh.current
    Column(Modifier.fillMaxSize().background(kh.bg)) {
        AppBar("More")
        Box(Modifier.weight(1f)) {
            // Anchored to the bottom, in thumb reach.
            Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.Bottom)) {
                KhList(listOf(
                    { KhRow("Progress", "Where your job search stands", lead = { Lead(KhIcons.chart) }, onClick = onProgress) },
                    { KhRow("Interviews", "Coming up, with prep", lead = { Lead(KhIcons.calendar) }, onClick = onInterviews) },
                    { KhRow("Companies", "Their job boards, checked for you", lead = { Lead(KhIcons.building) }, onClick = { onCompanies(false) }) },
                    { KhRow("Job pages to check", "Careers pages and feeds", lead = { Lead(KhIcons.eye) }, onClick = { onCompanies(true) }) },
                ))
                KhList(listOf(
                    { KhRow("Settings", "Alerts, autofill, your computer", lead = { Lead(KhIcons.sliders) }, onClick = onSettings) },
                    {
                        val c = settings.data?.computer
                        KhRow(
                            "Your computer", c?.let { computerLine(it) } ?: "Checking…",
                            lead = { Lead(KhIcons.laptop, bg = if (c?.state == "ready") kh.okSoft else kh.surface2, fg = if (c?.state == "ready") kh.ok else kh.ink2) },
                            trailing = c?.let { { ComputerBadge(it) } },
                            onClick = if (c != null && c.state != "ready") onComputerSetup else null,
                        )
                    },
                ))
            }
        }
    }
}

@Composable
fun ProgressScreen(onBack: () -> Unit, onRole: (Int) -> Unit) {
    val ctx = LocalContext.current
    val data = load(Unit) { ctx.api.progress() }
    val kh = LocalKh.current
    Column(Modifier.fillMaxSize().background(kh.bg)) {
        AppBar("Progress", onBack = onBack)
        data.Show { p ->
            ScreenBody(gap = 20.dp) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    KhText("Where your job search stands", style = T.lg)
                    KhText("Open roles at each stage", style = T.sm, color = kh.ink3)
                }
                KhList(p.stages.map { s -> { KhRow(s.label, null, minHeight = 52.dp, trailing = { KhText("${s.n}", style = T.md.copy(fontWeight = FontWeight.SemiBold)) }) } })
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    KhText("Applications every week", style = T.lg)
                    KhText("Last ${p.weeks.size} weeks", style = T.sm, color = kh.ink3)
                }
                KhCard {
                    val max = (p.weeks.maxOfOrNull { it.n } ?: 0).coerceAtLeast(1)
                    Row(Modifier.fillMaxWidth().height(140.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
                        p.weeks.forEach { w ->
                            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.Bottom)) {
                                KhText("${w.n}", style = T.xs.copy(fontWeight = if (w.current) FontWeight.SemiBold else FontWeight.Normal), color = kh.ink2)
                                Box(Modifier.fillMaxWidth().height((80f * w.n / max).coerceAtLeast(2f).dp).clip(RoundedCornerShape(4.dp)).background(if (w.current) kh.chartStrong else kh.chartMid))
                                KhText(w.label, style = T.xs, color = kh.ink3, maxLines = 1)
                            }
                        }
                    }
                }
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    KhText("Applications waiting for a reply", style = T.lg)
                    KhText(if (p.replyWindow.known) "Replies usually come in ${p.replyWindow.lo} to ${p.replyWindow.hi} days" else "Replies usually come in 1 to 2 weeks (too few replies yet to know yours)", style = T.sm, color = kh.ink3)
                }
                if (p.waiting.isEmpty()) KhText("No application is waiting for a reply.", style = T.sm, color = kh.ink2)
                KhList(p.waiting.map { w ->
                    {
                        KhRow("${w.role} · ${w.company}", "Day ${w.days}", onClick = { onRole(w.id) }, trailing = {
                            when (w.state) {
                                "follow_up" -> Badge("Follow up", Tone.Warn)
                                "reminder_set" -> Badge("Reminder set", Tone.Plain)
                                else -> Badge("Still normal", Tone.Plain)
                            }
                        })
                    }
                })
            }
        }
    }
}

@Composable
private fun WatchMenu(name: String, status: String, codes: WatchCodes, doer: Doer) {
    var open by remember { mutableStateOf(false) }
    Box {
        BarIcon(KhIcons.more, "$name options") { open = true }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(text = { KhText("Check $name now") }, leadingIcon = { KhIcon(KhIcons.refresh) }, onClick = { open = false; doer.act(codes.scan) })
            if (status == "paused") DropdownMenuItem(text = { KhText("Resume") }, leadingIcon = { KhIcon(KhIcons.refresh) }, onClick = { open = false; doer.act(codes.resume) })
            else DropdownMenuItem(text = { KhText("Pause") }, leadingIcon = { KhIcon(KhIcons.pause) }, onClick = { open = false; doer.act(codes.pause) })
            DropdownMenuItem(text = { KhText("Remove", color = LocalKh.current.danger) }, leadingIcon = { KhIcon(KhIcons.trash, tint = LocalKh.current.danger) }, onClick = { open = false; doer.act(codes.remove) })
        }
    }
}

@Composable
fun CompaniesScreen(pagesFirst: Boolean, onBack: () -> Unit, onAdd: () -> Unit) {
    val ctx = LocalContext.current
    val data = load(Unit) { ctx.api.companies() }
    val doer = rememberDoer(data.reload)
    var pages by remember { mutableStateOf(pagesFirst) }
    val kh = LocalKh.current
    Column(Modifier.fillMaxSize().background(kh.bg)) {
        AppBar("Companies", onBack = onBack) { BarIcon(KhIcons.plus, "Add companies or a page", onAdd) }
        data.Show { c ->
            Row(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Chip("Companies · ${c.companies.size}", !pages) { pages = false }
                Chip("Job pages to check · ${c.pages.size}", pages) { pages = true }
            }
            ScreenBody {
                if (!pages) {
                    val help = c.companies.filter { it.needsCheck }
                    if (help.isNotEmpty()) {
                        Section("Need your help", "${help.size}")
                        KhList(help.map { co ->
                            {
                                KhRow(co.name, "We guessed their job board. Is it right?", trailing = null, extra = {
                                    co.careersUrl?.let { KhText(it, style = T.mono, color = kh.ink2, maxLines = 1) }
                                    Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        KhButton("Yes, watch it", small = true, onClick = { doer.act(co.codes.resume) })
                                        KhButton("Remove", small = true, variant = Variant.Quiet, onClick = { doer.act(co.codes.remove) })
                                    }
                                })
                            }
                        })
                    }
                    Section("Watched", null) { KhButton("Check all", small = true, variant = Variant.Quiet, icon = KhIcons.refresh, onClick = { doer.run { ctx.api.say("/check") } }) }
                    KhList(c.companies.filter { !it.needsCheck }.map { co ->
                        {
                            KhRow(co.name, if (co.status == "paused") "Paused" else listOfNotNull(co.openCount?.let { "$it open roles" }, co.lastScannedAt?.let { "checked ${it.take(10)}" }).joinToString(" · "),
                                titleColor = if (co.status == "paused") kh.ink2 else kh.ink,
                                trailing = { WatchMenu(co.name, co.status, co.codes, doer) })
                        }
                    })
                } else {
                    KhList(c.pages.map { pg ->
                        {
                            KhRow(pg.label, pg.lastError?.let { "Couldn't check: $it" } ?: if (pg.status == "paused") "Paused" else "Every ${pg.intervalHours} h${pg.lastScannedAt?.let { " · checked ${it.take(10)}" } ?: ""}",
                                titleColor = if (pg.status == "paused") kh.ink2 else kh.ink,
                                trailing = { WatchMenu(pg.label, pg.status, pg.codes, doer) },
                                onClick = { Links.open(ctx, pg.url) })
                        }
                    })
                    if (c.pages.isEmpty()) KhText("No pages yet. Share a careers page to kindahired, or add one with +.", style = T.sm, color = kh.ink2)
                }
            }
        }
    }
}

@Composable
fun SettingsScreen(onBack: () -> Unit, onComputerSetup: () -> Unit, onSignedOut: () -> Unit) {
    val ctx = LocalContext.current
    val data = load(Unit) { ctx.api.settings() }
    val doer = rememberDoer(data.reload)
    val scope = rememberCoroutineScope()
    val kh = LocalKh.current
    val autofillOn = remember { ctx.getSystemService(AutofillManager::class.java)?.hasEnabledAutofillServices() == true }
    Column(Modifier.fillMaxSize().background(kh.bg)) {
        AppBar("Settings", onBack = onBack)
        data.Show { s ->
            ScreenBody(gap = 12.dp) {
                KhText("Where alerts go", style = T.sm.copy(fontWeight = FontWeight.Medium), color = kh.ink3, modifier = Modifier.padding(top = 4.dp))
                ChannelChoice(s.channel) { c -> doer.run { ctx.api.setChannel(c).copy(message = "Alerts now go to ${when (c) { "app" -> "this phone"; "both" -> "this phone and Telegram"; else -> "Telegram only" }}.") } }
                KhText("11 PM to 7:30 AM alerts arrive without a sound. Interviews within the hour always ring. Notification sounds per kind are in Android's settings.", style = T.sm, color = kh.ink3)
                KhButton("Notification settings", small = true, variant = Variant.Quiet, icon = KhIcons.bell, onClick = {
                    ctx.startActivity(Intent(AndroidSettings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(AndroidSettings.EXTRA_APP_PACKAGE, ctx.packageName))
                })

                KhText("This phone", style = T.sm.copy(fontWeight = FontWeight.Medium), color = kh.ink3, modifier = Modifier.padding(top = 8.dp))
                KhList(listOf(
                    {
                        KhRow("Autofill job forms", if (autofillOn) "On · fills from the pack for each role" else "Off · choose kindahired as your autofill service",
                            trailing = { Badge(if (autofillOn) "On" else "Off", if (autofillOn) Tone.Ok else Tone.Plain) },
                            onClick = { runCatching { ctx.startActivity(Intent(AndroidSettings.ACTION_REQUEST_SET_AUTOFILL_SERVICE, Uri.parse("package:${ctx.packageName}"))) } })
                    },
                    { KhRow("Theme", "Follows the system", trailing = null) },
                ))

                KhText("Your computer", style = T.sm.copy(fontWeight = FontWeight.Medium), color = kh.ink3, modifier = Modifier.padding(top = 8.dp))
                KhList(listOf {
                    KhRow("kindahired on your computer", computerLine(s.computer), lead = { Lead(KhIcons.laptop) }, trailing = { ComputerBadge(s.computer) },
                        onClick = if (s.computer.state != "ready") onComputerSetup else null)
                })

                KhText("Account", style = T.sm.copy(fontWeight = FontWeight.Medium), color = kh.ink3, modifier = Modifier.padding(top = 8.dp))
                KhList(listOf(
                    { KhRow(ctx.api.tokens.email ?: "Signed in", "Alerts reach ${s.devices} ${if (s.devices == 1) "phone" else "phones"}", trailing = null) },
                    { KhRow("kindahired for Android", "Version ${BuildConfig.VERSION_NAME}", trailing = null) },
                    {
                        KhRow("Sign out of this phone", null, titleColor = kh.danger, trailing = null, onClick = {
                            scope.launch {
                                ctx.api.signOut(); Setup.reset(ctx)
                                ctx.getSharedPreferences("alerts", android.content.Context.MODE_PRIVATE).edit().clear().apply()
                                onSignedOut()
                            }
                        })
                    },
                ))
            }
        }
    }
}

@Composable
fun InterviewsScreen(onBack: () -> Unit, onRole: (Int) -> Unit) {
    val ctx = LocalContext.current
    val data = load(Unit) { ctx.api.interviews() }
    val kh = LocalKh.current
    Column(Modifier.fillMaxSize().background(kh.bg)) {
        AppBar("Interviews", onBack = onBack)
        data.Show { list ->
            val next = list.interviews.firstOrNull()
            Box(Modifier.weight(1f)) {
                ScreenBody(gap = 20.dp) {
                    if (next == null) KhText("No interviews coming up.", color = kh.ink2)
                    list.interviews.forEachIndexed { i, iv ->
                        KhCard(emphasis = i == 0 && iv.soon, onClick = iv.role?.let { r -> { onRole(r.id) } }) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                Badge("Interview", Tone.Ok)
                                KhText(iv.countdown, style = T.sm, color = kh.ink3)
                            }
                            KhText(iv.role?.let { "${it.role}, ${it.company}" } ?: iv.title, style = T.lg)
                            KhText(iv.whenLabel, style = T.md, color = kh.ink2)
                            if (iv.role != null) KhText("Your application, the people and every message about it are on the role.", style = T.sm, color = kh.ink3)
                        }
                    }
                }
            }
            next?.joinUrl?.let { url ->
                val startsIn = runCatching { java.time.Duration.between(java.time.Instant.now(), java.time.Instant.parse(next.startAt)).toMinutes() }.getOrDefault(999L)
                ActionBar {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        KhButton("Join the call", variant = Variant.Primary, icon = KhIcons.video, enabled = startsIn <= 10, modifier = Modifier.fillMaxWidth(), onClick = { Links.open(ctx, url) })
                        if (startsIn > 10) KhText("Turns on 10 minutes before the start", style = T.sm, color = kh.ink3, modifier = Modifier.align(Alignment.CenterHorizontally))
                    }
                }
            }
        }
    }
}
