#if canImport(SwiftUI)
import SwiftUI
import PhotosUI
import UIKit
import ImageIO
import UniformTypeIdentifiers

/// Asks for a picture for something named `kind` ("selfie", "drivers_licence"...), from the camera or from the gallery.
public struct PictureRequest: Identifiable, Equatable {
    public let id = UUID()
    public let kind: String
    public let camera: Bool
    public init(kind: String, camera: Bool) { self.kind = kind; self.camera = camera }
}

/// The camera as a full-screen page.
struct CameraPage: UIViewControllerRepresentable {
    let onShot: (Data?) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(onShot) }
    func makeUIViewController(context: Context) -> UIImagePickerController {
        let p = UIImagePickerController()
        p.sourceType = UIImagePickerController.isSourceTypeAvailable(.camera) ? .camera : .photoLibrary
        p.delegate = context.coordinator
        return p
    }
    func updateUIViewController(_ vc: UIImagePickerController, context: Context) {}
    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onShot: (Data?) -> Void
        init(_ f: @escaping (Data?) -> Void) { onShot = f }
        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            let image = info[.originalImage] as? UIImage
            onShot(image?.jpegData(compressionQuality: 0.95))
        }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { onShot(nil) }
    }
}

public extension View {
    /// Shows the camera or the gallery when `request` is set, and calls `onPicture` with the picture's bytes (a JPEG or whatever the gallery holds).
    /// The camera is used only when the person has allowed it; the system asks the first time.
    func pictureSource(_ request: Binding<PictureRequest?>, onPicture: @escaping (String, Data) -> Void) -> some View {
        modifier(PictureSourceModifier(request: request, onPicture: onPicture))
    }
}

struct PictureSourceModifier: ViewModifier {
    @Binding var request: PictureRequest?
    let onPicture: (String, Data) -> Void
    @State private var galleryItem: PhotosPickerItem?
    @State private var showGallery = false
    @State private var showCamera = false
    @State private var kind = ""

    func body(content: Content) -> some View {
        content
            .onChange(of: request) { _, r in
                guard let r else { return }
                kind = r.kind
                if r.camera { showCamera = true } else { showGallery = true }
                request = nil
            }
            .fullScreenCover(isPresented: $showCamera) {
                CameraPage { data in showCamera = false; if let data { onPicture(kind, data) } }.ignoresSafeArea()
            }
            .photosPicker(isPresented: $showGallery, selection: $galleryItem, matching: .images)
            .onChange(of: galleryItem) { _, item in
                guard let item else { return }
                let k = kind
                Task {
                    if let data = try? await item.loadTransferable(type: Data.self) { onPicture(k, data) }
                    galleryItem = nil
                }
            }
    }
}

/// Shrinks a photo to a JPEG that uploads quickly on mobile data, turned the right way up (ImageIO reads the orientation and applies it).
public enum PhotoShrink {
    public static func jpeg(_ data: Data, longSide: CGFloat = 1600, quality: CGFloat = 0.8) -> Data? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true, // applies the orientation
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: longSide,
        ]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, cg, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return out as Data
    }
}
#endif
