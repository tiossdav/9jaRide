import Foundation

/// One drawing step of a path. SwiftUI turns these into its own `Path`; keeping them as plain values lets them be tested without a screen.
public enum PathOp: Equatable, Sendable {
    case move(Double, Double)
    case line(Double, Double)
    case cubic(Double, Double, Double, Double, Double, Double) // control 1, control 2, end
    case quad(Double, Double, Double, Double)                   // control, end
    case close
}

/// Reads an SVG path ("M12 21s7-6.2 7-11a7 7 0 1 0-14 0z") into drawing steps. Handles every command (M L H V C S Q T A Z, absolute and relative), numbers written
/// without separators ("0-14", ".5.5") and arc flags written together ("a1 1 0 011 1"). Arcs become cubic curves.
public enum SVGPath {
    public static func parse(_ d: String) -> [PathOp] {
        var s = Reader(Array(d))
        var ops: [PathOp] = []
        var cx = 0.0, cy = 0.0, sx = 0.0, sy = 0.0
        var lastCubic: (Double, Double)?
        var lastQuad: (Double, Double)?
        var cmd: Character = " "
        while true {
            s.skipSeparators()
            guard let next = s.peek() else { break }
            if next.isLetter { cmd = next; s.advance(); if cmd == "z" || cmd == "Z" { ops.append(.close); cx = sx; cy = sy; lastCubic = nil; lastQuad = nil; continue } }
            else if cmd == " " { break } // numbers before any command
            let rel = cmd.isLowercase
            switch Character(cmd.lowercased()) {
            case "m":
                guard let x = s.number(), let y = s.number() else { return ops }
                cx = rel ? cx + x : x; cy = rel ? cy + y : y; sx = cx; sy = cy
                ops.append(.move(cx, cy))
                cmd = rel ? "l" : "L" // further pairs are lines
                lastCubic = nil; lastQuad = nil
            case "l":
                guard let x = s.number(), let y = s.number() else { return ops }
                cx = rel ? cx + x : x; cy = rel ? cy + y : y
                ops.append(.line(cx, cy)); lastCubic = nil; lastQuad = nil
            case "h":
                guard let x = s.number() else { return ops }
                cx = rel ? cx + x : x
                ops.append(.line(cx, cy)); lastCubic = nil; lastQuad = nil
            case "v":
                guard let y = s.number() else { return ops }
                cy = rel ? cy + y : y
                ops.append(.line(cx, cy)); lastCubic = nil; lastQuad = nil
            case "c":
                guard let x1 = s.number(), let y1 = s.number(), let x2 = s.number(), let y2 = s.number(), let x = s.number(), let y = s.number() else { return ops }
                let (a, b, c, e, f, g) = rel ? (cx + x1, cy + y1, cx + x2, cy + y2, cx + x, cy + y) : (x1, y1, x2, y2, x, y)
                ops.append(.cubic(a, b, c, e, f, g)); lastCubic = (c, e); lastQuad = nil; cx = f; cy = g
            case "s":
                guard let x2 = s.number(), let y2 = s.number(), let x = s.number(), let y = s.number() else { return ops }
                let (c, e, f, g) = rel ? (cx + x2, cy + y2, cx + x, cy + y) : (x2, y2, x, y)
                let (a, b) = lastCubic.map { (2 * cx - $0.0, 2 * cy - $0.1) } ?? (cx, cy) // the reflection of the last control point
                ops.append(.cubic(a, b, c, e, f, g)); lastCubic = (c, e); lastQuad = nil; cx = f; cy = g
            case "q":
                guard let x1 = s.number(), let y1 = s.number(), let x = s.number(), let y = s.number() else { return ops }
                let (a, b, f, g) = rel ? (cx + x1, cy + y1, cx + x, cy + y) : (x1, y1, x, y)
                ops.append(.quad(a, b, f, g)); lastQuad = (a, b); lastCubic = nil; cx = f; cy = g
            case "t":
                guard let x = s.number(), let y = s.number() else { return ops }
                let (f, g) = rel ? (cx + x, cy + y) : (x, y)
                let (a, b) = lastQuad.map { (2 * cx - $0.0, 2 * cy - $0.1) } ?? (cx, cy)
                ops.append(.quad(a, b, f, g)); lastQuad = (a, b); lastCubic = nil; cx = f; cy = g
            case "a":
                guard let rx = s.number(), let ry = s.number(), let rot = s.number(), let large = s.flag(), let sweep = s.flag(), let x = s.number(), let y = s.number() else { return ops }
                let ex = rel ? cx + x : x, ey = rel ? cy + y : y
                ops.append(contentsOf: arc(from: (cx, cy), to: (ex, ey), rx: rx, ry: ry, rotation: rot, large: large, sweep: sweep))
                cx = ex; cy = ey; lastCubic = nil; lastQuad = nil
            default:
                return ops // a command this reader does not know
            }
        }
        return ops
    }

    // MARK: arcs

    /// An elliptical arc as cubic curves (W3C SVG implementation notes, F.6): find the ellipse's centre, then approximate each quarter turn.
    static func arc(from p0: (Double, Double), to p1: (Double, Double), rx rx0: Double, ry ry0: Double, rotation: Double, large: Bool, sweep: Bool) -> [PathOp] {
        if p0.0 == p1.0 && p0.1 == p1.1 { return [] }
        var rx = abs(rx0), ry = abs(ry0)
        if rx == 0 || ry == 0 { return [.line(p1.0, p1.1)] }
        let phi = rotation * .pi / 180
        let cosPhi = cos(phi), sinPhi = sin(phi)
        let dx2 = (p0.0 - p1.0) / 2, dy2 = (p0.1 - p1.1) / 2
        let x1p = cosPhi * dx2 + sinPhi * dy2
        let y1p = -sinPhi * dx2 + cosPhi * dy2
        let lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
        if lambda > 1 { let k = lambda.squareRoot(); rx *= k; ry *= k } // the radii are too small to reach: scale them up
        let num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p
        let den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
        var coef = den == 0 ? 0 : (max(0, num / den)).squareRoot()
        if large == sweep { coef = -coef }
        let cxp = coef * (rx * y1p / ry)
        let cyp = coef * -(ry * x1p / rx)
        let cx = cosPhi * cxp - sinPhi * cyp + (p0.0 + p1.0) / 2
        let cy = sinPhi * cxp + cosPhi * cyp + (p0.1 + p1.1) / 2
        func angle(_ ux: Double, _ uy: Double, _ vx: Double, _ vy: Double) -> Double {
            let a = atan2(ux * vy - uy * vx, ux * vx + uy * vy)
            return a
        }
        let theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
        var delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
        if !sweep && delta > 0 { delta -= 2 * .pi }
        if sweep && delta < 0 { delta += 2 * .pi }
        let segments = max(1, Int((abs(delta) / (.pi / 2)).rounded(.up)))
        let step = delta / Double(segments)
        let t = 4.0 / 3.0 * tan(step / 4)
        var ops: [PathOp] = []
        var a1 = theta1
        for i in 0..<segments {
            let a2 = a1 + step
            let (c1, s1, c2, s2) = (cos(a1), sin(a1), cos(a2), sin(a2))
            // points on the unit circle, stretched, turned and moved to the ellipse
            func map(_ x: Double, _ y: Double) -> (Double, Double) { (cosPhi * rx * x - sinPhi * ry * y + cx, sinPhi * rx * x + cosPhi * ry * y + cy) }
            let q1 = map(c1 - t * s1, s1 + t * c1)
            let q2 = map(c2 + t * s2, s2 - t * c2)
            var end = map(c2, s2)
            if i == segments - 1 { end = p1 } // land exactly where the path says
            ops.append(.cubic(q1.0, q1.1, q2.0, q2.1, end.0, end.1))
            a1 = a2
        }
        return ops
    }

    // MARK: reading numbers

    struct Reader {
        let chars: [Character]
        var i = 0
        init(_ chars: [Character]) { self.chars = chars }

        func peek() -> Character? { i < chars.count ? chars[i] : nil }
        mutating func advance() { i += 1 }

        mutating func skipSeparators() { while i < chars.count, chars[i] == " " || chars[i] == "," || chars[i] == "\n" || chars[i] == "\t" || chars[i] == "\r" { i += 1 } }

        /// A number such as "-6.2", ".5", "3e-2". Stops where the next one begins ("0-14" is 0 then -14; ".5.5" is .5 then .5).
        mutating func number() -> Double? {
            skipSeparators()
            let start = i
            var seenDot = false, seenDigit = false
            if i < chars.count, chars[i] == "-" || chars[i] == "+" { i += 1 }
            while i < chars.count {
                let c = chars[i]
                if c.isASCII && c.isNumber { seenDigit = true; i += 1 }
                else if c == "." && !seenDot { seenDot = true; i += 1 }
                else if (c == "e" || c == "E") && seenDigit {
                    var j = i + 1
                    if j < chars.count, chars[j] == "-" || chars[j] == "+" { j += 1 }
                    if j < chars.count, chars[j].isASCII && chars[j].isNumber { i = j; while i < chars.count, chars[i].isASCII && chars[i].isNumber { i += 1 } }
                    break
                } else { break }
            }
            guard seenDigit else { i = start; return nil }
            return Double(String(chars[start..<i]))
        }

        /// An arc flag is one character, 0 or 1, and may be written right against the next number.
        mutating func flag() -> Bool? {
            skipSeparators()
            guard i < chars.count, chars[i] == "0" || chars[i] == "1" else { return nil }
            let v = chars[i] == "1"
            i += 1
            return v
        }
    }
}

/// The line icons from the design, as the same 24x24 SVG paths, so they match it exactly.
public enum Ic {
    public static let pin = ["M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z", "M9.5 10a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0"]
    /// The "find my location" crosshair.
    public static let locate = ["M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0", "M12 2v4", "M12 18v4", "M2 12h4", "M18 12h4"]
    public static let edit = ["M4 20h4L19 9l-4-4L4 16z", "M13.5 6.5l4 4"]
    public static let home = ["M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"]
    public static let check = ["M5 12.5l4.5 4.5L19 7"]
    public static let star = ["M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.2l-5.5 3 1-6.2L3 9.6l6.2-.9z"]
    public static let navigate = ["M12 3l7 17-7-4-7 4z"]
    public static let phone = ["M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"]
    public static let clock = ["M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0", "M12 7v5l3 2"]
    public static let wallet = ["M6 6h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z", "M16 12.5h2M3 9V7a2 2 0 0 1 2-2h11"]
    public static let warning = ["M12 3l10 18H2z", "M12 10v5M12 18v.5"]
    public static let back = ["M15 5l-7 7 7 7"]
    public static let chevron = ["M9 5l7 7-7 7"]
    public static let close = ["M6 6l12 12M18 6L6 18"]
    public static let bank = ["M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18"]
    public static let car = ["M4 15l1.5-5A2 2 0 0 1 7.4 8.5h9.2a2 2 0 0 1 1.9 1.5L20 15v3h-3v-1.5H7V18H4z"]
    public static let box = ["M3 7.5L12 3l9 4.5v9L12 21l-9-4.5z", "M3 7.5l9 4.5 9-4.5M12 12v9"]
    public static let user = ["M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0", "M4 21a8 8 0 0 1 16 0"]
    public static let mail = ["M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z", "M3 7l9 6 9-6"]
    public static let settings = ["M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1", "M13 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0", "M7 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0", "M15 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0"]
    public static let info = ["M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0", "M12 11v5M12 8v.01"]
    public static let help = ["M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0", "M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17v.5"]
    public static let logout = ["M9 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4", "M16 8l4 4-4 4M20 12H9"]
    public static let trash = ["M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"]
    public static let plus = ["M12 5v14M5 12h14"]
    public static let gift = ["M4 11h16v9H4z", "M3 7h18v4H3zM12 7v13", "M12 7S10 3 8 4s0 3 4 3zM12 7s2-4 4-3-0 3-4 3z"]
    public static let bell = ["M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15z", "M10 21h4"]
    public static let calendar = ["M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z", "M3 10h18M8 3v4M16 3v4"]
    public static let arrowUp = ["M12 19V5M6 11l6-6 6 6"]
    public static let arrowDown = ["M12 5v14M6 13l6 6 6-6"]
    public static let headset = ["M4 14v-2a8 8 0 0 1 16 0v2", "M4 14h3v5H5a1 1 0 0 1-1-1zM20 14h-3v5h2a1 1 0 0 0 1-1z"]
    public static let wifi = ["M2.5 9.2a14 14 0 0 1 19 0M5.5 12.6a9.5 9.5 0 0 1 13 0M8.6 16a5 5 0 0 1 6.8 0M12 19.4h.01"]
    public static let flag = ["M5 21V4M5 4h11l-2 4 2 4H5"]
    public static let chat = ["M21 12a8 8 0 0 1-11.6 7.1L4 20l1.2-4.6A8 8 0 1 1 21 12z", "M8.5 11h7", "M8.5 14.5h4"]
    public static let send = ["M4 4l17 8-17 8 3-8z", "M7 12h8"]
    /// Tabler "route-alt-right": two start points merging into one road. Used for the Trips tab.
    public static let route = ["M16 3h5v5", "M8 3h-5v5", "M21 3l-7.536 7.536a5 5 0 0 0 -1.464 3.534v6.93", "M6 6.01v-.01", "M8 8.02v-.01", "M10 10v.01"]
    /// Tabler "route-2": a start, an end and the road between them. The Trips tab of both apps.
    public static let route2 = ["M3 19a2 2 0 1 0 4 0a2 2 0 0 0 -4 0", "M19 7a2 2 0 1 0 0 -4a2 2 0 0 0 0 4z", "M14 5a2 2 0 0 0 -2 2v10a2 2 0 0 1 -2 2"]
    public static let eye = ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z", "M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0"]
    public static let eyeOff = ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z", "M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0", "M4 4l16 16"]
    public static let shieldCheck = ["M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z", "M8.5 12l2.5 2.5L15.5 10"]
    /// The iOS-style arrows of Ionicons: thick and round, for drop-downs and fold-outs. Draw them with a stroke near 2.6.
    public static let arrowDownIos = ["M6 9l6 6 6-6"]
    public static let arrowUpIos = ["M6 15l6-6 6 6"]
}
