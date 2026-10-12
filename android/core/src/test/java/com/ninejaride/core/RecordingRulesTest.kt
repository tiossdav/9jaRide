package com.ninejaride.core

import com.ninejaride.core.data.RecordingRules
import com.ninejaride.core.format.looksLikeEmail
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RecordingRulesTest {
    @Test fun aTripIsRecordedInTenMinutePieces() { assertEquals(600_000L, RecordingRules.SEGMENT_MS) }

    @Test fun aRefusalOfTheFileItselfIsFinalAndTroubleOnTheWayIsNot() {
        assertTrue(RecordingRules.permanent(400, null))            // not audio
        assertTrue(RecordingRules.permanent(404, null))            // not this driver's trip
        assertTrue(RecordingRules.permanent(403, "arrival_not_confirmed"))
        assertTrue(RecordingRules.permanent(403, "before_arrival"))
        assertFalse(RecordingRules.permanent(0, null))             // no connection
        assertFalse(RecordingRules.permanent(401, null))           // signed out: sign in again and it goes
        assertFalse(RecordingRules.permanent(408, null))
        assertFalse(RecordingRules.permanent(429, null))
        assertFalse(RecordingRules.permanent(500, null))
        assertFalse(RecordingRules.permanent(503, null))
    }

    @Test fun aMissingAgreementDoesNotThrowTheAudioAway() {
        assertFalse(RecordingRules.permanent(403, "recording_consent_required")) // the driver agrees, then it is sent
    }

    @Test fun retriesBackOffAndThenSettleAtFiveMinutes() {
        assertEquals(listOf(15_000L, 30_000L, 60_000L, 120_000L, 300_000L, 300_000L), (0..5).map { RecordingRules.retryDelayMs(it) })
    }

    @Test fun unsentAudioIsNotKeptForEver() {
        assertFalse(RecordingRules.isStale(2 * 24 * 3600_000L))
        assertTrue(RecordingRules.isStale(4 * 24 * 3600_000L))
    }

    @Test fun recordingNeedsTheServerAndTheDriversAgreement() {
        assertTrue(RecordingRules.allowed(enabled = true, accepted = true))
        assertFalse(RecordingRules.allowed(enabled = true, accepted = false))
        assertFalse(RecordingRules.allowed(enabled = false, accepted = true))
    }

    @Test fun anEmailAddressIsRecognisedRoughly() {
        assertTrue(looksLikeEmail("ada@example.com"))
        assertTrue(looksLikeEmail("  Ada.Obi+rides@mail.co.ng "))
        assertFalse(looksLikeEmail("ada"))
        assertFalse(looksLikeEmail("ada@"))
        assertFalse(looksLikeEmail("ada@example"))
        assertFalse(looksLikeEmail("a b@example.com"))
    }
}
