import XCTest

/// The rider's journey through the real app: sign up, land on Home, visit every tab, hide and show the wallet amounts, open Add money, and change the look.
final class RiderUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    func testRiderSignsUpAndUsesTheTabs() {
        let app = XCUIApplication()
        allowSystemQuestions()
        app.launch()

        // a fresh install starts at the welcome screen and signs up; a phone that is already signed in (the app keeps the session) goes straight to Home
        let welcome = app.staticTexts["Get there,\nsafely and on time."]
        _ = welcome.waitForExistence(timeout: 15) || app.buttons["Wallet"].exists
        if welcome.exists {
            see(app.staticTexts["Get there,\nsafely and on time."], "the welcome screen"); shot("rider-01-welcome")
            app.buttons["Create account"].tap()

            see(app.staticTexts["Create account."], "the sign-up form")
            let fields = app.textFields
            let name = see(fields.element(boundBy: 0), "the name box"); name.tap(); name.typeText("Ada Obi")
            let phone = see(fields.element(boundBy: 1), "the phone box"); phone.tap(); phone.typeText(freshPhone())
            shot("rider-02-signup-filled")
            app.buttons["Continue"].tap()

            // the code: the server is in test mode, so it is 0000
            see(app.staticTexts["Verify your number"], "the code screen")
            let code = app.textFields.firstMatch; code.tap(); code.typeText("0000")
            shot("rider-03-code")

            // registered and signed in: the app asks iOS for location (answered by the monitor) and lands on Home
            for _ in 0..<12 where !app.buttons["Wallet"].exists { app.tap(); sleep(1) }

        }

        // Home, then the four tabs
        let nav = { (name: String) in app.buttons[name] }
        see(nav("Wallet"), "the Wallet tab"); shot("rider-04-home")
        XCTAssertTrue(nav("Home").exists && nav("Trips").exists && nav("Account").exists, "the four tabs")

        nav("Trips").tap(); sleep(1); shot("rider-05-trips")
        nav("Wallet").tap()
        see(app.staticTexts["Pay for trips without cash"], "the Wallet tab page")
        see(app.staticTexts["Available"], "the balance box"); shot("rider-06-wallet")
        XCTAssertTrue(app.buttons["Add money"].exists, "Add money on the balance box")

        // the eye: every amount becomes four dots, and comes back
        app.buttons["Hide amounts"].tap()
        see(app.staticTexts.matching(NSPredicate(format: "label CONTAINS '••••'")).firstMatch, "hidden amounts"); shot("rider-07-wallet-hidden")
        app.buttons["Show amounts"].tap()
        see(app.buttons["Hide amounts"], "amounts shown again")

        app.buttons["Add money"].tap()
        see(app.staticTexts["Top up wallet"], "the top-up screen"); shot("rider-08-topup")
        app.buttons["Back"].tap()

        nav("Account").tap()
        see(app.staticTexts["Personal details"], "the Account menu")
        see(app.staticTexts["Ada Obi"], "the signed-in rider's name on Account", timeout: 15); shot("rider-09-account")
        // the same layout as the driver's Profile: three small figures under the name, then "MY DETAILS"
        for tile in ["Trips", "Wallet", "Scheduled", "MY DETAILS"] { XCTAssertTrue(app.staticTexts[tile].exists, "the \(tile) tile on Account") }
        // Personal details carries the name and a button to change the profile picture
        app.buttons.matching(NSPredicate(format: "label CONTAINS 'Personal details'")).firstMatch.tap()
        see(app.buttons["Change photo"], "the change-photo button on Personal details"); shot("rider-09b-personal-details")
        XCTAssertTrue(app.staticTexts["Ada Obi"].exists, "the name on Personal details")
        app.buttons["Back"].tap()

        // Appearance: the sheet offers Light, Dark and Match my phone; Light redraws every screen
        app.buttons.matching(NSPredicate(format: "label CONTAINS 'Appearance'")).firstMatch.tap()
        let any = { (text: String) in app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch }
        see(any("Match my phone"), "the Appearance sheet"); shot("rider-10-appearance")
        any("Light").tap(); sleep(1)
        shot("rider-11-account-light")
        nav("Wallet").tap(); see(app.staticTexts["Available"], "the balance box in the light look"); shot("rider-12-wallet-light")
        nav("Home").tap(); sleep(1); shot("rider-13-home-light")

        // and back to the rider's usual dark look
        nav("Account").tap()
        app.buttons.matching(NSPredicate(format: "label CONTAINS 'Appearance'")).firstMatch.tap()
        see(any("Match my phone"), "the Appearance sheet again"); any("Dark").tap(); sleep(1); shot("rider-14-account-dark-again")
    }
}
