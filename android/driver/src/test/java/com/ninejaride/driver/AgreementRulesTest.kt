package com.ninejaride.driver

import com.ninejaride.driver.state.AgreementFields
import com.ninejaride.driver.state.AgreementRules
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AgreementRulesTest {
    @Test fun fullyPaidNeedsTheDriversOwnConfirmation() {
        val f = AgreementFields("own")
        assertNotNull(AgreementRules.problem(f, ""))
        assertNull(AgreementRules.problem(f, AgreementRules.sig(f)))
    }

    @Test fun paymentInProgressNeedsABalanceAndAShareBeforeItCanBeAccepted() {
        assertNotNull(AgreementRules.problem(AgreementFields("own_payment_plan", owed = "", share = "20"), "plan||20"))
        val f = AgreementFields("own_payment_plan", owed = "2000000", share = "20")
        assertNotNull(AgreementRules.problem(f, ""))
        assertNull(AgreementRules.problem(f, AgreementRules.sig(f)))
    }

    @Test fun changingAFigureAfterAcceptingClearsTheAcceptance() {
        val f = AgreementFields("own_payment_plan", owed = "2000000", share = "20")
        val ticked = AgreementRules.sig(f)
        assertTrue(AgreementRules.accepted(f, ticked))
        assertFalse(AgreementRules.accepted(f.copy(share = "25"), ticked))
        assertFalse(AgreementRules.accepted(f.copy(owed = "1900000"), ticked))
    }

    @Test fun aBusinessVehicleAsksTheDriverForNothing() {
        // an administrator assigns the vehicle and the business's default plan applies: nothing to accept while applying
        assertNull(AgreementRules.problem(AgreementFields("business_vehicle"), ""))
        assertNull(AgreementRules.problem(AgreementFields("platform_plan"), ""))
    }

    @Test fun theOwedAmountIsReadAsNairaWhateverItsSeparators() {
        assertEquals(1_500_000L, AgreementRules.kobo("15,000"))
        assertEquals(200_000_000L, AgreementRules.kobo("2000000"))
        assertEquals(0L, AgreementRules.kobo("abc"))
    }
}
