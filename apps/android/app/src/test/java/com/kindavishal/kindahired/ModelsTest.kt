package com.kindavishal.kindahired

import com.kindavishal.kindahired.data.Api
import com.kindavishal.kindahired.data.Home
import com.kindavishal.kindahired.data.PersonDetail
import com.kindavishal.kindahired.data.RoleDetail
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The hub's JSON (src/web/mobile-api.ts) decodes into the app's models, unknown fields and all. */
class ModelsTest {
    @Test fun home() {
        val h = Api.json.decodeFromString<Home>("""
          {"greeting":"Good evening, Asha","date":"Sunday, 29 Nov","interview":{"id":3,"title":"Round 2","startAt":"2026-12-01T10:00:00Z","endAt":"2026-12-01T10:45:00Z","when":"Tue 1 Dec, 3:30 pm","countdown":"in 2 days","joinUrl":null,"role":{"id":9,"company":"Fieldnote","role":"Developer Advocate"},"soon":true},
           "tasks":[{"id":7,"kind":"reply","title":"Reply to Ananya","detail":"d","why":"Someone has been waiting 2 days for your reply.","due":{"text":"Pending for 2 days","tone":"danger"},"urgent":false,
             "role":{"id":4,"company":"Northwind","role":"Community Lead","status":"applied"},"outreachId":null,
             "action":{"label":"Open the Gmail thread","url":"https://mail.google.com/mail/u/0/#all/x","external":true,"copy":null,"note":null,"countsOnOpen":false},
             "codes":{"done":"a:done:7","later":"a:snooze:7","drop":"a:drop:7"},"newField":1}],
           "waiting":[],"counts":{"due":5,"closingSoon":3,"noReply":7,"interviews":2},
           "computer":{"state":"offline","lastSeen":"2026-11-29T10:00:00Z","queued":1,"running":0,"waitingFor":"open"},
           "waitingForComputer":{"applications":[{"id":4,"company":"Kestrel","role":"DA"}],"rolesToRead":2}}
        """)
        assertEquals("Tue 1 Dec, 3:30 pm", h.interview?.whenLabel)
        assertEquals("a:done:7", h.tasks[0].codes.done)
        assertEquals("offline", h.computer.state)
        assertEquals(2, h.waitingForComputer.rolesToRead)
    }

    @Test fun roleWithPackAndPerson() {
        val r = Api.json.decodeFromString<RoleDetail>("""
          {"id":1,"company":"Kestrel","role":"DA","status":"ready","fit":"strong","codes":{"prepare":"o:build:1","skip":"o:drop:1","closed":"o:closed:1","applied":"o:applied:1"},
           "pack":{"coverNote":"Hi","answers":[{"q":"Why?","a":"Because"}],"questions":["salary"],"resume":{"name":"r.pdf","url":"/api/mobile/roles/1/resume"}},
           "people":[{"outreachId":2,"contactId":3,"name":"Priya","status":"drafted","note":"Hi Priya","codes":{"noteSent":"r:note_sent:2","dmSent":"r:dm_sent:2","replied":"r:replied:2","skip":"r:skipped:2"}}],
           "computer":{"state":"ready"}}
        """)
        assertEquals("salary", r.pack!!.questions[0])
        assertEquals("r:note_sent:2", r.people[0].codes.noteSent)
        val p = Api.json.decodeFromString<PersonDetail>("""{"id":3,"name":"Priya","linkedin_url":"https://linkedin.com/in/p","outreach":[{"id":2,"status":"drafted","connection_note":"Hi","codes":{"noteSent":"a","dmSent":"b","replied":"c","skip":"d"}}],"tasks":[],"stopCode":"p:stop:3"}""")
        assertEquals("https://linkedin.com/in/p", p.linkedin)
        assertEquals("Hi", p.outreach[0].note)
        assertNull(p.outreach[0].acceptedAt)
    }
}
