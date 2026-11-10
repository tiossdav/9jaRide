import Foundation

/// The guide drawn over the live camera: a card (licence, LASDRI), a sheet of paper (insurance), a face, or the whole car. Only a guide: the photo is the whole picture.
/// The same four shapes, sizes and words as the Android capture screen and the website's.
public enum CaptureFrame: String, CaseIterable, Equatable, Sendable {
    case card, page, face, car

    public var aspect: Double {
        switch self { case .card: return 1.586; case .page: return 0.72; case .face: return 0.75; case .car: return 16.0 / 9.0 }
    }
    var maxWidth: Double { switch self { case .card: return 0.86; case .page: return 0.80; case .face: return 0.74; case .car: return 0.92 } }
    var maxHeight: Double { switch self { case .card: return 0.80; case .page: return 0.86; case .face: return 0.74; case .car: return 0.70 } }
    public var oval: Bool { self == .face }
    public var caption: String {
        switch self {
        case .card: return "Fit the card inside the frame"
        case .page: return "Fit the page inside the frame"
        case .face: return "Keep your face inside the oval"
        case .car: return "Fit the car and its plate in the frame"
        }
    }

    /// The frame for a document kind ("selfie", "vehicle_photo", "insurance"; everything else is a card).
    public static func forKind(_ kind: String) -> CaptureFrame {
        switch kind { case "selfie": return .face; case "vehicle_photo": return .car; case "insurance": return .page; default: return .card }
    }

    /// What the capture screen says it is for.
    public static func title(forKind kind: String) -> String {
        switch kind {
        case "selfie": return "Take your photo"
        case "vehicle_photo": return "Take a photo of the car"
        case "drivers_licence": return "Take a photo of your licence"
        case "lassdri": return "Take a photo of your LASDRI card"
        case "insurance": return "Take a photo of your insurance"
        default: return "Take a photo"
        }
    }

    /// The biggest box of this shape that fits its share of an area, centred.
    public func box(width: Double, height: Double) -> FrameBox {
        var w = width * maxWidth
        var h = w / aspect
        if h > height * maxHeight { h = height * maxHeight; w = h * aspect }
        return FrameBox(left: (width - w) / 2, top: (height - h) / 2, width: w, height: h)
    }
}

/// Where a frame sits in the picture area, from its top-left corner.
public struct FrameBox: Equatable, Sendable {
    public let left: Double, top: Double, width: Double, height: Double
}
