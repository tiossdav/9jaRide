import Foundation
import Observation

/// Loads something a screen is waiting for and, when it fails (no connection, the server busy or waking up), asks again by itself:
/// first after 1.5 s, then a little longer each time, never more than 15 s apart. The screen shows a skeleton meanwhile, never a
/// "Try again" button. It stops when `wanted` turns false (the screen was closed, the app went to the background), when the task is
/// cancelled, or when the answer can never come (signed out, not this person's), and then returns nil.
@MainActor
public func loadUntilDone<T>(wanted: @MainActor () -> Bool = { true }, _ block: @MainActor () async throws -> T) async -> T? {
    var wait: Double = 1.5
    while wanted() && !Task.isCancelled {
        do {
            return try await block()
        } catch let e as ApiException {
            if e.status == 401 || e.status == 403 { return nil }
        } catch {
            if Task.isCancelled { return nil }
        }
        try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
        wait = min(wait * 2, 15)
    }
    return nil
}

/// One list or page on a screen: `loaded` turns true at the first answer, and until then the screen shows a skeleton. Asking again
/// while a load is still going does not start a second one.
@MainActor @Observable
public final class AutoLoad {
    public private(set) var loaded = false
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private let wanted: @MainActor () -> Bool

    public init(wanted: @escaping @MainActor () -> Bool = { true }) { self.wanted = wanted }

    public func load(_ block: @escaping @MainActor () async throws -> Void) {
        if running { return }
        running = true
        task = Task { [weak self] in
            let done = await loadUntilDone(wanted: { self?.wanted() ?? false }, block) != nil
            guard let self else { return }
            self.running = false
            if done && !Task.isCancelled { self.loaded = true }
        }
    }

    /// Forgets what was loaded (signing out), so the next person sees a skeleton, not the last person's list.
    public func reset() { task?.cancel(); task = nil; running = false; loaded = false }

    @ObservationIgnored private var running = false
}
