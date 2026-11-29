package com.kindavishal.kindahired

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.kindavishal.kindahired.data.ApiError
import com.kindavishal.kindahired.push.AlertSync
import com.kindavishal.kindahired.push.Push
import com.kindavishal.kindahired.ui.KhText
import com.kindavishal.kindahired.ui.LocalSnack
import com.kindavishal.kindahired.ui.load
import com.kindavishal.kindahired.ui.screens.AddLinkSheet
import com.kindavishal.kindahired.ui.screens.AlertsStep
import com.kindavishal.kindahired.ui.screens.AutofillStep
import com.kindavishal.kindahired.ui.screens.Centered
import com.kindavishal.kindahired.ui.screens.CompaniesScreen
import com.kindavishal.kindahired.ui.screens.ComputerReady
import com.kindavishal.kindahired.ui.screens.ComputerStep
import com.kindavishal.kindahired.ui.screens.HomeNav
import com.kindavishal.kindahired.ui.screens.HomeScreen
import com.kindavishal.kindahired.ui.screens.InterviewsScreen
import com.kindavishal.kindahired.ui.screens.MoreScreen
import com.kindavishal.kindahired.ui.screens.NotInYet
import com.kindavishal.kindahired.ui.screens.PeopleScreen
import com.kindavishal.kindahired.ui.screens.PersonScreen
import com.kindavishal.kindahired.ui.screens.ProgressScreen
import com.kindavishal.kindahired.ui.screens.QuestionsScreen
import com.kindavishal.kindahired.ui.screens.RoleScreen
import com.kindavishal.kindahired.ui.screens.RolesScreen
import com.kindavishal.kindahired.ui.screens.SearchScreen
import com.kindavishal.kindahired.ui.screens.SettingsScreen
import com.kindavishal.kindahired.ui.screens.Setup
import com.kindavishal.kindahired.ui.screens.SignInCode
import com.kindavishal.kindahired.ui.screens.SignInEmail
import com.kindavishal.kindahired.ui.screens.TidyScreen
import com.kindavishal.kindahired.ui.screens.Welcome
import com.kindavishal.kindahired.ui.screens.isLink
import com.kindavishal.kindahired.ui.theme.KhIcons
import com.kindavishal.kindahired.ui.theme.KindahiredTheme
import com.kindavishal.kindahired.ui.theme.LocalKh
import com.kindavishal.kindahired.ui.theme.T
import com.kindavishal.kindahired.widget.UpNextWidget
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val shared = mutableStateOf<String?>(null)
    private val file = mutableStateOf<Pair<String, String>?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        handle(intent)
        setContent { KindahiredTheme { Root(shared, file) } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    /** A link shared from another app, or a file opened from a notification. */
    private fun handle(i: Intent?) {
        if (i == null) return
        if (i.action == Intent.ACTION_SEND) {
            val text = i.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
            shared.value = Regex("""https?://\S+""").find(text)?.value ?: text.trim().takeIf { isLink(it) }
        }
        val url = i.getStringExtra(EXTRA_FILE_URL)
        val name = i.getStringExtra(EXTRA_FILE_NAME)
        if (url != null && name != null) file.value = url to name
    }

    companion object {
        const val EXTRA_ALERT = "alert"
        const val EXTRA_FILE_URL = "fileUrl"
        const val EXTRA_FILE_NAME = "fileName"
    }
}

@Composable
private fun Root(shared: androidx.compose.runtime.MutableState<String?>, file: androidx.compose.runtime.MutableState<Pair<String, String>?>) {
    val ctx = LocalContext.current
    val snack = remember { SnackbarHostState() }
    val nav = rememberNavController()
    val start = when {
        !ctx.api.signedIn -> "welcome"
        !Setup.done(ctx) -> "computer"
        else -> "main"
    }
    // Back in the app (from LinkedIn, Gmail, the job form): screens fetch again, and alerts catch up.
    var resumed by remember { mutableIntStateOf(0) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e ->
            if (e == Lifecycle.Event.ON_RESUME) {
                resumed++
                if (ctx.api.signedIn) { AlertSync.now(ctx); UpNextWidget.refresh(ctx) }
            }
        }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    val scope = rememberCoroutineScope()
    LaunchedEffect(file.value) {
        val (url, name) = file.value ?: return@LaunchedEffect
        file.value = null
        try { Links.viewFile(ctx, ctx.api.download(url, name)) } catch (e: ApiError) { snack.showSnackbar(e.message) }
    }
    CompositionLocalProvider(LocalSnack provides snack) {
        Box(Modifier.fillMaxSize().background(LocalKh.current.bg)) {
            AppNav(nav, start, resumed)
            SnackbarHost(snack, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 160.dp, start = 16.dp, end = 16.dp)) { data ->
                val kh = LocalKh.current
                Snackbar(data, containerColor = kh.ink, contentColor = kh.bg, actionColor = kh.bg, shape = RoundedCornerShape(8.dp))
            }
        }
        shared.value?.let { link ->
            if (ctx.api.signedIn) AddLinkSheet(initial = link, onClose = { shared.value = null })
            else { scope.launch { snack.showSnackbar("Sign in first, then share the link again.") }; shared.value = null }
        }
    }
}

@Composable
private fun AppNav(nav: NavHostController, start: String, resumed: Int) {
    val ctx = LocalContext.current
    fun goMain() = nav.navigate("main") { popUpTo(0) { inclusive = true } }
    NavHost(nav, startDestination = start) {
        composable("welcome") { Welcome(onSignIn = { nav.navigate("signin") }, onAskAccess = { nav.navigate("notinyet") }) }
        composable("signin") { SignInEmail(onBack = { nav.popBackStack() }, onSent = { nav.navigate("code/${android.net.Uri.encode(it)}") }) }
        composable("code/{email}", listOf(navArgument("email") { type = NavType.StringType })) { e ->
            val email = e.arguments?.getString("email").orEmpty()
            SignInCode(email, onBack = { nav.popBackStack() }, onSignedIn = { access ->
                if (access) nav.navigate("computer") { popUpTo(0) { inclusive = true } }
                else nav.navigate("notinyet?email=${android.net.Uri.encode(email)}") { popUpTo(0) { inclusive = true } }
            })
        }
        composable("notinyet?email={email}", listOf(navArgument("email") { type = NavType.StringType; nullable = true })) { e ->
            NotInYet(onBack = { nav.navigate("welcome") { popUpTo(0) { inclusive = true } } }, signedInEmail = e.arguments?.getString("email"))
        }
        composable("computer") { ComputerStep(onReady = { nav.navigate("computerReady") { popUpTo("computer") { inclusive = true } } }) }
        composable("computerReady") { ComputerReady(onContinue = { if (Setup.done(ctx)) nav.popBackStack() else nav.navigate("alerts") }) }
        composable("alerts") { AlertsStep(onDone = { nav.navigate("autofill") }) }
        composable("autofill") { AutofillStep(onDone = { Setup.finish(ctx); Push.registerInBackground(ctx); goMain() }) }
        composable("main") { Main(nav, resumed) }
        composable("role/{id}", listOf(navArgument("id") { type = NavType.IntType })) { e ->
            RoleScreen(e.arguments!!.getInt("id"), onBack = { nav.popBackStack() }, onQuestions = { nav.navigate("questions/$it") }, onComputerSetup = { nav.navigate("computer") })
        }
        composable("questions/{id}", listOf(navArgument("id") { type = NavType.IntType })) { e -> QuestionsScreen(e.arguments!!.getInt("id"), onBack = { nav.popBackStack() }) }
        composable("person/{id}", listOf(navArgument("id") { type = NavType.IntType })) { e -> PersonScreen(e.arguments!!.getInt("id"), onBack = { nav.popBackStack() }) }
        composable("tidy") { TidyScreen(onBack = { nav.popBackStack() }) }
        composable("search") { SearchScreen(onBack = { nav.popBackStack() }, onRole = { nav.navigate("role/$it") }, onPerson = { nav.navigate("person/$it") }) }
        composable("progress") { ProgressScreen(onBack = { nav.popBackStack() }, onRole = { nav.navigate("role/$it") }) }
        composable("interviews") { InterviewsScreen(onBack = { nav.popBackStack() }, onRole = { nav.navigate("role/$it") }) }
        composable("companies?pages={pages}", listOf(navArgument("pages") { type = NavType.BoolType; defaultValue = false })) { e ->
            var adding by remember { mutableStateOf(false) }
            CompaniesScreen(e.arguments?.getBoolean("pages") == true, onBack = { nav.popBackStack() }, onAdd = { adding = true })
            if (adding) AddLinkSheet(onClose = { adding = false })
        }
        composable("settings") {
            SettingsScreen(onBack = { nav.popBackStack() }, onComputerSetup = { nav.navigate("computer") }, onSignedOut = { nav.navigate("welcome") { popUpTo(0) { inclusive = true } } })
        }
    }
}

private enum class Tab(val label: String, val icon: ImageVector) { Home("Home", KhIcons.home), Roles("Roles", KhIcons.briefcase), People("People", KhIcons.users), More("More", KhIcons.menu) }

/**
 * The four tabs. On a phone the bar is at the bottom; from 600dp wide (an open foldable, a tablet)
 * it becomes a rail on the left, and a role opens beside the list instead of over it.
 */
@Composable
private fun Main(nav: NavHostController, resumed: Int) {
    val ctx = LocalContext.current
    var tab by rememberSaveable { mutableStateOf(Tab.Home) }
    var stage by rememberSaveable { mutableStateOf("new") }
    var selected by rememberSaveable { mutableStateOf<Int?>(null) }
    var adding by remember { mutableStateOf(false) }
    val counts = load(resumed) { runCatching { ctx.api.home().counts.due to ctx.api.roles("new").counts["new"] }.getOrDefault(null to null) }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val width = maxWidth
        val wide = width >= 600.dp
        fun openRole(id: Int) { if (wide) selected = id else nav.navigate("role/$id") }
        val homeNav = object : HomeNav {
            override fun search() = nav.navigate("search")
            override fun add() { adding = true }
            override fun interview(id: Int) = nav.navigate("interviews")
            override fun role(id: Int) = openRole(id)
            override fun roles(stage: String) { tab = Tab.Roles }
            override fun people() { tab = Tab.People }
            override fun progress() = nav.navigate("progress")
            override fun computerSetup() = nav.navigate("computer")
        }
        val content: @Composable () -> Unit = {
            when (tab) {
                Tab.Home -> HomeScreen(homeNav, resumed)
                Tab.Roles -> RolesScreen(stage, { stage = it }, ::openRole, onSearch = { nav.navigate("search") }, onAdd = { adding = true }, onTidy = { nav.navigate("tidy") }, refreshKey = resumed, selected = selected)
                Tab.People -> PeopleScreen(onPerson = { nav.navigate("person/$it") }, onSearch = { nav.navigate("search") }, refreshKey = resumed)
                Tab.More -> MoreScreen(
                    onProgress = { nav.navigate("progress") }, onInterviews = { nav.navigate("interviews") },
                    onCompanies = { pages -> nav.navigate("companies?pages=$pages") }, onSettings = { nav.navigate("settings") }, onComputerSetup = { nav.navigate("computer") },
                )
            }
        }
        val badge = { t: Tab -> when (t) { Tab.Home -> counts.data?.first; Tab.Roles -> counts.data?.second; else -> null } }
        if (wide) CompositionLocalProvider(com.kindavishal.kindahired.ui.LocalWide provides true) {
            Row(Modifier.fillMaxSize()) {
                Rail(tab, badge) { tab = it }
                val detail = selected.takeIf { tab == Tab.Home || tab == Tab.Roles }
                Box(Modifier.then(if (width >= 840.dp) Modifier.width(400.dp) else Modifier.width(280.dp)).fillMaxHeight()) { content() }
                Box(Modifier.fillMaxHeight().width(1.dp).background(LocalKh.current.line))
                Box(Modifier.weight(1f).fillMaxHeight().background(LocalKh.current.surface)) {
                    if (detail != null) RoleScreen(detail, onBack = { selected = null }, onQuestions = { nav.navigate("questions/$it") }, onComputerSetup = { nav.navigate("computer") }, embedded = true)
                    else Centered("Pick a role or a task to see it here.")
                }
            }
        } else {
            Column(Modifier.fillMaxSize()) {
                Box(Modifier.weight(1f)) { content() }
                BottomBar(tab, badge) { tab = it }
            }
        }
    }
    if (adding) AddLinkSheet(onClose = { adding = false })
}

@Composable
private fun TabItem(t: Tab, on: Boolean, count: Int?, modifier: Modifier, onClick: () -> Unit) {
    val kh = LocalKh.current
    Column(modifier.clickable(role = Role.Tab, onClick = onClick).padding(vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Box {
            Box(Modifier.size(width = 64.dp, height = 32.dp).clip(CircleShape).background(if (on) kh.selected else Color.Transparent), contentAlignment = Alignment.Center) {
                androidx.compose.material3.Icon(t.icon, contentDescription = null, tint = if (on) kh.ink else kh.ink2, modifier = Modifier.size(24.dp))
            }
            if (count != null && count > 0) Box(
                Modifier.align(Alignment.TopEnd).offset(x = (-8).dp, y = (-2).dp).height(18.dp).widthIn(min = 18.dp).clip(CircleShape).background(kh.dangerSolid).padding(horizontal = 5.dp),
                contentAlignment = Alignment.Center,
            ) { KhText(if (count > 99) "99+" else "$count", style = T.xs.copy(fontSize = 11.sp, fontWeight = FontWeight.SemiBold), color = Color.White) }
        }
        KhText(t.label, style = T.xs.copy(fontWeight = FontWeight.Medium), color = if (on) kh.ink else kh.ink2)
    }
}

@Composable
private fun BottomBar(tab: Tab, badge: (Tab) -> Int?, onTab: (Tab) -> Unit) {
    val kh = LocalKh.current
    Column(Modifier.fillMaxWidth().background(kh.surface)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(kh.line))
        Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(top = 8.dp, bottom = 8.dp)) {
            Tab.entries.forEach { t -> TabItem(t, tab == t, badge(t), Modifier.weight(1f)) { onTab(t) } }
        }
    }
}

@Composable
private fun Rail(tab: Tab, badge: (Tab) -> Int?, onTab: (Tab) -> Unit) {
    val kh = LocalKh.current
    Row(Modifier.fillMaxHeight()) {
        Column(Modifier.width(88.dp).fillMaxHeight().background(kh.surface).statusBarsPadding().padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Tab.entries.forEach { t -> TabItem(t, tab == t, badge(t), Modifier.fillMaxWidth()) { onTab(t) } }
        }
        Box(Modifier.fillMaxHeight().width(1.dp).background(kh.line))
    }
}
