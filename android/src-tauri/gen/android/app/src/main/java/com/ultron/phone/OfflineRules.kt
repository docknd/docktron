package com.docknd.docktron

/**
 * Pure rules for v0.7.0 offline commands: no Android types, so
 * OfflineRulesTest checks them in CI on any machine.
 */
object OfflineRules {
    private val BLOCKED = Regex(
        "(bank|banking|monzo|revolut|barclays|hsbc|lloyds|natwest|santander|halifax|nationwide|paypal|wallet|password|authenticator)",
        RegexOption.IGNORE_CASE,
    )

    /** Banking/payment/password apps Docktron never opens or reads. */
    fun blockedApp(vararg names: String?): Boolean =
        names.any { it != null && BLOCKED.containsMatchIn(it) }

    data class ContactHit(val name: String, val number: String)

    /**
     * Pick contact matches for a spoken name: exact first, then starts-with,
     * then contains. One entry per number so duplicates don't fake a choice.
     */
    fun pickContacts(query: String, hits: List<ContactHit>): List<ContactHit> {
        val want = query.trim().lowercase()
        if (want.isEmpty()) return emptyList()
        val distinct = hits.distinctBy { it.number.filter { c -> c.isDigit() || c == '+' } }
        val exact = distinct.filter { it.name.lowercase() == want }
        if (exact.isNotEmpty()) return exact
        val starts = distinct.filter { it.name.lowercase().startsWith(want) }
        if (starts.isNotEmpty()) return starts
        val first = want.split(" ").first()
        return distinct.filter { it.name.lowercase().contains(first) }
    }

    private val CARD = Regex("""\b\d(?:[ -]?\d){12,18}\b""")
    private val LONG_DIGITS = Regex("""\b\d(?:[ -]?\d){3,9}\b""")
    private val SECRET_WORD = Regex(
        """\b(password|passcode|pin|otp|code|secret|verification)\b\s*[:=]?\s*\S+""",
        RegexOption.IGNORE_CASE,
    )

    /** Screen/clipboard text with codes, cards and secrets hidden. */
    fun scrubVisible(text: String): String = text
        .replace(CARD, "[hidden]")
        .replace(SECRET_WORD) { "${it.groupValues[1]} [hidden]" }
        .replace(LONG_DIGITS, "[hidden]")

    /** Digits (and a leading +) only, for dial/sms/WhatsApp targets. */
    fun dialable(number: String): String =
        (if (number.trim().startsWith("+")) "+" else "") + number.filter { it.isDigit() }

    fun whatsappNumber(number: String): String = number.filter { it.isDigit() }
}
