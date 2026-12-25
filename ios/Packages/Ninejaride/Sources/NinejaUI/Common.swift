#if canImport(SwiftUI)
import SwiftUI
import NinejaCore

/// Green header with the title, then the form underneath, and "Powered by 9jaRidePro" at the foot (left off where `powered` is false).
public struct AuthFrame<Content: View>: View {
    let title: String
    let subtitle: String
    let powered: Bool
    let content: Content
    public init(_ title: String, _ subtitle: String, powered: Bool = true, @ViewBuilder content: () -> Content) { self.title = title; self.subtitle = subtitle; self.powered = powered; self.content = content() }
    public var body: some View {
        ZStack(alignment: .bottom) {
            VStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 0) {
                    Txt(title, 34, 800, color: .white)
                    Txt(subtitle, 14.5, 500, color: C.onGreenMuted).padding(.top, 6)
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20).padding(.top, 40).padding(.bottom, 26)
                .background(C.green.ignoresSafeArea(edges: .top))
                ScrollView { VStack(alignment: .leading, spacing: 12) { content }.padding(.horizontal, 20).padding(.vertical, 24) }
                    .scrollDismissesKeyboard(.interactively)
            }
            if powered { PoweredBy().allowsHitTesting(false) }
        }
        .background(C.bg.ignoresSafeArea())
        .lightStatusBar()
    }
}

/// Where the privacy policies live: on the website, one policy for riders and one for drivers. The apps open them in the browser.
public enum Legal {
    public static let riderPrivacy = URL(string: "https://9jaridepro.com/privacy/rider/")!
    public static let driverPrivacy = URL(string: "https://9jaridepro.com/privacy/driver/")!
}

/// The agreement box above Continue on the sign-up screens only: "I agree to the Privacy Policy", with the policy tappable.
/// Continue stays off until the box is ticked (the screen adds `agreed` to the button's `enabled`). Signing in asks for nothing.
public struct LegalAgree: View {
    @Binding var agreed: Bool
    let privacy: URL
    public init(agreed: Binding<Bool>, privacy: URL) { self._agreed = agreed; self.privacy = privacy }
    public var body: some View {
        HStack(alignment: .center, spacing: 12) {
            Button { agreed.toggle() } label: {
                ZStack {
                    RoundedRectangle(cornerRadius: 6).fill(agreed ? C.greenAccent : Color.clear)
                    RoundedRectangle(cornerRadius: 6).stroke(C.greenAccent, lineWidth: 2)
                    if agreed { Icon24(Ic.check, .white, 14, stroke: 3) }
                }.frame(width: 20, height: 20)
            }
            .buttonStyle(.plain).accessibilityLabel("Agree to the Privacy Policy").accessibilityValue(agreed ? "ticked" : "not ticked")
            // one flowing line; if the room runs out, "Privacy Policy" moves down as a whole phrase
            FlowRow(spacing: 4) {
                Txt("I agree to the", 13, 500, color: C.muted)
                Link(destination: privacy) { Txt("Privacy Policy", 13, 700, color: C.greenAccent) }
            }
            Spacer(minLength: 0)
        }.padding(.vertical, 6)
    }
}


public struct EmptyState: View {
    let icon: [String]
    let title: String
    let sub: String
    public init(icon: [String], title: String, sub: String) { self.icon = icon; self.title = title; self.sub = sub }
    public var body: some View {
        VStack(spacing: 8) {
            RoundIconTile(icon, tint: C.greenAccent, bg: C.greenTint, size: 64, iconSize: 30)
            Txt(title, 16, 800); Txt(sub, 13, 500, color: C.muted, align: .center)
        }.frame(maxWidth: .infinity).padding(.vertical, 48)
    }
}

public let supportEmail = "support@9jaridepro.com"

/// A date or time written on Nigeria's clock.
public func lagos(_ d: Date, _ format: String) -> String {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_NG"); f.timeZone = TimeZone(identifier: "Africa/Lagos"); f.dateFormat = format
    return f.string(from: d)
}

public func whenText(_ iso: String?) -> String { parseIso(iso).map { lagos($0, "EEE d MMM, h:mm a") } ?? "" }
#endif
