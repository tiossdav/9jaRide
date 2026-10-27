#if canImport(SwiftUI)
import SwiftUI
import NinejaCore

// MARK: - text

/// Text with the design's size, weight and colour. The naira sign is always drawn with the system font: the app font draws it with a single stroke, the real sign has two.
public struct Txt: View {
    let text: String
    let size: CGFloat
    let weight: Int
    let color: Color
    let align: TextAlignment
    let spacing: CGFloat
    let lines: Int?

    public init(_ text: String, _ size: CGFloat = 14, _ weight: Int = 500, color: Color = C.ink, align: TextAlignment = .leading, spacing: CGFloat = 0, maxLines: Int? = nil) {
        self.text = text; self.size = size; self.weight = weight; self.color = color; self.align = align; self.spacing = spacing; self.lines = maxLines
    }

    private var content: Text {
        let w: Font.Weight = weight >= 800 ? .heavy : weight >= 700 ? .bold : weight >= 600 ? .semibold : .medium
        guard text.contains("₦") else { return Text(text).font(appFont(size, weight)) }
        let system = Font.system(size: size * NinejaUI.textScale, weight: w)
        var out = Text("")
        for (i, part) in text.components(separatedBy: "₦").enumerated() {
            if i > 0 { out = out + Text("₦").font(system) }
            out = out + Text(part).font(appFont(size, weight))
        }
        return out
    }

    public var body: some View {
        content
            .tracking(spacing)
            .foregroundStyle(color)
            .multilineTextAlignment(align)
            .lineLimit(lines)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: - icons

/// An SVG path scaled from the design's 24x24 box to whatever square it is given.
public struct SVGShape: Shape {
    let d: String
    public init(_ d: String) { self.d = d }

    public func path(in rect: CGRect) -> Path {
        let k = min(rect.width, rect.height) / 24
        var p = Path()
        for op in SVGPath.parse(d) {
            switch op {
            case .move(let x, let y): p.move(to: CGPoint(x: x * k, y: y * k))
            case .line(let x, let y): p.addLine(to: CGPoint(x: x * k, y: y * k))
            case .cubic(let a, let b, let c, let e, let x, let y):
                p.addCurve(to: CGPoint(x: x * k, y: y * k), control1: CGPoint(x: a * k, y: b * k), control2: CGPoint(x: c * k, y: e * k))
            case .quad(let a, let b, let x, let y): p.addQuadCurve(to: CGPoint(x: x * k, y: y * k), control: CGPoint(x: a * k, y: b * k))
            case .close: p.closeSubpath()
            }
        }
        return p
    }
}

/// A design icon, drawn from the same 24x24 paths as on Android.
public struct Icon24: View {
    let paths: [String]
    let tint: Color
    let size: CGFloat
    let stroke: CGFloat

    public init(_ paths: [String], _ tint: Color, _ size: CGFloat = 22, stroke: CGFloat = 1.8) { self.paths = paths; self.tint = tint; self.size = size; self.stroke = stroke }

    public var body: some View {
        ZStack {
            ForEach(Array(paths.enumerated()), id: \.offset) { _, d in
                SVGShape(d).stroke(tint, style: StrokeStyle(lineWidth: stroke * size / 24, lineCap: .round, lineJoin: .round))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// A filled star, for ratings.
public struct StarFilled: View {
    let tint: Color
    let size: CGFloat
    public init(_ tint: Color, _ size: CGFloat = 16) { self.tint = tint; self.size = size }
    public var body: some View {
        SVGShape(Ic.star[0]).fill(tint).overlay(SVGShape(Ic.star[0]).stroke(tint, style: StrokeStyle(lineWidth: 1.5 * size / 24, lineCap: .round, lineJoin: .round)))
            .frame(width: size, height: size).accessibilityHidden(true)
    }
}

// MARK: - buttons and small pieces

public enum BtnKind { case primary, outline, danger, dark, light }

/// The design's button: rounded, bold, full width unless told otherwise.
public struct Btn: View {
    let label: String
    let kind: BtnKind
    let enabled: Bool
    let height: CGFloat
    let size: CGFloat
    let fullWidth: Bool
    let action: () -> Void

    public init(_ label: String, kind: BtnKind = .primary, enabled: Bool = true, height: CGFloat = 52, size: CGFloat = 16, fullWidth: Bool = true, action: @escaping () -> Void) {
        self.label = label; self.kind = kind; self.enabled = enabled; self.height = height; self.size = size; self.fullWidth = fullWidth; self.action = action
    }

    private var look: (bg: Color, fg: Color, border: Color?) {
        switch kind {
        case .primary: return (C.green, .white, nil)
        case .danger: return (C.red, .white, nil)
        case .dark: return (Color(hex: 0x16231A), .white, nil)
        case .light: return (.white, Color(hex: 0x0D520D), nil)
        case .outline: return (.clear, C.ink, C.border)
        }
    }

    public var body: some View {
        Button(action: action) {
            // the height is a minimum: a long label, a narrow screen or a larger text size wraps to a second line and the button grows with it,
            // instead of the label spilling out of a button that was told to be exactly this tall
            Txt(label, size, 700, color: enabled ? look.fg : look.fg.opacity(0.5), align: .center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: fullWidth ? .infinity : nil)
                .padding(.horizontal, fullWidth ? 14 : 22)
                .padding(.vertical, 10)
                .frame(minHeight: height)
                .background(look.bg, in: RoundedRectangle(cornerRadius: 16))
                .overlay { if let b = look.border { RoundedRectangle(cornerRadius: 16).stroke(b, lineWidth: 1.5) } }
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(enabled ? label : "\(label), unavailable")
    }
}

/// The round back / close button.
public struct CircleIconButton: View {
    let paths: [String]
    let label: String
    let size: CGFloat
    let action: () -> Void
    public init(_ paths: [String], _ label: String, size: CGFloat = 44, action: @escaping () -> Void) { self.paths = paths; self.label = label; self.size = size; self.action = action }
    public var body: some View {
        Button(action: action) {
            Icon24(paths, C.ink, 20).frame(width: size, height: size).background(C.surface, in: Circle()).overlay(Circle().stroke(C.border, lineWidth: 1))
        }
        .buttonStyle(.plain).accessibilityLabel(label)
    }
}

public struct Chip: View {
    let text: String
    let fg: Color
    let bg: Color
    public init(_ text: String, fg: Color = C.greenAccent, bg: Color = C.greenTint) { self.text = text; self.fg = fg; self.bg = bg }
    public var body: some View { Txt(text, 12.5, 600, color: fg, maxLines: 1).padding(.horizontal, 11).padding(.vertical, 5).background(bg, in: Capsule()) }
}

/// A round picture or the first letter of a name.
public struct Avatar: View {
    let letter: String
    let size: CGFloat
    let fontSize: CGFloat
    let photo: Data?
    public init(_ letter: String, size: CGFloat = 40, fontSize: CGFloat = 16, photo: Data? = nil) { self.letter = letter; self.size = size; self.fontSize = fontSize; self.photo = photo }
    public var body: some View {
        ZStack {
            Circle().fill(C.greenTint)
            if let photo, let img = UIImage(data: photo) {
                Image(uiImage: img).resizable().scaledToFill().frame(width: size, height: size).clipShape(Circle()).accessibilityLabel("Profile photo")
            } else { Txt(letter, fontSize, 700, color: C.greenAccent) }
        }
        .frame(width: size, height: size)
    }
}

/// A rounded white (or dark) box with a thin border.
public struct CardBox<Content: View>: View {
    let padding: CGFloat
    let radius: CGFloat
    let content: Content
    public init(padding: CGFloat = 16, radius: CGFloat = 20, @ViewBuilder content: () -> Content) { self.padding = padding; self.radius = radius; self.content = content() }
    public var body: some View {
        VStack(alignment: .leading, spacing: 0) { content }
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(C.surface, in: RoundedRectangle(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).stroke(C.border, lineWidth: 1))
    }
}

public struct ToggleSwitch: View {
    let on: Bool
    let label: String
    let action: () -> Void
    public init(on: Bool, label: String, action: @escaping () -> Void) { self.on = on; self.label = label; self.action = action }
    public var body: some View {
        Button(action: action) {
            ZStack(alignment: on ? .trailing : .leading) {
                Capsule().fill(on ? C.green : C.toggleOff).frame(width: 52, height: 28)
                Circle().fill(.white).frame(width: 24, height: 24).shadow(radius: 1).padding(2)
            }
        }
        .buttonStyle(.plain).accessibilityLabel(label).accessibilityValue(on ? "On" : "Off")
    }
}

public struct RoundIconTile: View {
    let paths: [String]
    let tint: Color
    let bg: Color
    let size: CGFloat
    let round: Bool
    let iconSize: CGFloat
    public init(_ paths: [String], tint: Color, bg: Color, size: CGFloat = 46, round: Bool = true, iconSize: CGFloat = 24) { self.paths = paths; self.tint = tint; self.bg = bg; self.size = size; self.round = round; self.iconSize = iconSize }
    public var body: some View {
        Icon24(paths, tint, iconSize).frame(width: size, height: size)
            .background(bg, in: round ? AnyShape(Circle()) : AnyShape(RoundedRectangle(cornerRadius: 14)))
    }
}

public struct DividerLine: View { public init() {}; public var body: some View { Rectangle().fill(C.border).frame(height: 1) } }

/// A dark circle with a car, drawn over the map where the driver is.
public struct CarDot: View {
    let size: CGFloat
    public init(size: CGFloat = 34) { self.size = size }
    public var body: some View {
        Icon24(Ic.car, .white, size * 0.55, stroke: 2).frame(width: size, height: size).background(C.mapPin, in: Circle()).overlay(Circle().stroke(.white, lineWidth: 2))
    }
}
#endif
