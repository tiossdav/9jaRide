import Foundation
import Observation

// MARK: - The phone's position

/// What the phone has to provide for position: the apps implement this with CoreLocation, tests with a pretend. Nothing here knows about CoreLocation.
@MainActor
public protocol LocationSource: AnyObject {
    /// True once the person has allowed location (while using the app or always).
    var hasPermission: Bool { get }
    /// Starts delivering readings (GPS and network) until `stop`. The first call may deliver a remembered position.
    func start(_ onReading: @escaping @MainActor (Reading) -> Void)
    func stop()
}

/// Follows the phone's position while the app is on screen, for maps, using `shouldReplace` to decide which reading to believe. Does nothing until location
/// permission has been given. (The driver app's sharing while the app is in the background is separate: see DriverKit.)
@MainActor @Observable
public final class DeviceLocation {
    /// Where the phone is, or nil until the first reading. Screens redraw when it changes.
    public private(set) var point: MapPoint?
    public private(set) var accuracyM: Double?
    @ObservationIgnored private var fix: Reading?
    @ObservationIgnored private var running = false
    @ObservationIgnored private let source: LocationSource
    @ObservationIgnored private let clock: () -> Int64

    public init(source: LocationSource, clock: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }) { self.source = source; self.clock = clock }

    public var hasPermission: Bool { source.hasPermission }

    public func start() {
        if running || !source.hasPermission { return }
        running = true
        source.start { [weak self] reading in self?.accept(reading) }
    }

    public func stop() { if running { source.stop() }; running = false }

    /// A remembered position is only a starting point, and only if it is recent: one from an hour ago is where the phone WAS.
    public func accept(_ r: Reading) {
        let now = clock()
        if point == nil && now - r.takenAtMs > maxRememberedAgeMs { return }
        guard shouldReplace(fix, r, now: now) else { return }
        fix = r
        point = MapPoint(r.lat, r.lng)
        accuracyM = r.accuracyM
    }
}

// MARK: - Quick comments, reports

/// The quick comments offered after a trip, by the number of stars. The same lists serve riders rating drivers and drivers rating riders, so what staff read
/// in the admin portal is comparable.
public enum QuickComments {
    private static let byStars: [Int: [String]] = [
        5: ["Great service", "Excellent driver", "Very polite", "Smooth ride", "Arrived on time", "Clean vehicle"],
        4: ["Good service", "Friendly driver", "Comfortable ride", "Arrived on time", "Good experience"],
        3: ["Average experience", "Ride was okay", "Could be improved", "Service was satisfactory"],
        2: ["Driver was late", "Vehicle could be cleaner", "Ride could be better", "Service needs improvement"],
        1: ["Very poor service", "Driver was late", "Unprofessional behaviour", "Vehicle was not satisfactory", "Safety concern"],
    ]

    /// What a driver can say about a rider: the same five levels, worded for a passenger.
    private static let riderByStars: [Int: [String]] = [
        5: ["Great passenger", "Very polite", "Respectful", "Ready on time", "Easy pickup"],
        4: ["Good passenger", "Friendly", "Ready on time", "Pleasant ride", "Good experience"],
        3: ["Average experience", "Slight delay at pickup", "Could be more courteous", "Ride was okay"],
        2: ["Late to the pickup", "Impolite", "Changed the destination", "Service needs improvement"],
        1: ["Very poor behaviour", "Unsafe or aggressive", "Refused to pay", "Damaged the vehicle", "Safety concern"],
    ]

    /// The quick comments for this many stars. `ofRider` is true when a driver is rating a rider.
    public static func forStars(_ stars: Int, ofRider: Bool = false) -> [String] { (ofRider ? riderByStars : byStars)[min(5, max(1, stars))] ?? [] }

    /// When the stars change, comments that belong to another level are dropped.
    public static func keep(stars: Int, selected: Set<String>, ofRider: Bool = false) -> Set<String> { selected.filter { forStars(stars, ofRider: ofRider).contains($0) } }

    public static let maxComment = 500
    public static let thanks = "Thank you for your feedback! Your response helps us improve 9jaRide."
}

/// What a report is about. The first word is what the server stores; the second is what the person reads.
public let reportTopics: [(code: String, label: String)] = [("trip", "A trip"), ("payment", "Money or payments"), ("safety", "Safety"), ("account", "My account"), ("app", "The app"), ("other", "Something else")]

/// A report already sent, as the person sees it: its code, whether it is sorted, and what staff said.
public struct MyReport: Equatable, Identifiable, Sendable {
    public var code: String
    public var topic: String
    public var message: String
    public var status: String
    public var resolution: String?
    public var id: String { code }
    public init(code: String, topic: String, message: String, status: String, resolution: String?) { self.code = code; self.topic = topic; self.message = message; self.status = status; self.resolution = resolution }
}

public extension ApiClient {
    func reportProblem(key: String, topic: String, message: String, rideId: String? = nil) async throws {
        var body: [String: JSON] = ["topic": .string(topic), "message": .string(message)]
        if let rideId { body["rideId"] = .string(rideId) }
        try await call("POST", "/support/tickets", body: .object(body), auth: true, headers: ["Idempotency-Key": key])
    }

    func myReports() async throws -> [MyReport] {
        try await call("GET", "/support/tickets", auth: true).items().map {
            MyReport(code: $0["code"]?.string ?? "", topic: $0["topic"]?.string ?? "", message: $0["message"]?.string ?? "", status: $0["status"]?.string ?? "OPEN", resolution: $0["resolution"]?.string)
        }
    }

    /// The SOS alert. One key per attempt, reused on a retry, so a bad connection never sends two.
    func sos(key: String, at: MapPoint?) async throws -> Bool {
        var body: [String: JSON] = [:]
        if let at { body["location"] = ["lat": .number(at.lat), "lng": .number(at.lng)] }
        let o = try await call("POST", "/sos", body: .object(body), auth: true, headers: ["Idempotency-Key": key])
        return o["stored"]?.bool == true || o["stored"]?.string == "true"
    }
}

// MARK: - Small shared helpers

/// "+234" + the 11 digits people type without their leading 0.
public func internationalPhone(_ digits: String) -> String { "+234" + digits.dropFirst() }

public func onlyDigits(_ s: String, max: Int) -> String { String(s.filter { $0.isASCII && $0.isNumber }.prefix(max)) }

public func isValidNigerianPhone(_ digits: String) -> Bool { digits.count == 11 && digits.hasPrefix("0") }

/// "0803 *** 0010" for the code screen.
public func maskedPhone(_ digits: String) -> String { digits.count == 11 ? String(digits.prefix(3)) + " *** " + String(digits.suffix(4)) : digits }

/// A new key for a request that must happen once, however many times it is retried.
public func newIdempotencyKey() -> String { UUID().uuidString }

/// Turns a failed call into a sentence the person can act on.
public func words(_ e: ApiException, fallback: String = "Something went wrong. Please try again.") -> String {
    if e.isNetwork { return e.message }
    if e.status >= 500 { return fallback }
    return e.message
}

/// Nigeria's clock (always UTC+1, no daylight saving), used for scheduling rides.
public let nigeriaTime = TimeZone(identifier: "Africa/Lagos") ?? TimeZone(secondsFromGMT: 3600)!

public var nigeriaCalendar: Calendar {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = nigeriaTime
    c.firstWeekday = 2
    return c
}

/// A time as the server writes and reads it: 2026-10-15T07:00:00Z.
public func isoString(_ d: Date) -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return f.string(from: d)
}

public func parseIso(_ s: String?) -> Date? {
    guard let s else { return nil }
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = f.date(from: s) { return d }
    f.formatOptions = [.withInternetDateTime]
    return f.date(from: s)
}

/// A value shared between the screens and background work, safe to read from either.
public final class LockedBox<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: T
    public init(_ value: T) { stored = value }
    public var value: T {
        get { lock.lock(); defer { lock.unlock() }; return stored }
        set { lock.lock(); stored = newValue; lock.unlock() }
    }
}
