import XCTest
import NinejaCore
@testable import DriverKit

/// The line under a cash trip's receipt says how much of the cash the driver collects is then taken from their wallet.
final class CashNoteTests: XCTestCase {
    func testTheWholeAmountTakenIsShownNotJustTheServiceCharge() {
        // ₦240 collected; the driver earns ₦9 after a ₦1 service charge, so ₦231 (booking fee, tax and charge) comes out of the wallet
        let r = FareReceipt(lines: [], total: 24_000, serviceCharge: 100, earn: 900)
        XCTAssertEqual(r.cashTakenFromWallet, 23_100)
        XCTAssertEqual(r.cashWalletNote, "Of the ₦240.00 you collect, ₦231.00 is taken from your wallet: the booking fee, tax and the ₦1.00 service charge. You keep ₦9.00.")
    }

    func testTheVehicleShareIsNamedAndNotKept() {
        let r = FareReceipt(lines: [], total: 50_000, serviceCharge: 4_000, earn: 36_000, vehicleDeduction: 6_000)
        XCTAssertEqual(r.keep, 30_000)
        XCTAssertEqual(r.cashWalletNote, "Of the ₦500.00 you collect, ₦200.00 is taken from your wallet: the booking fee, tax, the ₦40.00 service charge and ₦60.00 for your vehicle. You keep ₦300.00.")
    }

    func testAPromoTripAddsToTheWalletInstead() {
        let r = FareReceipt(lines: [], total: 20_000, serviceCharge: 2_000, earn: 25_000)
        XCTAssertEqual(r.cashWalletNote, "You keep the ₦200.00 you collect, and ₦50.00 is added to your wallet.")
    }
}
