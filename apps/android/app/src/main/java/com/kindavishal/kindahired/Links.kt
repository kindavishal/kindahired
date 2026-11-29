package com.kindavishal.kindahired

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.widget.Toast
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.FileProvider
import java.io.File

/**
 * The buttons that do the task. LinkedIn and Gmail links open in their own apps when they're
 * installed (Android hands them over); everything else opens in a Custom Tab.
 */
object Links {
    private val appHosts = Regex("""(^|\.)(linkedin\.com|mail\.google\.com|meet\.google\.com|zoom\.us|teams\.microsoft\.com)$""")

    fun open(context: Context, url: String) {
        val uri = Uri.parse(url)
        val host = uri.host.orEmpty()
        try {
            if (uri.scheme == "mailto" || appHosts.containsMatchIn(host)) {
                context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return
            }
            CustomTabsIntent.Builder().setShowTitle(true).build().apply { intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }.launchUrl(context, uri)
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(context, "No app can open that link.", Toast.LENGTH_SHORT).show()
        }
    }

    fun copy(context: Context, label: String, text: String) {
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText(label, text))
        // Android 13 and later show their own "Copied" confirmation.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) Toast.makeText(context, "Copied", Toast.LENGTH_SHORT).show()
    }

    private fun uriFor(context: Context, file: File): Uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)

    fun viewFile(context: Context, file: File, mime: String = "application/pdf") {
        val i = Intent(Intent.ACTION_VIEW).setDataAndType(uriFor(context, file), mime)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        try { context.startActivity(i) } catch (e: ActivityNotFoundException) { shareFile(context, file, mime) }
    }

    fun shareFile(context: Context, file: File, mime: String = "application/pdf") {
        val i = Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uriFor(context, file)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        context.startActivity(Intent.createChooser(i, file.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /**
     * Puts the resume in Downloads, where a job form's upload button finds it. Android 9 and older
     * get the share sheet instead (writing to Downloads there needs a storage permission).
     */
    fun saveToDownloads(context: Context, file: File): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) { shareFile(context, file); return false }
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, file.name)
            put(MediaStore.Downloads.MIME_TYPE, "application/pdf")
            put(MediaStore.Downloads.RELATIVE_PATH, "Download/kindahired")
        }
        val resolver = context.contentResolver
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return false
        resolver.openOutputStream(uri)?.use { out -> file.inputStream().use { it.copyTo(out) } }
        return true
    }
}
