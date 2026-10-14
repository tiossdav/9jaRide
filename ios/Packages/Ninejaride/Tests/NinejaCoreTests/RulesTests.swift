import XCTest
@testable import NinejaCore

/// Which position reading is believed, the trip-audio rules, wallet top-up answers and the inbox.
final class RulesTests: XCTestCase {
    private let now: Int64 = 1_000_000
    private func gps(_ ageMs: Int64, _ acc: Double? = 8) -> Reading { Reading(lat: 6.60, lng: 3.35, accuracyM: acc, takenAtMs: now - ageMs, fromGps: true) }
    private func net(_ ageMs: Int64, _ acc: Double? = 900) -> Reading { Reading(lat: 6.50, lng: 3.30, accuracyM: acc, takenAtMs: now - ageMs, fromGps: false) }

    func testTheFirstReadingIsTaken() { XCTAssertTrue(shouldReplace(nil, net(0), now: now)) }
    func testARoughNetworkReadingDoesNotOverwriteAFreshGpsOne() { XCTAssertFalse(shouldReplace(gps(5_000), net(0), now: now)) }
    func testANetworkReadingIsUsedOnceTheGpsOneHasGoneStale() { XCTAssertTrue(shouldReplace(gps(60_000), net(0), now: now)) }
    func testGpsAlwaysBeatsNetwork() { XCTAssertTrue(shouldReplace(net(1_000), gps(0), now: now)) }
    func testAnOlderReadingNeverReplacesANewerOne() { XCTAssertFalse(shouldReplace(gps(1_000), gps(30_000), now: now)) }

    func testBetweenTwoGpsReadingsTheLessAccurateFreshOneIsIgnored() {
        XCTAssertFalse(shouldReplace(gps(2_000, 5), gps(0, 60), now: now))
        XCTAssertTrue(shouldReplace(gps(2_000, 60), gps(0, 5), now: now))
        XCTAssertTrue(shouldReplace(gps(40_000, 5), gps(0, 60), now: now)) // the good one is stale now
    }

    func testNonsenseCoordinatesAreRefused() {
        XCTAssertFalse(shouldReplace(nil, Reading(lat: .nan, lng: 3.0, accuracyM: 5, takenAtMs: now, fromGps: true), now: now))
        XCTAssertFalse(shouldReplace(nil, Reading(lat: 95, lng: 3.0, accuracyM: 5, takenAtMs: now, fromGps: true), now: now))
        XCTAssertFalse(shouldReplace(nil, Reading(lat: 6.5, lng: 200, accuracyM: 5, takenAtMs: now, fromGps: true), now: now))
    }

    // trip audio
    func testATripIsRecordedInTenMinutePieces() { XCTAssertEqual(RecordingRules.segmentMs, 600_000) }

    func testARefusalOfTheFileItselfIsFinalAndTroubleOnTheWayIsNot() {
        XCTAssertTrue(RecordingRules.permanent(status: 400, code: nil))
        XCTAssertTrue(RecordingRules.permanent(status: 404, code: nil))
        XCTAssertTrue(RecordingRules.permanent(status: 403, code: "arrival_not_confirmed"))
        XCTAssertTrue(RecordingRules.permanent(status: 403, code: "before_arrival"))
        for status in [0, 401, 408, 429, 500, 503] { XCTAssertFalse(RecordingRules.permanent(status: status, code: nil), "\(status)") }
    }

    func testAMissingAgreementDoesNotThrowTheAudioAway() { XCTAssertFalse(RecordingRules.permanent(status: 403, code: "recording_consent_required")) }

    func testRetriesBackOffAndThenSettleAtFiveMinutes() {
        XCTAssertEqual((0...5).map { RecordingRules.retryDelayMs(attempt: $0) }, [15_000, 30_000, 60_000, 120_000, 300_000, 300_000])
    }

    func testUnsentAudioIsNotKeptForEver() {
        XCTAssertFalse(RecordingRules.isStale(fileAgeMs: 2 * 24 * 3600_000))
        XCTAssertTrue(RecordingRules.isStale(fileAgeMs: 4 * 24 * 3600_000))
    }

    func testRecordingNeedsTheServerAndTheDriversAgreement() {
        XCTAssertTrue(RecordingRules.allowed(enabled: true, accepted: true))
        XCTAssertFalse(RecordingRules.allowed(enabled: true, accepted: false))
        XCTAssertFalse(RecordingRules.allowed(enabled: false, accepted: true))
    }

    // top-ups
    func testTheServersWordsBecomeStates() {
        XCTAssertEqual(TopUps.parseState("success"), .success)
        XCTAssertEqual(TopUps.parseState("failed"), .failed)
        XCTAssertEqual(TopUps.parseState("cancelled"), .cancelled)
        XCTAssertEqual(TopUps.parseState("mismatch"), .mismatch)
        XCTAssertEqual(TopUps.parseState("pending"), .pending)
    }

    func testAnUnknownOrMissingWordIsNeverTreatedAsSuccess() {
        XCTAssertEqual(TopUps.parseState(nil), .pending)
        XCTAssertEqual(TopUps.parseState("SUCCESS "), .pending)
        XCTAssertEqual(TopUps.parseState("paid"), .pending)
    }

    func testOnlyAPendingPaymentIsWorthAskingAboutAgain() {
        XCTAssertFalse(TopUps.isFinal(TopUpOutcome(.pending, 100_000)))
        for s in TopUpState.allCases where s != .pending { XCTAssertTrue(TopUps.isFinal(TopUpOutcome(s, 100_000))) }
    }

    func testEachOutcomeHasAPlainMessage() {
        let ok = TopUps.message(TopUpOutcome(.success, 250_000))
        XCTAssertEqual(ok.title, "Payment received")
        XCTAssertTrue(ok.text.contains("2,500"))
        XCTAssertTrue(TopUps.message(TopUpOutcome(.cancelled, 0)).text.contains("Nothing was charged"))
        XCTAssertTrue(TopUps.message(TopUpOutcome(.failed, 0)).text.contains("not charged"))
        XCTAssertTrue(TopUps.message(TopUpOutcome(.pending, 0)).title.contains("Confirming"))
        XCTAssertTrue(TopUps.message(TopUpOutcome(.mismatch, 0)).text.contains("support"))
    }

    private let back = "https://api.9jaridepro.com/payments/return"

    func testTheInAppPaymentPageClosesWhenItHeadsBackToUsOrPaystackCloses() {
        XCTAssertTrue(TopUps.isCheckoutFinished("\(back)?trxref=topup_1&reference=topup_1", returnUrl: back))
        XCTAssertTrue(TopUps.isCheckoutFinished("https://standard.paystack.co/close", returnUrl: back))
        XCTAssertTrue(TopUps.isCheckoutFinished("https://checkout.paystack.com/close", returnUrl: back))
    }

    func testOtherPagesStayInsideTheCheckout() {
        XCTAssertFalse(TopUps.isCheckoutFinished("https://checkout.paystack.com/abc123", returnUrl: back))
        XCTAssertFalse(TopUps.isCheckoutFinished("https://api.9jaridepro.com/health", returnUrl: back))
        XCTAssertFalse(TopUps.isCheckoutFinished("https://evil.example/payments/return", returnUrl: back))
    }

    // inbox
    func testTheInboxIsReadAndBadRowsAreSkipped() {
        let o = JSON(parsing: #"{"items":[{"id":"m1","title":"Welcome to 9jaRide","body":"Hello Ada","createdAt":"2026-10-12T09:00:00Z","read":false},{"title":"no id"},{"id":"m2","title":"Read","read":true}]}"#)!
        let list = Inbox.parse(o)
        XCTAssertEqual(list.map(\.id), ["m1", "m2"])
        XCTAssertEqual(list[0].day, "2026-10-12")
        XCTAssertEqual(list[0].body, "Hello Ada")
        XCTAssertFalse(list[0].read); XCTAssertTrue(list[1].read)
        XCTAssertEqual(list[1].body, "")
    }
}
