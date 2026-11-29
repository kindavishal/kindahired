package com.kindavishal.kindahired.push

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.kindavishal.kindahired.api
import com.kindavishal.kindahired.widget.UpNextWidget
import java.util.concurrent.TimeUnit

/**
 * Fetches alerts and shows them. A push ping names one alert; the periodic run catches up on any
 * the phone missed (or, without Firebase, is how alerts arrive at all). Only alerts newer than the
 * last one shown are shown, so nothing appears twice.
 */
class AlertSync(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val ctx = applicationContext
        if (!ctx.api.signedIn) return Result.success()
        val prefs = ctx.getSharedPreferences("alerts", Context.MODE_PRIVATE)
        val last = prefs.getInt("last", -1)
        return try {
            val id = inputData.getInt(KEY_ID, 0)
            if (id > 0) {
                val a = ctx.api.alert(id)
                val update = inputData.getBoolean(KEY_UPDATE, false)
                // An edit updates a notification still on screen; it never brings back one you cleared.
                if (if (update) Notifier.isShowing(ctx, id) else id > last) Notifier.show(ctx, a)
                if (id > last) prefs.edit().putInt("last", id).apply()
            } else {
                val fresh = ctx.api.alerts(maxOf(last, 0)).alerts.sortedBy { it.id }
                // The first run only notes where things stand; it doesn't replay old messages.
                if (last >= 0) fresh.takeLast(5).forEach { Notifier.show(ctx, it) }
                val newest = fresh.maxOfOrNull { it.id } ?: maxOf(last, 0)
                prefs.edit().putInt("last", newest).apply()
            }
            UpNextWidget.refresh(ctx)
            Result.success()
        } catch (e: Exception) {
            Result.retry()
        }
    }

    companion object {
        private const val KEY_ID = "id"
        private const val KEY_UPDATE = "update"
        private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun schedule(context: Context) {
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                "alerts", ExistingPeriodicWorkPolicy.KEEP,
                PeriodicWorkRequestBuilder<AlertSync>(15, TimeUnit.MINUTES).setConstraints(online).build(),
            )
        }

        fun now(context: Context, id: Int = 0, update: Boolean = false) {
            WorkManager.getInstance(context).enqueue(
                OneTimeWorkRequestBuilder<AlertSync>()
                    .setInputData(workDataOf(KEY_ID to id, KEY_UPDATE to update))
                    .setConstraints(online)
                    .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                    .build(),
            )
        }
    }
}

/** A push ping: data only ({kind, id}); the alert itself is fetched over the signed-in API. */
class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) = Push.registerInBackground(applicationContext, token)

    override fun onMessageReceived(message: RemoteMessage) {
        val id = message.data["id"]?.toIntOrNull() ?: return
        AlertSync.now(applicationContext, id, update = message.data["kind"] == "update")
    }
}
