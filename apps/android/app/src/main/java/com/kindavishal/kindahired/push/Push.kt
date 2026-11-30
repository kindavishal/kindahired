package com.kindavishal.kindahired.push

import android.content.Context
import android.os.Build
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.kindavishal.kindahired.BuildConfig
import com.kindavishal.kindahired.api
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import java.util.UUID
import kotlin.coroutines.resume

/**
 * Push pings through Firebase Cloud Messaging, set up from the build's settings (no
 * google-services.json in the repo). Without them the phone registers as "poll:…" and checks for
 * alerts itself: when the app opens, and every 15 minutes (AlertSync).
 */
object Push {
    val configured get() = BuildConfig.FIREBASE_APP_ID.isNotEmpty()

    fun init(context: Context) {
        if (!configured || FirebaseApp.getApps(context).isNotEmpty()) return
        FirebaseApp.initializeApp(
            context,
            FirebaseOptions.Builder()
                .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                .setApiKey(BuildConfig.FIREBASE_API_KEY)
                .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
                .build(),
        )
    }

    private suspend fun firebaseToken(): String? = suspendCancellableCoroutine { c ->
        FirebaseMessaging.getInstance().token
            .addOnSuccessListener { c.resume(it) }
            .addOnFailureListener { c.resume(null) }
    }

    /** Tells the hub where to send alerts. Called after sign-in and whenever Firebase rotates the token. */
    suspend fun register(context: Context, token: String? = null) {
        if (!context.api.signedIn) return
        val t = token ?: if (configured) firebaseToken() else null
        val prefs = context.getSharedPreferences("push", Context.MODE_PRIVATE)
        val sent = t ?: prefs.getString("poll", null) ?: "poll:${UUID.randomUUID()}".also { prefs.edit().putString("poll", it).apply() }
        context.api.registerDevice(sent, "${Build.MANUFACTURER} ${Build.MODEL}".trim())
        // Alerts from before this sign-in aren't replayed, and every one after it is shown:
        // the starting point is set now, not on the first check (which could swallow a new alert).
        val alerts = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
        if (!alerts.contains("last")) {
            val newest = runCatching { context.api.alerts().alerts.maxOfOrNull { it.id } ?: 0 }.getOrNull()
            if (newest != null) alerts.edit().putInt("last", newest).apply()
        }
    }

    fun registerInBackground(context: Context, token: String? = null) {
        CoroutineScope(Dispatchers.IO).launch { runCatching { register(context, token) } }
    }
}
