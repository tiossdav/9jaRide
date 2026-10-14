import Foundation
import Observation

// MARK: - The "please wait" cover

/// Tells a screen that work is running, so it can cover itself with a "please wait" message. A second tap on the same button is ignored while it runs (the
/// work does not start twice), and the message is always cleared afterwards, whether the work succeeded or failed.
@MainActor @Observable
public final class BusyTracker {
    /// What to tell the person, or nil when nothing is running.
    public private(set) var message: String?
    private var running = 0
    public var isBusy: Bool { running > 0 }
    public init() {}

    /// Runs `work` behind the overlay. If something else is already running it is refused (returns nil) rather than started twice. Errors still reach the
    /// caller, who shows them; the overlay is gone by then.
    public func run<T>(_ text: String = "Please wait...", _ work: () async throws -> T) async rethrows -> T? {
        if running > 0 { return nil }
        running += 1
        message = text
        defer { running -= 1; if running == 0 { message = nil } }
        return try await work()
    }
}

// MARK: - Chat

public enum SendState: Equatable, Sendable { case sent, sending, failed }

/// One line of the conversation. A message still on its way has a negative `id` and a `clientId`.
public struct ChatMessage: Equatable, Identifiable, Sendable {
    public var id: Int64
    public var mine: Bool
    public var text: String
    public var atIso: String
    public var state: SendState
    public var clientId: String?
    public var error: String?
    public init(id: Int64, mine: Bool, text: String, atIso: String, state: SendState = .sent, clientId: String? = nil, error: String? = nil) {
        self.id = id; self.mine = mine; self.text = text; self.atIso = atIso; self.state = state; self.clientId = clientId; self.error = error
    }
}

/// What the server says about the conversation: the new messages, whether writing is still allowed, and the unread count.
public struct ChatPage: Equatable, Sendable {
    public var messages: [ChatMessage]
    public var open: Bool
    public var unread: Int
    public var with: String
    public init(messages: [ChatMessage], open: Bool, unread: Int, with: String) { self.messages = messages; self.open = open; self.unread = unread; self.with = with }
}

/// The chat of one active trip, for either app. It asks the server for new messages with the same "hold the request until something happens" pattern the
/// ride status uses (about three requests a minute, and a message shows at once), keeps what it has shown, marks messages read while the chat screen is open,
/// and sends with a retry. The two apps give it their own calls.
@MainActor @Observable
public final class ChatController {
    public private(set) var messages: [ChatMessage] = []
    /// Can the person write? False once the trip is over.
    public private(set) var open = true
    public private(set) var unread = 0
    public private(set) var other = ""
    /// False until the first answer arrives.
    public private(set) var loaded = false
    /// True while the phone cannot reach the server; it keeps trying.
    public private(set) var reconnecting = false
    public private(set) var screenOpen = false

    @ObservationIgnored private let fetch: @Sendable (_ after: Int64, _ waitSeconds: Int) async throws -> ChatPage
    @ObservationIgnored private let send: @Sendable (_ text: String, _ clientId: String) async throws -> ChatMessage
    @ObservationIgnored private let markRead: @Sendable (_ upTo: Int64) async throws -> Void
    /// True while the app is on screen: the phone does not ask for messages while it is in the pocket (a push notification tells it instead).
    @ObservationIgnored private let appVisible: @MainActor () -> Bool
    @ObservationIgnored private let pause: @Sendable (TimeInterval) async -> Void
    @ObservationIgnored private var rideId: String?
    @ObservationIgnored private var job: Task<Void, Never>?
    @ObservationIgnored private var lastId: Int64 = 0

    public init(
        fetch: @escaping @Sendable (Int64, Int) async throws -> ChatPage,
        send: @escaping @Sendable (String, String) async throws -> ChatMessage,
        markRead: @escaping @Sendable (Int64) async throws -> Void,
        appVisible: @escaping @MainActor () -> Bool,
        pause: @escaping @Sendable (TimeInterval) async -> Void = { try? await Task.sleep(nanoseconds: UInt64($0 * 1_000_000_000)) }
    ) {
        self.fetch = fetch; self.send = send; self.markRead = markRead; self.appVisible = appVisible; self.pause = pause
    }

    /// Starts following this trip's chat. Safe to call again for the same trip.
    public func start(_ ride: String) {
        if rideId == ride, let job, !job.isCancelled { return }
        stop()
        rideId = ride
        job = Task { [weak self] in await self?.loop(ride) }
    }

    public func stop() {
        job?.cancel(); job = nil; rideId = nil
        messages = []; lastId = 0; unread = 0; open = true; loaded = false; reconnecting = false; screenOpen = false; other = ""
    }

    private func loop(_ ride: String) async {
        var failures = 0
        while !Task.isCancelled && rideId == ride {
            if !appVisible() { await pause(1.5); continue }
            do {
                let page = try await fetch(lastId, loaded ? 20 : 0)
                if Task.isCancelled || rideId != ride { return }
                failures = 0; reconnecting = false; loaded = true
                open = page.open
                if !page.with.isEmpty { other = page.with }
                for m in page.messages {
                    if !messages.contains(where: { $0.id == m.id }) { messages.append(m) }
                    if m.id > lastId { lastId = m.id }
                }
                unread = page.unread
                if screenOpen && unread > 0 { acknowledge() }
            } catch {
                if Task.isCancelled || rideId != ride { return }
                if let e = error as? ApiException, e.status == 403 || e.status == 404 { open = false; loaded = true; return } // not this person's ride, or gone
                failures += 1; reconnecting = true
                await pause(min(2.0 * Double(failures), 10.0))
            }
        }
    }

    private func acknowledge() {
        guard let up = messages.filter({ $0.id > 0 }).map(\.id).max() else { return }
        unread = 0
        let markRead = self.markRead
        Task { try? await markRead(up) }
    }

    /// The chat screen came on screen or left it. While it is open, what arrives counts as read.
    public func screen(_ on: Bool) {
        screenOpen = on
        if on && !messages.isEmpty { acknowledge() }
    }

    public func sendText(_ text: String) {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if body.isEmpty || !open { return }
        let pending = ChatMessage(id: -Int64.random(in: 1...0x3fff_ffff_ffff), mine: true, text: body, atIso: ISO8601DateFormatter().string(from: Date()), state: .sending, clientId: UUID().uuidString)
        messages.append(pending)
        deliver(pending)
    }

    public func retry(_ m: ChatMessage) {
        guard let i = messages.firstIndex(where: { $0.clientId == m.clientId && $0.state == .failed }) else { return }
        var again = messages[i]
        again.state = .sending; again.error = nil
        messages[i] = again
        deliver(again)
    }

    private func deliver(_ p: ChatMessage) {
        guard let clientId = p.clientId else { return }
        let send = self.send
        Task { [weak self] in
            do {
                let sent = try await send(p.text, clientId)
                guard let self else { return }
                let pendingAt = self.messages.firstIndex(where: { $0.clientId == clientId && $0.state != .sent })
                let already = self.messages.contains(where: { $0.id == sent.id })
                if let pendingAt { if already { self.messages.remove(at: pendingAt) } else { self.messages[pendingAt] = sent } }
                else if !already { self.messages.append(sent) }
                if sent.id > self.lastId { self.lastId = sent.id }
            } catch {
                guard let self, let i = self.messages.firstIndex(where: { $0.clientId == clientId }) else { return }
                let e = error as? ApiException
                let why: String
                if e?.code == "chat_closed" { self.open = false; why = "Chat is closed. The trip is over." }
                else if e?.status == 429 { why = "You are sending too fast. Wait a moment." }
                else if e?.isNetwork == true { why = "No connection. Tap to try again." }
                else { why = "Not sent. Tap to try again." }
                var failed = p
                failed.state = .failed; failed.error = why
                self.messages[i] = failed
            }
        }
    }
}

private func chatMessage(_ o: JSON) -> ChatMessage {
    ChatMessage(id: o["id"]?.long ?? 0, mine: o["mine"]?.bool == true, text: o["text"]?.string ?? "", atIso: o["at"]?.string ?? "")
}

public extension ApiClient {
    /// New messages after `after`; with `waitSeconds` the server holds the answer until one arrives.
    func chatPage(rideId: String, after: Int64, waitSeconds: Int) async throws -> ChatPage {
        let o = try await call("GET", "/rides/\(rideId)/messages?after=\(after)&wait=\(waitSeconds)", auth: true, patient: waitSeconds > 0)
        return ChatPage(messages: (o["messages"]?.array ?? []).map(chatMessage), open: o["open"]?.bool != false, unread: o["unread"]?.int ?? 0, with: o["with"]?.string ?? "")
    }

    /// Sends one message. `clientId` makes a retry safe: the same id is stored once.
    func chatSend(rideId: String, text: String, clientId: String) async throws -> ChatMessage {
        chatMessage(try await call("POST", "/rides/\(rideId)/messages", body: ["text": .string(text), "clientId": .string(clientId)], auth: true))
    }

    func chatRead(rideId: String, upTo: Int64) async throws {
        try await call("POST", "/rides/\(rideId)/messages/read", body: ["upTo": .num(upTo)], auth: true)
    }
}

// MARK: - Changing the drop-off during a trip

/// One change of drop-off during a trip. It is the same trip with a new end point: the pickup and the trip itself stay as they were. `remainingDistanceM`
/// and `remainingDurationS` are what is left to drive from where the driver was when the change was made.
public struct DestinationChange: Equatable, Identifiable, Sendable {
    public var id: String
    public var oldAddress: String?
    public var newPoint: MapPoint
    public var newAddress: String?
    public var remainingDistanceM: Int
    public var remainingDurationS: Int
    /// True when the road route could not be worked out and these numbers are a straight-line guess.
    public var estimated: Bool
    /// What the change did to the expected fare; below zero when the new place is closer.
    public var deltaExpectedKobo: Kobo
    public init(id: String, oldAddress: String?, newPoint: MapPoint, newAddress: String?, remainingDistanceM: Int, remainingDurationS: Int, estimated: Bool, deltaExpectedKobo: Kobo) {
        self.id = id; self.oldAddress = oldAddress; self.newPoint = newPoint; self.newAddress = newAddress
        self.remainingDistanceM = remainingDistanceM; self.remainingDurationS = remainingDurationS; self.estimated = estimated; self.deltaExpectedKobo = deltaExpectedKobo
    }
}

public func parseDestinationChange(_ o: JSON?) -> DestinationChange? {
    guard let o, let at = o["newDropoff"], at.object != nil, let id = o["id"]?.string else { return nil }
    return DestinationChange(
        id: id, oldAddress: o["oldAddress"]?.string, newPoint: MapPoint(at["lat"]?.double ?? 0, at["lng"]?.double ?? 0), newAddress: at["address"]?.string,
        remainingDistanceM: o["remainingDistanceM"]?.int ?? 0, remainingDurationS: o["remainingDurationS"]?.int ?? 0, estimated: o["routeSource"]?.string == "estimate",
        deltaExpectedKobo: o["deltaExpectedKobo"]?.long ?? 0
    )
}

public func parseDestinationChanges(_ a: JSON?) -> [DestinationChange] { (a?.array ?? []).compactMap { parseDestinationChange($0) } }

public extension ApiClient {
    /// The rider asks for a new drop-off. Nil when the place chosen is where the trip is already going.
    func changeDestination(rideId: String, place: Place) async throws -> DestinationChange? {
        let answer = try await call("PUT", "/rides/\(rideId)/destination", body: ["lat": .number(place.point.lat), "lng": .number(place.point.lng), "address": .string(String(place.address.prefix(200)))], auth: true)
        guard answer["changed"]?.bool == true || answer["changed"]?.string == "true" else { return nil }
        return parseDestinationChange(answer["change"])
    }
}

/// What a screen needs for changing the drop-off, the same in both apps: whether the picker is open, the work in progress, and a notice when the drop-off
/// changes (to the rider as a confirmation, to the driver so they know to follow the new route). The app feeds it every ride update with `observe`.
@MainActor @Observable
public final class DestinationController {
    public var picking = false
    public private(set) var error: String?
    /// The change to tell the person about, until they close it.
    public private(set) var notice: DestinationChange?
    @ObservationIgnored private var seen: String?
    @ObservationIgnored private let client: () -> ApiClient
    @ObservationIgnored private let rideId: () -> String?
    @ObservationIgnored private let busy: BusyTracker
    @ObservationIgnored private let onChanged: (DestinationChange) -> Void

    /// `onChanged` is called once the destination has changed (by this rider, or seen by the driver), so the app can redraw the route and the fare.
    public init(client: @escaping () -> ApiClient, rideId: @escaping () -> String?, busy: BusyTracker, onChanged: @escaping (DestinationChange) -> Void) {
        self.client = client; self.rideId = rideId; self.busy = busy; self.onChanged = onChanged
    }

    /// The ride was read again. The first read only learns where things stand; a later change of version is a change to announce.
    public func observe(version: String, changes: [DestinationChange]) {
        let before = seen
        seen = version
        guard let before, before != version else { return }
        if let c = changes.first(where: { $0.id == version }) { notice = c; onChanged(c) }
    }

    public func dismiss() { notice = nil; error = nil }
    public func clear() { notice = nil; error = nil; picking = false; seen = nil }

    /// The rider chose a place. The server works out the route from the driver's position, so nothing more is sent.
    public func change(_ place: Place) async {
        guard let id = rideId() else { return }
        error = nil
        let api = client()
        do {
            _ = try await busy.run("Please wait while the destination is being updated...") {
                let change = try await api.changeDestination(rideId: id, place: place)
                picking = false
                if let change { seen = change.id; notice = change; onChanged(change) }
                else { error = "That is where the trip is already going." }
            }
        } catch let e as ApiException {
            error = e.message.isEmpty ? "We could not change the destination. Please try again." : e.message
        } catch {
            self.error = "We could not change the destination. Please try again."
        }
    }
}
