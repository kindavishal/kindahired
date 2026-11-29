package com.kindavishal.kindahired.push

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import com.kindavishal.kindahired.api
import com.kindavishal.kindahired.data.ApiError
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** A button tapped, or an answer typed, on a notification. Runs without opening the app. */
class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val alertId = intent.getIntExtra(EXTRA_ALERT, 0)
        val messageId = intent.getIntExtra(EXTRA_MESSAGE, 0).takeIf { it != 0 }
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                when (intent.action) {
                    ACT -> {
                        val r = context.api.act(intent.getStringExtra(EXTRA_CODE).orEmpty(), messageId)
                        Notifier.showReply(context, alertId, r.message ?: "Done")
                    }
                    REPLY -> {
                        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(Notifier.KEY_REPLY)?.toString()?.trim().orEmpty()
                        if (text.isNotEmpty()) {
                            context.api.say(text, messageId)
                            Notifier.showReply(context, alertId, "Got it. Your answers are going into the application.")
                        }
                    }
                    DISMISS -> runCatching { context.api.dismissAlert(alertId) }
                }
            } catch (e: ApiError) {
                Notifier.showReply(context, alertId, e.message)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        private const val ACT = "com.kindavishal.kindahired.ACT"
        private const val REPLY = "com.kindavishal.kindahired.REPLY"
        private const val DISMISS = "com.kindavishal.kindahired.DISMISS"
        private const val EXTRA_ALERT = "alert"
        private const val EXTRA_MESSAGE = "message"
        private const val EXTRA_CODE = "code"

        private fun base(context: Context, action: String, alertId: Int, messageId: Int) =
            Intent(context, ActionReceiver::class.java).setAction(action).putExtra(EXTRA_ALERT, alertId).putExtra(EXTRA_MESSAGE, messageId)

        fun act(context: Context, alertId: Int, messageId: Int, code: String) =
            base(context, ACT, alertId, messageId).putExtra(EXTRA_CODE, code).setData(android.net.Uri.parse("kh://act/$alertId/$code"))
        fun reply(context: Context, alertId: Int, messageId: Int) = base(context, REPLY, alertId, messageId)
        fun dismiss(context: Context, alertId: Int) = base(context, DISMISS, alertId, 0)
    }
}
