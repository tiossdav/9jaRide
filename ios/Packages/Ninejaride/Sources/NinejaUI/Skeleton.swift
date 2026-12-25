#if canImport(SwiftUI)
import SwiftUI

// Skeletons: grey shapes where the content will be, gently pulsing, shown while a page loads. They take the place of spinners and
// "Loading..." text, so the page keeps its shape and the content drops into place when it arrives.

/// One grey placeholder shape. It pulses unless the phone has Reduce Motion on.
public struct SkeletonBox: View {
    let width: CGFloat?
    let height: CGFloat
    let radius: CGFloat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var dim = false
    public init(width: CGFloat? = nil, height: CGFloat, radius: CGFloat = 8) { self.width = width; self.height = height; self.radius = radius }
    public var body: some View {
        RoundedRectangle(cornerRadius: radius)
            .fill(C.border)
            .frame(width: width, height: height)
            .frame(maxWidth: width == nil ? .infinity : nil, alignment: .leading)
            .opacity(dim ? 0.45 : 1)
            .onAppear { if !reduceMotion { withAnimation(.easeInOut(duration: 0.85).repeatForever(autoreverses: true)) { dim = true } } }
            .accessibilityHidden(true)
    }
}

/// Rows of a list that is loading: a round icon, a title and a shorter line under it, and an amount on the right.
public struct SkeletonList: View {
    let rows: Int
    let icon: Bool
    let trailing: Bool
    public init(rows: Int = 5, icon: Bool = true, trailing: Bool = true) { self.rows = rows; self.icon = icon; self.trailing = trailing }
    public var body: some View {
        VStack(spacing: 18) {
            ForEach(0..<rows, id: \.self) { i in
                HStack(spacing: 12) {
                    if icon { SkeletonBox(width: 40, height: 40, radius: 20) }
                    VStack(alignment: .leading, spacing: 8) {
                        GeometryReader { g in SkeletonBox(width: g.size.width * (i % 2 == 0 ? 0.75 : 0.6), height: 13, radius: 6) }.frame(height: 13)
                        GeometryReader { g in SkeletonBox(width: g.size.width * 0.4, height: 11, radius: 6) }.frame(height: 11)
                    }
                    if trailing { SkeletonBox(width: 56, height: 13, radius: 6) }
                }
            }
        }
        .accessibilityElement().accessibilityLabel("Loading")
    }
}

/// A card that is loading: a heading and a few lines of details.
public struct SkeletonCard: View {
    let lines: Int
    public init(lines: Int = 3) { self.lines = lines }
    public var body: some View {
        CardBox {
            SkeletonBox(width: 90, height: 11, radius: 6).padding(.bottom, 14)
            ForEach(0..<lines, id: \.self) { i in
                HStack(spacing: 40) {
                    SkeletonBox(height: 12, radius: 6)
                    SkeletonBox(width: i == lines - 1 ? 72 : 52, height: 12, radius: 6)
                }
                .padding(.vertical, 6)
            }
        }
        .accessibilityElement().accessibilityLabel("Loading")
    }
}

/// A page that is loading: a large figure on top (a fare, a total), then cards of details.
public struct SkeletonPage: View {
    let cards: Int
    public init(cards: Int = 2) { self.cards = cards }
    public var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SkeletonBox(width: 90, height: 11, radius: 6)
            SkeletonBox(width: 140, height: 30, radius: 8)
            ForEach(0..<cards, id: \.self) { SkeletonCard(lines: $0 == 0 ? 3 : 2) }
        }
        .accessibilityElement().accessibilityLabel("Loading")
    }
}

/// Chat bubbles that are loading, some on each side.
public struct SkeletonChat: View {
    public init() {}
    public var body: some View {
        GeometryReader { g in
            VStack(spacing: 12) {
                ForEach(Array([(0.6, false), (0.45, true), (0.7, false), (0.35, true)].enumerated()), id: \.offset) { _, b in
                    HStack {
                        if b.1 { Spacer() }
                        SkeletonBox(width: g.size.width * b.0, height: 38, radius: 16)
                        if !b.1 { Spacer() }
                    }
                }
            }
        }
        .frame(height: 4 * 38 + 3 * 12)
        .accessibilityElement().accessibilityLabel("Loading")
    }
}
#endif
