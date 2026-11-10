#if canImport(SwiftUI)
import SwiftUI
import AVFoundation
import UIKit
import NinejaCore

/// The camera for documents, the face and the car: one capture screen for all of them, the same as on Android and the website. A live view with a frame that
/// fits the item, a light where the phone has one, then "Retake" or "Use photo". It asks for the camera on screen, and says what to do if that was refused.
/// Calls `onShot` with the picture as JPEG bytes, or with nil when the person backs out.
struct DocumentCameraPage: View {
    let kind: String
    let onShot: (Data?) -> Void
    @StateObject private var camera = CameraModel()
    @State private var picture: Data?
    @Environment(\.openURL) private var openURL

    private var frame: CaptureFrame { CaptureFrame.forKind(kind) }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            switch camera.state {
            case .denied: message("Allow the camera", "9jaRide needs the camera to photograph your documents. If you chose \"Don't Allow\" before, open Settings and allow the camera there.", settings: true)
            case .unavailable: message("No camera found", "This device has no camera we can use. Choose a photo from your gallery instead.", settings: false)
            case .failed: message("The camera could not be opened", "Close it and try again, or choose a photo from your gallery instead.", settings: false)
            case .starting, .running:
                if let picture, let image = UIImage(data: picture) { review(image, picture) } else { live }
            }
        }
        .task { await camera.start(front: kind == "selfie") }
        .onDisappear { camera.stop() }
    }

    private var live: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Button("Cancel") { onShot(nil) }.font(appFont(15, 600)).foregroundStyle(.white)
                Text(CaptureFrame.title(forKind: kind)).font(appFont(15, 700)).foregroundStyle(.white).frame(maxWidth: .infinity).multilineTextAlignment(.center).lineLimit(2)
                if camera.hasTorch {
                    Button(camera.torchOn ? "Light on" : "Light off") { camera.toggleTorch() }
                        .font(appFont(14, 600)).foregroundStyle(camera.torchOn ? C.greenAccent : .white)
                        .accessibilityLabel(camera.torchOn ? "Turn the light off" : "Turn the light on")
                } else { Color.clear.frame(width: 1, height: 1) }
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            ZStack {
                CameraPreview(session: camera.session)
                FrameGuide(frame: frame)
            }
            .clipped()
            Button {
                camera.capture { data in if let data { picture = data } }
            } label: {
                Circle().fill(camera.busy ? Color.gray : Color.white).frame(width: 62, height: 62).padding(6).overlay(Circle().stroke(Color.white, lineWidth: 4))
            }
            .disabled(camera.busy || camera.state != .running)
            .padding(.vertical, 18)
            .accessibilityLabel("Take photo")
        }
    }

    private func review(_ image: UIImage, _ data: Data) -> some View {
        VStack(spacing: 0) {
            Image(uiImage: image).resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityLabel("The photo you took")
            HStack(spacing: 12) {
                Btn("Retake", kind: .dark) { picture = nil }
                Btn("Use photo") { onShot(data) }
            }
            .padding(.horizontal, 20).padding(.vertical, 16)
        }
    }

    private func message(_ title: String, _ text: String, settings: Bool) -> some View {
        VStack(spacing: 12) {
            Text(title).font(appFont(20, 700)).foregroundStyle(.white).multilineTextAlignment(.center)
            Text(text).font(appFont(14, 500)).foregroundStyle(Color(white: 0.8)).multilineTextAlignment(.center).padding(.bottom, 12)
            if settings { Btn("Open Settings") { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } } }
            Btn("Cancel", kind: .dark) { onShot(nil) }
        }
        .padding(24)
    }
}

/// The dimmed surround with the frame cut out of it, the frame's outline, and its caption. It takes no taps.
private struct FrameGuide: View {
    let frame: CaptureFrame
    var body: some View {
        GeometryReader { geo in
            let b = frame.box(width: geo.size.width, height: geo.size.height)
            let rect = CGRect(x: b.left, y: b.top, width: b.width, height: b.height)
            ZStack {
                Path { p in
                    p.addRect(CGRect(origin: .zero, size: geo.size))
                    p.addPath(shape(rect))
                }.fill(Color.black.opacity(0.5), style: FillStyle(eoFill: true))
                shape(rect).stroke(C.greenAccent, lineWidth: 2)
                Text(frame.caption).font(appFont(13, 600)).foregroundStyle(.white)
                    .padding(.horizontal, 14).padding(.vertical, 6).background(Color.black.opacity(0.6), in: Capsule())
                    .position(x: geo.size.width / 2, y: geo.size.height - 22)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func shape(_ rect: CGRect) -> Path {
        frame.oval ? Path(ellipseIn: rect) : Path(roundedRect: rect, cornerRadius: 12)
    }
}

/// The live picture from the camera.
private struct CameraPreview: UIViewRepresentable {
    let session: AVCaptureSession
    func makeUIView(context: Context) -> PreviewView {
        let v = PreviewView()
        v.previewLayer.session = session
        v.previewLayer.videoGravity = .resizeAspectFill
        return v
    }
    func updateUIView(_ view: PreviewView, context: Context) {}

    final class PreviewView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }
}

/// Owns the camera session: asks for permission, starts and stops it, switches the light, and takes the still.
@MainActor
final class CameraModel: NSObject, ObservableObject, AVCapturePhotoCaptureDelegate {
    enum State { case starting, running, denied, unavailable, failed }
    @Published var state: State = .starting
    @Published var hasTorch = false
    @Published var torchOn = false
    @Published var busy = false

    let session = AVCaptureSession()
    private let output = AVCapturePhotoOutput()
    private var device: AVCaptureDevice?
    private let queue = DispatchQueue(label: "ninejaride.documentcamera")
    private var onPhoto: ((Data?) -> Void)?
    private var configured = false

    func start(front: Bool) async {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: break
        case .notDetermined: if !(await AVCaptureDevice.requestAccess(for: .video)) { state = .denied; return }
        default: state = .denied; return
        }
        if !configured {
            guard let dev = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: front ? .front : .back) ?? AVCaptureDevice.default(for: .video) else { state = .unavailable; return }
            do {
                let input = try AVCaptureDeviceInput(device: dev)
                session.beginConfiguration()
                session.sessionPreset = .photo
                guard session.canAddInput(input), session.canAddOutput(output) else { session.commitConfiguration(); state = .failed; return }
                session.addInput(input)
                session.addOutput(output)
                session.commitConfiguration()
            } catch { state = .failed; return }
            device = dev
            configured = true
            hasTorch = dev.hasTorch && dev.isTorchAvailable
        }
        let s = session
        queue.async { if !s.isRunning { s.startRunning() } }
        state = .running
    }

    func stop() {
        if torchOn { setTorch(false) }
        let s = session
        queue.async { if s.isRunning { s.stopRunning() } }
    }

    func toggleTorch() { setTorch(!torchOn) }

    private func setTorch(_ on: Bool) {
        guard let d = device, d.hasTorch else { return }
        do { try d.lockForConfiguration(); d.torchMode = on ? .on : .off; d.unlockForConfiguration(); torchOn = on } catch { hasTorch = false }
    }

    func capture(_ done: @escaping (Data?) -> Void) {
        guard !busy, state == .running else { return }
        busy = true
        onPhoto = done
        if let c = output.connection(with: .video) {
            // upright for the way the phone is held (portrait unless it is turned)
            let angle: CGFloat
            switch UIDevice.current.orientation { case .landscapeLeft: angle = 0; case .landscapeRight: angle = 180; case .portraitUpsideDown: angle = 270; default: angle = 90 }
            if c.isVideoRotationAngleSupported(angle) { c.videoRotationAngle = angle }
        }
        output.capturePhoto(with: AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg]), delegate: self)
    }

    nonisolated func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        let data = error == nil ? photo.fileDataRepresentation() : nil
        Task { @MainActor in
            self.busy = false
            if self.torchOn { self.setTorch(false) }
            let done = self.onPhoto
            self.onPhoto = nil
            done?(data)
        }
    }
}
#endif
