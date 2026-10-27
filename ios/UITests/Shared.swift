import XCTest

/// Helpers both end-to-end tests use. They run the real apps against a backend started on this Mac in test mode (every sign-in code is 0000); see ios/README.md.
extension XCTestCase {
    /// Waits for an element and fails with a clear message when it never appears.
    @discardableResult
    func see(_ element: XCUIElement, _ what: String, timeout: TimeInterval = 20, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        XCTAssertTrue(element.waitForExistence(timeout: timeout), "Never saw: \(what)", file: file, line: line)
        return element
    }

    /// Keeps a picture of the screen, in the test report and (when SCREENSHOT_DIR is set) as a file.
    func shot(_ name: String) {
        let s = XCUIScreen.main.screenshot()
        let a = XCTAttachment(screenshot: s); a.name = name; a.lifetime = .keepAlways; add(a)
        if let dir = ProcessInfo.processInfo.environment["SCREENSHOT_DIR"] {
            try? s.pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
        }
    }

    /// Taps "Allow" on a system question (notifications, location) if one is on screen.
    func allowSystemQuestions() {
        addUIInterruptionMonitor(withDescription: "system question") { alert in
            for label in ["Allow While Using App", "Allow", "OK"] where alert.buttons[label].exists { alert.buttons[label].tap(); return true }
            return false
        }
    }

    /// A phone number no earlier run has used, in the 11-digit form the apps take.
    func freshPhone() -> String { "080" + String(format: "%08d", Int(Date().timeIntervalSince1970 * 1000) % 100_000_000) }
}
