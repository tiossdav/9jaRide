package com.ninejaride.core.data

/**
 * The rules for trip audio that do not depend on the phone, kept apart so they can be tested: how long a piece is, when a failed upload is
 * given up on, how long to wait before trying again, and when a leftover file is thrown away.
 */
object RecordingRules {
    /** A trip is recorded in pieces of this length, so a lost or failed piece costs ten minutes, not a whole trip. */
    const val SEGMENT_MS = 10 * 60_000L

    /** Audio that has not reached the server after this long is deleted from the phone: it can no longer be useful, and it should not sit there for ever. */
    const val KEEP_UNSENT_MS = 3 * 24 * 3600_000L

    /**
     * Whether the server's answer means this piece will never be accepted, so keeping it only wastes space: a refusal of the file itself (bad
     * audio, not this driver's trip, not after arrival). Not permanent: no connection (0), signed out (401), timeouts, too many requests (408, 429),
     * server trouble (5xx), and a missing agreement (403 from the notice), which the driver can fix and then the piece goes through.
     */
    fun permanent(status: Int, code: String?): Boolean = when {
        status == 403 -> code == "arrival_not_confirmed" || code == "before_arrival" || code == null
        status in 400..499 -> status != 401 && status != 408 && status != 429
        else -> false
    }

    /** Wait before the next try: 15 s, 30 s, 1 min, 2 min, then every 5 minutes. */
    fun retryDelayMs(attempt: Int): Long = when {
        attempt <= 0 -> 15_000L
        attempt == 1 -> 30_000L
        attempt == 2 -> 60_000L
        attempt == 3 -> 120_000L
        else -> 300_000L
    }

    fun isStale(fileAgeMs: Long): Boolean = fileAgeMs > KEEP_UNSENT_MS

    /** Recording needs the server to have it switched on AND this driver to have agreed to the current notice. */
    fun allowed(enabled: Boolean, accepted: Boolean): Boolean = enabled && accepted
}
