import Foundation
import NinejaCore

/// One finished piece of a trip's audio waiting on the phone: the audio file and the small details file beside it.
public struct PendingPiece: Equatable, Sendable {
    public var audio: URL
    public var details: URL
    public var rideId: String
    public var segmentNo: Int
    public var startedAtMs: Int64
    public var endedAtMs: Int64
}

/// Where trip audio waits to be sent, and how a finished piece is saved. The recorder (AVFoundation, in the app) writes a ".part" file, and when a piece is done it
/// calls `finish`, which renames it and writes the details file LAST: a piece without a details file is never sent, so a half-saved piece cannot be mistaken
/// for a whole one.
public final class RecordingStore: @unchecked Sendable {
    public let folder: URL
    private let defaults: UserDefaults

    public init(folder: URL, defaults: UserDefaults = .standard) {
        self.folder = folder; self.defaults = defaults
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    /// The file a new piece of this trip is recorded into.
    public func partFile(rideId: String, segmentNo: Int) -> URL {
        let dir = folder.appendingPathComponent(rideId, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("seg-\(segmentNo).m4a.part")
    }

    /// Pieces are numbered per trip from a counter kept on the phone, so a restarted app carries on after the last piece instead of repeating numbers.
    public func nextSegmentNo(rideId: String) -> Int {
        let key = "trip_audio_next_\(rideId)"
        let n = defaults.integer(forKey: key)
        defaults.set(n + 1, forKey: key)
        return n
    }

    /// Saves a finished piece so it can be sent. A piece with almost no sound (a recorder that never really started) is thrown away. Returns true when kept.
    @discardableResult
    public func finish(part: URL, rideId: String, segmentNo: Int, startedAtMs: Int64, endedAtMs: Int64) -> Bool {
        let size = (try? FileManager.default.attributesOfItem(atPath: part.path)[.size] as? Int) ?? 0
        if size < 2_000 { try? FileManager.default.removeItem(at: part); return false }
        let done = URL(fileURLWithPath: String(part.path.dropLast(".part".count)))
        try? FileManager.default.removeItem(at: done)
        do { try FileManager.default.moveItem(at: part, to: done) } catch { try? FileManager.default.removeItem(at: part); return false }
        let details: JSON = ["rideId": .string(rideId), "segmentNo": .number(Double(segmentNo)), "startedAtMs": .number(Double(startedAtMs)), "endedAtMs": .number(Double(endedAtMs))]
        do { try details.encoded().write(to: URL(fileURLWithPath: done.path + ".json"), options: .atomic) } catch { return false }
        return true
    }

    /// Everything waiting, oldest first.
    public func pending() -> [PendingPiece] {
        guard let walk = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: nil) else { return [] }
        var out: [PendingPiece] = []
        for case let url as URL in walk where url.lastPathComponent.hasSuffix(".json") {
            let audio = URL(fileURLWithPath: String(url.path.dropLast(".json".count)))
            guard let data = try? Data(contentsOf: url), let j = JSON(parsing: data), let ride = j["rideId"]?.string, let no = j["segmentNo"]?.int,
                  let start = j["startedAtMs"]?.long, let end = j["endedAtMs"]?.long else { continue }
            if !FileManager.default.fileExists(atPath: audio.path) { try? FileManager.default.removeItem(at: url); continue }
            out.append(PendingPiece(audio: audio, details: url, rideId: ride, segmentNo: no, startedAtMs: start, endedAtMs: end))
        }
        return out.sorted { $0.startedAtMs < $1.startedAtMs }
    }

    func discard(_ p: PendingPiece) {
        try? FileManager.default.removeItem(at: p.audio); try? FileManager.default.removeItem(at: p.details)
    }

    /// Removes half-finished files left by a crash (no details file): they cannot be played or sent.
    public func cleanOrphans(now: Date = Date()) {
        guard let walk = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        for case let url as URL in walk where url.lastPathComponent.hasSuffix(".part") {
            let modified = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            if now.timeIntervalSince(modified) > 60 { try? FileManager.default.removeItem(at: url) }
        }
    }
}

/// Sends the recorded pieces to the server, one at a time, oldest first. A piece is deleted from the phone only after the server has said it has it (or has said
/// it will never take it). If the network is down the piece simply stays and is tried again later: when the next piece finishes, when the trip ends, and whenever
/// the app starts. Only one send runs at a time, so a piece can never go twice from this phone.
public final class RecordingUploader: @unchecked Sendable {
    private let store: RecordingStore
    private let client: ApiClient
    private let gate = AsyncGate()
    private let now: () -> Int64

    public init(store: RecordingStore, client: ApiClient, now: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }) { self.store = store; self.client = client; self.now = now }

    /// Tries to send everything waiting. True when nothing is left to send (or nothing could ever be sent); false when something should be tried again.
    public func drain() async -> Bool {
        await gate.acquire()
        defer { gate.release() }
        var allSent = true
        for p in store.pending() {
            if RecordingRules.isStale(fileAgeMs: now() - p.endedAtMs) { store.discard(p); continue }
            guard let bytes = try? Data(contentsOf: p.audio) else { store.discard(p); continue }
            do {
                _ = try await client.upload("/driver/rides/\(p.rideId)/recordings", data: bytes, filename: "part-\(p.segmentNo).m4a", mime: "audio/mp4",
                                            fields: ["segmentNo": String(p.segmentNo), "startedAt": isoMs(p.startedAtMs), "endedAt": isoMs(p.endedAtMs)])
                store.discard(p)
            } catch let e as ApiException {
                if RecordingRules.permanent(status: e.status, code: e.code) { store.discard(p) } else { allSent = false }
            } catch { allSent = false }
        }
        return allSent
    }
}

/// One at a time, without blocking a thread.
final class AsyncGate: @unchecked Sendable {
    private let lock = NSLock()
    private var locked = false
    private var waiters: [CheckedContinuation<Void, Never>] = []
    func acquire() async {
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            lock.lock()
            if !locked { locked = true; lock.unlock(); c.resume() } else { waiters.append(c); lock.unlock() }
        }
    }
    func release() {
        lock.lock()
        if waiters.isEmpty { locked = false; lock.unlock() } else { let n = waiters.removeFirst(); lock.unlock(); n.resume() }
    }
}
