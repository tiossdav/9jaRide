import Foundation
import NinejaCore
import GoogleRidesharingConsumer

/// Follows one trip in Google Fleet Engine through the Consumer SDK and reports where the car is, so the rider screen can move the car by it.
///
/// It does not draw anything: the rider screen keeps its own map, and our server's own answer stays as the fallback, so a slow or missing Google answer changes
/// nothing. Google needs only a token for this one trip, which the 9jaRide server hands out. Everything here is off unless the build sets FLEET_ENGINE = YES
/// (Config/Base.xcconfig), and it is the same on Android (see FleetEngineTracker.kt).
@MainActor
final class FleetEngineTracker: NSObject {
    static let shared = FleetEngineTracker()

    static var enabled: Bool { (Bundle.main.object(forInfoDictionaryKey: "FleetEngine") as? String) == "YES" }
    private static var providerId: String { (Bundle.main.object(forInfoDictionaryKey: "FleetProviderId") as? String) ?? "jaride-mobility" }

    private var following: String?
    private var model: GMTCTripModel?
    private var onCar: ((MapPoint) -> Void)?
    private var tokens: TokenSource?
    private var started = false

    /// Called with the ride that has a driver on the way, or nil when there is none. Safe to call again and again.
    func follow(ride: String?, client: ApiClient, onCar: @escaping (MapPoint) -> Void) async {
        guard Self.enabled else { return }
        guard let ride else { stop(); return }
        guard following != ride else { return }
        stop()
        following = ride
        self.onCar = onCar
        do {
            let source = tokens ?? TokenSource(client: client)
            tokens = source
            source.ride = ride
            let first = try await source.fresh()
            if !started { GMTCServices.setAccessTokenProvider(source, providerID: Self.providerId); started = true }
            guard let trip = GMTCServices.shared().tripService.tripModel(forTripName: "providers/\(Self.providerId)/trips/\(first.tripId)") else { return }
            trip.register(self)
            model = trip
        } catch {
            NSLog("FleetEngine: could not follow: \(error)") // the screen carries on with our server's answer
            following = nil
        }
    }

    func stop() {
        model?.unregisterSubscriber(self)
        model = nil; following = nil; onCar = nil
    }

    /// Gets a Fleet Engine token for the ride from our server and keeps it until a minute before it ends.
    private final class TokenSource: NSObject, GMTCAuthorization, @unchecked Sendable {
        struct Token { let value: String; let tripId: String; let endsAt: Date }
        private let client: ApiClient
        private let lock = NSLock()
        private var held: Token?
        private var _ride = ""
        var ride: String { get { lock.lock(); defer { lock.unlock() }; return _ride } set { lock.lock(); _ride = newValue; held = nil; lock.unlock() } }
        init(client: ApiClient) { self.client = client }

        func fresh() async throws -> Token {
            let o = try await client.call("GET", "/rides/\(ride)/fleet-engine/token", auth: true)
            guard let token = o["token"]?.string, let trip = o["tripId"]?.string else { throw URLError(.badServerResponse) }
            let t = Token(value: token, tripId: trip, endsAt: Date().addingTimeInterval(TimeInterval(o["expiresInSeconds"]?.int ?? 600)))
            lock.lock(); held = t; lock.unlock()
            return t
        }

        func fetchToken(with authorizationContext: GMTCAuthorizationContext?, completion: @escaping GMTCAuthTokenFetchCompletionHandler) {
            lock.lock(); let current = held; lock.unlock()
            if let current, current.endsAt.timeIntervalSinceNow > 60 { completion(current.value, nil); return }
            Task { do { completion(try await self.fresh().value, nil) } catch { completion(nil, error) } }
        }
    }
}

extension FleetEngineTracker: GMTCTripModelSubscriber {
    nonisolated func tripModel(_ tripModel: GMTCTripModel, didUpdate vehicleLocation: GMTSVehicleLocation?) {
        guard let c = vehicleLocation?.latLng else { return }
        let p = MapPoint(c.latitude, c.longitude)
        Task { @MainActor in self.onCar?(p) }
    }
}
