package com.kindavishal.kindahired.ui

import android.content.Context
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import com.kindavishal.kindahired.Links
import com.kindavishal.kindahired.api
import com.kindavishal.kindahired.data.ActResult
import com.kindavishal.kindahired.data.ApiError
import com.kindavishal.kindahired.data.Task
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Runs an action, shows what it did (with Undo when it can be undone), then refreshes the screen. */
class Doer(private val ctx: Context, private val scope: CoroutineScope, private val snack: SnackbarHostState, private val reload: () -> Unit) {
    fun run(undo: (suspend () -> Unit)? = null, block: suspend () -> ActResult) {
        scope.launch {
            try {
                val r = block()
                reload()
                val res = snack.showSnackbar(r.message ?: "Done", actionLabel = if (undo != null) "Undo" else null, duration = SnackbarDuration.Short)
                if (res == SnackbarResult.ActionPerformed && undo != null) { runCatching { undo() }; reload() }
            } catch (e: ApiError) {
                snack.showSnackbar(e.message)
                reload()
            }
        }
    }

    /** A bot button: the same code a Telegram tap sends. */
    fun act(code: String, undo: (suspend () -> Unit)? = null) = run(undo) { ctx.api.act(code) }

    /**
     * The task's main button does the task: copies the drafted note and opens LinkedIn, opens the
     * Gmail thread, opens the application. The task is then set aside until the sync sees it done.
     */
    fun doTask(t: Task) {
        val a = t.action ?: return
        a.copy?.let { Links.copy(ctx, "Note", it) }
        Links.open(ctx, a.url)
        run(undo = { ctx.api.unopen(t.id) }) { ctx.api.taskOpened(t.id) }
    }

    fun later(t: Task, hours: Int) = run(undo = { ctx.api.undo(t.id) }) { ctx.api.snooze(t.id, hours) }
    fun done(t: Task) = act(t.codes.done, undo = { ctx.api.undo(t.id) })
    fun drop(t: Task) = act(t.codes.drop, undo = { ctx.api.undo(t.id) })
    fun toast(message: String) { scope.launch { snack.showSnackbar(message) } }
}

@Composable
fun rememberDoer(reload: () -> Unit): Doer {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val snack = LocalSnack.current
    return remember(reload) { Doer(ctx, scope, snack, reload) }
}
