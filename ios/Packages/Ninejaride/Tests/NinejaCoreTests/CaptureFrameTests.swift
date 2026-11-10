import XCTest
@testable import NinejaCore

final class CaptureFrameTests: XCTestCase {
    func testEveryFrameFitsInsideTheAreaAndKeepsItsShape() {
        for frame in CaptureFrame.allCases {
            for (w, h) in [(1080.0, 1800.0), (1080.0, 1200.0), (800.0, 2000.0), (2000.0, 800.0)] {
                let b = frame.box(width: w, height: h)
                XCTAssertTrue(b.left >= 0 && b.top >= 0 && b.left + b.width <= w + 0.01 && b.top + b.height <= h + 0.01, "\(frame) in \(w)x\(h)")
                XCTAssertEqual(b.width / b.height, frame.aspect, accuracy: 0.001)
            }
        }
    }

    func testTheFrameIsCentred() {
        let b = CaptureFrame.card.box(width: 1000, height: 1600)
        XCTAssertEqual(b.left + b.width / 2, 500, accuracy: 0.01)
        XCTAssertEqual(b.top + b.height / 2, 800, accuracy: 0.01)
    }

    func testEachDocumentGetsItsFrame() {
        XCTAssertEqual(CaptureFrame.forKind("selfie"), .face)
        XCTAssertEqual(CaptureFrame.forKind("vehicle_photo"), .car)
        XCTAssertEqual(CaptureFrame.forKind("insurance"), .page)
        XCTAssertEqual(CaptureFrame.forKind("drivers_licence"), .card)
        XCTAssertEqual(CaptureFrame.forKind("lassdri"), .card)
        XCTAssertTrue(CaptureFrame.face.oval && !CaptureFrame.card.oval)
        XCTAssertEqual(CaptureFrame.title(forKind: "selfie"), "Take your photo")
    }
}
