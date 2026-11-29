package com.kindavishal.kindahired.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.kindavishal.kindahired.api
import com.kindavishal.kindahired.data.ApiError
import com.kindavishal.kindahired.data.Hit
import com.kindavishal.kindahired.ui.ActionBar
import com.kindavishal.kindahired.ui.AppBar
import com.kindavishal.kindahired.ui.Badge
import com.kindavishal.kindahired.ui.BarIcon
import com.kindavishal.kindahired.ui.KhButton
import com.kindavishal.kindahired.ui.KhCard
import com.kindavishal.kindahired.ui.KhIcon
import com.kindavishal.kindahired.ui.KhList
import com.kindavishal.kindahired.ui.KhRow
import com.kindavishal.kindahired.ui.KhText
import com.kindavishal.kindahired.ui.Lead
import com.kindavishal.kindahired.ui.LocalSnack
import com.kindavishal.kindahired.ui.Tone
import com.kindavishal.kindahired.ui.Variant
import com.kindavishal.kindahired.ui.theme.KhIcons
import com.kindavishal.kindahired.ui.theme.LocalKh
import com.kindavishal.kindahired.ui.theme.T
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

fun isLink(s: String) = Regex("""^\s*(https?://|www\.)\S+\s*$""", RegexOption.IGNORE_CASE).matches(s) || Regex("""^\s*[\w-]+(\.[\w-]+)+/\S*$""").matches(s)
fun asUrl(s: String) = s.trim().let { if (it.startsWith("http", true)) it else "https://$it" }

/** Where a search hit's dashboard link goes in the app. */
fun hitTarget(href: String?): Pair<String, Int>? {
    if (href == null) return null
    Regex("""^/o/(\d+)""").find(href)?.let { return "role" to it.groupValues[1].toInt() }
    Regex("""^/people/(\d+)|^/p/(\d+)""").find(href)?.let { m -> return "person" to (m.groupValues[1].ifEmpty { m.groupValues[2] }).toInt() }
    return null
}

private fun hitIcon(h: Hit) = when (h.group) {
    "Roles" -> KhIcons.briefcase; "People" -> KhIcons.users; "Companies" -> KhIcons.building
    "Tasks" -> KhIcons.check; "Job pages to check" -> KhIcons.eye; else -> KhIcons.search
}

@Composable
fun SearchScreen(onBack: () -> Unit, onRole: (Int) -> Unit, onPerson: (Int) -> Unit) {
    val ctx = LocalContext.current
    val kh = LocalKh.current
    var q by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var adding by remember { mutableStateOf<String?>(null) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    LaunchedEffect(q) {
        if (q.isBlank() || isLink(q)) { hits = emptyList(); return@LaunchedEffect }
        delay(250)
        hits = runCatching { ctx.api.search(q).hits.filter { it.group !in setOf("Go to", "Do", "Link") } }.getOrDefault(emptyList())
    }
    Column(Modifier.fillMaxSize().background(kh.bg).imePadding()) {
        AppBar("Search", onBack = onBack)
        // Results stack upward from the search bar, nearest first.
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState(), reverseScrolling = true).padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp, androidx.compose.ui.Alignment.Bottom)) {
            if (isLink(q)) {
                KhCard {
                    Badge("A link", Tone.Info)
                    KhText(asUrl(q), style = T.sm, color = kh.ink2, maxLines = 2)
                    KhButton("Add it", variant = Variant.Primary, onClick = { adding = asUrl(q) })
                }
            } else {
                hits.groupBy { it.group }.forEach { (group, list) ->
                    KhText(group, style = T.sm.copy(fontWeight = FontWeight.Medium), color = kh.ink3)
                    KhList(list.map { h ->
                        {
                            val target = hitTarget(h.href)
                            KhRow(h.label, h.sub, lead = { Lead(hitIcon(h)) }, trailing = if (target != null) ({ KhIcon(KhIcons.chevron, tint = kh.ink3) }) else null, onClick = target?.let { (kind, id) -> { if (kind == "role") onRole(id) else onPerson(id) } })
                        }
                    })
                }
                if (q.isNotBlank() && hits.isEmpty()) KhText("Nothing matches \"$q\" yet.", style = T.sm, color = kh.ink3)
            }
        }
        ActionBar {
            OutlinedTextField(
                value = q, onValueChange = { q = it }, singleLine = true, placeholder = { KhText("Roles, people, companies, or paste a link", color = kh.ink3) },
                leadingIcon = { KhIcon(KhIcons.search, tint = kh.ink3) },
                trailingIcon = if (q.isNotEmpty()) ({ BarIcon(KhIcons.x, "Clear") { q = "" } }) else null,
                modifier = Modifier.weight(1f).focusRequester(focus), shape = RoundedCornerShape(6.dp), textStyle = T.md,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Search),
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = kh.ink, unfocusedBorderColor = kh.lineStrong, focusedContainerColor = kh.surface, unfocusedContainerColor = kh.surface),
            )
        }
    }
    adding?.let { url -> AddLinkSheet(initial = url, onClose = { adding = null }) }
}

/**
 * Add a link: a posting becomes a pack, a careers page is checked for jobs. The field and the
 * buttons sit at the bottom of the sheet.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddLinkSheet(initial: String = "", onClose: () -> Unit) {
    val ctx = LocalContext.current
    val kh = LocalKh.current
    val scope = rememberCoroutineScope()
    val snack = LocalSnack.current
    var link by remember { mutableStateOf(initial) }
    var busy by remember { mutableStateOf(false) }
    fun send(text: String, done: String) {
        busy = true
        scope.launch {
            try { ctx.api.say(text); onClose(); snack.showSnackbar(done) } catch (e: ApiError) { snack.showSnackbar(e.message) }
            busy = false
        }
    }
    ModalBottomSheet(onDismissRequest = onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = kh.surface, shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp)) {
        Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 24.dp).navigationBarsPadding().imePadding(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            KhText("Add a link", style = T.lg)
            KhList(listOf(
                { KhRow("A posting becomes a pack", "Your computer reads it and the fit arrives in a few minutes", minHeight = 48.dp, trailing = null) },
                { KhRow("A job board or careers page is checked for jobs", "Every few hours, with the roles that fit sent to you", minHeight = 48.dp, trailing = null) },
                { KhRow("A link you already have opens it instead", null, minHeight = 48.dp, trailing = null) },
            ))
            Field("Posting, job board, careers page, or a post on X or LinkedIn", link, { link = it }, KeyboardType.Uri)
            val ok = link.isNotBlank() && isLink(link)
            KhButton("Read it and make a pack", variant = Variant.Primary, modifier = Modifier.fillMaxWidth(), enabled = ok && !busy, onClick = { send(asUrl(link), "Got it. The fit arrives as an alert.") })
            KhButton("Check this page for jobs", modifier = Modifier.fillMaxWidth(), enabled = ok && !busy, onClick = { send("/watch ${asUrl(link)}", "Added to your job pages to check.") })
        }
    }
}

