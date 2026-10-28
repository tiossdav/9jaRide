#if canImport(SwiftUI)
import SwiftUI
import MapKit
import NinejaCore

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

/// Mapbox tiles drawn over Apple's map view, so both apps look the same as Android. The token comes from Info.plist (`MapboxToken`, set from an untracked
/// xcconfig); with no token the map shows Apple's own map instead, so it is never blank.
final class MapboxTiles: MKTileOverlay {
    static var token: String { (Bundle.main.object(forInfoDictionaryKey: "MapboxToken") as? String) ?? "" }
    static var available: Bool { !token.isEmpty && !token.hasPrefix("$(") }
    /// Streets in the light app, Mapbox's own dark style in the dark one (as on Android), so a dark screen never holds a bright map.
    init(dark: Bool = false) {
        super.init(urlTemplate: "https://api.mapbox.com/styles/v1/mapbox/\(dark ? "dark-v11" : "streets-v12")/tiles/256/{z}/{x}/{y}@2x?access_token=\(Self.token)")
        canReplaceMapContent = true
        tileSize = CGSize(width: 512, height: 512)
        maximumZ = 20
    }
}

/// The map used on every screen that shows one.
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

    public func makeUIView(context: Context) -> MKMapView {
        let v = MKMapView()
        v.delegate = context.coordinator
        v.showsCompass = false
        v.showsUserLocation = false
        v.pointOfInterestFilter = .excludingAll
        v.isRotateEnabled = false
        v.isPitchEnabled = false
        v.isScrollEnabled = interactive
        v.isZoomEnabled = interactive
        return v
    }

    public func updateUIView(_ v: MKMapView, context: Context) {
        let c = context.coordinator
        c.onCenterChange = onCenterChange
        let dark = context.environment.colorScheme == .dark
        if c.tilesDark != dark {
            c.tilesDark = dark
            v.overrideUserInterfaceStyle = dark ? .dark : .light
            v.removeOverlays(v.overlays.filter { $0 is MapboxTiles })
            if MapboxTiles.available { v.addOverlay(MapboxTiles(dark: dark), level: .aboveLabels) }
        }
        v.layoutMargins = UIEdgeInsets(top: 0, left: 0, bottom: bottomInset, right: 0)

        // markers
        let wanted = Dictionary(uniqueKeysWithValues: markers.map { ($0.kind, $0) })
        for a in v.annotations.compactMap({ $0 as? KindAnnotation }) {
            if let m = wanted[a.kind] { UIView.animate(withDuration: 0.9, delay: 0, options: [.curveLinear, .allowUserInteraction]) { a.coordinate = CLLocationCoordinate2D(latitude: m.point.lat, longitude: m.point.lng) } }
            else { v.removeAnnotation(a) }
        }
        let have = Set(v.annotations.compactMap { ($0 as? KindAnnotation)?.kind })
        for m in markers where !have.contains(m.kind) { v.addAnnotation(KindAnnotation(m.kind, m.point)) }

        // lines
        if c.lines != lines {
            c.lines = lines
            v.removeOverlays(v.overlays.filter { $0 is StyledLine })
            for l in lines where l.points.count > 1 {
                let coords = l.points.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) }
                v.addOverlay(StyledLine(coordinates: coords, count: coords.count).styled(l), level: .aboveLabels)
            }
        }

        // camera
        let focusChanged = c.focusTick != focusTick
        c.focusTick = focusTick
        if !fit.isEmpty, c.fit != fit {
            c.fit = fit
            var rect = MKMapRect.null
            for p in fit { let mp = MKMapPoint(CLLocationCoordinate2D(latitude: p.lat, longitude: p.lng)); rect = rect.union(MKMapRect(x: mp.x, y: mp.y, width: 0, height: 0)) }
            v.setVisibleMapRect(rect, edgePadding: UIEdgeInsets(top: 90, left: 50, bottom: 50 + bottomInset, right: 50), animated: true)
            c.moved = false
        } else if let center, fit.isEmpty {
            let coord = CLLocationCoordinate2D(latitude: center.lat, longitude: center.lng)
            let first = !c.placed
            if first || focusChanged || (follow && !c.userMoved) {
                c.programmatic = true
                let region = MKCoordinateRegion(center: coord, span: Self.span(zoom: zoom, lat: center.lat))
                v.setRegion(region, animated: !first)
                c.placed = true
                if focusChanged { c.userMoved = false }
            }
        }
    }

    /// Latitude span for a web-map zoom level.
    static func span(zoom: Double, lat: Double) -> MKCoordinateSpan {
        let d = 360 / pow(2, zoom) * 2
        return MKCoordinateSpan(latitudeDelta: d * 0.6, longitudeDelta: d)
    }

    final class KindAnnotation: NSObject, MKAnnotation {
        let kind: MarkerKind
        @objc dynamic var coordinate: CLLocationCoordinate2D
        init(_ kind: MarkerKind, _ p: MapPoint) { self.kind = kind; coordinate = CLLocationCoordinate2D(latitude: p.lat, longitude: p.lng) }
    }

    final class StyledLine: MKPolyline {
        var dashed = false, strong = true
        func styled(_ l: MapLine) -> StyledLine { dashed = l.dashed; strong = l.strong; return self }
    }

    @MainActor
    public final class Coordinator: NSObject, MKMapViewDelegate {
        var onCenterChange: ((MapPoint) -> Void)?
        var lines: [MapLine] = []
        var fit: [MapPoint] = []
        var focusTick = 0
        var tilesDark: Bool?
        var placed = false
        var programmatic = false
        var userMoved = false
        var moved = false
        private var debounce: Task<Void, Never>?

        public func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
            if let tiles = overlay as? MKTileOverlay { return MKTileOverlayRenderer(tileOverlay: tiles) }
            if let line = overlay as? StyledLine {
                let r = MKPolylineRenderer(polyline: line)
                r.strokeColor = line.strong ? UIColor(red: 0.05, green: 0.32, blue: 0.05, alpha: 1) : UIColor(red: 0.05, green: 0.32, blue: 0.05, alpha: 0.45)
                r.lineWidth = line.strong ? 6 : 4
                r.lineCap = .round; r.lineJoin = .round
                if line.dashed { r.lineDashPattern = [2, 9] }
                return r
            }
            return MKOverlayRenderer(overlay: overlay)
        }

        public func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
            guard let a = annotation as? KindAnnotation else { return nil }
            let id = "marker-\(a.kind)"
            let view = mapView.dequeueReusableAnnotationView(withIdentifier: id) ?? MKAnnotationView(annotation: a, reuseIdentifier: id)
            view.annotation = a
            view.canShowCallout = false
            let content: AnyView
            switch a.kind {
            case .pickup: content = AnyView(Circle().fill(C.green).frame(width: 22, height: 22).overlay(Circle().stroke(.white, lineWidth: 3)).shadow(radius: 2))
            case .dropoff: content = AnyView(RoundedRectangle(cornerRadius: 5).fill(C.orange).frame(width: 22, height: 22).overlay(RoundedRectangle(cornerRadius: 5).stroke(.white, lineWidth: 3)).shadow(radius: 2))
            case .me: content = AnyView(Circle().fill(Color(hex: 0x2979FF)).frame(width: 20, height: 20).overlay(Circle().stroke(.white, lineWidth: 3)).shadow(radius: 2))
            case .car: content = AnyView(CarDot(size: 38).shadow(radius: 2))
            }
            let r = ImageRenderer(content: content.environment(\.colorScheme, .light))
            r.scale = UIScreen.main.scale
            view.image = r.uiImage
            view.accessibilityLabel = ["pickup": "Pickup", "dropoff": "Destination", "car": "Your driver", "me": "You"]["\(a.kind)"]
            return view
        }

        public func mapView(_ mapView: MKMapView, regionWillChangeAnimated animated: Bool) {
            // a change the person made (a finger on the map) stops the map from following until they ask again
            if !programmatic, mapView.subviews.first?.gestureRecognizers?.contains(where: { $0.state == .began || $0.state == .changed }) == true { userMoved = true }
        }

        public func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
            let wasProgrammatic = programmatic
            programmatic = false
            guard let cb = onCenterChange, placed else { return }
            if wasProgrammatic && !userMoved { /* still report: the pin sits under the middle */ }
            let c = mapView.centerCoordinate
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
