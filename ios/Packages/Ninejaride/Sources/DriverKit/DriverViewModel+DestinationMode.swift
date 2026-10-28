import Foundation
import NinejaCore

extension DriverViewModel {
    public func loadDestinationMode() {
        Task { [weak self] in
            guard let self, let s = try? await self.api.destinationMode() else { return }
            self.destinationMode = s
        }
    }

    /// The Preferred Route button: turns it off when it is on, otherwise starts choosing a place (it needs the driver to be online, and a use left today).
    public func preferredRouteTapped() {
        if destinationMode.active != nil { stopPreferredRoute(); return }
        guard destinationMode.usesLeft > 0 else { return }
        guard online else { say("Go online first", "Preferred Route works while you are online."); return }
        routeError = nil
        routePicking = true
    }

    /// The driver picked a place: ask once, since this uses one of today's.
    public func choosePreferredRoute(_ place: Place) {
        routePicking = false
        let left = destinationMode.usesLeft
        confirm(title: "Use Preferred Route?", text: "You will get orders going to \(place.address.components(separatedBy: ",").first ?? place.address). This uses 1 of your \(destinationMode.limit) for today (\(left) left).", label: "Yes, use it") { [weak self] in
            Task { await self?.startPreferredRoute(place) }
        }
    }

    func startPreferredRoute(_ place: Place) async {
        do { destinationMode = try await api.startPreferredRoute(place) }
        catch let e as ApiException { say("Preferred Route", e.message.isEmpty ? "We could not turn it on. Please try again." : e.message); loadDestinationMode() }
        catch { say("Preferred Route", "Please check your connection and try again.") }
    }

    public func stopPreferredRoute() {
        Task { [weak self] in
            guard let self else { return }
            if let s = try? await self.api.stopPreferredRoute() { self.destinationMode = s }
        }
    }
}
