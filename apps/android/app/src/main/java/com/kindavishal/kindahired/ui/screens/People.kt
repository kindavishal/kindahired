package com.kindavishal.kindahired.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.kindavishal.kindahired.Links
import com.kindavishal.kindahired.api
import com.kindavishal.kindahired.data.OutreachItem
import com.kindavishal.kindahired.ui.ActionBar
import com.kindavishal.kindahired.ui.AppBar
import com.kindavishal.kindahired.ui.Avatar
import com.kindavishal.kindahired.ui.Badge
import com.kindavishal.kindahired.ui.BarIcon
import com.kindavishal.kindahired.ui.CopyBlock
import com.kindavishal.kindahired.ui.KhButton
import com.kindavishal.kindahired.ui.KhCard
import com.kindavishal.kindahired.ui.KhList
import com.kindavishal.kindahired.ui.KhRow
import com.kindavishal.kindahired.ui.KhText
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

@Composable
fun Tile(n: Int, label: String, modifier: Modifier = Modifier, on: Boolean = false) {
    val kh = LocalKh.current
    Column(
        modifier.clip(RoundedCornerShape(12.dp)).background(kh.surface).border(if (on) 1.5.dp else 1.dp, if (on) kh.accent else kh.line, RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        KhText("$n", style = T.stat)
        KhText(label, style = T.sm, color = kh.ink2)
    }
}

@Composable
fun PeopleScreen(onPerson: (Int) -> Unit, onSearch: () -> Unit, refreshKey: Int) {
    val ctx = LocalContext.current
    val data = load(refreshKey) { ctx.api.people() }
    val doer = rememberDoer(data.reload)
    Column(Modifier.fillMaxSize().background(LocalKh.current.bg)) {
        AppBar("People") { BarIcon(KhIcons.search, "Search people", onSearch) }
        data.Show { p ->
            ScreenBody {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Tile(p.tiles.notesDue, "Notes due", Modifier.weight(1f), on = true)
                    Tile(p.tiles.noReply, "No reply yet", Modifier.weight(1f))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Tile(p.tiles.inConversation, "In conversation", Modifier.weight(1f))
                    Tile(p.tiles.everyone, "Everyone", Modifier.weight(1f))
                }
                if (p.due.isNotEmpty()) {
                    Section("Due now", "${p.due.size}")
                    KhList(p.due.map { t ->
                        {
                            KhRow(t.title, listOfNotNull(t.role?.company, t.due.text).joinToString(" · "),
                                lead = { com.kindavishal.kindahired.ui.Lead(KhIcons.forTask(t.kind)) },
                                trailing = t.action?.let { { KhButton(if (it.copy != null) "Copy, open" else "Open", small = true, icon = if (it.copy != null) KhIcons.copy else null, onClick = { doer.doTask(t) }) } })
                        }
                    })
                }
                Section("Everyone", "${p.tiles.everyone}")
                KhList(p.everyone.map { c ->
                    { KhRow(c.name, listOfNotNull(c.title, c.company).joinToString(", "), lead = { Avatar(c.name) }, onClick = { onPerson(c.id) }) }
                })
            }
        }
    }
}

private fun outreachLine(o: OutreachItem) = when {
    o.repliedAt != null -> "Replied"
    o.acceptedAt != null -> "Accepted your note"
    o.status == "note_sent" -> "Note sent, not accepted yet"
    o.status == "dm_sent" -> "Message sent, no reply yet"
    o.status == "skipped" -> "Skipped"
    else -> "Note drafted, not sent"
}

/** One person: the drafted note, with the button that copies it and opens their LinkedIn. */
@Composable
fun PersonScreen(id: Int, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val data = load(id) { ctx.api.person(id) }
    val doer = rememberDoer(data.reload)
    val kh = LocalKh.current
    Column(Modifier.fillMaxSize().background(kh.bg)) {
        AppBar(onBack = onBack)
        data.Show { p ->
            val draft = p.outreach.firstOrNull { it.status == "drafted" && it.note != null }
            val accepted = p.outreach.firstOrNull { it.acceptedAt != null && it.message != null && it.status != "dm_sent" && it.repliedAt == null }
            Box(Modifier.weight(1f)) {
                ScreenBody(gap = 20.dp) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        Avatar(p.name, size = 56.dp)
                        Column(Modifier.weight(1f)) {
                            KhText(p.name, style = T.xl)
                            p.title?.let { KhText(it, style = T.sm, color = kh.ink2) }
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        p.degree?.let { Badge(it, Tone.Plain) }
                        if (draft != null) Badge("Note due", Tone.Warn)
                    }
                    if (draft != null) KhCard {
                        Section("Connection note", "${draft.note!!.length} of 200")
                        CopyBlock(draft.note)
                        KhText("The button below copies it and opens their profile in the LinkedIn app. Paste it in \"Add a note\".", style = T.sm, color = kh.ink3)
                    }
                    if (accepted != null) KhCard {
                        Section("They accepted")
                        CopyBlock(accepted.message!!)
                        KhButton("Copy the message", small = true, icon = KhIcons.copy, onClick = { Links.copy(ctx, "Message", accepted.message) })
                    }
                    if (p.outreach.isNotEmpty()) {
                        Section("History")
                        KhList(p.outreach.map { o ->
                            { KhRow(outreachLine(o), listOfNotNull(o.role, o.company).joinToString(" · ").ifBlank { null }, minHeight = 52.dp, trailing = null) }
                        })
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        p.outreach.firstOrNull { it.status in setOf("note_sent", "dm_sent") }?.let { o -> KhButton("They replied", small = true, onClick = { doer.act(o.codes.replied) }) }
                        KhButton("Stop reminders for them", small = true, variant = Variant.Quiet, icon = KhIcons.bell, onClick = { doer.act(p.stopCode) })
                    }
                }
            }
            when {
                draft != null && p.linkedin != null -> ActionBar {
                    KhButton("Copy note, open LinkedIn", variant = Variant.Primary, icon = KhIcons.copy, modifier = Modifier.weight(1f), onClick = {
                        Links.copy(ctx, "Note", draft.note!!)
                        Links.open(ctx, p.linkedin)
                        doer.act(draft.codes.noteSent)
                    })
                }
                p.linkedin != null -> ActionBar { KhButton("Open their LinkedIn", icon = KhIcons.linkedin, modifier = Modifier.weight(1f).fillMaxWidth(), onClick = { Links.open(ctx, p.linkedin) }) }
                p.email != null -> ActionBar { KhButton("Email them", icon = KhIcons.mail, modifier = Modifier.weight(1f), onClick = { Links.open(ctx, "mailto:${p.email}") }) }
            }
        }
    }
}
