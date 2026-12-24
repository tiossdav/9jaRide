#if canImport(SwiftUI)
import SwiftUI
import NinejaCore

/// Whether money is hidden on screen (the eye on a balance). Remembered on the phone, and shared by every balance, so one tap hides them all.
/// Hidden amounts are always four dots, whatever the amount, so nothing about how much it is can be read from the width.
@MainActor @Observable
public final class AmountPrivacy {
    public static let shared = AmountPrivacy()
    private static let key = "amount_privacy_hidden"
    public private(set) var hidden: Bool
    private init() { hidden = UserDefaults.standard.bool(forKey: Self.key) }

    public func toggle() { hidden.toggle(); UserDefaults.standard.set(hidden, forKey: Self.key) }

    /// The text as it should be shown now: itself, or four dots (with the naira sign kept when it has one, and its plus or minus).
    public func shown(_ text: String) -> String {
        if !hidden { return text }
        let sign = text.first.flatMap { ["+", "−", "-"].contains($0) ? String($0) : nil } ?? ""
        let naira = text.contains("₦") ? "₦ " : ""
        return "\(sign)\(naira)••••"
    }
}

/// An amount on one line, always whole. It is as big as `maxSize` when it fits and gets smaller, down to `minSize`, only as far as it needs to, so a balance of
/// 10,000 and one of 10,000,000.00 both sit in the same box without being shortened.
public struct AmountText: View {
    let text: String, maxSize: CGFloat, minSize: CGFloat, weight: Int, color: Color
    public init(_ text: String, maxSize: CGFloat, minSize: CGFloat = 12, weight: Int = 800, color: Color = C.ink) {
        self.text = text; self.maxSize = maxSize; self.minSize = minSize; self.weight = weight; self.color = color
    }
    public var body: some View {
        Txt(text, maxSize, weight, color: color, maxLines: 1).minimumScaleFactor(minSize / maxSize).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The eye beside a balance: hides or shows every amount.
public struct EyeButton: View {
    let tint: Color
    public init(_ tint: Color) { self.tint = tint }
    public var body: some View {
        let hidden = AmountPrivacy.shared.hidden
        Button { AmountPrivacy.shared.toggle() } label: {
            Icon24(hidden ? Ic.eyeOff : Ic.eye, tint, 19).frame(width: 30, height: 30).contentShape(Circle())
        }.buttonStyle(.plain).accessibilityLabel(hidden ? "Show amounts" : "Hide amounts")
    }
}

/// The notification bell: a round button, with a red dot while something is unread.
public struct BellButton: View {
    let unread: Bool, size: CGFloat, action: () -> Void
    public init(unread: Bool, size: CGFloat = 40, action: @escaping () -> Void) { self.unread = unread; self.size = size; self.action = action }
    public var body: some View {
        Button(action: action) {
            Icon24(Ic.bell, C.ink, 20).frame(width: size, height: size).background(C.surface, in: Circle()).overlay(Circle().stroke(C.border, lineWidth: 1))
                .overlay(alignment: .topTrailing) {
                    if unread { Circle().fill(C.red).frame(width: 10, height: 10).overlay(Circle().stroke(C.surface, lineWidth: 2)).padding(.top, 8).padding(.trailing, 9) }
                }
        }.buttonStyle(.plain).accessibilityLabel(unread ? "Notifications, unread" : "Notifications")
    }
}

/// What sits at the foot of a balance box: the last movement, and the way to all of them.
public struct BalanceStrip {
    public let title: String, amount: String, onTransactions: () -> Void
    public init(title: String, amount: String, onTransactions: @escaping () -> Void) { self.title = title; self.amount = amount; self.onTransactions = onTransactions }
}

/// The balance box, for the driver's earnings and the rider's wallet: the label with the eye on the left and the main action on the right, the amount whole
/// below them, a line under it (earned today, spent this month) with small facts at its right, and the last movement with a way to all of them at the foot.
public struct BalanceCard: View {
    let label: String, amount: String, actionLabel: String, onAction: () -> Void
    let metaLabel: String?, metaValue: String?, facts: [String], strip: BalanceStrip?
    public init(label: String, amount: String, actionLabel: String, onAction: @escaping () -> Void, metaLabel: String? = nil, metaValue: String? = nil, facts: [String] = [], strip: BalanceStrip? = nil) {
        self.label = label; self.amount = amount; self.actionLabel = actionLabel; self.onAction = onAction
        self.metaLabel = metaLabel; self.metaValue = metaValue; self.facts = facts; self.strip = strip
    }
    public var body: some View {
        let privacy = AmountPrivacy.shared
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 5) {
                    Icon24(Ic.shieldCheck, C.onGreenMuted, 16)
                    Txt(label, 12, 600, color: C.onGreenMuted)
                    EyeButton(C.onGreenMuted)
                    Spacer(minLength: 0)
                    Button(action: onAction) {
                        HStack(spacing: 6) {
                            Icon24(Ic.plus, .white, 14, stroke: 2.7)
                            Txt(actionLabel, 12.5, 700, color: .white, maxLines: 1)
                        }
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        .background(Color.white.opacity(0.14), in: Capsule()).overlay(Capsule().stroke(Color.white.opacity(0.7), lineWidth: 1.5))
                    }.buttonStyle(.plain).accessibilityLabel(actionLabel)
                }
                AmountText(privacy.shown(amount), maxSize: 26, minSize: 13, color: .white)
                if metaLabel != nil || !facts.isEmpty {
                    HStack(spacing: 6) {
                        if let metaLabel { Txt(metaLabel, 12, 600, color: C.onGreenMuted, maxLines: 1) }
                        if let metaValue { Txt(privacy.shown(metaValue), 12.5, 800, color: .white, maxLines: 1) }
                        Spacer(minLength: 0)
                        ForEach(facts, id: \.self) { f in Txt(f, 11, 700, color: .white, maxLines: 1).padding(.horizontal, 9).padding(.vertical, 3).background(Color.white.opacity(0.14), in: Capsule()) }
                    }
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 12).frame(maxWidth: .infinity, alignment: .leading)
            .background(LinearGradient(colors: [Color(hex: 0x0A4A0A), Color(hex: 0x148024)], startPoint: .topLeading, endPoint: .bottomTrailing))
            if let strip {
                HStack(spacing: 8) {
                    Icon24(Ic.check, C.greenAccent, 11, stroke: 3).frame(width: 20, height: 20).overlay(Circle().stroke(C.greenAccent, lineWidth: 2))
                    Txt(strip.title, 12, 600, maxLines: 1).frame(maxWidth: .infinity, alignment: .leading)
                    Txt(privacy.shown(strip.amount), 12, 800, color: C.greenAccent, maxLines: 1)
                    Button(action: strip.onTransactions) {
                        HStack(spacing: 2) { Txt("Transactions", 12, 700, maxLines: 1); Icon24(Ic.chevron, C.ink, 12, stroke: 2.4) }
                    }.buttonStyle(.plain).accessibilityLabel("Transactions")
                }
                .padding(.horizontal, 14).padding(.vertical, 10).background(C.greenTint)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 20))
    }
}

/// "POWERED BY" over the Rehoboth Technology and Inventions logo, centred at the bottom of the sign-in and sign-up forms. The words are spread across exactly the
/// width of the logo. The logo comes in two colourings (white name for a dark screen, dark name for a light one) and follows the screen's appearance.
/// It steps aside while the keyboard is open.
public struct PoweredBy: View {
    @State private var keyboardUp = false
    @Environment(\.colorScheme) private var scheme
    public init() {}
    public var body: some View {
        Group {
            if !keyboardUp {
                let dark = scheme == .dark
                VStack(alignment: .leading, spacing: 7) {
                    // the letters are spread so the P starts where the logo's mark starts and the Y ends where the H ends (the picture has about 1pt of clear edge each side)
                    HStack(spacing: 0) {
                        ForEach(Array("POWERED BY".enumerated()), id: \.offset) { i, ch in
                            if i > 0 { Spacer(minLength: 0) }
                            if ch == " " { Color.clear.frame(width: 6, height: 1) }
                            else { Txt(String(ch), 12, 700, color: dark ? Color(hex: 0xCFE3CB) : Color(hex: 0x0D520D), maxLines: 1) }
                        }
                    }.frame(width: 118).padding(.leading, 1)
                    Image(dark ? "rehoboth_on_dark" : "rehoboth_on_light").resizable().scaledToFit().frame(width: 122, height: 36)
                        .accessibilityLabel("Rehoboth Technology and Inventions Ltd")
                }
                .frame(width: 122, alignment: .leading)
                .frame(maxWidth: .infinity).padding(.bottom, 24)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in keyboardUp = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in keyboardUp = false }
    }
}
#endif
