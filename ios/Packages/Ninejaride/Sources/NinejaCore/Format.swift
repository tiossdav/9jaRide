import Foundation

/// Money is whole kobo everywhere, the same as the server.
public typealias Kobo = Int64

/// "1,234,567" for 1234567, with commas every three digits (no locale: the apps always write money the Nigerian way).
func grouped(_ n: Int64) -> String {
    let digits = String(n)
    var out = ""
    for (i, ch) in digits.reversed().enumerated() {
        if i > 0 && i % 3 == 0 { out.append(",") }
        out.append(ch)
    }
    return String(out.reversed())
}

private func twoDigits(_ n: Int64) -> String { n < 10 ? "0\(n)" : "\(n)" }

/// "₦2,260" for whole naira, "₦1,988.80" otherwise. Negative amounts keep the sign in front: "-₦120".
public func naira(_ kobo: Kobo, forceDecimals: Bool = false) -> String {
    let abs = kobo < 0 ? -kobo : kobo
    let text = (abs % 100 == 0 && !forceDecimals) ? grouped(abs / 100) : "\(grouped(abs / 100)).\(twoDigits(abs % 100))"
    return (kobo < 0 ? "-" : "") + "₦" + text
}

/// The least a person can put in their wallet, and the most (the server enforces both again).
public let minTopUpKobo: Kobo = 100_000      // ₦1,000
public let maxTopUpKobo: Kobo = 50_000_000   // ₦500,000

/// Whole naira typed into an amount box ("1,500" or "1500") as kobo. Nil when it is empty or not a number.
public func nairaTextToKobo(_ text: String) -> Kobo? {
    let digits = text.filter { $0.isASCII && $0.isNumber }
    if digits.isEmpty || digits.count > 9 { return nil }
    return Int64(digits).map { $0 * 100 }
}

/// What is wrong with a top-up amount, in words for the screen, or nil when it is fine.
public func topUpProblem(_ kobo: Kobo?) -> String? {
    guard let kobo else { return nil } // nothing typed yet: no complaint, the Pay button just stays off
    if kobo < minTopUpKobo { return "The least you can top up is \(naira(minTopUpKobo))." }
    if kobo > maxTopUpKobo { return "The most you can top up at once is \(naira(maxTopUpKobo))." }
    return nil
}

public func topUpAllowed(_ kobo: Kobo?) -> Bool {
    guard let kobo else { return false }
    return kobo >= minTopUpKobo && kobo <= maxTopUpKobo
}

public func nairaSigned(_ kobo: Kobo) -> String { (kobo >= 0 ? "+" : "−") + "₦" + twoDecimals(kobo) }
public func nairaMinus(_ kobo: Kobo) -> String { "−₦" + twoDecimals(kobo) }

private func twoDecimals(_ kobo: Kobo) -> String {
    let abs = kobo < 0 ? -kobo : kobo
    return "\(grouped(abs / 100)).\(twoDigits(abs % 100))"
}

/// 170 seconds as "02:50".
public func clock(_ totalSeconds: Int) -> String { String(format: "%02d:%02d", totalSeconds / 60, totalSeconds % 60) }

public func minutesSeconds(_ totalSeconds: Int) -> String { "\(totalSeconds / 60)m \(totalSeconds % 60)s" }

/// Metres as people read them: "850 m" under a kilometre, "6.4 km" above.
public func distanceText(_ metres: Int) -> String {
    metres < 1000 ? "\((metres / 10) * 10) m" : String(format: "%.1f km", Double(metres) / 1000.0)
}

/// A reading's age as people say it: "just now", "40 s ago", "3 min ago".
public func ageText(_ seconds: Int) -> String {
    if seconds < 10 { return "just now" }
    if seconds < 60 { return "\(seconds) s ago" }
    return "\(seconds / 60) min ago"
}

/// "omoluabi olabanjo" shown as "Omoluabi Olabanjo": each word starts with a capital, the rest is left as typed.
public func properName(_ name: String) -> String {
    name.split(whereSeparator: { $0.isWhitespace }).map { w in w.prefix(1).uppercased() + w.dropFirst() }.joined(separator: " ")
}

/// A rough check that something typed looks like an email address (the server checks again).
public func looksLikeEmail(_ text: String) -> Bool {
    text.trimmingCharacters(in: .whitespacesAndNewlines).range(of: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$", options: .regularExpression) != nil
}

/// What is stored and sent: capital letters and digits only, at most eight. "kja 482-ab" becomes "KJA482AB".
public func normalizePlate(_ typed: String) -> String {
    String(typed.filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.uppercased().prefix(8))
}

/// What people read: the standard Nigerian layout, three letters, a dash, then the rest. "KJA482AB" shows as "KJA-482AB".
public func formatPlate(_ stored: String) -> String {
    let p = normalizePlate(stored)
    return p.count <= 3 ? p : String(p.prefix(3)) + "-" + String(p.dropFirst(3))
}

/// Three letters, three digits, two letters (ABC-123XY). The server checks the same rule.
public func isValidPlate(_ stored: String) -> Bool {
    normalizePlate(stored).range(of: "^[A-Z]{3}[0-9]{3}[A-Z]{2}$", options: .regularExpression) != nil
}

/// The sentence to show beside the plate field, or nil when the plate is fine.
public func plateProblem(_ typed: String) -> String? {
    isValidPlate(typed) ? nil : "The plate number must look like ABC-123XY: three letters, three digits, then two letters."
}

// MARK: money typed into a box

/// "2500000" shown as "2,500,000". Presentation only: what is stored stays plain digits (see `moneyDigits`), so an amount sent to the server never has a comma.
public func groupThousands(_ digits: String) -> String {
    var out = "", count = 0
    for ch in digits.reversed() {
        if count > 0 && count % 3 == 0 { out.append(",") }
        out.append(ch); count += 1
    }
    return String(out.reversed())
}

/// What was typed or pasted, as plain digits: separators, letters and decimals are dropped, leading zeros are removed ("007" is 7), and an empty box stays empty.
public func moneyDigits(_ typed: String, maxLength: Int = 12) -> String {
    // whole naira: anything after a decimal point is not part of the amount
    let whole = typed.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? ""
    let digits = String(whole.filter { $0.isASCII && $0.isNumber }.prefix(maxLength))
    if digits.isEmpty { return "" }
    let trimmed = String(digits.drop(while: { $0 == "0" }))
    return trimmed.isEmpty ? "0" : trimmed
}

/// A capital letter at the start of every word, as it is typed ("ada obi" is "Ada Obi", "ade-bayo" is "Ade-Bayo"). Only the first letter of a word changes, so
/// "McDonald" stays as typed, and nothing is added or removed (the cursor stays where it is). The same rule as the website, the admin portal and Android.
public func capitaliseWords(_ text: String) -> String {
    var out = ""
    var atStart = true
    for ch in text {
        out.append(atStart && ch.isLowercase && String(ch).uppercased().count == 1 ? Character(String(ch).uppercased()) : ch)
        atStart = ch.isWhitespace || ch == "-" || ch == "/" || ch == "("
    }
    return out
}

/// A capital letter at the start of the text and of each sentence or line (for notes and comments). Length unchanged.
public func capitaliseSentences(_ text: String) -> String {
    var out = ""
    var atStart = true
    for ch in text {
        if atStart && !ch.isWhitespace {
            out.append(ch.isLowercase && String(ch).uppercased().count == 1 ? Character(String(ch).uppercased()) : ch)
            atStart = false
        } else {
            out.append(ch)
            if ch == "\n" { atStart = true }
        }
        if ch == "." || ch == "!" || ch == "?" { atStart = true }
    }
    return out
}
