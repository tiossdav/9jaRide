import Foundation

// MARK: - Which position reading is believed

/// One position reading and how trustworthy it is.
public struct Reading: Equatable, Sendable {
    public var lat: Double
    public var lng: Double
    public var accuracyM: Double?
    /// When the reading was taken, in milliseconds since 1970 (the phone's clock).
    public var takenAtMs: Int64
    public var fromGps: Bool
    public init(lat: Double, lng: Double, accuracyM: Double?, takenAtMs: Int64, fromGps: Bool) {
        self.lat = lat; self.lng = lng; self.accuracyM = accuracyM; self.takenAtMs = takenAtMs; self.fromGps = fromGps
    }
}

/// A remembered position older than this is not shown as "where you are".
public let maxRememberedAgeMs: Int64 = 5 * 60_000
private let gpsPreferredMs: Int64 = 20_000

/// Whether a new reading should replace the current one. The phone offers GPS and network readings; a network reading can be hundreds of metres or
/// kilometres off, so it must not overwrite a good GPS reading that is still fresh. Otherwise: the first reading is taken; a reading that is clearly older
/// than the current one is ignored; GPS replaces network; a network reading replaces a GPS one only once that has gone stale; and between two of the same
/// kind the one that is newer and not less accurate wins.
public func shouldReplace(_ current: Reading?, _ candidate: Reading, now: Int64) -> Bool {
    if !candidate.lat.isFinite || !candidate.lng.isFinite || abs(candidate.lat) > 90 || abs(candidate.lng) > 180 { return false }
    guard let current else { return true }
    if candidate.takenAtMs < current.takenAtMs { return false }
    let currentFresh = now - current.takenAtMs <= gpsPreferredMs
    if current.fromGps && !candidate.fromGps { return !currentFresh }
    if !current.fromGps && candidate.fromGps { return true }
    let better = (candidate.accuracyM ?? .greatestFiniteMagnitude) <= (current.accuracyM ?? .greatestFiniteMagnitude)
    return better || !currentFresh
}

// MARK: - Trip audio rules

/// The rules for trip audio that do not depend on the phone, kept apart so they can be tested: how long a piece is, when a failed upload is given up on, how
/// long to wait before trying again, and when a leftover file is thrown away.
public enum RecordingRules {
    /// A trip is recorded in pieces of this length, so a lost or failed piece costs ten minutes, not a whole trip.
    public static let segmentMs: Int64 = 10 * 60_000
    /// Audio that has not reached the server after this long is deleted from the phone.
    public static let keepUnsentMs: Int64 = 3 * 24 * 3600_000

    /// Whether the server's answer means this piece will never be accepted, so keeping it only wastes space. Not permanent: no connection (0), signed out (401),
    /// timeouts, too many requests (408, 429), server trouble (5xx), and a missing agreement, which the driver can fix and then the piece goes through.
    public static func permanent(status: Int, code: String?) -> Bool {
        if status == 403 { return code == "arrival_not_confirmed" || code == "before_arrival" || code == nil }
        if (400...499).contains(status) { return status != 401 && status != 408 && status != 429 }
        return false
    }

    /// Wait before the next try: 15 s, 30 s, 1 min, 2 min, then every 5 minutes.
    public static func retryDelayMs(attempt: Int) -> Int64 {
        switch attempt {
        case ..<1: return 15_000
        case 1: return 30_000
        case 2: return 60_000
        case 3: return 120_000
        default: return 300_000
        }
    }

    public static func isStale(fileAgeMs: Int64) -> Bool { fileAgeMs > keepUnsentMs }

    /// Recording needs the server to have it switched on AND this driver to have agreed to the current notice.
    public static func allowed(enabled: Bool, accepted: Bool) -> Bool { enabled && accepted }
}

// MARK: - Wallet top-ups

/// Where a wallet top-up stands, as Paystack confirmed it to the server. Only `success` means the money is in the wallet.
public enum TopUpState: CaseIterable, Sendable { case success, pending, failed, cancelled, mismatch }

public struct TopUpStart: Equatable, Sendable { public var reference: String; public var url: String }
public struct TopUpOutcome: Equatable, Sendable {
    public var state: TopUpState
    public var amountKobo: Kobo
    public init(_ state: TopUpState, _ amountKobo: Kobo) { self.state = state; self.amountKobo = amountKobo }
}

/// Wallet top-ups through Paystack, shared by the rider and driver apps. The app only opens Paystack's page and later asks the server what happened; the
/// server asks Paystack and credits the wallet itself. The app never tells the server that a payment succeeded.
public enum TopUps {
    /// Starts a payment. The returned page is where the person pays; `reference` is what to ask about afterwards.
    public static func start(_ client: ApiClient, amountKobo: Kobo, path: String = "/wallet/topups") async throws -> TopUpStart {
        let o = try await client.call("POST", path, body: path == "/wallet/topups" ? ["amountKobo": .num(amountKobo)] : [:], auth: true)
        guard let reference = o["reference"]?.string, !reference.isEmpty, let url = o["authorizationUrl"]?.string, !url.isEmpty else {
            throw ApiException(502, nil, "The payment page could not be opened. Please try again.")
        }
        return TopUpStart(reference: reference, url: url)
    }

    /// Asks the server (which asks Paystack) how the payment went.
    public static func status(_ client: ApiClient, reference: String) async throws -> TopUpOutcome {
        let o = try await client.call("GET", "/wallet/topups/\(reference)", auth: true)
        return TopUpOutcome(parseState(o["state"]?.string), o["amountKobo"]?.long ?? 0)
    }

    /// An unknown word is treated as "still waiting", never as success.
    public static func parseState(_ s: String?) -> TopUpState {
        switch s {
        case "success": return .success
        case "failed": return .failed
        case "cancelled": return .cancelled
        case "mismatch": return .mismatch
        default: return .pending
        }
    }

    /// True once there is nothing more to wait for, so the saved reference can be dropped.
    public static func isFinal(_ o: TopUpOutcome) -> Bool { o.state != .pending }

    /// What to tell the person: a title and a sentence.
    public static func message(_ o: TopUpOutcome) -> (title: String, text: String) {
        switch o.state {
        case .success: return ("Payment received", "\(naira(o.amountKobo)) has been added to your wallet.")
        case .pending: return ("Confirming your payment", "We have not heard back from Paystack yet. If you paid, your balance will update in a minute or two.")
        case .cancelled: return ("Payment not completed", "You left the payment page before paying. Nothing was charged.")
        case .failed: return ("Payment failed", "The payment did not go through and you were not charged. Please try again.")
        case .mismatch: return ("Payment needs checking", "The amount paid did not match, so it was not added. Please contact support and we will sort it out.")
        }
    }

    /// True for the addresses that mean "the person is done on Paystack's page": our own return page, or Paystack's own close address.
    public static func isCheckoutFinished(_ url: String, returnUrl: String) -> Bool {
        url.hasPrefix(returnUrl) || url.hasPrefix("https://standard.paystack.co/close") || url.hasPrefix("https://checkout.paystack.com/close")
    }
}

/// The payment the person is in the middle of, kept on the phone so the answer is still asked for if the app was closed meanwhile.
public final class PendingTopUp: @unchecked Sendable {
    private let defaults: UserDefaults
    private let key = "pending_topup_reference"
    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }
    public var reference: String? {
        get { defaults.string(forKey: key) }
        set { if let v = newValue { defaults.set(v, forKey: key) } else { defaults.removeObject(forKey: key) } }
    }
}

// MARK: - Inbox

/// One message in the person's Inbox (the welcome message today). `day` is the date it arrived, as the server wrote it (2026-10-12).
public struct InboxMessage: Equatable, Identifiable, Sendable {
    public var id: String
    public var title: String
    public var body: String
    public var day: String
    public var read: Bool
}

/// The in-app Inbox, shared by the rider and driver apps. Messages are written by the server; the app only shows and marks them read.
public enum Inbox {
    public static func parse(_ o: JSON) -> [InboxMessage] {
        (o["items"]?.array ?? []).compactMap { m in
            guard let id = m["id"]?.string, let title = m["title"]?.string else { return nil }
            return InboxMessage(id: id, title: title, body: m["body"]?.string ?? "", day: String((m["createdAt"]?.string ?? "").prefix(10)), read: m["read"]?.bool == true)
        }
    }

    public static func load(_ client: ApiClient) async throws -> [InboxMessage] { parse(try await client.call("GET", "/me/messages", auth: true)) }
    public static func markRead(_ client: ApiClient, id: String) async throws { try await client.call("POST", "/me/messages/\(id)/read", body: [:], auth: true) }
}
