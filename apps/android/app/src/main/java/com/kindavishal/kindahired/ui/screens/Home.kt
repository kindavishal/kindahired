package com.kindavishal.kindahired.ui.screens

import android.app.DatePickerDialog
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.kindavishal.kindahired.api
import com.kindavishal.kindahired.data.Computer
import com.kindavishal.kindahired.data.Home
import com.kindavishal.kindahired.data.Task
import com.kindavishal.kindahired.ui.ActionBar
import com.kindavishal.kindahired.ui.AppBar
import com.kindavishal.kindahired.ui.Badge
import com.kindavishal.kindahired.ui.BarIcon
import com.kindavishal.kindahired.ui.Callout
import com.kindavishal.kindahired.ui.Doer
import com.kindavishal.kindahired.ui.KhButton
import com.kindavishal.kindahired.ui.KhCard
import com.kindavishal.kindahired.ui.KhIcon
import com.kindavishal.kindahired.ui.KhList
import com.kindavishal.kindahired.ui.KhRow
import com.kindavishal.kindahired.ui.KhText
import com.kindavishal.kindahired.ui.Lead
import com.kindavishal.kindahired.ui.Muted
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
import java.time.DayOfWeek
import java.time.Duration
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.temporal.TemporalAdjusters

/** Where Home's links lead. */
interface HomeNav {
    fun search()
    fun add()
    fun interview(id: Int)
    fun role(id: Int)
    fun roles(stage: String = "new")
    fun people()
    fun progress()
    fun computerSetup()
}

fun taskTone(kind: String) = when (kind) {
    "reply" -> Tone.Danger
    "interview" -> Tone.Ok
    "apply", "deadline" -> Tone.Info
    "send_note", "send_dm" -> Tone.Info
    else -> Tone.Neutral
}
fun taskLabel(kind: String) = when (kind) {
    "reply" -> "Reply"; "send_note" -> "Note"; "send_dm" -> "Message"; "follow_up" -> "Follow up"
    "apply" -> "Apply"; "deadline" -> "Deadline"; "decide" -> "Decide"; "interview" -> "Interview"; else -> "Task"
}

@Composable
fun HomeScreen(nav: HomeNav, refreshKey: Int) {
    val ctx = LocalContext.current
    val data = load(refreshKey) { ctx.api.home() }
    val doer = rememberDoer(data.reload)
    var sheetFor by remember { mutableStateOf<Task?>(null) }
    Column(Modifier.fillMaxSize().background(LocalKh.current.bg)) {
        AppBar("Home") {
            BarIcon(KhIcons.search, "Search", nav::search)
            BarIcon(KhIcons.plus, "Add a link", nav::add)
        }
        data.Show { home ->
            val first = home.tasks.firstOrNull()
            Box(Modifier.weight(1f)) { HomeBody(home, nav, doer, onMore = { sheetFor = it }) }
            if (first != null) FirstTaskBar(first, doer, onLater = { sheetFor = first })
        }
    }
    sheetFor?.let { t -> TaskSheet(t, doer, onClose = { sheetFor = null }) }
}

@Composable
private fun HomeBody(home: Home, nav: HomeNav, doer: Doer, onMore: (Task) -> Unit) {
    val kh = LocalKh.current
    val first = home.tasks.firstOrNull()
    ScreenBody {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            KhText(home.date, style = T.sm, color = kh.ink3)
            KhText(
                when {
                    home.counts.due > 1 -> "${home.greeting}. ${home.counts.due} tasks are due. Start with the one below."
                    first != null -> "${home.greeting}. One task is due: the one below."
                    else -> "${home.greeting}. Nothing needs you right now."
                },
                style = T.md,
            )
        }
        if (home.computer.state != "ready") ComputerNotice(home.computer, nav)
        home.interview?.let { iv ->
            KhCard(emphasis = iv.soon, onClick = { nav.interview(iv.id) }) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Badge("Interview", Tone.Ok)
                            KhText(iv.whenLabel, style = T.sm.copy(fontWeight = FontWeight.Medium), color = kh.ink2, maxLines = 1)
                        }
                        KhText(iv.role?.let { "${it.role} · ${it.company}" } ?: iv.title, style = T.base.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
                        KhText(iv.countdown, style = T.sm, color = kh.ink3)
                    }
                    KhIcon(KhIcons.chevron, tint = kh.ink3)
                }
            }
        }
        if (first != null) {
            KhCard(onClick = first.role?.let { r -> { nav.role(r.id) } }) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Badge(taskLabel(first.kind), taskTone(first.kind))
                    KhText(first.due.text, style = T.sm, color = if (first.due.tone == "danger") kh.danger else kh.ink3, modifier = Modifier.weight(1f))
                    KhText("First", style = T.sm.copy(fontWeight = FontWeight.Medium), color = kh.ink3)
                }
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    KhText(first.title, style = T.lg)
                    first.role?.let { KhText("${it.company} · ${it.role}", style = T.sm, color = kh.ink2) }
                }
                first.why?.let { Muted(it) }
                first.action?.copy?.let { com.kindavishal.kindahired.ui.CopyBlock(it) }
                first.action?.note?.let { KhText(it, style = T.sm, color = kh.ink3) }
            }
        }
        val next = home.tasks.drop(1)
        if (next.isNotEmpty()) {
            Section("Up next", "Swipe right: done · left: later")
            KhList(next.map { t -> { key(t.id) { SwipeTask(t, doer, onOpen = { onMore(t) }) } } })
        }
        if (home.waiting.isNotEmpty()) {
            KhList(listOf {
                KhRow(
                    "Waiting to confirm",
                    home.waiting.joinToString(" · ") { it.title } + " · clears when the sync sees it done",
                    minHeight = 56.dp,
                    lead = { KhIcon(KhIcons.clock, tint = kh.ink3) },
                    trailing = { KhText("${home.waiting.size}", style = T.sm, color = kh.ink3) },
                )
            })
        }
        if (home.computer.state != "ready" && (home.waitingForComputer.applications.isNotEmpty() || home.waitingForComputer.rolesToRead > 0)) {
            Section("Waiting for your computer", "${home.waitingForComputer.applications.size + home.waitingForComputer.rolesToRead}")
            val rows = mutableListOf<@Composable () -> Unit>()
            home.waitingForComputer.applications.forEach { r ->
                rows += { KhRow("${r.role} · ${r.company}", "Application queued", lead = { Lead(KhIcons.clock) }, trailing = null, onClick = { nav.role(r.id) }) }
            }
            if (home.waitingForComputer.rolesToRead > 0) {
                rows += { KhRow("${home.waitingForComputer.rolesToRead} new roles to read", "Fit reads queued", lead = { Lead(KhIcons.clock) }, trailing = null) }
            }
            KhList(rows)
        }
        if (home.tasks.isEmpty()) {
            KhCard {
                Lead(KhIcons.check, bg = kh.okSoft, fg = kh.ok)
                KhText("Nothing needs you right now", style = T.lg)
                KhText("Tasks you've opened clear on their own once the sync sees them done.", style = T.sm, color = kh.ink2)
            }
        }
        Section("When you're done")
        KhList(listOf(
            { KhRow("All tasks", null, minHeight = 52.dp, trailing = { Trail("${home.counts.due}") }, onClick = { nav.roles("new") }) },
            { KhRow("Roles closing soon", null, minHeight = 52.dp, trailing = { Trail("${home.counts.closingSoon}") }, onClick = { nav.roles("new") }) },
            { KhRow("No reply yet", null, minHeight = 52.dp, trailing = { Trail("${home.counts.noReply}") }, onClick = nav::progress) },
        ))
    }
}

@Composable
private fun Trail(count: String) {
    val kh = LocalKh.current
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        KhText(count, style = T.sm, color = kh.ink3)
        KhIcon(KhIcons.chevron, tint = kh.ink3)
    }
}

/** The computer app runs the AI: when it isn't connected, Home says so and what is waiting for it. */
@Composable
fun ComputerNotice(c: Computer, nav: HomeNav) {
    Callout(
        KhIcons.laptop,
        if (c.state == "offline") "Your computer is closed or asleep" else "Your computer isn't connected",
        if (c.state == "offline") "New roles are still found. Applications are prepared as soon as kindahired is open on your computer."
        else "New roles are still found, but nothing is prepared until the kindahired app on your computer is signed in.",
    ) {
        if (c.state != "offline") KhButton("Set it up", small = true, onClick = nav::computerSetup, modifier = Modifier.padding(top = 6.dp))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SwipeTask(t: Task, doer: Doer, onOpen: () -> Unit) {
    val kh = LocalKh.current
    val state = rememberSwipeToDismissBoxState(confirmValueChange = { v ->
        when (v) {
            SwipeToDismissBoxValue.StartToEnd -> { doer.done(t); true }
            SwipeToDismissBoxValue.EndToStart -> { doer.later(t, 24); true }
            else -> false
        }
    })
    SwipeToDismissBox(
        state = state,
        backgroundContent = {
            val toDone = state.dismissDirection == SwipeToDismissBoxValue.StartToEnd
            Row(
                Modifier.fillMaxSize().background(if (toDone) kh.okDot else kh.warnDot).padding(horizontal = 20.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = if (toDone) Arrangement.Start else Arrangement.End,
            ) {
                val fg = if (toDone) Color.White else Color(0xFF1A1A1A)
                if (toDone) { KhIcon(KhIcons.check, tint = fg); KhText("  Done", style = T.baseMedium, color = fg) }
                else { KhText("Later  ", style = T.baseMedium, color = fg); KhIcon(KhIcons.clock, tint = fg) }
            }
        },
    ) {
        KhRow(
            t.title,
            listOfNotNull(t.role?.company, t.due.text).joinToString(" · "),
            lead = { Lead(KhIcons.forTask(t.kind)) },
            trailing = t.action?.let { a -> { KhButton(shortLabel(a.label), small = true, onClick = { doer.doTask(t) }, icon = if (a.copy != null) KhIcons.copy else null) } },
            onClick = onOpen,
        )
    }
}

private fun shortLabel(label: String) = when {
    label.length <= 12 -> label
    label.startsWith("Copy", true) -> "Copy, open"
    label.contains("Gmail", true) -> "Reply"
    label.startsWith("Apply", true) -> "Apply"
    label.startsWith("Join", true) -> "Join"
    else -> "Open"
}

@Composable
private fun FirstTaskBar(t: Task, doer: Doer, onLater: () -> Unit) {
    ActionBar(aboveTabs = !com.kindavishal.kindahired.ui.LocalWide.current) {
        val a = t.action
        if (a != null) KhButton(a.label, variant = Variant.Primary, icon = if (a.copy != null) KhIcons.copy else if (a.url.contains("mail.google")) KhIcons.mail else KhIcons.external, modifier = Modifier.weight(1f), onClick = { doer.doTask(t) })
        else KhButton("Done", variant = Variant.Primary, icon = KhIcons.check, modifier = Modifier.weight(1f), onClick = { doer.done(t) })
        KhButton("Later", onClick = onLater, icon = KhIcons.down)
    }
}

/** Later, with preset dates, and the less common moves for a task. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TaskSheet(t: Task, doer: Doer, onClose: () -> Unit) {
    val ctx = LocalContext.current
    val kh = LocalKh.current
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    fun hoursUntil(day: LocalDate) = Duration.between(LocalDateTime.now(), day.atTime(9, 0)).toHours().toInt().coerceAtLeast(1)
    fun pick(hours: Int) { doer.later(t, hours); onClose() }
    ModalBottomSheet(onDismissRequest = onClose, sheetState = state, containerColor = kh.surface, shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp)) {
        Column(Modifier.fillMaxWidth().wrapContentHeight().padding(start = 16.dp, end = 16.dp, bottom = 24.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                KhText(t.title, style = T.lg)
                KhText(listOfNotNull(t.role?.company, t.due.text).joinToString(" · "), style = T.sm, color = kh.ink3)
            }
            KhText("Remind me", style = T.sm.copy(fontWeight = FontWeight.Medium), color = kh.ink2, modifier = Modifier.padding(top = 4.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KhButton("Tomorrow", modifier = Modifier.weight(1f), onClick = { pick(24) })
                KhButton("After 3 days", modifier = Modifier.weight(1f), onClick = { pick(72) })
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KhButton("Next Monday", modifier = Modifier.weight(1f), onClick = { pick(hoursUntil(LocalDate.now().with(TemporalAdjusters.next(DayOfWeek.MONDAY)))) })
                KhButton("Pick a date", icon = KhIcons.calendar, modifier = Modifier.weight(1f), onClick = {
                    val tomorrow = LocalDate.now().plusDays(1)
                    DatePickerDialog(ctx, { _, y, m, d -> pick(hoursUntil(LocalDate.of(y, m + 1, d)).coerceAtMost(24 * 14)) }, tomorrow.year, tomorrow.monthValue - 1, tomorrow.dayOfMonth)
                        .apply { datePicker.minDate = System.currentTimeMillis() + 86_400_000; datePicker.maxDate = System.currentTimeMillis() + 14 * 86_400_000L }
                        .show()
                })
            }
            Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).clip(RoundedCornerShape(1.dp)).background(kh.line).padding(top = 1.dp))
            SheetItem(KhIcons.check, "I already did this") { doer.done(t); onClose() }
            SheetItem(KhIcons.trash, "Drop this task", danger = true) { doer.drop(t); onClose() }
        }
    }
}

@Composable
private fun SheetItem(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, danger: Boolean = false, onClick: () -> Unit) {
    val kh = LocalKh.current
    val fg = if (danger) kh.danger else kh.ink
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(6.dp)).clickable(onClick = onClick).padding(horizontal = 4.dp, vertical = 14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        KhIcon(icon, tint = fg)
        KhText(label, color = fg, style = T.baseMedium)
    }
}
