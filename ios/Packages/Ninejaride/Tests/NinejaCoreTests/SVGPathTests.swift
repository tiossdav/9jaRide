import XCTest
@testable import NinejaCore

/// The design's icons are SVG paths; these tests make sure they are read the way a browser would read them.
final class SVGPathTests: XCTestCase {
    /// Every point the path passes through, sampled along its curves.
    private func points(_ ops: [PathOp]) -> [(Double, Double)] {
        var out: [(Double, Double)] = []
        var cur = (0.0, 0.0)
        for op in ops {
            switch op {
            case .move(let x, let y), .line(let x, let y): cur = (x, y); out.append(cur)
            case .cubic(let a, let b, let c, let d, let x, let y):
                for i in 1...20 {
                    let t = Double(i) / 20, u = 1 - t
                    out.append((u*u*u*cur.0 + 3*u*u*t*a + 3*u*t*t*c + t*t*t*x, u*u*u*cur.1 + 3*u*u*t*b + 3*u*t*t*d + t*t*t*y))
                }
                cur = (x, y)
            case .quad(let a, let b, let x, let y):
                for i in 1...20 {
                    let t = Double(i) / 20, u = 1 - t
                    out.append((u*u*cur.0 + 2*u*t*a + t*t*x, u*u*cur.1 + 2*u*t*b + t*t*y))
                }
                cur = (x, y)
            case .close: break
            }
        }
        return out
    }

    func testLinesAndRelativeMoves() {
        XCTAssertEqual(SVGPath.parse("M5 12.5l4.5 4.5L19 7"), [.move(5, 12.5), .line(9.5, 17), .line(19, 7)])
        XCTAssertEqual(SVGPath.parse("M4 20h4L19 9"), [.move(4, 20), .line(8, 20), .line(19, 9)])
        XCTAssertEqual(SVGPath.parse("M12 5v14M5 12h14"), [.move(12, 5), .line(12, 19), .move(5, 12), .line(19, 12)])
    }

    func testNumbersWrittenAgainstEachOtherAreSplit() {
        // "0-14" is 0 then -14, and ".5.5" is 0.5 then 0.5
        XCTAssertEqual(SVGPath.parse("M0 0l.5.5-1 2"), [.move(0, 0), .line(0.5, 0.5), .line(-0.5, 2.5)])
        XCTAssertEqual(SVGPath.parse("M10 10h-.01"), [.move(10, 10), .line(9.99, 10)])
    }

    func testAMoveFollowedByMorePairsDrawsLines() {
        XCTAssertEqual(SVGPath.parse("M1 1 2 2 3 3"), [.move(1, 1), .line(2, 2), .line(3, 3)])
    }

    func testClosingGoesBackToTheStartOfTheShape() {
        // after "z" a relative move starts from the shape's first point (3,3), not from where the last line ended
        XCTAssertEqual(SVGPath.parse("M3 3h4v4z m1 1 l2 0"), [.move(3, 3), .line(7, 3), .line(7, 7), .close, .move(4, 4), .line(6, 4)])
    }

    func testASmoothCurveStartsWithTheReflectionOfTheLastControlPoint() {
        let ops = SVGPath.parse("M0 0C1 2 3 2 4 0S7 -2 8 0")
        XCTAssertEqual(ops[2], .cubic(5, -2, 7, -2, 8, 0))
        // with no curve before it, the first control point is the current point
        XCTAssertEqual(SVGPath.parse("M12 21s7-6.2 7-11")[1], .cubic(12, 21, 19, 14.8, 19, 10))
    }

    func testAnArcEndsWhereThePathSaysAndFullCirclesStayInsideTheirBox() {
        // the design's circle: centre (12,12), radius 9, drawn as two half arcs
        let circle = points(SVGPath.parse("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0"))
        let xs = circle.map(\.0), ys = circle.map(\.1)
        XCTAssertEqual(xs.min()!, 3, accuracy: 0.05); XCTAssertEqual(xs.max()!, 21, accuracy: 0.05)
        XCTAssertEqual(ys.min()!, 3, accuracy: 0.05); XCTAssertEqual(ys.max()!, 21, accuracy: 0.05)
        // every sampled point is 9 from the centre
        for p in circle { XCTAssertEqual(((p.0 - 12) * (p.0 - 12) + (p.1 - 12) * (p.1 - 12)).squareRoot(), 9, accuracy: 0.05) }
        let ops = SVGPath.parse("M5 5a2 2 0 0 1 4 0")
        if case .cubic(_, _, _, _, let x, let y) = ops.last! { XCTAssertEqual(x, 9); XCTAssertEqual(y, 5) } else { XCTFail("an arc becomes curves") }
    }

    func testArcFlagsWrittenTogetherAreRead() {
        // "a1 1 0 011 1" is rx=1 ry=1 rotation=0 large=0 sweep=1 x=1 y=1
        let ops = SVGPath.parse("M0 0a1 1 0 011 1")
        XCTAssertEqual(ops.count, 2)
        if case .cubic(_, _, _, _, let x, let y) = ops[1] { XCTAssertEqual(x, 1, accuracy: 1e-9); XCTAssertEqual(y, 1, accuracy: 1e-9) } else { XCTFail() }
    }

    func testAnArcWithRadiiTooSmallIsScaledUpToReachItsEnd() {
        let ops = SVGPath.parse("M0 0a1 1 0 0 1 10 0")
        if case .cubic(_, _, _, _, let x, let y) = ops.last! { XCTAssertEqual(x, 10, accuracy: 1e-9); XCTAssertEqual(y, 0, accuracy: 1e-9) } else { XCTFail() }
        let ys = points(ops).map(\.1)
        XCTAssertEqual(ys.max()! - ys.min()!, 5, accuracy: 0.1) // a half circle of radius 5
    }

    func testBrokenOrUnknownTextGivesWhatWasReadAndNeverCrashes() {
        XCTAssertEqual(SVGPath.parse(""), [])
        XCTAssertEqual(SVGPath.parse("M1 1L2"), [.move(1, 1)])
        XCTAssertEqual(SVGPath.parse("M1 1X5 5"), [.move(1, 1)])
        XCTAssertEqual(SVGPath.parse("5 5 L1 1"), [])
    }

    func testEveryIconInTheSetIsReadAndStaysInsideItsTwentyFourBox() {
        let all: [String: [String]] = [
            "pin": Ic.pin, "locate": Ic.locate, "edit": Ic.edit, "home": Ic.home, "check": Ic.check, "star": Ic.star, "navigate": Ic.navigate, "phone": Ic.phone, "clock": Ic.clock,
            "wallet": Ic.wallet, "warning": Ic.warning, "back": Ic.back, "chevron": Ic.chevron, "close": Ic.close, "bank": Ic.bank, "car": Ic.car, "box": Ic.box, "user": Ic.user, "mail": Ic.mail,
            "help": Ic.help, "logout": Ic.logout, "trash": Ic.trash, "plus": Ic.plus, "gift": Ic.gift, "bell": Ic.bell, "calendar": Ic.calendar, "arrowUp": Ic.arrowUp, "arrowDown": Ic.arrowDown,
            "headset": Ic.headset, "wifi": Ic.wifi, "flag": Ic.flag, "chat": Ic.chat, "send": Ic.send, "route": Ic.route,
        ]
        for (name, paths) in all {
            for p in paths {
                let ops = SVGPath.parse(p)
                XCTAssertFalse(ops.isEmpty, "\(name): \(p)")
                for pt in points(ops) {
                    XCTAssertTrue(pt.0 >= -0.5 && pt.0 <= 24.5 && pt.1 >= -0.5 && pt.1 <= 24.5, "\(name) leaves its box at \(pt)")
                }
            }
        }
    }
}
