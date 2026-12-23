#if canImport(SwiftUI)
import SwiftUI
import NinejaCore

/// "Are you sure?" sheet with a confirm button and a cancel.
public struct ConfirmSheet: View {
    let title: String
    let text: String
    let label: String
    let danger: Bool
    let onConfirm: () -> Void
    let onCancel: () -> Void
    let cancelLabel: String
    public init(title: String, text: String, label: String, danger: Bool = false, cancelLabel: String = "Not now", onConfirm: @escaping () -> Void, onCancel: @escaping () -> Void) {
        self.title = title; self.text = text; self.label = label; self.danger = danger; self.cancelLabel = cancelLabel; self.onConfirm = onConfirm; self.onCancel = onCancel
    }
    public var body: some View {
        VStack(spacing: 14) {
            Txt(title, 19, 800, align: .center)
            Txt(text, 14, 500, color: C.muted, align: .center)
            Btn(label, kind: danger ? .danger : .primary, action: onConfirm)
            Btn(cancelLabel, kind: .outline, action: onCancel)
        }
        .padding(22)
        .frame(maxWidth: .infinity)
        .background(C.surface)
        .accessibilityAddTraits(.isModal)
    }
}

/// A dimmed backdrop with a card at the bottom. Tapping the backdrop closes it.
public struct SheetOverlay<Content: View>: View {
    let onDismiss: (() -> Void)?
    let content: Content
    public init(onDismiss: (() -> Void)? = nil, @ViewBuilder content: () -> Content) { self.onDismiss = onDismiss; self.content = content() }
    public var body: some View {
        ZStack(alignment: .bottom) {
            C.scrim.ignoresSafeArea().onTapGesture { onDismiss?() }
            content.clipShape(RoundedRectangle(cornerRadius: 26)).padding(.horizontal, 12).padding(.bottom, 12)
        }
        .transition(.opacity)
    }
}

/// A short message that slides in at the top and goes away by itself.
public struct TopToast: View {
    let title: String
    let text: String
    public init(title: String, text: String) { self.title = title; self.text = text }
    public var body: some View {
        HStack(spacing: 12) {
            Icon24(Ic.check, .white, 20, stroke: 2.4).frame(width: 34, height: 34).background(C.green, in: Circle())
            VStack(alignment: .leading, spacing: 2) { Txt(title, 14.5, 700); if !text.isEmpty { Txt(text, 12.5, 500, color: C.muted) } }
            Spacer(minLength: 0)
        }
        .padding(14).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border, lineWidth: 1))
        .shadow(color: .black.opacity(0.12), radius: 12, y: 4).padding(.horizontal, 16)
        .accessibilityElement(children: .combine)
    }
}

/// "Please wait..." over the whole screen while the server is asked something slow.
public struct LoadingOverlay: View {
    let text: String
    public init(_ text: String = "Please wait...") { self.text = text }
    public var body: some View {
        ZStack {
            Color.black.opacity(0.45).ignoresSafeArea()
            VStack(spacing: 14) { ProgressView().progressViewStyle(.circular).tint(C.green).scaleEffect(1.2); Txt(text, 14, 600, align: .center) }
                .padding(24).frame(maxWidth: 280).background(C.surface, in: RoundedRectangle(cornerRadius: 20))
        }
        .accessibilityElement(children: .combine).accessibilityLabel(text)
    }
}

/// A plain message with one button.
public struct NoticeSheet: View {
    let title: String
    let text: String
    let button: String
    let action: () -> Void
    public init(title: String, text: String, button: String = "OK", action: @escaping () -> Void) { self.title = title; self.text = text; self.button = button; self.action = action }
    public var body: some View {
        VStack(spacing: 14) { Txt(title, 19, 800, align: .center); Txt(text, 14, 500, color: C.muted, align: .center); Btn(button, action: action) }
            .padding(22).frame(maxWidth: .infinity).background(C.surface).accessibilityAddTraits(.isModal)
    }
}

/// The bottom bar: one strip, edge to edge, with a thin line along its top, so a panel above it joins it. The chosen tab is a filled green square with a white icon
/// and its name in green; the others are grey outlines.
public struct NavBar: View {
    public struct Item { public let title: String; public let icon: [String]; public init(_ title: String, _ icon: [String]) { self.title = title; self.icon = icon } }
    let items: [Item]
    @Binding var selected: Int
    let badge: [Int: Int]
    public init(_ items: [Item], selected: Binding<Int>, badge: [Int: Int] = [:]) { self.items = items; _selected = selected; self.badge = badge }
    public var body: some View {
        HStack(spacing: 0) {
            ForEach(items.indices, id: \.self) { i in
                let on = selected == i
                Button { selected = i } label: {
                    VStack(spacing: 4) {
                        ZStack(alignment: .topTrailing) {
                            Icon24(items[i].icon, on ? .white : C.muted, 22, stroke: on ? 1.9 : 1.8)
                                .frame(width: 38, height: 32).background(on ? C.green : .clear, in: RoundedRectangle(cornerRadius: 11))
                            if let n = badge[i], n > 0 { Circle().fill(C.red).frame(width: 9, height: 9).offset(x: -3, y: 3) }
                        }
                        Txt(items[i].title, 11, on ? 800 : 600, color: on ? C.greenAccent : C.muted, align: .center, maxLines: 1)
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 2).contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityLabel(items[i].title).accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
        .background(C.surface.ignoresSafeArea(edges: .bottom)).overlay(alignment: .top) { DividerLine() }
    }
}
#endif
