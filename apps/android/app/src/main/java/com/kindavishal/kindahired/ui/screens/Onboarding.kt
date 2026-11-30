package com.kindavishal.kindahired.ui.screens

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.autofill.AutofillManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kindavishal.kindahired.api
import com.kindavishal.kindahired.data.ApiError
import com.kindavishal.kindahired.push.Push
import com.kindavishal.kindahired.ui.Badge
import com.kindavishal.kindahired.ui.KhButton
import com.kindavishal.kindahired.ui.KhCard
import com.kindavishal.kindahired.ui.KhIcon
import com.kindavishal.kindahired.ui.KhList
import com.kindavishal.kindahired.ui.KhRow
import com.kindavishal.kindahired.ui.KhText
import com.kindavishal.kindahired.ui.Lead
import com.kindavishal.kindahired.ui.StepNum
import com.kindavishal.kindahired.ui.Tone
import com.kindavishal.kindahired.ui.Variant
import com.kindavishal.kindahired.ui.theme.KhIcons
import com.kindavishal.kindahired.ui.theme.LocalKh
import com.kindavishal.kindahired.ui.theme.T
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Setup is done once per phone: sign in, the computer app, alerts, autofill. */
object Setup {
    private fun prefs(c: Context) = c.getSharedPreferences("setup", Context.MODE_PRIVATE)
    fun done(c: Context) = prefs(c).getBoolean("done", false)
    fun finish(c: Context) = prefs(c).edit().putBoolean("done", true).apply()
    fun reset(c: Context) = prefs(c).edit().clear().apply()
}

/** A setup screen: heading at the top, fields and buttons at the bottom where a thumb reaches. */
@Composable
private fun Step(
    step: String? = null,
    onBack: (() -> Unit)? = null,
    title: String,
    lede: String,
    middle: @Composable ColumnScope.() -> Unit = {},
    bottom: @Composable ColumnScope.() -> Unit,
) {
    val kh = LocalKh.current
    Column(Modifier.fillMaxSize().background(kh.bg).statusBarsPadding().navigationBarsPadding().imePadding()) {
        Row(Modifier.fillMaxWidth().height(64.dp).padding(start = if (onBack != null) 4.dp else 16.dp), verticalAlignment = Alignment.CenterVertically) {
            if (onBack != null) androidx.compose.material3.IconButton(onClick = onBack, modifier = Modifier.size(48.dp)) { KhIcon(KhIcons.back, size = 24.dp) }
            if (step != null) KhText(step, style = T.sm.copy(fontSize = 14.sp, fontWeight = FontWeight.Medium), color = kh.ink3)
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
                KhText(title, style = T.xl)
                KhText(lede, style = T.md, color = kh.ink2)
            }
            middle()
        }
        Column(Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = 12.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = bottom)
    }
}

@Composable
fun Field(label: String, value: String, onChange: (String) -> Unit, keyboard: KeyboardType = KeyboardType.Text, help: String? = null, error: String? = null, singleLine: Boolean = true) {
    val kh = LocalKh.current
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        KhText(label, style = T.sm.copy(fontSize = 14.sp, fontWeight = FontWeight.Medium))
        OutlinedTextField(
            value = value, onValueChange = onChange, singleLine = singleLine, modifier = Modifier.fillMaxWidth(),
            textStyle = T.md, shape = RoundedCornerShape(6.dp), isError = error != null,
            keyboardOptions = KeyboardOptions(keyboardType = keyboard),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = kh.ink, unfocusedBorderColor = kh.lineStrong, focusedContainerColor = kh.surface, unfocusedContainerColor = kh.surface,
                errorBorderColor = kh.danger,
            ),
        )
        when {
            error != null -> KhText(error, style = T.sm, color = kh.danger)
            help != null -> KhText(help, style = T.sm, color = kh.ink3)
        }
    }
}

@Composable
fun Welcome(onSignIn: () -> Unit, onAskAccess: () -> Unit) {
    val kh = LocalKh.current
    Column(Modifier.fillMaxSize().background(kh.bg).statusBarsPadding().navigationBarsPadding().padding(horizontal = 24.dp)) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(top = 48.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
            Lockup()
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                KhText("Your job search, ready to act on from your phone.", style = T.display)
                KhText("New roles with a fit read, tasks one tap each, and drafts ready to send.", style = T.md, color = kh.ink2)
            }
            KhCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Lead(KhIcons.laptop)
                    KhText("Works with the kindahired app on your computer", style = T.base.copy(fontWeight = FontWeight.SemiBold), modifier = Modifier.weight(1f))
                }
                KhText("The computer app does the AI work: it reads roles, tailors your resume and writes your notes. The phone is where you act on it.", style = T.sm, color = kh.ink2)
                Box(Modifier.fillMaxWidth().height(1.dp).background(kh.line))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) { StepNum(1, on = true); KhText("Set up the app on your computer", style = T.sm) }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) { StepNum(2); KhText("Sign in here with the same email", style = T.sm) }
            }
        }
        Column(Modifier.padding(top = 12.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            KhButton("Sign in", onClick = onSignIn, variant = Variant.Primary, modifier = Modifier.fillMaxWidth())
            KhButton("New here? Ask for early access", onClick = onAskAccess, variant = Variant.Quiet, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
fun SignInEmail(onBack: () -> Unit, onSent: (String) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var email by remember { mutableStateOf(ctx.api.tokens.email.orEmpty()) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    Step(onBack = onBack, title = "Sign in", lede = "Use the email you sign in with on your computer. We'll send a 6-digit code.") {
        Field("Email", email, { email = it; error = null }, KeyboardType.Email, error = error)
        KhButton(if (busy) "Sending…" else "Send me a code", variant = Variant.Primary, modifier = Modifier.fillMaxWidth(), enabled = !busy && email.contains("@"), onClick = {
            busy = true
            scope.launch {
                try { ctx.api.sendCode(email.trim()); onSent(email.trim()) } catch (e: ApiError) { error = e.message }
                busy = false
            }
        })
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            KhIcon(KhIcons.lock, tint = LocalKh.current.ink3, size = 16.dp, modifier = Modifier.padding(top = 2.dp))
            KhText("You stay signed in on this phone. Signing out here doesn't sign out your computer.", style = T.sm, color = LocalKh.current.ink3)
        }
    }
}

@Composable
fun SignInCode(email: String, onBack: () -> Unit, onSignedIn: (access: Boolean) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var code by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    fun submit(c: String) {
        if (busy) return
        busy = true
        scope.launch {
            try { onSignedIn(ctx.api.checkCode(email, c).access) } catch (e: ApiError) { error = e.message }
            busy = false
        }
    }
    Step(onBack = onBack, title = "Check your email", lede = "We sent a code to $email. It works for 10 minutes.") {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            KhButton("Send a new code", small = true, variant = Variant.Quiet, icon = KhIcons.refresh, onClick = {
                scope.launch { note = try { ctx.api.sendCode(email); "A new code is on its way." } catch (e: ApiError) { e.message } }
            })
            KhButton("Use another email", small = true, variant = Variant.Quiet, onClick = onBack)
        }
        Field("6-digit code", code, { v ->
            code = v.filter { it.isDigit() }.take(6); error = null
            if (code.length == 6) submit(code)
        }, KeyboardType.NumberPassword, help = note ?: "Android fills this in from the email when it can.", error = error)
        KhButton(if (busy) "Signing in…" else "Sign in", variant = Variant.Primary, modifier = Modifier.fillMaxWidth(), enabled = code.length == 6 && !busy, onClick = { submit(code) })
    }
}

/** Early access, sent from the phone. After a sign-in with no access yet, it also shows where the request stands. */
@Composable
fun NotInYet(onBack: () -> Unit, signedInEmail: String? = null) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var email by remember { mutableStateOf(signedInEmail ?: ctx.api.tokens.email.orEmpty()) }
    var linkedin by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var sent by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(signedInEmail) { if (signedInEmail != null) status = runCatching { ctx.api.me().status }.getOrNull() }
    val waiting = sent || status == "waiting" || status == "pending"
    Step(
        onBack = onBack,
        title = if (waiting) "You've asked for access" else "Ask for early access",
        lede = if (waiting) "We'll email $email when you're in, usually within a day. Then set up the app on your computer and sign in here."
        else "kindahired is in early access. Send this from here and we'll email you when you're in, usually within a day.",
        middle = { if (waiting) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Badge("Waiting", Tone.Warn); KhText("Asked from this phone", style = T.sm, color = LocalKh.current.ink3) } },
    ) {
        if (!waiting) {
            Field("Email", email, { email = it; error = null }, KeyboardType.Email)
            Field("LinkedIn profile", linkedin, { linkedin = it; error = null }, KeyboardType.Uri, help = "So we can see the roles you're looking for.", error = error)
            KhButton("Ask for access", icon = KhIcons.send, variant = Variant.Primary, modifier = Modifier.fillMaxWidth(), enabled = email.contains("@") && linkedin.isNotBlank(), onClick = {
                scope.launch {
                    try { ctx.api.askForAccess(email.trim(), linkedin.trim()); sent = true } catch (e: ApiError) { error = e.message }
                }
            })
            KhText("Once you're in, you'll set up the app on your computer, then sign in here.", style = T.sm, color = LocalKh.current.ink3)
        } else {
            KhButton("Back to the start", onClick = onBack, modifier = Modifier.fillMaxWidth())
        }
    }
}

/** Step 1: the computer app runs the AI, so the phone needs it. Moves on by itself once it's connected. */
@Composable
fun ComputerStep(onReady: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var state by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<String?>(null) }
    var checking by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        while (true) {
            state = runCatching { ctx.api.computer().state }.getOrNull() ?: state
            if (state == "ready") { onReady(); break }
            delay(5_000)
        }
    }
    val kh = LocalKh.current
    Step(
        step = "Step 1 of 3",
        title = "Set up kindahired on your computer",
        lede = "The computer app runs the AI that reads roles and prepares your applications. This app needs it to work.",
        middle = {
            KhList(listOf(
                { KhRow("Download the app", "For Mac, Windows or Linux", lead = { StepNum(1) }, trailing = null) },
                { KhRow("Install Claude Code and sign in", "The app uses your own Claude account", lead = { StepNum(2) }, trailing = null) },
                { KhRow("Open the app and sign in", "With ${ctx.api.tokens.email ?: "this email"}", lead = { StepNum(3) }, trailing = null) },
            ))
        },
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Badge(if (state == "offline") "Set up, but closed" else "Not connected yet", Tone.Warn)
            KhText(note ?: "This page moves on by itself once it is", style = T.sm, color = kh.ink3)
        }
        KhButton("Email me the download link", icon = KhIcons.send, variant = Variant.Primary, modifier = Modifier.fillMaxWidth(), onClick = {
            // The download page, sent through the phone's own mail app: nothing leaves without the person pressing Send.
            val link = "https://kindahired.kindavishal.dev/app"
            val i = Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:${Uri.encode(ctx.api.tokens.email.orEmpty())}"))
                .putExtra(Intent.EXTRA_SUBJECT, "kindahired for your computer")
                .putExtra(Intent.EXTRA_TEXT, "Download kindahired for your computer: $link")
            runCatching { ctx.startActivity(i) }.onFailure { note = "No mail app found. Open $link on your computer." }
        })
        KhButton(if (checking) "Checking…" else "I've set it up, check again", icon = KhIcons.refresh, modifier = Modifier.fillMaxWidth(), onClick = {
            checking = true
            scope.launch {
                state = runCatching { ctx.api.computer().state }.getOrNull() ?: state
                checking = false
                if (state == "ready") onReady() else note = "Not yet. Open the app on your computer and sign in."
            }
        })
    }
}

@Composable
fun ComputerReady(onContinue: () -> Unit) {
    val kh = LocalKh.current
    Step(step = "Step 1 of 3", title = "Your computer is connected", lede = "Applications are prepared there and arrive here, ready to act on.", middle = {
        KhCard {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Lead(KhIcons.laptop, bg = kh.okSoft, fg = kh.ok)
                KhText("kindahired on your computer", style = T.baseMedium, modifier = Modifier.weight(1f))
                Badge("Ready", Tone.Ok)
            }
        }
        KhText("Keep the app signed in there. When the computer sleeps, work waits and starts as soon as it wakes.", style = T.sm, color = kh.ink2)
    }) {
        KhButton("Continue", variant = Variant.Primary, modifier = Modifier.fillMaxWidth(), onClick = onContinue)
    }
}

/** Step 2: where alerts go, then Android's notification permission. */
@Composable
fun AlertsStep(onDone: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var channel by remember { mutableStateOf("app") }
    var error by remember { mutableStateOf<String?>(null) }
    val finish: () -> Unit = {
        scope.launch {
            try { Push.register(ctx); ctx.api.setChannel(channel); onDone() } catch (e: ApiError) { error = e.message }
        }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { finish() }
    Step(step = "Step 2 of 3", title = "Where should alerts go?", lede = "New roles, tasks due today and your morning summary. You can change this in Settings.") {
        ChannelChoice(channel) { channel = it }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            KhIcon(KhIcons.clock, size = 16.dp, tint = LocalKh.current.ink3, modifier = Modifier.padding(top = 2.dp))
            KhText("11 PM to 7:30 AM alerts arrive without a sound. Interviews within the hour always ring.", style = T.sm, color = LocalKh.current.ink3)
        }
        if (error != null) KhText(error!!, style = T.sm, color = LocalKh.current.danger)
        KhButton("Allow notifications", variant = Variant.Primary, modifier = Modifier.fillMaxWidth(), onClick = {
            if (Build.VERSION.SDK_INT >= 33 && channel != "telegram") permission.launch(Manifest.permission.POST_NOTIFICATIONS) else finish()
        })
    }
}

@Composable
fun ChannelChoice(channel: String, onPick: (String) -> Unit) {
    val options = listOf(
        Triple("app", "This phone", "Act right on the notification. Telegram stops."),
        Triple("both", "This phone and Telegram", "A tap in one clears it in the other."),
        Triple("telegram", "Telegram only", "The app still works; it stays quiet."),
    )
    KhList(options.map { (key, title, sub) ->
        {
            KhRow(title, sub, minHeight = 72.dp, onClick = { onPick(key) },
                lead = { Radio(channel == key) },
                trailing = if (key == "app") ({ Badge("Suggested", Tone.Plain) }) else null)
        }
    })
}

@Composable
fun Radio(on: Boolean) {
    val kh = LocalKh.current
    Box(Modifier.size(20.dp).clip(CircleShape).border(if (on) 6.dp else 2.dp, if (on) kh.accent else kh.lineStrong, CircleShape))
}

/** Step 3: autofill on job forms. Android asks the person to pick kindahired as the service. */
@Composable
fun AutofillStep(onDone: () -> Unit) {
    val ctx = LocalContext.current
    val kh = LocalKh.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { onDone() }
    Step(step = "Step 3 of 3", title = "Fill job forms in one tap", lede = "On a company's application form, kindahired fills your name, resume details and answers from that role's pack.", middle = {
        KhCard {
            KhText("Why this company?", style = T.sm, color = kh.ink3)
            KhText("Your answer from the pack goes here, ready to check.", style = T.base, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(6.dp)).background(kh.infoSoft).padding(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                KhIcon(KhIcons.check, tint = kh.ok, size = 16.dp)
                KhText("Filled from your pack", style = T.sm, color = kh.ink3)
            }
        }
        KhText("It never presses Submit. You check the form and send it yourself.", style = T.sm, color = kh.ink2)
    }) {
        KhText("Android opens Settings › Autofill service. Choose kindahired there.", style = T.sm, color = kh.ink3)
        KhButton("Turn on autofill", variant = Variant.Primary, modifier = Modifier.fillMaxWidth(), onClick = {
            val af = ctx.getSystemService(AutofillManager::class.java)
            if (af?.hasEnabledAutofillServices() == true) onDone()
            else runCatching {
                launcher.launch(Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE, Uri.parse("package:${ctx.packageName}")))
            }.onFailure { onDone() }
        })
        KhButton("Not now", variant = Variant.Quiet, modifier = Modifier.fillMaxWidth(), onClick = onDone)
    }
}

@Composable
fun Centered(text: String) = Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { KhText(text, align = TextAlign.Center, color = LocalKh.current.ink3) }

/** The brand lockup: the mark, then "kinda" in regular and "hired" in bold, as on the site and in the stores. */
@Composable
fun Lockup(height: androidx.compose.ui.unit.Dp = 32.dp) {
    val kh = LocalKh.current
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(height * 0.3f)) {
        BrandMark(height)
        androidx.compose.material3.Text(
            androidx.compose.ui.text.buildAnnotatedString {
                pushStyle(androidx.compose.ui.text.SpanStyle(color = kh.ink3, fontWeight = FontWeight.Normal)); append("kinda"); pop()
                pushStyle(androidx.compose.ui.text.SpanStyle(color = kh.ink, fontWeight = FontWeight.Bold)); append("hired"); pop()
            },
            style = T.title.copy(fontSize = (height.value * 0.72f).sp, letterSpacing = (-0.02f * height.value * 0.72f).sp),
        )
    }
}

@Composable
fun BrandMark(size: androidx.compose.ui.unit.Dp) {
    val kh = LocalKh.current
    val ring = kh.ink
    val tick = if (kh.dark) androidx.compose.ui.graphics.Color(0xFF4ADE80) else kh.ok
    androidx.compose.foundation.Canvas(Modifier.size(size)) {
        val scale = this.size.width / 24f
        val stroke = androidx.compose.ui.graphics.drawscope.Stroke(width = 2f * scale, cap = androidx.compose.ui.graphics.StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round)
        fun path(d: String) = androidx.compose.ui.graphics.vector.PathParser().parsePathString(d).toPath().also { it.transform(androidx.compose.ui.graphics.Matrix().apply { scale(scale, scale) }) }
        drawPath(path(KhIcons.MARK_RING), ring, style = stroke)
        drawPath(path(KhIcons.MARK_TICK), tick, style = stroke)
    }
}
