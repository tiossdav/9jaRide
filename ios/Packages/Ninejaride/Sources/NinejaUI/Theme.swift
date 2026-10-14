#if canImport(SwiftUI)
import SwiftUI

/// The 9jaRide Pro design colours. The driver app is light; the rider app follows the design's dark screens and has an Appearance setting. Each colour that
/// changes between the two is a dynamic colour, so flipping the app's colour scheme redraws every screen.
public enum C {
    private static func dyn(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }

    public static let bg = dyn(0xF4F0E6, 0x0A100C)
    public static let surface = dyn(0xFFFFFF, 0x131B15)
    /// A slightly different surface for inputs and rows that sit on a `surface`.
    public static let raised = dyn(0xF4F0E6, 0x1A251D)
    public static let border = dyn(0xE6E1D3, 0x243229)
    public static let ink = dyn(0x16231A, 0xF2F5F1)
    public static let muted = dyn(0x5F6A5D, 0x98A99D)
    public static let faint = dyn(0x98A99D, 0x6F8075)
    public static let disabled = dyn(0xC3BEB0, 0x3A4A40)
    public static let toggleOff = dyn(0xC9C4B4, 0x2F3E34)

    public static let green = Color(hex: 0x0D520D)
    /// Green for text and icons on tinted backgrounds: dark green on light, bright green on dark.
    public static let greenAccent = dyn(0x0F5A14, 0x7AD46A)
    public static let greenTint = dyn(0xE3ECD9, 0x1C3A21)
    public static let onGreenMuted = Color(hex: 0xD6E6D2)
    public static let greenBright = Color(hex: 0x7AD46A)

    public static let orange = Color(hex: 0xD9631A)
    public static let orangeIcon = Color(hex: 0xE8762B)
    public static let orangeTint = dyn(0xFBE9DB, 0x4A2A12)

    public static let red = Color(hex: 0xC62828)
    public static let redText = dyn(0xC62828, 0xFF6B6B)
    public static let redCard = dyn(0xFDECEC, 0x3A1A1A)
    public static let redBorder = dyn(0xF3C4C4, 0x5A2A2A)

    public static let mapBg = Color(hex: 0xE7E3D6)
    public static let mapPin = Color(hex: 0x0D1F12)
    public static let darkChip = Color(hex: 0x1A251D)
    public static let darkChipText = Color(hex: 0xF2F5F1)
    public static let scrim = Color.black.opacity(0.6)
}

extension Color {
    public init(hex: UInt32) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: 1)
    }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

/// Multiplies every font size in the design. 1.0 is the design's own size; the phone screens are narrower, so 0.9 reads better.
public let textScale: CGFloat = 0.9

/// The app's font: Plus Jakarta Sans when the font file is bundled (see the README), otherwise the system's rounded-neutral font, so a missing file never breaks a screen.
public func appFont(_ size: CGFloat, _ weight: Int = 500) -> Font {
    let w: Font.Weight = weight >= 800 ? .heavy : weight >= 700 ? .bold : weight >= 600 ? .semibold : .medium
    if UIFont(name: "PlusJakartaSans-Regular", size: size) != nil { return .custom("PlusJakartaSans-Regular", size: size * textScale).weight(w) }
    return .system(size: size * textScale, weight: w)
}
#endif
