package com.ninejaride.core.format

/** "omoluabi olabanjo" shown as "Omoluabi Olabanjo": each word starts with a capital, the rest is left as typed. */
fun properName(name: String): String =
    name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.joinToString(" ") { w -> w.replaceFirstChar { it.uppercase() } }

/** A rough check that something typed looks like an email address (the server checks again). */
fun looksLikeEmail(text: String): Boolean = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}\$").matches(text.trim())

/**
 * A capital letter at the start of every word, as it is typed ("ada obi" is "Ada Obi", "ade-bayo" is "Ade-Bayo"). Only the first letter of a word changes, so "McDonald"
 * stays as typed, and nothing is added or removed: the text keeps its length, so the cursor stays where it is. The same rule as the website and the admin portal.
 */
fun capitaliseWords(text: String): String {
    val out = StringBuilder(text.length)
    var atStart = true
    for (c in text) {
        out.append(if (atStart && c.isLowerCase() && c.uppercase().length == 1) c.uppercaseChar() else c)
        atStart = c.isWhitespace() || c == '-' || c == '/' || c == '('
    }
    return out.toString()
}

/** A capital letter at the start of the text and of each sentence or line (for notes and comments). Length unchanged. */
fun capitaliseSentences(text: String): String {
    val out = StringBuilder(text.length)
    var atStart = true
    for (c in text) {
        if (atStart && !c.isWhitespace()) {
            out.append(if (c.isLowerCase() && c.uppercase().length == 1) c.uppercaseChar() else c)
            atStart = false
        } else {
            out.append(c)
            if (c == '\n') atStart = true
        }
        if (c == '.' || c == '!' || c == '?') atStart = true
    }
    return out.toString()
}
