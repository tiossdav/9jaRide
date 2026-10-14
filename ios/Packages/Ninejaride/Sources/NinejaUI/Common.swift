#if canImport(SwiftUI)
import SwiftUI
import NinejaCore

/// The "9ja" tile on the green headers.
public struct LogoTile: View {
    public init() {}
    public var body: some View {
        (Text("9").font(appFont(24, 800)) + Text("ja").font(appFont(24, 800)).italic()).foregroundStyle(C.green)
            .frame(width: 52, height: 52).background(.white, in: RoundedRectangle(cornerRadius: 14))
            .accessibilityHidden(true)
    }
}

/// Green header with the logo, then the form underneath.
public struct AuthFrame<Content: View>: View {
    let title: String
    let subtitle: String
    let content: Content
    public init(_ title: String, _ subtitle: String, @ViewBuilder content: () -> Content) { self.title = title; self.subtitle = subtitle; self.content = content() }
    public var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                LogoTile()
                Spacer().frame(height: 56)
                Txt(title, 34, 800, color: .white)
                Txt(subtitle, 14.5, 500, color: C.onGreenMuted).padding(.top, 6)
            }
            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20).padding(.top, 16).padding(.bottom, 24)
            .background(C.green.ignoresSafeArea(edges: .top))
            ScrollView { VStack(alignment: .leading, spacing: 12) { content }.padding(.horizontal, 20).padding(.vertical, 24) }
                .scrollDismissesKeyboard(.interactively)
        }
        .background(C.bg.ignoresSafeArea())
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
