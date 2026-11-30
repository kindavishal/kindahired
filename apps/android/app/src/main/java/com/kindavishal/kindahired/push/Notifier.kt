package com.kindavishal.kindahired.push

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import com.kindavishal.kindahired.MainActivity
import com.kindavishal.kindahired.R
import com.kindavishal.kindahired.data.Alert

/**
 * The bot's messages as notifications. Each keeps the message's own buttons: a tap goes back to
 * the hub as the same code a Telegram tap sends. A message that asks for answers gets a reply box
 * on the notification itself.
 */
object Notifier {
    const val ALERTS = "alerts"
    const val QUIET = "quiet"
    const val INTERVIEWS = "interviews"
    const val KEY_REPLY = "reply"

    fun createChannels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannels(listOf(
            NotificationChannel(ALERTS, "New roles and tasks", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "New roles, tasks due and your morning summary"
            },
            NotificationChannel(QUIET, "Quiet updates", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Updates sent during quiet hours (11 PM to 7:30 AM) and replies to your taps"
            },
            NotificationChannel(INTERVIEWS, "Interviews", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Interviews within the hour. These ring even in quiet hours."
            },
        ))
    }

    private fun canPost(context: Context) =
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED ||
            android.os.Build.VERSION.SDK_INT < 33

    private fun flags() = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    fun show(context: Context, a: Alert) {
        if (!canPost(context)) return
        val lines = a.text.trim().lines()
        val title = lines.firstOrNull().orEmpty().ifBlank { "kindahired" }
        val body = lines.drop(1).joinToString("\n").trim()
        val interview = Regex("\\binterview\\b", RegexOption.IGNORE_CASE).containsMatchIn(title) && Regex("\\bin \\d+ minutes?\\b").containsMatchIn(a.text)
        val channel = when { interview -> INTERVIEWS; a.silent -> QUIET; else -> ALERTS }

        val open = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(MainActivity.EXTRA_ALERT, a.id)
            a.file?.let { putExtra(MainActivity.EXTRA_FILE_URL, it.url); putExtra(MainActivity.EXTRA_FILE_NAME, it.name) }
        }
        val b = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_k)
            .setContentTitle(title)
            .setContentText(body.ifBlank { null })
            .setStyle(NotificationCompat.BigTextStyle().bigText(body.ifBlank { title }))
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, a.id, open, flags()))
            .setDeleteIntent(PendingIntent.getBroadcast(context, a.id, ActionReceiver.dismiss(context, a.id), flags()))

        if (a.ask != null) {
            val input = RemoteInput.Builder(KEY_REPLY).setLabel(a.ask).build()
            val reply = PendingIntent.getBroadcast(
                context, a.id * 10 + 9, ActionReceiver.reply(context, a.id, a.messageId),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
            )
            b.addAction(NotificationCompat.Action.Builder(0, "Answer", reply).addRemoteInput(input).setAllowGeneratedReplies(false).build())
        }
        // Android shows three actions at most; the first three buttons, in the bot's order.
        a.buttons.flatten().take(if (a.ask != null) 2 else 3).forEachIndexed { i, btn ->
            val pi = when {
                btn.data != null -> PendingIntent.getBroadcast(context, a.id * 10 + i, ActionReceiver.act(context, a.id, a.messageId, btn.data), flags())
                btn.url != null -> PendingIntent.getActivity(context, a.id * 10 + i, Intent(Intent.ACTION_VIEW, Uri.parse(btn.url)), flags())
                else -> null
            }
            if (pi != null) b.addAction(0, btn.text, pi)
        }
        if (a.file != null) b.addAction(0, "Open ${a.file.name.substringAfterLast('.').uppercase()}", PendingIntent.getActivity(context, a.id * 10 + 8, open, flags()))
        runCatching { NotificationManagerCompat.from(context).notify(a.id, b.build()) }
    }

    fun isShowing(context: Context, id: Int) =
        context.getSystemService(NotificationManager::class.java).activeNotifications.any { it.id == id }

    /** After a tap: the notification says what happened, then goes. */
    fun showReply(context: Context, id: Int, text: String) {
        if (!canPost(context)) return
        val n = NotificationCompat.Builder(context, QUIET)
            .setSmallIcon(R.drawable.ic_stat_k)
            .setContentTitle(text)
            .setTimeoutAfter(8_000)
            .setAutoCancel(true)
            .build()
        runCatching { NotificationManagerCompat.from(context).notify(id, n) }
    }
}
