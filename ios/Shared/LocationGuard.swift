import SwiftUI
import CoreLocation
import NinejaCore
import NinejaUI

/// The only time the app speaks about location: when it is not allowed, or the phone's Location Services are switched off. iOS's own question comes first
/// (right after sign-in); this sheet appears only when location is off or refused, and says nothing at all while it is on. It looks again each time the app
/// comes back to the front, so turning location on in Settings clears it by itself.
///
/// `reason` is what location is for, in a few words, for this app.
struct LocationGuard: View {
    let source: CoreLocationSource
    let reason: String
    @Environment(\.scenePhase) private var phase
    @State private var look = 0
    @State private var closed = false
    @State private var servicesOn = true

    var body: some View {
        // `look` is read so this runs again whenever the app returns to the front or an answer comes back
        let status = look >= 0 ? source.status : .notDetermined
        let allowed = [.authorizedWhenInUse, .authorizedAlways].contains(status)
        let switchOff = allowed && !servicesOn
        Group {
            if !closed && (!allowed || switchOff) {
                SheetOverlay(onDismiss: { closed = true }) {
                    VStack(spacing: 12) {
                        HStack(spacing: 12) {
                            RoundIconTile(Ic.pin, tint: C.orangeIcon, bg: C.orangeTint, size: 46)
                            Txt(switchOff ? "Location is off" : "Location is not allowed", 18, 800)
                            Spacer(minLength: 0)
                        }
                        Txt(reason, 13.5, 500, color: C.muted).frame(maxWidth: .infinity, alignment: .leading)
                        Btn(switchOff ? "Turn on location" : "Allow location") {
                            if status == .notDetermined { source.ask { look += 1 } } else { openSettings() }
                        }
                        Btn("Not now", kind: .outline) { closed = true }
                    }.padding(20).background(C.surface)
                }
            }
        }
        .onChange(of: phase) { _, p in if p == .active { look += 1 } }
        .task(id: look) { servicesOn = await Task.detached { CLLocationManager.locationServicesEnabled() }.value }
    }

    /// iOS stops asking after a refusal, and has no page for Location Services of its own: the person is sent to the app's settings.
    private func openSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
    }
}
