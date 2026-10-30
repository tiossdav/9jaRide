import Foundation
import Observation
import NinejaCore

/// One position reading, stamped with when the phone took it (not when it is sent).
public struct Fix: Equatable, Sendable {
    public var lat: Double
    public var lng: Double
    public var accuracyM: Double?
    public var speedKmh: Double?
    public var mock: Bool
    public var recordedAtMs: Int64
    public init(lat: Double, lng: Double, accuracyM: Double?, speedKmh: Double?, mock: Bool, recordedAtMs: Int64) {
        self.lat = lat; self.lng = lng; self.accuracyM = accuracyM; self.speedKmh = speedKmh; self.mock = mock; self.recordedAtMs = recordedAtMs
    }
}

func isoMs(_ ms: Int64) -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f.string(from: Date(timeIntervalSince1970: Double(ms) / 1000))
}

/// Readings waiting to be sent. They are written to a file first and removed only after the server accepts them, so a dead zone, a killed app or a reboot loses
/// nothing. Capped at 5,000 readings and 24 hours: older ones would be refused by the server anyway.
public final class LocationQueue: @unchecked Sendable {
    public static let maxPoints = 5000
    public static let maxAgeMs: Int64 = 24 * 3_600_000

    private let file: URL
    private let lock = NSLock()

    public init(file: URL) {
        self.file = file
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    }

    /// How many readings are in the file, remembered so adding one does not have to read the whole file.
    private var count: Int?

    private func lines() -> [String] {
        guard let data = try? Data(contentsOf: file), let text = String(data: data, encoding: .utf8) else { return [] }
        return text.split(separator: "\n").map(String.init).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    }

    private func known() -> Int {
        if let c = count { return c }
        let c = lines().count
        count = c
        return c
    }

    private func write(_ all: [String]) {
        count = all.count
        if all.isEmpty { try? FileManager.default.removeItem(at: file); return }
        try? Data((all.joined(separator: "\n") + "\n").utf8).write(to: file, options: .atomic)
    }

    /// Adds one reading to the end of the file. (Only when the file has grown past its limit is it rewritten.)
    public func add(_ fix: Fix) {
        lock.lock(); defer { lock.unlock() }
        let n = known()
        let line = Data((Self.encode(fix) + "\n").utf8)
        if !FileManager.default.fileExists(atPath: file.path) { FileManager.default.createFile(atPath: file.path, contents: nil) }
        if let h = try? FileHandle(forWritingTo: file) {
            _ = try? h.seekToEnd()
            try? h.write(contentsOf: line)
            try? h.close()
            count = n + 1
        }
        if (count ?? 0) > Self.maxPoints { write(Array(lines().suffix(Self.maxPoints))) }
    }

    public func size() -> Int { lock.lock(); defer { lock.unlock() }; return known() }

    /// The oldest `n` readings, as the lines to send and as a count to remove after a successful upload.
    public func peek(_ n: Int) -> [String] { lock.lock(); defer { lock.unlock() }; return Array(lines().prefix(n)) }

    public func drop(_ n: Int) { lock.lock(); defer { lock.unlock() }; write(Array(lines().dropFirst(n))) }

    /// The JSON the server expects for one point of POST /driver/location/batch.
    public static func encode(_ f: Fix) -> String {
        var o: [String: JSON] = ["lat": .number(f.lat), "lng": .number(f.lng), "recordedAt": .string(isoMs(f.recordedAtMs))]
        if let a = f.accuracyM { o["accuracyM"] = .number(a) }
        if let s = f.speedKmh { o["speedKmh"] = .number(s) }
        if f.mock { o["mockLocation"] = true }
        return JSON.object(o).text
    }

    /// Recorded-at of a stored line, to drop readings the server would refuse for being over a day old.
    public static func recordedAt(_ line: String) -> Int64? {
        guard let json = JSON(parsing: line), let d = parseIso(json["recordedAt"]?.string) else { return nil }
        return Int64(d.timeIntervalSince1970 * 1000)
    }
}

/// What the driver can be told about location sharing. Read by the Home screen.
@MainActor @Observable
public final class SharingStatus {
    /// True while sharing is running and following the phone.
    public var running = false
    /// Readings taken but not yet accepted by the server.
    public var pending = 0
    public var lastUploadAtMs: Int64?
    /// A plain-words reason sharing is not working right now, or nil when all is well.
    public var problem: String?
    /// The newest good position, so the screens need not ask the phone for one of their own while sharing is running.
    public var last: MapPoint?
    /// Set when sharing had to stop and the driver must be told why (and shown as offline). The screen clears it.
    public var stoppedReason: String?
    public init() {}
}

/// Where the "online" and "on a trip" flags are kept, so a restarted app picks up where it was.
public struct OnlineFlags {
    let defaults: UserDefaults
    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }
    public var online: Bool { get { defaults.bool(forKey: "driver_online") } nonmutating set { defaults.set(newValue, forKey: "driver_online") } }
    public var onTrip: Bool { get { defaults.bool(forKey: "driver_on_trip") } nonmutating set { defaults.set(newValue, forKey: "driver_on_trip") } }
}

/// Keeps sharing the driver's position, and waiting for bookings, while they are online, with the screen off or the app in the background.
///
/// The phone (the app target) feeds it readings with `accept`. Each goes into a file-backed queue; every 15 seconds while waiting (5 on a trip), or as soon as
/// the phone is back online, up to 100 readings are sent to POST /driver/location/batch and removed only once the server accepts them. A car parked at the
/// kerb reports nothing new, so a "heartbeat" re-sends the last good position; after three minutes without a real reading it stops, so a driver whose GPS has
/// died does not look online. A second loop holds a request open for bookings (about three requests a minute) and hands each offer to `onOffer`.
@MainActor
public final class OnlineSharing {
    public static let batch = 100
    public static let maxAccuracyM = 100.0
    static let stopCodes: Set<String> = ["other_device", "no_active_vehicle", "agreement_pending"]

    private let client: ApiClient
    private let queue: LocationQueue
    public let status: SharingStatus
    private let flags: OnlineFlags
    private let pause: (TimeInterval) async -> Void
    private let now: () -> Int64
    /// Called with each offer the server holds for this driver (nil when there is none).
    public var onOffer: (ServerOffer?) -> Void = { _ in }
    /// Called when the server's answer means this phone cannot be online (so the screen shows offline, with the reason).
    public var onStopped: (String) -> Void = { _ in }

    private var uploadJob: Task<Void, Never>?
    private var offerJob: Task<Void, Never>?
    private var lastGood: Fix?
    /// Until this moment (set when the driver taps "go online"), being refused as "online on another phone" means: claim again.
    private var takeOverUntil: Int64 = 0
    public private(set) var tripMode: Bool

    public init(client: ApiClient, queue: LocationQueue, status: SharingStatus, flags: OnlineFlags = OnlineFlags(), pause: @escaping (TimeInterval) async -> Void = { try? await Task.sleep(nanoseconds: UInt64($0 * 1_000_000_000)) },
                now: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }) {
        self.client = client; self.queue = queue; self.status = status; self.flags = flags; self.pause = pause; self.now = now
        self.tripMode = flags.onTrip
    }

    public var isOnline: Bool { flags.online }

    /// The driver is online: remember it, and start the loops. The phone starts feeding readings separately.
    public func start(takeOver: Bool = false) {
        if takeOver { takeOverUntil = now() + 20_000 }
        flags.online = true
        status.running = true
        if uploadJob == nil { uploadJob = Task { [weak self] in await self?.uploadLoop() } }
        if offerJob == nil { offerJob = Task { [weak self] in await self?.watchOffers() } }
    }

    public func stop() {
        flags.online = false
        uploadJob?.cancel(); offerJob?.cancel(); uploadJob = nil; offerJob = nil
        status.running = false; status.problem = nil
        onOffer(nil)
    }

    /// Whether the driver is on a trip (fast, exact position) or waiting (slow, cheap).
    public func setTripMode(_ on: Bool) { tripMode = on; flags.onTrip = on }

    /// One position reading from the phone.
    public func accept(_ f: Fix) {
        if let a = f.accuracyM, a > Self.maxAccuracyM { return }
        if !f.mock { lastGood = f; status.last = MapPoint(f.lat, f.lng) }
        queue.add(f)
        status.pending = queue.size()
    }

    /// Waits for a booking while the driver is online. The server holds each request open until an offer arrives (or 20 seconds pass), so the phone makes
    /// about three requests a minute instead of twenty, and still hears of a booking at once.
    private func watchOffers() async {
        while !Task.isCancelled {
            // On a trip the server has nothing to offer until the driver is within 1 km of where it ends: then it may offer one more ride, so the asking goes on
            do {
                let started = now()
                let offer = parseOffer(try await client.call("GET", "/driver/offer?wait=20", auth: true, patient: true))
                if Task.isCancelled { return }
                onOffer(offer)
                if offer != nil { await pause(2) } // an offer is there already, so the server answers at once: look again in a moment, not in a tight loop
                else if now() - started < 1_000 { await pause(2) } // the server answered instantly with nothing: do not spin
            } catch {
                if Task.isCancelled { return }
                await pause(8) // offline for a moment: try again shortly
            }
        }
    }

    /// Sends what is queued. Never gives up: a network error just waits and tries again.
    private func uploadLoop() async {
        var failures = 0
        while !Task.isCancelled {
            let every: TimeInterval = tripMode ? 5 : 15
            await pause(failures == 0 ? every : min(every * Double(1 << min(failures, 3)), 120))
            if Task.isCancelled { return }
            heartbeat()
            do {
                try await flush()
                failures = 0
            } catch let e as ApiException {
                failures += 1
                // These are not hiccups: the server has said this phone cannot be online, so stop and say why rather than look online.
                // Just after the driver tapped "go online" the phone's takeover may not have reached the server before this report did.
                // Claim again, once, and carry on: the driver asked for this phone to be the online one.
                if e.code == "other_device" && now() < takeOverUntil { _ = try? await client.call("POST", "/driver/online", body: [:], auth: true); continue }
                if (e.code.map { Self.stopCodes.contains($0) } ?? false) || e.status == 403 { stopBecause(e.message); return }
                if e.isNetwork { status.problem = "No connection. Your location will be sent when you are back online." }
                else if e.status == 401 { status.problem = "Please sign in again." }
                else if e.code == "no_active_vehicle" { status.problem = "You need an approved vehicle to receive trips." }
                else { status.problem = e.message }
            } catch { failures += 1 }
        }
    }

    /// A car parked at the kerb reports nothing new, but the server must still see the driver as online. When nothing is queued and the last good position is
    /// fresh enough to trust, it is sent again with the time now. After three minutes without a real fix it stops, so a driver whose GPS has died does not look online.
    func heartbeat() {
        let t = now()
        guard let g = lastGood, t - g.recordedAtMs <= 180_000 else {
            status.problem = "Waiting for your location. Move to an open area or turn on Wi-Fi." // no usable position for three minutes
            return
        }
        if status.problem?.hasPrefix("Waiting for your location") == true { status.problem = nil }
        if queue.size() > 0 { return }
        var again = g; again.recordedAtMs = t
        queue.add(again)
        status.pending = queue.size()
    }

    /// Ends sharing: the driver is shown as offline in the app, with the reason.
    private func stopBecause(_ reason: String) {
        flags.online = false
        status.stoppedReason = reason
        status.running = false
        uploadJob?.cancel(); offerJob?.cancel(); uploadJob = nil; offerJob = nil
        onOffer(nil)
        onStopped(reason)
    }

    /// Sends the readings kept on the phone now, if the network allows, so the server has the whole route before it prices a trip. Gives up quietly after 6 seconds.
    public func sendSavedReadings() async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask { try? await self.flush() }
            group.addTask { try? await Task.sleep(nanoseconds: 6_000_000_000) }
            await group.next()
            group.cancelAll()
        }
    }

    func flush() async throws {
        let cutoff = now() - LocationQueue.maxAgeMs + 60_000
        while true {
            let lines = queue.peek(Self.batch)
            if lines.isEmpty { break }
            // Readings the server would refuse for being over 24 hours old are not worth sending.
            let fresh = lines.filter { (LocationQueue.recordedAt($0) ?? 0) >= cutoff }
            if fresh.isEmpty { queue.drop(lines.count); continue }
            let points = fresh.compactMap { JSON(parsing: $0) }
            do {
                try await client.call("POST", "/driver/location/batch", body: ["points": .array(points)], auth: true)
            } catch let e as ApiException {
                // A rejected batch (400) would block everything behind it forever, so it is dropped. Anything else is retried.
                if e.status == 400 { queue.drop(lines.count); continue }
                throw e
            }
            queue.drop(lines.count)
            status.lastUploadAtMs = now()
            status.problem = nil
            status.pending = queue.size()
            if lines.count < Self.batch { break }
        }
        status.pending = queue.size()
    }
}
