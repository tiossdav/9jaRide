package com.ninejaride.driver

import com.ninejaride.driver.state.AgreementFields
import com.ninejaride.driver.state.AgreementRules
import com.ninejaride.driver.state.timeInput
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AgreementRulesTest {
    private val business = AgreementFields("business_vehicle", bizName = "Lagos Fleet Ltd", bizDaily = "15000", bizDeadline = "18:00", revApplies = "no")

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

    @Test fun businessTermsAreAllRequiredAndRevenueShareIsSeparate() {
        assertNotNull(AgreementRules.problem(business.copy(bizName = ""), ""))
        assertNotNull(AgreementRules.problem(business.copy(bizDaily = "0"), ""))
        assertNotNull(AgreementRules.problem(business.copy(bizDeadline = "25:00"), ""))
        assertNotNull(AgreementRules.problem(business.copy(revApplies = ""), "")) // never preselected
        assertNotNull(AgreementRules.problem(business.copy(revApplies = "yes"), "")) // a share needs a percentage or its terms
        assertNotNull(AgreementRules.problem(business.copy(revApplies = "yes", revPercent = "95"), ""))
        val ok = business.copy(revApplies = "yes", revPercent = "10")
        assertNull(AgreementRules.problem(ok, AgreementRules.sig(ok)))
        assertNotNull(AgreementRules.problem(business, "")) // complete but not accepted
    }

    @Test fun theDailyAmountIsReadAsNaira() {
        assertEquals(1_500_000L, AgreementRules.kobo("15,000"))
        assertTrue(AgreementRules.dailyOk("15000"))
        assertFalse(AgreementRules.dailyOk("abc"))
        assertEquals("18:30", timeInput("1830"))
        assertEquals("18", timeInput("18"))
    }

    @Test fun anArrangementWithNoAgreementNeedsNothing() {
        assertNull(AgreementRules.problem(AgreementFields("platform_plan"), ""))
    }
}
