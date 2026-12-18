import Foundation
import NinejaCore

/// The vehicle agreement a driver accepts while applying. It is collected and recorded, never assumed: the box is only ever ticked by the driver, and the tick
/// belongs to the exact terms on the screen. Change a figure after ticking and the tick is gone, so nobody accepts terms they did not see.
/// The server checks everything again and keeps the exact terms, the wording and the time.
/// A business vehicle has no agreement here: the driver enters nothing, an administrator assigns the vehicle and the business's default plan applies.
public enum AgreementKind: Sendable { case none, fullyPaid, paymentPlan }

public enum AgreementRules {
    public static let fullyPaidStatement = "No vehicle repayment deduction applies to you. The 9jaRide service charge and your other earnings deductions still apply."

    public static func kind(_ arrangement: String) -> AgreementKind {
        switch arrangement {
        case "own": return .fullyPaid
        case "own_payment_plan": return .paymentPlan
        default: return .none
        }
    }

    /// Naira typed with or without commas, as kobo (0 when it is not a number).
    public static func kobo(_ text: String) -> Kobo { Kobo(((Double(text.replacingOccurrences(of: ",", with: "")) ?? 0) * 100).rounded()) }
    /// A car still being paid for: the driver chooses 0% to 50% of their net earnings.
    public static func shareOk(_ text: String) -> Bool { !text.isEmpty && (0.0...50.0).contains(Double(text) ?? -1) }

    /// The terms on the screen, as one string. The tick is valid only while this is unchanged.
    public static func sig(_ f: ApplicationFields) -> String {
        switch kind(f.arrangementCode) {
        case .fullyPaid: return "own"
        case .paymentPlan: return "plan|\(f.owedText.trimmingCharacters(in: .whitespaces))|\(f.sharePercent.trimmingCharacters(in: .whitespaces))"
        case .none: return ""
        }
    }

    public static func accepted(_ f: ApplicationFields) -> Bool { kind(f.arrangementCode) != .none && !f.agreedSig.isEmpty && f.agreedSig == sig(f) }

    /// What is wrong with the agreement on the vehicle step, in words, or nil.
    public static func problem(_ f: ApplicationFields) -> String? {
        let k = kind(f.arrangementCode)
        if k == .paymentPlan && (kobo(f.owedText) < 100 || !shareOk(f.sharePercent)) { return "Enter what you still owe and the share of your earnings first." }
        if k != .none && !accepted(f) { return k == .fullyPaid ? "Confirm that your car is fully paid for." : "Read the terms and tick the box to accept them." }
        return nil
    }
}
