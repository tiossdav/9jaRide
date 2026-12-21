import SwiftUI
import CoreLocation
import GoogleNavigation
import NinejaCore
import NinejaUI

/// Google's turn-by-turn navigation (the Navigation SDK) to one place: spoken directions, lane guidance, live traffic and rerouting on its own.
/// It covers the whole screen until the driver closes it. It shows the same map that carries the navigator the Fleet Engine reporter uses,
/// so while this runs Google also sees the route and the arrival time, and the rider's app can show them.
///
/// Nothing here changes the trip: starting, arriving and ending still happen on the ride screens. Closing this only stops the voice and the route.
/// The same screen exists on Android (see Guidance.kt).
struct GuidanceScreen: View {
    let destination: MapPoint
    let title: String
    let onClose: () -> Void
    @State private var ready = false
    @State private var problem: String?

    var body: some View {
        ZStack(alignment: .topLeading) {
            C.bg.ignoresSafeArea()
            if ready { GuidanceMap(destination: destination, title: title) { problem = $0 }.ignoresSafeArea() }
            Button(action: onClose) {
                Txt("Close", 15, 700, color: C.green).padding(.horizontal, 18).frame(height: 40).background(Color.white, in: Capsule()).shadow(radius: 3, y: 2)
            }.padding(12)
            if let problem { Txt(problem, 15, 600).padding(16).background(C.bg, in: RoundedRectangle(cornerRadius: 14)).padding(24).frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .task {
            // the first time, Google's terms are shown
            if await FleetEngineReporter.shared.termsAccepted() { ready = true } else { problem = "Navigation needs you to accept Google's terms." }
        }
    }
}

private struct GuidanceMap: UIViewRepresentable {
    let destination: MapPoint
    let title: String
    let onProblem: (String) -> Void

    func makeUIView(context: Context) -> GMSMapView {
        let map = FleetEngineReporter.shared.navigationMap()
        map.isNavigationEnabled = true
        map.cameraMode = .following
        guard let navigator = map.navigator else { onProblem("Navigation could not start on this phone."); return map }
        navigator.voiceGuidance = .alertsAndGuidance
        let place = CLLocationCoordinate2D(latitude: destination.lat, longitude: destination.lng)
        guard let waypoint = GMSNavigationWaypoint(location: place, title: title) else { onProblem("That place could not be used for navigation."); return map }
        let name = title
        navigator.setDestinations([waypoint]) { status in
            if status == .OK { navigator.isGuidanceActive = true } else { onProblem("No driving route was found to \(name).") }
        }
        return map
    }

    func updateUIView(_ map: GMSMapView, context: Context) {}

    static func dismantleUIView(_ map: GMSMapView, coordinator: ()) {
        map.navigator?.isGuidanceActive = false
        map.navigator?.clearDestinations()
    }
}
