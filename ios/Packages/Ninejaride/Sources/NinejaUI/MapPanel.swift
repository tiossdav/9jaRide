#if canImport(SwiftUI)
import SwiftUI
import NinejaCore
#if canImport(GoogleMaps)
import GoogleMaps
#endif

public enum MarkerKind: Hashable, Sendable { case pickup, dropoff, car, me }

public struct MapMarker: Equatable, Identifiable, Sendable {
    public var kind: MarkerKind
    public var point: MapPoint
    public var id: MarkerKind { kind }
    public init(_ kind: MarkerKind, _ point: MapPoint) { self.kind = kind; self.point = point }
}

public struct MapLine: Equatable, Sendable {
    public var points: [MapPoint]
    public var dashed: Bool
    public var strong: Bool
    public init(_ points: [MapPoint], dashed: Bool = false, strong: Bool = true) { self.points = points; self.dashed = dashed; self.strong = strong }
}

#if canImport(GoogleMaps)
/// The Google Maps key, read from Info.plist (`GoogleMapsKey`, set from the untracked Config/Local.xcconfig). It is restricted in Google Cloud to the two apps' bundle ids
/// and to the Maps SDK for iOS, so it is safe inside the app. With no key a stand-in is used (see `start()`), so the app opens and the map is blank or watermarked.
public enum GoogleMapsSetup {
    static var key: String { (Bundle.main.object(forInfoDictionaryKey: "GoogleMapsKey") as? String) ?? "" }
    @MainActor private static var started = false
    @MainActor public static func start() {
        guard !started else { return }
        started = true
        let k = key
        // Google's SDK stops the app with an exception when a map is made before any key was given. A build without a real key still has to open, so it gets
        // a stand-in: the map then shows Google's "for development purposes only" watermark, not a crash.
        GMSServices.provideAPIKey(!k.isEmpty && !k.hasPrefix("$(") ? k : "missing-google-maps-key")
    }

    /// Google's night look, so a dark screen never holds a bright map (the same one the Android app uses).
    static let darkStyle = """
    [{"elementType":"geometry","stylers":[{"color":"#1d2c24"}]},
     {"elementType":"labels.text.fill","stylers":[{"color":"#9fb3a6"}]},
     {"elementType":"labels.text.stroke","stylers":[{"color":"#0d1f12"}]},
     {"featureType":"administrative","elementType":"geometry","stylers":[{"color":"#3a4d42"}]},
     {"featureType":"poi","stylers":[{"visibility":"off"}]},
     {"featureType":"transit","stylers":[{"visibility":"off"}]},
     {"featureType":"road","elementType":"geometry","stylers":[{"color":"#2c3f35"}]},
     {"featureType":"road","elementType":"geometry.stroke","stylers":[{"color":"#1d2c24"}]},
     {"featureType":"road.highway","elementType":"geometry","stylers":[{"color":"#3e5a4a"}]},
     {"featureType":"water","elementType":"geometry","stylers":[{"color":"#0b1712"}]}]
    """
    /// The light look keeps Google's streets but drops the shops and bus stops, so the pickup and destination pins stand out.
    static let lightStyle = """
    [{"featureType":"poi.business","stylers":[{"visibility":"off"}]},
     {"featureType":"transit","stylers":[{"visibility":"off"}]}]
    """
}

/// The map used on every screen that shows one, drawn by Google Maps.
///
/// - `focusTick`: when it changes the map moves to `center` even if the person had moved it.
/// - `follow`: keep `center` in view as it changes (the car, or the person).
/// - `fit`: points the map must show all of (the route).
/// - `onCenterChange`: called a moment after the person stops moving the map, with the point under the middle (set-on-map).
public struct MapPanel: UIViewRepresentable {
    var center: MapPoint?
    var zoom: Double
    var markers: [MapMarker]
    var lines: [MapLine]
    var focusTick: Int
    var follow: Bool
    var fit: [MapPoint]
    var bottomInset: CGFloat
    var interactive: Bool
    var onCenterChange: ((MapPoint) -> Void)?

    public init(center: MapPoint? = nil, zoom: Double = 15, markers: [MapMarker] = [], lines: [MapLine] = [], focusTick: Int = 0, follow: Bool = false, fit: [MapPoint] = [], bottomInset: CGFloat = 0, interactive: Bool = true, onCenterChange: ((MapPoint) -> Void)? = nil) {
        self.center = center; self.zoom = zoom; self.markers = markers; self.lines = lines; self.focusTick = focusTick; self.follow = follow; self.fit = fit; self.bottomInset = bottomInset; self.interactive = interactive; self.onCenterChange = onCenterChange
    }

    public func makeCoordinator() -> Coordinator { Coordinator() }

    public func makeUIView(context: Context) -> GMSMapView {
        GoogleMapsSetup.start()
        let options = GMSMapViewOptions()
        let start = center ?? MapPoint(6.5244, 3.3792) // Lagos until the first position arrives
        options.camera = GMSCameraPosition(latitude: start.lat, longitude: start.lng, zoom: Float(center == nil ? 11 : zoom))
        let v = GMSMapView(options: options)
        v.delegate = context.coordinator
        v.settings.compassButton = false
        v.settings.rotateGestures = false
        v.settings.tiltGestures = false
        v.settings.scrollGestures = interactive
        v.settings.zoomGestures = interactive
        v.isMyLocationEnabled = false
        v.setMinZoom(4, maxZoom: 20)
        return v
    }

    public func updateUIView(_ v: GMSMapView, context: Context) {
        let c = context.coordinator
        c.onCenterChange = onCenterChange
        let dark = context.environment.colorScheme == .dark
        if c.styleDark != dark {
            c.styleDark = dark
            v.overrideUserInterfaceStyle = dark ? .dark : .light
            v.mapStyle = try? GMSMapStyle(jsonString: dark ? GoogleMapsSetup.darkStyle : GoogleMapsSetup.lightStyle)
        }
        v.padding = UIEdgeInsets(top: 0, left: 0, bottom: bottomInset, right: 0)

        // markers
        let wanted = Dictionary(uniqueKeysWithValues: markers.map { ($0.kind, $0) })
        for (kind, marker) in c.pins where wanted[kind] == nil { marker.map = nil; c.pins[kind] = nil }
        for m in markers {
            let pos = CLLocationCoordinate2D(latitude: m.point.lat, longitude: m.point.lng)
            if let pin = c.pins[m.kind] {
                CATransaction.begin(); CATransaction.setAnimationDuration(0.9)
                pin.position = pos
                CATransaction.commit()
            } else {
                let pin = GMSMarker(position: pos)
                pin.icon = Coordinator.icon(for: m.kind)
                pin.groundAnchor = CGPoint(x: 0.5, y: 0.5)
                pin.isTappable = false
                pin.accessibilityLabel = ["pickup": "Pickup", "dropoff": "Destination", "car": "Your driver", "me": "You"]["\(m.kind)"]
                pin.map = v
                c.pins[m.kind] = pin
            }
        }

        // lines
        if c.lines != lines {
            c.lines = lines
            c.polylines.forEach { $0.map = nil }
            c.polylines = lines.compactMap { l in
                guard l.points.count > 1 else { return nil }
                let path = GMSMutablePath()
                for p in l.points { path.add(CLLocationCoordinate2D(latitude: p.lat, longitude: p.lng)) }
                let line = GMSPolyline(path: path)
                let green = UIColor(red: 0.05, green: 0.32, blue: 0.05, alpha: l.strong ? 1 : 0.45)
                line.strokeWidth = l.strong ? 6 : 4
                line.strokeColor = green
                if l.dashed { line.spans = GMSStyleSpans(path, [GMSStrokeStyle.solidColor(green), GMSStrokeStyle.solidColor(.clear)], [8, 18], .rhumb) }
                line.map = v
                return line
            }
        }

        // camera
        let focusChanged = c.focusTick != focusTick
        c.focusTick = focusTick
        if !fit.isEmpty, c.fit != fit {
            c.fit = fit
            var bounds = GMSCoordinateBounds()
            for p in fit { bounds = bounds.includingCoordinate(CLLocationCoordinate2D(latitude: p.lat, longitude: p.lng)) }
            c.programmatic = true
            v.animate(with: GMSCameraUpdate.fit(bounds, with: UIEdgeInsets(top: 90, left: 50, bottom: 50, right: 50)))
            c.userMoved = false
        } else if let center, fit.isEmpty {
            let first = !c.placed
            if first || focusChanged || (follow && !c.userMoved) {
                c.programmatic = true
                let camera = GMSCameraPosition(latitude: center.lat, longitude: center.lng, zoom: Float(zoom))
                if first { v.camera = camera } else { v.animate(to: camera) }
                c.placed = true
                if focusChanged { c.userMoved = false }
            }
        }
    }

    @MainActor
    public final class Coordinator: NSObject, GMSMapViewDelegate {
        var onCenterChange: ((MapPoint) -> Void)?
        var pins: [MarkerKind: GMSMarker] = [:]
        var polylines: [GMSPolyline] = []
        var lines: [MapLine] = []
        var fit: [MapPoint] = []
        var focusTick = 0
        var styleDark: Bool?
        var placed = false
        var programmatic = false
        var userMoved = false
        private var debounce: Task<Void, Never>?
        private static var icons: [MarkerKind: UIImage] = [:]

        /// The pin pictures, drawn once from the same SwiftUI shapes the app uses elsewhere.
        static func icon(for kind: MarkerKind) -> UIImage? {
            if let cached = icons[kind] { return cached }
            let content: AnyView
            switch kind {
            case .pickup: content = AnyView(Circle().fill(C.green).frame(width: 22, height: 22).overlay(Circle().stroke(.white, lineWidth: 3)).shadow(radius: 2))
            case .dropoff: content = AnyView(RoundedRectangle(cornerRadius: 5).fill(C.orange).frame(width: 22, height: 22).overlay(RoundedRectangle(cornerRadius: 5).stroke(.white, lineWidth: 3)).shadow(radius: 2))
            case .me: content = AnyView(Circle().fill(Color(hex: 0x2979FF)).frame(width: 20, height: 20).overlay(Circle().stroke(.white, lineWidth: 3)).shadow(radius: 2))
            case .car: content = AnyView(CarDot(size: 38).shadow(radius: 2))
            }
            let r = ImageRenderer(content: content.environment(\.colorScheme, .light))
            r.scale = UIScreen.main.scale
            let image = r.uiImage
            icons[kind] = image
            return image
        }

        public func mapView(_ mapView: GMSMapView, willMove gesture: Bool) {
            // a change the person made (a finger on the map) stops the map from following until they ask again
            if gesture { userMoved = true }
        }

        public func mapView(_ mapView: GMSMapView, idleAt position: GMSCameraPosition) {
            programmatic = false
            guard let cb = onCenterChange, placed else { return }
            let c = position.target
            debounce?.cancel()
            debounce = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 450_000_000)
                if Task.isCancelled { return }
                _ = self
                cb(MapPoint(c.latitude, c.longitude))
            }
        }
    }
}
#endif

/// The pin that stays in the middle of the map on the set-on-map screen.
public struct CenterPin: View {
    public init() {}
    public var body: some View {
        VStack(spacing: 0) {
            Circle().fill(C.green).frame(width: 26, height: 26).overlay(Circle().stroke(.white, lineWidth: 4)).shadow(radius: 3)
            Rectangle().fill(C.green).frame(width: 3, height: 14)
        }
        .offset(y: -20).accessibilityHidden(true)
    }
}
#endif
