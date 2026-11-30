package com.kindavishal.kindahired.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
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
import com.kindavishal.kindahired.Links
import com.kindavishal.kindahired.api
import com.kindavishal.kindahired.data.ApiError
import com.kindavishal.kindahired.data.RoleDetail
import com.kindavishal.kindahired.data.RoleRow
import com.kindavishal.kindahired.ui.ActionBar
import com.kindavishal.kindahired.ui.AppBar
import com.kindavishal.kindahired.ui.Avatar
import com.kindavishal.kindahired.ui.Badge
import com.kindavishal.kindahired.ui.Bar
import com.kindavishal.kindahired.ui.BarIcon
import com.kindavishal.kindahired.ui.Callout
import com.kindavishal.kindahired.ui.CopyBlock
import com.kindavishal.kindahired.ui.Doer
import com.kindavishal.kindahired.ui.FitBadge
import com.kindavishal.kindahired.ui.KhButton
import com.kindavishal.kindahired.ui.KhCard
import com.kindavishal.kindahired.ui.KhIcon
import com.kindavishal.kindahired.ui.KhList
import com.kindavishal.kindahired.ui.KhRow
import com.kindavishal.kindahired.ui.KhText
import com.kindavishal.kindahired.ui.Lead
import com.kindavishal.kindahired.ui.LocalSnack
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val STAGES = listOf("new" to "New", "ready" to "Ready", "applied" to "Applied", "interviewing" to "Interviewing")

@Composable
fun Chip(label: String, on: Boolean, onClick: () -> Unit) {
    val kh = LocalKh.current
    Box(
        Modifier.height(36.dp).clip(RoundedCornerShape(6.dp)).background(if (on) kh.accent else kh.surface)
            .border(1.dp, if (on) kh.accent else kh.lineStrong, RoundedCornerShape(6.dp)).clickable(onClick = onClick).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) { KhText(label, style = T.sm.copy(fontWeight = FontWeight.Medium), color = if (on) kh.accentInk else kh.ink2, maxLines = 1) }
}

@Composable
fun RolesScreen(stage: String, onStage: (String) -> Unit, onRole: (Int) -> Unit, onSearch: () -> Unit, onAdd: () -> Unit, onTidy: () -> Unit, refreshKey: Int, selected: Int? = null) {
    val ctx = LocalContext.current
    val data = load(stage, refreshKey) { ctx.api.roles(stage) }
    val doer = rememberDoer(data.reload)
    val kh = LocalKh.current
    Column(Modifier.fillMaxSize().background(kh.bg)) {
        AppBar("Roles") {
            BarIcon(KhIcons.search, "Search roles", onSearch)
            BarIcon(KhIcons.plus, "Add a link", onAdd)
        }
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            STAGES.forEach { (key, label) ->
                val n = data.data?.counts?.get(key)
                Chip(if (n != null) "$label · $n" else label, stage == key) { onStage(key) }
            }
        }
        data.Show { r ->
            ScreenBody {
                if (r.roles.isEmpty()) KhCard { KhText(if (stage == "new") "No new matches right now. New roles arrive as your job pages and companies are checked." else "Nothing here yet.", style = T.sm, color = kh.ink2) }
                else {
                    Section(if (stage == "new") "New matches" else STAGES.first { it.first == r.stage }.second, if (stage == "new") "Swipe right: prepare · left: skip" else null)
                    KhList(r.roles.map { role -> { key(role.id) { RoleSwipeRow(role, stage == "new", doer, selected == role.id) { onRole(role.id) } } } })
                }
                if (stage == "new" && r.closeCalls.isNotEmpty()) {
                    Section("Close calls", "${r.closeCalls.size} skipped, worth a look")
                    KhList(r.closeCalls.map { c ->
                        { KhRow("${c.role} · ${c.company}", c.reason?.let { "Skipped: $it" }, trailing = { KhButton("Read it", small = true, onClick = { doer.act(c.code ?: c.codes.read ?: "o:read:${c.id}") }) }, onClick = { onRole(c.id) }) }
                    })
                }
                if (r.lookClosed > 0) {
                    KhCard(onClick = onTidy) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Lead(KhIcons.x, bg = kh.warnSoft, fg = kh.warn)
                            Column(Modifier.weight(1f)) {
                                KhText("${r.lookClosed} ${if (r.lookClosed == 1) "posting looks" else "postings look"} closed", style = T.baseMedium)
                                KhText("Close them in one go", style = T.sm, color = kh.ink3)
                            }
                            KhIcon(KhIcons.chevron, tint = kh.ink3)
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RoleSwipeRow(role: RoleRow, swipe: Boolean, doer: Doer, selected: Boolean, onClick: () -> Unit) {
    val kh = LocalKh.current
    val ctx = LocalContext.current
    val row: @Composable () -> Unit = {
        KhRow(
            role.role,
            listOfNotNull(role.company, sourceLabel(role.source)).joinToString(" · "),
            modifier = if (selected) Modifier.background(kh.selected) else Modifier,
            onClick = onClick,
            extra = {
                Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FitBadge(role.fit)
                    role.closesOn?.let { Badge("Closes ${com.kindavishal.kindahired.ui.shortDate(it)}", Tone.Warn) }
                    if (role.packStatus == "approved" || role.packStatus == "building") Badge("Preparing", Tone.Info)
                }
            },
        )
    }
    if (!swipe) return row()
    val state = rememberSwipeToDismissBoxState(confirmValueChange = { v ->
        when (v) {
            SwipeToDismissBoxValue.StartToEnd -> { doer.act(role.codes.prepare); true }
            SwipeToDismissBoxValue.EndToStart -> { doer.act(role.codes.skip, undo = { ctx.api.act(role.codes.prepare) }); true }
            else -> false
        }
    })
    SwipeToDismissBox(state, backgroundContent = {
        val prepare = state.dismissDirection == SwipeToDismissBoxValue.StartToEnd
        Row(
            Modifier.fillMaxSize().background(if (prepare) kh.accent else kh.ink2).padding(horizontal = 20.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = if (prepare) Arrangement.Start else Arrangement.End,
        ) {
            val fg = if (prepare) kh.accentInk else kh.bg
            if (prepare) { KhIcon(KhIcons.check, tint = fg); KhText("  Prepare", style = T.baseMedium, color = fg) }
            else { KhText("Skip  ", style = T.baseMedium, color = fg); KhIcon(KhIcons.x, tint = fg) }
        }
    }) { row() }
}

private fun sourceLabel(source: String?) = when {
    source == null -> null
    source.startsWith("watch:") -> "via ${source.removePrefix("watch:")}"
    source.startsWith("company:") -> "via ${source.removePrefix("company:")}'s job board"
    source.startsWith("x:") -> "via X"
    source == "linkedin_saved" -> "via LinkedIn"
    source.contains("gmail") || source.contains("email") -> "via your email"
    else -> null
}

/** A role: the match card while it's new, the full application pack once it's ready. */
@Composable
fun RoleScreen(id: Int, onBack: () -> Unit, onQuestions: (Int) -> Unit, onComputerSetup: () -> Unit, embedded: Boolean = false) {
    val ctx = LocalContext.current
    val data = load(id) { ctx.api.role(id) }
    val doer = rememberDoer(data.reload)
    val kh = LocalKh.current
    // While an application is being prepared, check back every 20 seconds.
    LaunchedEffect(data.data?.packStatus) {
        while (data.data?.packStatus == "approved" || data.data?.packStatus == "building") { delay(20_000); data.reload() }
    }
    Column(Modifier.fillMaxSize().background(kh.bg)) {
        AppBar(onBack = if (embedded) null else onBack) {
            data.data?.let { r ->
                (r.applyUrl ?: r.sourceUrl)?.let { BarIcon(KhIcons.external, "Open the posting") { Links.open(ctx, it) } }
            }
        }
        data.Show { r ->
            Box(Modifier.weight(1f)) {
                ScreenBody(gap = 20.dp) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        KhText(listOfNotNull(r.company, r.pay).joinToString(" · "), style = T.sm, color = kh.ink3)
                        KhText(r.role, style = T.xl)
                        Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            when {
                                r.status == "applied" -> Badge("Applied", Tone.Plain)
                                r.pack != null -> Badge("Ready to apply", Tone.Info)
                            }
                            FitBadge(r.fit)
                            r.closesOn?.let { Badge("Closes ${com.kindavishal.kindahired.ui.shortDate(it)}", Tone.Warn) }
                        }
                    }
                    when {
                        r.pack != null -> PackBody(r, doer, onQuestions)
                        r.packStatus == "approved" || r.packStatus == "building" -> Preparing(r, onComputerSetup)
                        else -> MatchBody(r)
                    }
                    if (r.pack == null && r.status in setOf("found", "decide")) {
                        KhButton("Posting closed", icon = KhIcons.x, variant = Variant.Quiet, onClick = { doer.act(r.codes.closed) })
                    }
                }
            }
            RoleBar(r, doer)
        }
    }
}

@Composable
private fun MatchBody(r: RoleDetail) {
    val kh = LocalKh.current
    r.fitRead?.takeIf { it.isNotBlank() }?.let {
        KhCard {
            KhText("The fit, honestly", style = T.md.copy(fontWeight = FontWeight.SemiBold))
            KhText(it, style = T.sm, color = kh.ink2)
        }
    }
    r.companyBrief?.takeIf { it.isNotBlank() }?.let {
        KhCard {
            KhText("About ${r.company}", style = T.md.copy(fontWeight = FontWeight.SemiBold))
            KhText(it, style = T.sm, color = kh.ink2)
        }
    }
    KhList(listOfNotNull<@Composable () -> Unit>(
        r.source?.let { s -> { KhRow("Found", sourceLabel(s) ?: s, minHeight = 52.dp, trailing = null) } },
        if (r.people.isNotEmpty()) ({ KhRow("People to contact", "${r.people.size}", minHeight = 52.dp, trailing = null) }) else null,
        r.postingState?.let { s -> { KhRow("Posting", if (s == "open") "Open" else if (s == "closed") "Looks closed" else "Not checked yet", minHeight = 52.dp, trailing = null) } },
    ))
}

@Composable
private fun Preparing(r: RoleDetail, onComputerSetup: () -> Unit) {
    val kh = LocalKh.current
    if (r.computer.state == "ready") {
        KhCard {
            KhText("Preparing your application", style = T.lg)
            KhText("Your computer is on it: resume, cover note, form answers and people to contact. Usually 2 to 4 minutes; you'll get a notification when it's ready.", style = T.sm, color = kh.ink2)
            Bar(0.5f)
        }
    } else {
        KhCard {
            KhText("Waiting for your computer", style = T.lg)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Lead(KhIcons.laptop)
                KhText(if (r.computer.state == "offline") "Closed or asleep" else "Not set up yet", style = T.baseMedium, modifier = Modifier.weight(1f))
                Badge(if (r.computer.state == "offline") "Asleep or closed" else "Not connected", Tone.Warn)
            }
            KhText("Your application is queued. It starts as soon as kindahired is open on your computer, and a reminder waits for you there.", style = T.sm, color = kh.ink2)
            if (r.computer.state != "offline") KhButton("Set up the computer app", small = true, onClick = onComputerSetup)
        }
    }
}

@Composable
private fun PackBody(r: RoleDetail, doer: Doer, onQuestions: (Int) -> Unit) {
    val ctx = LocalContext.current
    val kh = LocalKh.current
    val scope = rememberCoroutineScope()
    val snack = LocalSnack.current
    val pack = r.pack ?: return
    if (pack.questions.isNotEmpty()) {
        KhCard(onClick = { onQuestions(r.id) }) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Lead(KhIcons.form, bg = kh.warnSoft, fg = kh.warn)
                Column(Modifier.weight(1f)) {
                    KhText(if (pack.questions.size == 1) "1 question needs your answer" else "${pack.questions.size} questions need your answers", style = T.baseMedium)
                    KhText(pack.questions.joinToString(", "), style = T.sm, color = kh.ink3, maxLines = 1)
                }
                KhIcon(KhIcons.chevron, tint = kh.ink3)
            }
        }
    }
    pack.resume?.let { file ->
        Section("Resume", "Tailored for this role")
        KhList(listOf(
            {
                KhRow(file.name, "PDF", lead = { Lead(KhIcons.file) }, trailing = {
                    KhButton("Open", small = true, onClick = {
                        scope.launch {
                            try { Links.viewFile(ctx, ctx.api.download(file.url, file.name)) } catch (e: ApiError) { snack.showSnackbar(e.message) }
                        }
                    })
                })
            },
            {
                KhRow("Save to Downloads", "So the job form's upload button finds it", minHeight = 52.dp, lead = { Lead(KhIcons.download) }, trailing = null, onClick = {
                    scope.launch {
                        try {
                            val saved = Links.saveToDownloads(ctx, ctx.api.download(file.url, file.name))
                            if (saved) snack.showSnackbar("Saved in Downloads › kindahired")
                        } catch (e: ApiError) { snack.showSnackbar(e.message) }
                    }
                })
            },
        ))
    }
    pack.coverNote?.let { note ->
        Section("Cover note") { KhButton("Copy", small = true, variant = Variant.Quiet, icon = KhIcons.copy, onClick = { Links.copy(ctx, "Cover note", note) }) }
        CopyBlock(note)
    }
    if (pack.answers.isNotEmpty()) {
        val blank = { a: String -> a.contains("[FILL IN", ignoreCase = true) }
        Section("Form answers", "${pack.answers.count { !blank(it.a) }} ready")
        KhList(pack.answers.map { qa ->
            {
                if (blank(qa.a)) KhRow("Needs your answer", qa.q, titleColor = kh.warn, onClick = { onQuestions(r.id) })
                else KhRow(qa.a, qa.q, titleColor = kh.ink, trailing = {
                    BarIcon(KhIcons.copy, "Copy answer") { Links.copy(ctx, qa.q, qa.a) }
                })
            }
        })
    } else pack.formAnswers?.let { Section("Form answers"); CopyBlock(it) }
    if (r.people.isNotEmpty()) {
        Section("People to contact", "${r.people.size}")
        KhList(r.people.map { p ->
            {
                KhRow(p.name, listOfNotNull(p.title, p.degree).joinToString(" · "), lead = { Avatar(p.name) }, trailing = null, extra = {
                    Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        when {
                            p.status != "drafted" -> Badge(if (p.status == "replied") "Replied" else "Sent", if (p.status == "replied") Tone.Ok else Tone.Plain)
                            p.note != null && p.linkedin != null -> KhButton("Copy note, open LinkedIn", small = true, icon = KhIcons.copy, onClick = {
                                Links.copy(ctx, "Note", p.note)
                                Links.open(ctx, p.linkedin)
                                // LinkedIn shows nothing until they accept, so opening it counts as sent.
                                doer.act(p.codes.noteSent)
                            })
                            p.note != null -> KhButton("Copy note", small = true, icon = KhIcons.copy, onClick = { Links.copy(ctx, "Note", p.note) })
                        }
                    }
                })
            }
        })
    }
    pack.checkNotes?.takeIf { it.isNotBlank() }?.let { Callout(KhIcons.eye, "Double-check before you send", it) }
}

@Composable
private fun RoleBar(r: RoleDetail, doer: Doer) {
    val ctx = LocalContext.current
    when {
        r.status == "applied" || r.status == "interviewing" -> Unit
        r.pack != null -> ActionBar {
            r.applyUrl?.let { url -> KhButton("Open the application", variant = Variant.Primary, icon = KhIcons.external, modifier = Modifier.weight(1f), onClick = { Links.open(ctx, url) }) }
            KhButton("Applied", onClick = { doer.act(r.codes.applied ?: "o:applied:${r.id}") }, modifier = if (r.applyUrl == null) Modifier.weight(1f) else Modifier)
        }
        r.packStatus == "approved" || r.packStatus == "building" -> Unit
        r.status in setOf("found", "decide", "ready") -> ActionBar {
            KhButton("Prepare my application", variant = Variant.Primary, modifier = Modifier.weight(1f), onClick = { doer.act(r.codes.prepare) })
            KhButton("Skip", onClick = { doer.act(r.codes.skip) })
        }
        else -> ActionBar { KhButton("Prepare it anyway", modifier = Modifier.weight(1f), onClick = { doer.act(r.codes.prepare) }) }
    }
}

/** The questions only the person can answer, typed at the bottom of the screen. */
@Composable
fun QuestionsScreen(id: Int, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val data = load(id) { ctx.api.role(id) }
    val scope = rememberCoroutineScope()
    val kh = LocalKh.current
    val answers = remember { mutableStateListOf<String>() }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().background(kh.bg).imePadding()) {
        AppBar("Before you apply", onBack = onBack)
        data.Show { r ->
            val qs = r.pack?.questions.orEmpty()
            while (answers.size < qs.size) answers.add("")
            Column(Modifier.weight(1f).padding(horizontal = 16.dp)) {
                KhText("The ${r.company} form asks ${if (qs.size == 1) "one thing" else "${qs.size} things"} we couldn't answer for you. Your answers go into the application.", style = T.md, color = kh.ink2)
                Box(Modifier.weight(1f))
                ScreenBody(padding = androidx.compose.foundation.layout.PaddingValues(vertical = 12.dp), gap = 16.dp) {
                    qs.forEachIndexed { i, q -> Field(q.replaceFirstChar { it.uppercase() }, answers[i], { answers[i] = it }) }
                    error?.let { KhText(it, style = T.sm, color = kh.danger) }
                }
            }
            ActionBar {
                KhButton("Skip for now", variant = Variant.Quiet, onClick = onBack)
                KhButton(if (saving) "Saving…" else "Save answers", variant = Variant.Primary, modifier = Modifier.weight(1f), enabled = !saving && answers.take(qs.size).all { it.isNotBlank() }, onClick = {
                    saving = true
                    scope.launch {
                        try { ctx.api.answers(id, answers.take(qs.size)); onBack() } catch (e: ApiError) { error = e.message }
                        saving = false
                    }
                })
            }
        }
    }
}

/** Postings that no longer load: close them one by one or all together. */
@Composable
fun TidyScreen(onBack: () -> Unit) {
    val ctx = LocalContext.current
    val data = load(Unit) { ctx.api.roles("new") }
    val doer = rememberDoer(data.reload)
    val kh = LocalKh.current
    Column(Modifier.fillMaxSize().background(kh.bg)) {
        AppBar("Look closed", onBack = onBack)
        data.Show { r ->
            Box(Modifier.weight(1f)) {
                ScreenBody {
                    KhText(if (r.lookClosedRoles.isEmpty()) "Nothing looks closed right now." else "${r.lookClosedRoles.size} ${if (r.lookClosedRoles.size == 1) "posting no longer loads or says it's" else "postings no longer load or say they're"} filled. Close them and their tasks go too.", style = T.md, color = kh.ink2)
                    KhList(r.lookClosedRoles.map { o ->
                        { KhRow("${o.role} · ${o.company}", o.reason, trailing = { KhButton("Close", small = true, onClick = { doer.act(o.codes.closed) }) }) }
                    })
                    KhText("Applied roles stay open: a closed posting doesn't mean they've decided.", style = T.sm, color = kh.ink3)
                }
            }
            if (r.lookClosedRoles.isNotEmpty()) ActionBar {
                KhButton("Close all ${r.lookClosedRoles.size}", variant = Variant.Primary, modifier = Modifier.weight(1f), onClick = {
                    doer.run { r.lookClosedRoles.forEach { ctx.api.act(it.codes.closed) }; com.kindavishal.kindahired.data.ActResult(message = "Closed ${r.lookClosedRoles.size}. They're off your list.") }
                })
            }
        }
    }
}

