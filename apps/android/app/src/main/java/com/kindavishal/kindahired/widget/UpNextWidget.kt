package com.kindavishal.kindahired.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import com.kindavishal.kindahired.MainActivity
import com.kindavishal.kindahired.R
import com.kindavishal.kindahired.api
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * The Up next widget: how many tasks are due, the first one, and the next two. It refreshes when
 * alerts sync (every 15 minutes, or on a push) and when the app opens. A tap opens Home.
 */
class UpNextWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = refresh(context)

    companion object {
        fun refresh(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, UpNextWidget::class.java))
            if (ids.isEmpty()) return
            CoroutineScope(Dispatchers.IO).launch {
                val views = RemoteViews(context.packageName, R.layout.widget_up_next)
                val open = PendingIntent.getActivity(
                    context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
                views.setOnClickPendingIntent(R.id.widget_root, open)
                try {
                    if (!context.api.signedIn) throw IllegalStateException()
                    val home = context.api.home()
                    val tasks = home.tasks
                    views.setTextViewText(R.id.widget_count, if (home.counts.due > 0) "${home.counts.due}" else "")
                    views.setViewVisibility(R.id.widget_count, if (home.counts.due > 0) View.VISIBLE else View.GONE)
                    views.setTextViewText(R.id.widget_first, tasks.firstOrNull()?.title ?: "Nothing needs you right now")
                    views.setTextViewText(R.id.widget_first_sub, tasks.firstOrNull()?.let { t -> listOfNotNull(t.role?.company, t.due.text).joinToString(" · ") } ?: "")
                    views.setTextViewText(R.id.widget_next1, tasks.getOrNull(1)?.title ?: "")
                    views.setTextViewText(R.id.widget_next2, tasks.getOrNull(2)?.title ?: "")
                } catch (e: Exception) {
                    views.setViewVisibility(R.id.widget_count, View.GONE)
                    views.setTextViewText(R.id.widget_first, if (context.api.signedIn) "Can't reach kindahired" else "Sign in to see what's next")
                    views.setTextViewText(R.id.widget_first_sub, "")
                    views.setTextViewText(R.id.widget_next1, "")
                    views.setTextViewText(R.id.widget_next2, "")
                }
                manager.updateAppWidget(ids, views)
            }
        }
    }
}
