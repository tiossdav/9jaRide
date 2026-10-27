import XCTest

/// The driver's journey through the real app, signed in as the approved driver the seed script made (+2348055550001): Home, Earnings with its balance box, the eye,
/// Fund wallet, and the checks before going online.
final class DriverUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    func testApprovedDriverUsesHomeAndEarnings() {
        let app = XCUIApplication()
        allowSystemQuestions()
        app.launch()

        // a fresh install starts at sign-in; a phone that is already signed in (the app keeps the session) goes straight to Home
        let signedIn = app.buttons["Earnings"]
        let signIn = app.staticTexts["Sign in."]
        _ = signIn.waitForExistence(timeout: 15) || signedIn.exists
        if signIn.exists {
            see(app.staticTexts["Sign in."], "the sign-in screen"); shot("driver-01-signin")
            let phone = see(app.textFields.firstMatch, "the phone box"); phone.tap(); phone.typeText("08055550001")
            app.buttons["Continue"].tap()

            // a driver with an email on file is first asked how to receive the code; text message is the first choice
            if app.buttons["Send code"].waitForExistence(timeout: 8) { shot("driver-01b-code-method"); app.buttons["Send code"].tap() }
            see(app.staticTexts["Verify your number"], "the code screen")
            let code = app.textFields.firstMatch; code.tap(); code.typeText("0000")
            for _ in 0..<12 where !app.buttons["Earnings"].exists { app.tap(); sleep(1) } // location and notification questions are answered by the monitor

        }
        see(app.buttons["Earnings"], "the Earnings tab")
        // clear what can sit over Home: the notification question (answered by the monitor) and the location sheet, if location is off
        for _ in 0..<3 {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.03)).tap(); sleep(1)
            if app.buttons["Not now"].exists { app.buttons["Not now"].tap() }
        }
        shot("driver-02-home")
        XCTAssertTrue(app.buttons["Fund wallet"].exists, "the wallet card on Home with Fund wallet")
        XCTAssertTrue(app.buttons["Hide amounts"].exists, "the eye on the earnings card")

        app.buttons["Earnings"].tap(); sleep(1); shot("driver-02b-earnings-opened")
        see(app.staticTexts["Available"], "the balance box on Earnings"); shot("driver-03-earnings")
        app.buttons["Hide amounts"].firstMatch.tap()
        see(app.staticTexts.matching(NSPredicate(format: "label CONTAINS '••••'")).firstMatch, "hidden amounts"); shot("driver-04-earnings-hidden")
        app.buttons["Show amounts"].firstMatch.tap()

        // riders rate drivers and a driver nobody has rated yet has full marks; the driver is never asked to rate a rider
        app.buttons["Profile"].tap()
        see(app.staticTexts["Rating"], "the Rating figure on Profile")
        XCTAssertTrue(app.staticTexts["5.0"].exists, "full marks (5.0) for a driver nobody has rated yet"); shot("driver-04b-profile")
        app.buttons["Home"].tap()
        // the toggle asks for the checks first when something is missing, or goes straight to the question
        let toggle = app.switches.firstMatch.exists ? app.switches.firstMatch : app.buttons["Go online"]
        see(toggle, "the go-online switch"); toggle.tap(); sleep(1); shot("driver-05-go-online")
    }
}
