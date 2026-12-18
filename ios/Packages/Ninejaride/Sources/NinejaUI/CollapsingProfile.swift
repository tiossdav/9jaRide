#if canImport(SwiftUI)
import SwiftUI
import NinejaCore

private struct ProfileScrollKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

private struct ProfileContentKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}
private struct ProfileViewportKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

/// The Account / Profile page with a header that collapses as the page scrolls: at the top the bar says the page's name and the full header (picture, name,
/// details) is below it; scrolled, the header fades away and the bar carries only the person's name. The headset opens help and support, and shows a dot when
/// there are messages to read. Tapping the name scrolls back to the top.
public struct CollapsingProfile<Header: View, Body: View>: View {
    let title: String
    let name: String
    let helpDot: Bool
    let onHelp: () -> Void
    /// Called when the page is pulled down. Nothing happens on a pull when it is nil.
    let onRefresh: (() -> Void)?
    let header: Header
    let content: Body
    @State private var offset: CGFloat = 0
    @State private var contentHeight: CGFloat = 0
    @State private var viewportHeight: CGFloat = 0
    private let fullRange: CGFloat = 150

    public init(title: String, name: String, helpDot: Bool = false, onHelp: @escaping () -> Void, onRefresh: (() -> Void)? = nil, @ViewBuilder header: () -> Header, @ViewBuilder body: () -> Body) {
        self.title = title; self.name = name; self.helpDot = helpDot; self.onHelp = onHelp; self.onRefresh = onRefresh; self.header = header(); self.content = body()
    }

    public var body: some View {
        // The header collapses over the scrolling the page really has: 150 points at most, less on a page that barely scrolls, and not at all on one that fits the
        // screen. A fixed distance left the header stuck half faded on tall screens.
        let range = min(fullRange, max(contentHeight - viewportHeight, 0))
        let t: CGFloat = range < 48 ? 0 : min(max(offset / range, 0), 1)
        ScrollViewReader { proxy in
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    ZStack(alignment: .leading) {
                        Txt(title, 20, 800).opacity(1 - t)
                        Button { withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("profileTop", anchor: .top) } } label: { Txt(name, 17, 800, maxLines: 1) }
                            .buttonStyle(.plain).opacity(t).allowsHitTesting(t > 0.5).accessibilityHidden(t < 0.5).accessibilityLabel("\(name), back to the top")
                    }.frame(maxWidth: .infinity, alignment: .leading)
                    Button(action: onHelp) {
                        Icon24(Ic.headset, C.ink, 26).frame(width: 44, height: 44)
                            .overlay(alignment: .topTrailing) { if helpDot { Circle().fill(C.red).frame(width: 9, height: 9).padding(.top, 8).padding(.trailing, 8) } }
                    }.buttonStyle(.plain).accessibilityLabel("Help and support")
                }.padding(.leading, 20).padding(.trailing, 12).frame(height: 56)
                Rectangle().fill(C.border.opacity(t)).frame(height: 1)
                ScrollView {
                    VStack(spacing: 4) {
                        GeometryReader { g in Color.clear.preference(key: ProfileScrollKey.self, value: -g.frame(in: .named("profileScroll")).minY) }.frame(height: 0).id("profileTop")
                        VStack(spacing: 4) { header }.padding(.top, 12).padding(.bottom, 12).opacity(1 - t).offset(y: offset * 0.35)
                        content
                    }.padding(.horizontal, 20).padding(.bottom, 36)
                    .background(GeometryReader { g in Color.clear.preference(key: ProfileContentKey.self, value: g.size.height) })
                }
                .refreshable { onRefresh?() }
                .background(GeometryReader { g in Color.clear.preference(key: ProfileViewportKey.self, value: g.size.height) })
                .onPreferenceChange(ProfileContentKey.self) { contentHeight = $0 }
                .onPreferenceChange(ProfileViewportKey.self) { viewportHeight = $0 }
                .coordinateSpace(name: "profileScroll")
                .onPreferenceChange(ProfileScrollKey.self) { offset = max($0, 0) }
            }
        }
    }
}
#endif
