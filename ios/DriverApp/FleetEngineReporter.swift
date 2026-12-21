import UIKit
import NinejaCore
import NinejaUI
import GoogleNavigation
import GoogleRidesharingDriver

/// Tells Google Fleet Engine where this car is and whether it is available, through Google's Driver SDK.
///
/// It runs next to the app's own location upload, not instead of it: our server still gets the position the way it always did, and Fleet Engine gets its own copy.
/// That is deliberate for now, so a problem on Google's side can never stop a driver working. The server turns our rides into Fleet Engine trips
/// (see backend/src/fleet-engine), so the vehicle reported here and the trip the rider follows meet in Fleet Engine.
///
/// Google needs only a token for this one vehicle, which the 9jaRide server hands out. No Google key is used for this beyond the Maps key the app already has.
/// Everything here is off unless the build sets FLEET_ENGINE = YES (Config/Base.xcconfig), and it is the same on Android (see FleetEngineReporter.kt).
@MainActor
final class FleetEngineReporter {
    static let shared = FleetEngineReporter()

    static var enabled: Bool { (Bundle.main.object(forInfoDictionaryKey: "FleetEngine") as? String) == "YES" }
    private static var providerId: String { (Bundle.main.object(forInfoDictionaryKey: "FleetProviderId") as? String) ?? "jaride-mobility" }

    private var api: GMTDRidesharingDriverAPI?
    private var guide: GMSMapView? // used by the navigation screen when Fleet Engine is off
    private var host: GMSMapView? // the Navigation SDK's navigator belongs to a map view; this one is never shown
    private var starting = false

    /// Called when the driver goes online or offline. Safe to call again and again.
    func follow(online: Bool, client: ApiClient) async {
        guard Self.enabled else { return }
        guard online else { stop(); return }
        guard api == nil, !starting else { return }
        starting = true
        defer { starting = false }
        do {
            let tokens = TokenSource(client: client)
            // The first token also tells us which vehicle this driver is on, which Fleet Engine needs before anything else.
            let vehicleId = try await tokens.fresh().vehicleId
            guard await termsAccepted() else { return }
            GoogleMapsSetup.start()
            let options = GMSMapViewOptions()
            options.frame = CGRect(x: 0, y: 0, width: 1, height: 1)
            let map = GMSMapView(options: options)
            map.isNavigationEnabled = true
            guard let navigator = map.navigator else { return }
            let context = GMTDDriverContext(accessTokenProvider: tokens, providerID: Self.providerId, vehicleID: vehicleId, navigator: navigator)
            guard let driver = GMTDRidesharingDriverAPI(driverContext: context) else { return }
            driver.vehicleReporter.locationTrackingEnabled = true
            driver.vehicleReporter.update(.online)
            host = map; api = driver
        } catch {
            NSLog("FleetEngine: could not start: \(error)") // never stops the driver working; the app's own upload carries on
        }
    }

    /// The car is no longer available: tell Fleet Engine, then stop reporting its position.
    func stop() {
        guard let driver = api else { return }
        let reporter = driver.vehicleReporter
        reporter.update(.offline)
        // The SDK sends the new state with its next update. Switching tracking off straight away stops it before that update goes, and Fleet Engine keeps saying ONLINE
        // (seen on a real run on Android), so tracking is switched off a few seconds later, unless the driver has gone online again in the meantime.
        let keep = (driver, host) // the SDK's objects stay alive until then
        api = nil; host = nil
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            if self.api == nil { reporter.locationTrackingEnabled = false }
            _ = keep
        }
    }

    /// The map view that carries Google's navigator. The navigation screen shows this very map, so while the driver is guided, Fleet Engine also sees the route and the arrival time.
    func navigationMap() -> GMSMapView {
        if let host { return host }
        if let guide { return guide }
        GoogleMapsSetup.start()
        let options = GMSMapViewOptions()
        options.frame = CGRect(x: 0, y: 0, width: 1, height: 1)
        let map = GMSMapView(options: options)
        map.isNavigationEnabled = true
        guide = map
        return map
    }

    /// Google's navigation terms are shown once, the first time. Returns whether they are accepted.
    func termsAccepted() async -> Bool {
        if GMSNavigationServices.areTermsAndConditionsAccepted() { return true }
        return await withCheckedContinuation { k in
            GMSNavigationServices.showTermsAndConditionsDialogIfNeeded(with: GMSNavigationTermsAndConditionsOptions(companyName: "9jaRide")) { accepted in k.resume(returning: accepted) }
        }
    }

    /// Gets a Fleet Engine token from our server and keeps it until a minute before it ends.
    private final class TokenSource: NSObject, GMTDAuthorization, @unchecked Sendable {
        struct Token { let value: String; let vehicleId: String; let endsAt: Date }
        private let client: ApiClient
        private let lock = NSLock()
        private var held: Token?
        init(client: ApiClient) { self.client = client }

        func fresh() async throws -> Token {
            let o = try await client.call("GET", "/driver/fleet-engine/token", auth: true)
            guard let token = o["token"]?.string, let vehicle = o["vehicleId"]?.string else { throw URLError(.badServerResponse) }
            let t = Token(value: token, vehicleId: vehicle, endsAt: Date().addingTimeInterval(TimeInterval(o["expiresInSeconds"]?.int ?? 600)))
            lock.lock(); held = t; lock.unlock()
            return t
        }

        /// The Driver SDK asks whenever it needs a token.
        func fetchToken(with authorizationContext: GMTDAuthorizationContext?, completion: @escaping GMTDAuthTokenFetchCompletionHandler) {
            lock.lock(); let current = held; lock.unlock()
            if let current, current.endsAt.timeIntervalSinceNow > 60 { completion(current.value, nil); return }
            Task { do { completion(try await self.fresh().value, nil) } catch { completion(nil, error) } }
        }
    }
}
