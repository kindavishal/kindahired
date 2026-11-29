package com.kindavishal.kindahired

import com.kindavishal.kindahired.autofill.PackAutofillService
import com.kindavishal.kindahired.autofill.PackAutofillService.FormField
import com.kindavishal.kindahired.data.AutofillPack
import com.kindavishal.kindahired.data.QA
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class AutofillMatchTest {
    private val pack = AutofillPack(
        roleId = 1, company = "Kestrel Cloud", role = "Developer Advocate",
        fields = mapOf("name" to "Asha Verma", "firstName" to "Asha", "lastName" to "Verma", "email" to "asha@example.com", "phone" to "+91 90000 00000", "linkedin" to "https://linkedin.com/in/asha", "portfolio" to null),
        coverNote = "Hi Kestrel team",
        answers = listOf(
            QA("Why do you want to work at Kestrel?", "Your free tier started my meetup."),
            QA("Expected salary?", "[FILL IN: salary]"),
            QA("Notice period", "30 days"),
        ),
    )

    private fun fill(vararg fields: FormField<String>) = PackAutofillService.match(pack, fields.toList()).toMap()

    @Test fun profileFieldsMatchByAutocompleteNameAndLabel() {
        val r = fill(
            FormField("first", "given-name | first_name", emptyList()),
            FormField("last", "last name", emptyList()),
            FormField("mail", "email | you@company.com", listOf("emailaddress")),
            FormField("tel", "phone number", emptyList()),
            FormField("li", "linkedin profile url", emptyList()),
            FormField("full", "full name", emptyList()),
        )
        assertEquals("Asha", r["first"]); assertEquals("Verma", r["last"]); assertEquals("asha@example.com", r["mail"])
        assertEquals("+91 90000 00000", r["tel"]); assertEquals("https://linkedin.com/in/asha", r["li"]); assertEquals("Asha Verma", r["full"])
    }

    @Test fun answersMatchTheirQuestionAndBlanksAreLeftForThePerson() {
        val r = fill(
            FormField("why", "why do you want to work at kestrel cloud?", emptyList(), multiline = true),
            FormField("pay", "expected salary", emptyList()),
            FormField("notice", "what is your notice period", emptyList()),
            FormField("cover", "cover letter", emptyList(), multiline = true),
        )
        assertEquals("Your free tier started my meetup.", r["why"])
        assertFalse("a [FILL IN] answer is never typed into a form", r.containsKey("pay"))
        assertEquals("30 days", r["notice"])
        assertEquals("Hi Kestrel team", r["cover"])
    }

    @Test fun companyNameAndEmptyProfileFieldsAreLeftAlone() {
        val r = fill(FormField("co", "current company name", emptyList()), FormField("site", "personal website", emptyList()))
        assertFalse(r.containsKey("co"))
        assertFalse(r.containsKey("site"))
    }
}
