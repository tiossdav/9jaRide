import XCTest
@testable import NinejaCore

/// How money, time, plates and names are written on screen. Money is whole kobo, as on the server.
final class FormatTests: XCTestCase {
    func testWholeNairaHasNoDecimals() { XCTAssertEqual(naira(226_000), "₦2,260") }
    func testKoboAreKeptWhenThereAreAny() { XCTAssertEqual(naira(226_050), "₦2,260.50") }
    func testDecimalsCanBeForced() { XCTAssertEqual(naira(226_000, forceDecimals: true), "₦2,260.00") }
    func testZero() { XCTAssertEqual(naira(0), "₦0") }
    func testBigAmountsGetThousandsSeparators() { XCTAssertEqual(naira(1_234_567_800), "₦12,345,678") }
    func testNegativeKeepsTheSignInFront() { XCTAssertEqual(naira(-12_000), "-₦120") }
    func testSmallKoboAreZeroPadded() { XCTAssertEqual(naira(1_005), "₦10.05") }

    func testSignedAmounts() {
        XCTAssertEqual(nairaSigned(198_880), "+₦1,988.80")
        XCTAssertEqual(nairaSigned(-12_000), "−₦120.00")
        XCTAssertEqual(nairaMinus(26_760), "−₦267.60")
    }

    func testClockPadsMinutesAndSeconds() {
        XCTAssertEqual(clock(170), "02:50")
        XCTAssertEqual(clock(5), "00:05")
        XCTAssertEqual(clock(600), "10:00")
    }

    func testMinutesAndSeconds() { XCTAssertEqual(minutesSeconds(700), "11m 40s") }

    func testDistanceAndAge() {
        XCTAssertEqual(distanceText(850), "850 m")
        XCTAssertEqual(distanceText(857), "850 m")
        XCTAssertEqual(distanceText(6400), "6.4 km")
        XCTAssertEqual(ageText(3), "just now")
        XCTAssertEqual(ageText(40), "40 s ago")
        XCTAssertEqual(ageText(190), "3 min ago")
    }

    func testNamesGetCapitals() {
        XCTAssertEqual(properName("omoluabi olabanjo"), "Omoluabi Olabanjo")
        XCTAssertEqual(properName("  ada   obi "), "Ada Obi")
        XCTAssertEqual(properName("McDonald"), "McDonald")
        XCTAssertEqual(properName(""), "")
    }

    func testEmailsAreRecognisedRoughly() {
        XCTAssertTrue(looksLikeEmail("ada@example.com"))
        XCTAssertTrue(looksLikeEmail("  Ada.Obi+rides@mail.co.ng "))
        XCTAssertFalse(looksLikeEmail("ada"))
        XCTAssertFalse(looksLikeEmail("ada@"))
        XCTAssertFalse(looksLikeEmail("ada@example"))
        XCTAssertFalse(looksLikeEmail("a b@example.com"))
    }

    // plates
    func testTypingInAnyStyleIsStoredTheSameWay() {
        XCTAssertEqual(normalizePlate("kja 482-ab"), "KJA482AB")
        XCTAssertEqual(normalizePlate("KJA-482AB"), "KJA482AB")
        XCTAssertEqual(normalizePlate("  kja482ab "), "KJA482AB")
    }

    func testAPastedPlateWithOddCharactersIsCleanedAndCutToEight() { XCTAssertEqual(normalizePlate("abc-123 de_45!!extra"), "ABC123DE") }

    func testTheDashAppearsAfterTheThirdCharacterAndOnlyThen() {
        XCTAssertEqual(formatPlate(""), "")
        XCTAssertEqual(formatPlate("kj"), "KJ")
        XCTAssertEqual(formatPlate("KJA"), "KJA")
        XCTAssertEqual(formatPlate("KJA4"), "KJA-4")
        XCTAssertEqual(formatPlate("kja482ab"), "KJA-482AB")
        XCTAssertEqual(formatPlate("KJA-482AB"), "KJA-482AB")
    }

    func testThreeLettersThreeDigitsTwoLettersIsTheOnlyValidPlate() {
        XCTAssertTrue(isValidPlate("ABC-123XY"))
        XCTAssertTrue(isValidPlate("abc 123 xy"))
        for bad in ["AB-123XY", "ABC-12XY", "123-ABCXY", "ABC-1234X", "ABCD-123XY", "ABC-123X", ""] { XCTAssertFalse(isValidPlate(bad), bad) }
    }

    func testTheFieldMessageAppearsOnlyForAPlateThatBreaksTheRule() {
        XCTAssertNil(plateProblem("KJA-482AB"))
        XCTAssertNotNil(plateProblem("KJA-48"))
        XCTAssertTrue(plateProblem("AB-123XY")!.contains("ABC-123XY"))
    }

    // top-up amounts
    func testAnyAmountFromOneThousandNairaIsAllowed() {
        XCTAssertEqual(nairaTextToKobo("1000"), 100_000)
        XCTAssertEqual(nairaTextToKobo("1,500"), 150_000)
        XCTAssertTrue(topUpAllowed(nairaTextToKobo("1000")))
        XCTAssertTrue(topUpAllowed(nairaTextToKobo("7350")))
        XCTAssertTrue(topUpAllowed(nairaTextToKobo("500000")))
        XCTAssertNil(topUpProblem(nairaTextToKobo("1000")))
    }

    func testNothingBelowOneThousandNairaOrAboveTheLimit() {
        XCTAssertFalse(topUpAllowed(nairaTextToKobo("999")))
        XCTAssertFalse(topUpAllowed(nairaTextToKobo("0")))
        XCTAssertFalse(topUpAllowed(nairaTextToKobo("500001")))
        XCTAssertTrue(topUpProblem(nairaTextToKobo("500"))!.contains("₦1,000"))
        XCTAssertTrue(topUpProblem(nairaTextToKobo("600000"))!.contains("most"))
    }

    func testAnEmptyBoxIsNotAnAmountAndGetsNoScolding() {
        XCTAssertNil(nairaTextToKobo(""))
        XCTAssertNil(nairaTextToKobo("abc"))
        XCTAssertFalse(topUpAllowed(nil))
        XCTAssertNil(topUpProblem(nil))
    }
}

final class CapitalLetterTests: XCTestCase {
    func testEveryWordGetsACapital() {
        XCTAssertEqual(capitaliseWords("ada obi"), "Ada Obi")
        XCTAssertEqual(capitaliseWords("12 allen avenue, ikeja"), "12 Allen Avenue, Ikeja")
        XCTAssertEqual(capitaliseWords("ade-bayo"), "Ade-Bayo")
        XCTAssertEqual(capitaliseWords("flat 3/b"), "Flat 3/B")
        XCTAssertEqual(capitaliseWords("toyota corolla (silver)"), "Toyota Corolla (Silver)")
    }

    func testTheRestOfAWordIsLeftAsTyped() {
        XCTAssertEqual(capitaliseWords("mcDonald"), "McDonald")
        XCTAssertEqual(capitaliseWords("o'neil"), "O'neil")
        XCTAssertEqual(capitaliseWords("ade's taxi"), "Ade's Taxi")
        XCTAssertEqual(capitaliseWords("TOYOTA corolla"), "TOYOTA Corolla")
    }

    func testLengthNeverChanges() {
        for s in ["", "  ada", "ada obi", "ß x", "a-b c/d"] { XCTAssertEqual(capitaliseWords(s).count, s.count) }
        for s in ["", "  ada", "he left. she stayed", "ß x"] { XCTAssertEqual(capitaliseSentences(s).count, s.count) }
    }

    func testANoteAndEachSentenceStartWithACapital() {
        XCTAssertEqual(capitaliseSentences("driver was late. rider called twice! then left"), "Driver was late. Rider called twice! Then left")
        XCTAssertEqual(capitaliseSentences("first line\nsecond line"), "First line\nSecond line")
        XCTAssertEqual(capitaliseSentences("  spaces first"), "  Spaces first")
    }
}
