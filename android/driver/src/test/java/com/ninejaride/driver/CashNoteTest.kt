package com.ninejaride.driver

import com.ninejaride.driver.state.FareReceipt
import org.junit.Assert.assertEquals
import org.junit.Test

/** The line under a cash trip's receipt says how much of the cash the driver collects is then taken from their wallet. */
class CashNoteTest {
    @Test fun theWholeAmountTakenIsShownNotJustTheServiceCharge() {
        val r = FareReceipt(emptyList(), total = 24_000, serviceCharge = 100, earn = 900)
        assertEquals(23_100L, r.cashTakenFromWallet)
        assertEquals("Of the ₦240.00 you collect, ₦231.00 is taken from your wallet: the booking fee, tax and the ₦1.00 service charge. You keep ₦9.00.", r.cashWalletNote)
    }

    @Test fun theVehicleShareIsNamedAndNotKept() {
        val r = FareReceipt(emptyList(), total = 50_000, serviceCharge = 4_000, earn = 36_000, vehicleDeduction = 6_000)
        assertEquals("Of the ₦500.00 you collect, ₦200.00 is taken from your wallet: the booking fee, tax, the ₦40.00 service charge and ₦60.00 for your vehicle. You keep ₦300.00.", r.cashWalletNote)
    }

    @Test fun aPromoTripAddsToTheWalletInstead() {
        val r = FareReceipt(emptyList(), total = 20_000, serviceCharge = 2_000, earn = 25_000)
        assertEquals("You keep the ₦200.00 you collect, and ₦50.00 is added to your wallet.", r.cashWalletNote)
    }
}
