import Foundation
import NinejaCore

/// The vehicle agreement a driver accepts while applying. It is collected and recorded, never assumed: the box is only ever ticked by the driver, and the tick
/// belongs to the exact terms on the screen. Change a figure after ticking and the tick is gone, so nobody accepts terms they did not see.
/// The server checks everything again and keeps the exact terms, the wording and the time.
public enum AgreementKind: Sendable { case none, fullyPaid, paymentPlan, business }

public enum AgreementRules {
    public static let fullyPaidStatement = "No vehicle repayment deduction applies to you. The 9jaRide service charge and your other earnings deductions still apply."
    public static let businessConsequence = "You are responsible for paying the agreed amount every day by the agreed deadline. If you fail to meet the agreed payment obligation, the business may collect the vehicle, in line with your agreement with the business and the law. 9jaRide does not collect vehicles: this is an agreement between you and the business."

    public static func kind(_ arrangement: String) -> AgreementKind {
        switch arrangement {
        case "own": return .fullyPaid
        case "own_payment_plan": return .paymentPlan
        case "business_vehicle": return .business
        default: return .none
        }
    }

    /// Naira typed with or without commas, as kobo (0 when it is not a number).
    public static func kobo(_ text: String) -> Kobo { Kobo(((Double(text.replacingOccurrences(of: ",", with: "")) ?? 0) * 100).rounded()) }
    public static func dailyOk(_ text: String) -> Bool { (100...1_000_000_000).contains(kobo(text)) }
    public static func deadlineOk(_ text: String) -> Bool { text.range(of: "^([01][0-9]|2[0-3]):[0-5][0-9]$", options: .regularExpression) != nil }
    public static func shareOk(_ text: String) -> Bool { (1.0...90.0).contains(Double(text) ?? 0) }

    /// 1830 typed becomes 18:30 as the digits come in.
    public static func timeInput(_ typed: String) -> String {
        let d = String(typed.filter { $0.isASCII && $0.isNumber }.prefix(4))
        return d.count > 2 ? "\(d.prefix(2)):\(d.dropFirst(2))" : d
    }

    /// The terms on the screen, as one string. The tick is valid only while this is unchanged.
    public static func sig(_ f: ApplicationFields) -> String {
        switch kind(f.arrangementCode) {
        case .fullyPaid: return "own"
        case .paymentPlan: return "plan|\(f.owedText.trimmingCharacters(in: .whitespaces))|\(f.sharePercent.trimmingCharacters(in: .whitespaces))"
        case .business:
            let plate = String(f.bizPlate.filter { $0.isLetter || $0.isNumber }).uppercased()
            return ["biz", f.bizName.trimmingCharacters(in: .whitespaces), plate, f.bizModel.trimmingCharacters(in: .whitespaces), f.bizDaily.trimmingCharacters(in: .whitespaces),
                    f.bizDeadline, f.bizOther.trimmingCharacters(in: .whitespaces), f.revApplies, f.revPercent.trimmingCharacters(in: .whitespaces), f.revTerms.trimmingCharacters(in: .whitespaces)].joined(separator: "|")
        case .none: return ""
        }
    }

    public static func accepted(_ f: ApplicationFields) -> Bool { kind(f.arrangementCode) != .none && !f.agreedSig.isEmpty && f.agreedSig == sig(f) }

    /// What is wrong with the agreement on the vehicle step, in words, or nil.
    public static func problem(_ f: ApplicationFields) -> String? {
        let k = kind(f.arrangementCode)
        if k == .business {
            if f.bizName.trimmingCharacters(in: .whitespaces).count < 2 { return "Enter the name of the business or fleet owner." }
            if !dailyOk(f.bizDaily) { return "Enter the amount the business expects you to pay each day." }
            if !deadlineOk(f.bizDeadline) { return "Choose the time each day by which the payment is due." }
            if f.revApplies.isEmpty { return "Say whether the business takes a separate revenue share." }
            if f.revApplies == "yes" {
                let pct = f.revPercent.trimmingCharacters(in: .whitespaces)
                if !pct.isEmpty && !(0.01...90.0).contains(Double(pct) ?? 0) { return "The revenue share must be between 0.01% and 90%." }
                if pct.isEmpty && f.revTerms.trimmingCharacters(in: .whitespaces).count < 5 { return "Say what the business revenue share is: a percentage, or its terms." }
            }
        }
        if k == .paymentPlan && (kobo(f.owedText) < 100 || !shareOk(f.sharePercent)) { return "Enter what you still owe and the share of your earnings first." }
        if k != .none && !accepted(f) { return k == .fullyPaid ? "Confirm that your car is fully paid for." : "Read the terms and tick the box to accept them." }
        return nil
    }
}
