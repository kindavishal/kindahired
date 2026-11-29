package com.kindavishal.kindahired.autofill

import android.app.assist.AssistStructure
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.SaveCallback
import android.service.autofill.SaveRequest
import android.text.InputType
import android.view.View
import android.view.autofill.AutofillId
import android.view.autofill.AutofillValue
import android.widget.RemoteViews
import com.kindavishal.kindahired.R
import com.kindavishal.kindahired.api
import com.kindavishal.kindahired.data.AutofillPack
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Fills a company's job application form from that role's pack: your name and contact details,
 * the cover note, and the answers the pack wrote. It only offers on web forms whose site matches a
 * role with a pack ready, and it never presses Submit. The person checks the form and sends it.
 */
class PackAutofillService : AutofillService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onFillRequest(request: FillRequest, cancel: CancellationSignal, callback: FillCallback) {
        val structure = request.fillContexts.lastOrNull()?.structure ?: return callback.onSuccess(null)
        if (structure.activityComponent?.packageName == packageName) return callback.onSuccess(null)
        val fields = mutableListOf<FormField<AutofillId>>()
        var domain: String? = null
        for (i in 0 until structure.windowNodeCount) walk(structure.getWindowNodeAt(i).rootViewNode, fields, Label()) { d -> if (domain == null) domain = d }
        val site = domain
        if (site == null || fields.isEmpty() || !api.signedIn) return callback.onSuccess(null)

        val job: Job = scope.launch {
            val pack = withTimeoutOrNull(5_000) { runCatching { api.autofill("https://$site/") }.getOrNull() }
            val response = pack?.let { build(it, fields) }
            runCatching { callback.onSuccess(response) }
        }
        cancel.setOnCancelListener { job.cancel() }
    }

    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) = callback.onSuccess()

    /** An input on the form, with every clue to what it asks for, lower-cased. */
    data class FormField<I>(val id: I, val clues: String, val hints: List<String>, val multiline: Boolean = false)
    private class Label(var text: String = "")

    private fun walk(node: AssistStructure.ViewNode, out: MutableList<FormField<AutofillId>>, label: Label, onDomain: (String) -> Unit) {
        node.webDomain?.takeIf { it.isNotBlank() }?.let(onDomain)
        val id = node.autofillId
        val html = node.htmlInfo
        val isInput = node.autofillType == View.AUTOFILL_TYPE_TEXT && id != null &&
            (html == null || html.tag.equals("input", true) || html.tag.equals("textarea", true))
        val attrs = html?.attributes?.associate { it.first.lowercase() to (it.second ?: "") } ?: emptyMap()
        val type = attrs["type"]?.lowercase()
        if (isInput && type !in setOf("hidden", "file", "submit", "button", "checkbox", "radio", "password")) {
            val clues = listOfNotNull(
                attrs["autocomplete"], attrs["name"], attrs["id"], attrs["placeholder"], attrs["aria-label"], attrs["label"],
                node.hint, node.idEntry, label.text,
            ).joinToString(" | ").lowercase()
            val multiline = html?.tag.equals("textarea", true) || (node.inputType and InputType.TYPE_TEXT_FLAG_MULTI_LINE) != 0
            out += FormField(id!!, clues, node.autofillHints?.map { it.lowercase() } ?: emptyList(), multiline)
            label.text = ""
        } else {
            // Text on the page before an input is usually its label.
            node.text?.toString()?.trim()?.takeIf { it.length in 2..200 }?.let { label.text = it }
        }
        for (i in 0 until node.childCount) walk(node.getChildAt(i), out, label, onDomain)
    }

    private fun build(pack: AutofillPack, fields: List<FormField<AutofillId>>): FillResponse? {
        val values = match(pack, fields)
        if (values.isEmpty()) return null
        val presentation = RemoteViews(packageName, R.layout.autofill_item).apply {
            setTextViewText(R.id.autofill_title, "Fill from your ${pack.company} pack")
            setTextViewText(R.id.autofill_sub, "${values.size} of ${fields.size} fields · you press Submit")
        }
        val ds = Dataset.Builder(presentation)
        @Suppress("DEPRECATION")
        values.forEach { (id, v) -> ds.setValue(id, AutofillValue.forText(v)) }
        return FillResponse.Builder().addDataset(ds.build()).build()
    }

    companion object {
        private val STOP = setOf("the", "a", "an", "and", "or", "to", "of", "for", "in", "on", "you", "your", "are", "is", "do", "what", "why", "how", "with", "this", "please", "us", "we", "our")
        private fun words(s: String) = Regex("[a-z0-9]+").findAll(s.lowercase()).map { it.value }.filter { it.length > 2 && it !in STOP }.toSet()

        /** Which value goes in which field. Pure, so it can be tested off the phone. */
        fun <I> match(pack: AutofillPack, fields: List<FormField<I>>): List<Pair<I, String>> {
            val f = pack.fields ?: emptyMap()
            fun profile(key: String) = f[key]?.takeIf { it.isNotBlank() }
            val used = mutableSetOf<String>()
            return fields.mapNotNull { field ->
                val c = field.clues
                val h = field.hints
                fun has(vararg k: String) = k.any { c.contains(it) } || k.any { key -> h.any { it.contains(key) } }
                val value = when {
                    has("given-name", "first name", "firstname", "first_name", "fname") -> profile("firstName")
                    has("family-name", "last name", "lastname", "last_name", "surname", "lname") -> profile("lastName")
                    has("email") -> profile("email")
                    has("tel", "phone", "mobile") -> profile("phone")
                    has("linkedin") -> profile("linkedin")
                    has("github") -> profile("github")
                    has("portfolio", "website", "personal site", "url") -> profile("portfolio")
                    has("cover letter", "cover note", "coverletter", "cover_letter") -> pack.coverNote
                    has("full name", "fullname", "your name", "name") && !has("company", "employer", "school", "user") -> profile("name")
                    has("city", "location", "address-level2") -> profile("location")
                    else -> {
                        // A question the pack answered: most of its words appear in the field's label.
                        val clueWords = words(c)
                        pack.answers.filter { it.q !in used && !it.a.contains("[FILL IN", true) }
                            .map { qa -> qa to words(qa.q).let { q -> if (q.isEmpty()) 0.0 else q.count { it in clueWords }.toDouble() / q.size } }
                            .filter { it.second >= 0.5 }
                            .maxByOrNull { it.second }
                            ?.first?.also { used += it.q }?.a
                    }
                }
                value?.let { field.id to it }
            }
        }
    }
}
