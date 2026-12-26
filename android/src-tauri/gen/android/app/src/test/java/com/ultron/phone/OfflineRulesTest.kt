package com.docknd.docktron

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OfflineRulesTest {
    @Test fun bankingAndPasswordAppsAreBlocked() {
        assertTrue(OfflineRules.blockedApp("Monzo", "com.monzo.monzo"))
        assertTrue(OfflineRules.blockedApp("1Password"))
        assertFalse(OfflineRules.blockedApp("WhatsApp", "com.whatsapp"))
        assertFalse(OfflineRules.blockedApp("Clock"))
    }

    @Test fun contactPickingPrefersExactThenStartsWith() {
        val hits = listOf(
            OfflineRules.ContactHit("Mum", "07123456789"),
            OfflineRules.ContactHit("Mum Work", "07987654321"),
            OfflineRules.ContactHit("Mummy", "07123456789"),
        )
        assertEquals(listOf("07123456789"), OfflineRules.pickContacts("mum", hits).map { it.number })
        assertEquals(2, OfflineRules.pickContacts("mu", hits).size)
        assertEquals(emptyList<OfflineRules.ContactHit>(), OfflineRules.pickContacts("dad", hits))
    }

    @Test fun screenTextHidesCodesCardsAndPasswords() {
        val scrubbed = OfflineRules.scrubVisible("Your code is 482913, card 1234 5678 9012 3456, password: hunter2, total £42")
        assertFalse(scrubbed.contains("482913"))
        assertFalse(scrubbed.contains("1234"))
        assertFalse(scrubbed.contains("hunter2"))
        assertTrue(scrubbed.contains("£42"))
    }

    @Test fun numbersAreCleanedForDialling() {
        assertEquals("+447123456789", OfflineRules.dialable("+44 7123 456-789"))
        assertEquals("447123456789", OfflineRules.whatsappNumber("+44 7123 456789"))
    }
}
