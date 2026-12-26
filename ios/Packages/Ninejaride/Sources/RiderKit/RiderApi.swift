import Foundation
import NinejaCore

// MARK: - What the screens work with

public struct Profile: Equatable, Sendable { public var id: String; public var name: String; public var phone: String; public var photoId: String? = nil }

public struct Quote: Equatable, Sendable { public var id: String; public var expectedKobo: Kobo; public var lowKobo: Kobo; public var highKobo: Kobo }

/// A trip the driver says was not paid in cash, which the rider owes for.
public struct OwedTrip: Equatable, Identifiable, Sendable { public var rideId: String; public var code: String; public var amountKobo: Kobo; public var id: String { rideId } }

public struct Wallet: Equatable, Sendable { public var balanceKobo: Kobo; public var availableKobo: Kobo }

public struct WalletTx: Equatable, Identifiable, Sendable {
    public var kind: String; public var memo: String?; public var at: String; public var amountKobo: Kobo
    public var id: String { "\(at)|\(kind)|\(amountKobo)|\(memo ?? "")" }
}

public struct DriverView: Equatable, Sendable { public var name: String; public var rating: Double?; public var phone: String?; public var make: String; public var colour: String; public var plate: String }

/// The low and high of a fare range.
public struct FareRange: Equatable, Sendable { public var low: Kobo; public var high: Kobo }

public struct RideView: Equatable, Identifiable, Sendable {
    public var id: String
    public var shortCode: String
    public var status: String
    public var paymentStatus: String
    public var category: String
    public var paymentMethod: String
    public var pickup: MapPoint
    public var dropoff: MapPoint
    public var pickupAddress: String?
    public var dropoffAddress: String?
    public var estimate: FareRange?
    public var fareKobo: Kobo?
    /// Taken off by a promo code. Zero when there is none.
    public var discountKobo: Kobo
    public var payableKobo: Kobo?
    public var promoCode: String?
    public var distanceM: Int?
    public var durationS: Int?
    public var myRating: Int?
    public var scheduledFor: String?
    public var statusChangedAt: String?
    public var createdAt: String?
    public var cancelReason: String?
    public var driver: DriverView?
    /// Distance the driver really drove (from their GPS), apart for the way to the pickup and the trip. Final once the trip is done.
    public var pickupTravelledM = 0
    public var tripTravelledM = 0
    /// What the trip in progress costs so far, by the fare rules the final price uses. Nil when it is not in progress.
    public var runningFareKobo: Kobo?
    /// Changes of drop-off made during this trip, newest first. `dropoff` is always the current one; the pickup never changes.
    public var destinationChanges: [DestinationChange] = []
    /// Changes whenever the drop-off changes, so the held request knows to answer.
    public var destinationVersion = ""
    /// True once the driver has arrived and until the trip ends: the rider may edit the drop-off.
    public var canEditDestination = false
    /// Said to the rider while a driver is on the way and during the trip when trip audio recording is switched on; nil when it is not.
    public var audioRecordingNotice: String?
}

/// One card of the "For you" strip.
public struct HomeCard: Equatable, Identifiable, Sendable { public var id: String; public var kind: String; public var title: String; public var body: String }

/// Where the driver is, when that was reported, and how far they have driven.
/// What the server says about the driver's phone: where it is (nil when it is silent), whether the rider's phone is asked to report, and the trip's figures so far.
public struct DriverAnswer: Equatable, Sendable { public var fix: CarFix?; public var shareYourLocation: Bool; public var pickupTravelledM: Int; public var tripTravelledM: Int; public var runningFareKobo: Kobo?; public var safetyCheckOpen: Bool = false; public var stopover: StopoverView? = nil }

/// A stopover in progress, as the rider sees it: when it began (epoch ms), the price per minute, and whether they have said it is not one.
public struct StopoverView: Equatable, Sendable { public var startedAtMs: Int64; public var ratePerMinuteKobo: Kobo; public var riderSaidNo: Bool }
public struct CarFix: Equatable, Sendable { public var point: MapPoint; public var atMs: Int64; public var pickupTravelledM: Int; public var tripTravelledM: Int; public var runningFareKobo: Kobo? = nil }

public struct RideListItem: Equatable, Identifiable, Sendable {
    public var id: String
    public var shortCode: String
    public var status: String
    public var paymentMethod: String
    public var category: String
    public var createdAt: String
    public var scheduledFor: String?
    public var pickupAddress: String?
    public var dropoffAddress: String?
    public var fareKobo: Kobo?
    public var estimate: FareRange?
    /// Where the trip went, so it can be offered again as a recent place.
    public var dropoff: MapPoint?
}

public struct ReceiptLine: Equatable, Sendable { public var kind: String; public var label: String; public var amountKobo: Kobo }
public struct Receipt: Equatable, Sendable { public var lines: [ReceiptLine]; public var totalKobo: Kobo; public var discountKobo: Kobo; public var promoCode: String?; public var payableKobo: Kobo }

public struct Category: Equatable, Sendable { public var code: String; public var label: String }
public struct PromoResult: Equatable, Sendable { public var code: String; public var description: String; public var discountKobo: Kobo; public var expectedKobo: Kobo; public var payKobo: Kobo }

public struct ScheduledRide: Equatable, Sendable { public var rideId: String; public var status: String; public var scheduledFor: String }
public struct ScheduleView: Equatable, Identifiable, Sendable {
    public var id: String
    public var category: String
    public var paymentMethod: String
    public var repeatKind: String
    public var status: String
    public var pickupAddress: String?
    public var dropoffAddress: String?
    public var distanceM: Int
    public var durationS: Int
    public var rides: [ScheduledRide]
}

// MARK: - Reading the server's answers

private func point(_ o: JSON?) -> MapPoint { MapPoint(o?["lat"]?.double ?? 0, o?["lng"]?.double ?? 0) }

private func estimate(_ o: JSON?) -> FareRange? {
    guard let low = o?["lowKobo"]?.long, let high = o?["highKobo"]?.long else { return nil }
    return FareRange(low: low, high: high)
}

public func parseRide(_ o: JSON) -> RideView? {
    guard let id = o["id"]?.string, let status = o["status"]?.string else { return nil }
    let d = o["driver"]
    let v = d?["vehicle"]
    let driver: DriverView? = (d == nil || d?.object == nil) ? nil : DriverView(
        name: d?["name"]?.string ?? "Driver", rating: d?["rating"]?.double, phone: d?["phone"]?.string,
        make: v?["make"]?.string ?? "", colour: v?["colour"]?.string ?? "", plate: formatPlate(v?["plate"]?.string ?? ""))
    return RideView(
        id: id, shortCode: o["shortCode"]?.string ?? "", status: status, paymentStatus: o["paymentStatus"]?.string ?? "", category: o["category"]?.string ?? "regular",
        paymentMethod: o["paymentMethod"]?.string ?? "cash", pickup: point(o["pickup"]), dropoff: point(o["dropoff"]),
        pickupAddress: o["pickupAddress"]?.string, dropoffAddress: o["dropoffAddress"]?.string, estimate: estimate(o["estimate"]), fareKobo: o["fareKobo"]?.long,
        discountKobo: o["discountKobo"]?.long ?? 0, payableKobo: o["payableKobo"]?.long, promoCode: o["promoCode"]?.string, distanceM: o["distanceM"]?.int, durationS: o["durationS"]?.int,
        myRating: o["myRating"]?.int, scheduledFor: o["scheduledFor"]?.string, statusChangedAt: o["statusChangedAt"]?.string, createdAt: o["createdAt"]?.string,
        cancelReason: o["cancelReason"]?.string, driver: driver,
        pickupTravelledM: o["tracking"]?["pickupTravelledM"]?.int ?? 0, tripTravelledM: o["tracking"]?["tripTravelledM"]?.int ?? 0, runningFareKobo: o["runningFareKobo"]?.long,
        destinationChanges: parseDestinationChanges(o["destinationChanges"]), destinationVersion: o["destinationVersion"]?.string ?? "",
        canEditDestination: o["canEditDestination"]?.bool == true || o["canEditDestination"]?.string == "true", audioRecordingNotice: o["audioRecordingNotice"]?.string)
}

func parseSchedule(_ o: JSON) -> ScheduleView? {
    guard let id = o["scheduleId"]?.string else { return nil }
    return ScheduleView(
        id: id, category: o["category"]?.string ?? "", paymentMethod: o["paymentMethod"]?.string ?? "", repeatKind: o["repeat"]?.string ?? "none", status: o["status"]?.string ?? "",
        pickupAddress: o["pickupAddress"]?.string, dropoffAddress: o["dropoffAddress"]?.string, distanceM: o["distanceM"]?.int ?? 0, durationS: o["durationS"]?.int ?? 0,
        rides: (o["rides"]?.array ?? []).compactMap { r in r["rideId"]?.string.map { ScheduledRide(rideId: $0, status: r["status"]?.string ?? "", scheduledFor: r["scheduledFor"]?.string ?? "") } })
}

/// Every call the rider app makes to the 9jaRide backend. Throws `ApiException`; the view model turns that into words.
public final class RiderApi: @unchecked Sendable {
    public let client: ApiClient
    public init(_ client: ApiClient) { self.client = client }

    public var session: Session? { client.session }

    public func profile() async throws -> Profile {
        let o = try await client.call("GET", "/me", auth: true)
        guard let id = o["id"]?.string else { throw ApiException(500, nil, "We could not load your account.") }
        return Profile(id: id, name: properName(o["name"]?.string ?? ""), phone: o["phone"]?.string ?? "", photoId: o["photoFileId"]?.string)
    }

    /// Sends the profile picture (a small JPEG) and makes it the rider's photo.
    public func uploadPhoto(_ data: Data) async throws -> String {
        guard let id = try await client.upload("/files", data: data, filename: "profile.jpg", mime: "image/jpeg")["id"]?.string else { throw ApiException(500, nil, "The upload did not work. Please try again.") }
        try await client.call("POST", "/me/photo", body: ["fileId": .string(id)], auth: true)
        return id
    }
    public func fileBytes(_ fileId: String) async throws -> Data { try await client.download("/files/\(fileId)") }

    /// `from` and `to` let the server price the trip for where it really goes.
    public func quote(category: String, distanceM: Int, durationS: Int, from: MapPoint, to: MapPoint) async throws -> Quote {
        let o = try await client.call("POST", "/rides/quote", body: ["category": .string(category), "distanceM": .number(Double(max(1, distanceM))), "durationS": .number(Double(durationS)),
            "pickup": ["lat": .number(from.lat), "lng": .number(from.lng)], "dropoff": ["lat": .number(to.lat), "lng": .number(to.lng)]], auth: true)
        guard let id = o["quoteId"]?.string, let expected = o["expectedKobo"]?.long, let low = o["lowKobo"]?.long, let high = o["highKobo"]?.long else { throw ApiException(502, nil, "We could not work out the fare.") }
        return Quote(id: id, expectedKobo: expected, lowKobo: low, highKobo: high)
    }

    /// The kinds of ride on offer right now: switched on by an admin, with fees in force.
    public func categories() async throws -> [Category] {
        try await client.call("GET", "/rides/categories", auth: true).items().compactMap { c in c["code"]?.string.map { Category(code: $0, label: c["label"]?.string ?? $0) } }
    }

    /// Would this code work, and what would it take off? Using it up happens only when the ride is requested.
    public func checkPromo(code: String, category: String, distanceM: Int, durationS: Int) async throws -> PromoResult {
        let o = try await client.call("POST", "/rides/promo/check", body: ["code": .string(code), "category": .string(category), "distanceM": .number(Double(max(1, distanceM))), "durationS": .number(Double(durationS))], auth: true)
        guard let c = o["code"]?.string else { throw ApiException(502, nil, "We could not check that code.") }
        return PromoResult(code: c, description: o["description"]?.string ?? "", discountKobo: o["discountKobo"]?.long ?? 0, expectedKobo: o["expectedKobo"]?.long ?? 0, payKobo: o["payKobo"]?.long ?? 0)
    }

    public func reportProblem(key: String, topic: String, message: String, rideId: String? = nil) async throws { try await client.reportProblem(key: key, topic: topic, message: message, rideId: rideId) }
    public func myReports() async throws -> [MyReport] { try await client.myReports() }

    public func requestRide(key: String, quoteId: String, category: String, method: String, from: MapPoint, fromAddress: String?, to: MapPoint, toAddress: String?, promoCode: String? = nil) async throws -> String {
        var body: [String: JSON] = [
            "quoteId": .string(quoteId), "category": .string(category), "paymentMethod": .string(method),
            "pickup": ["lat": .number(from.lat), "lng": .number(from.lng)], "dropoff": ["lat": .number(to.lat), "lng": .number(to.lng)],
        ]
        if let fromAddress { body["pickupAddress"] = .string(fromAddress) }
        if let toAddress { body["dropoffAddress"] = .string(toAddress) }
        if let promoCode { body["promoCode"] = .string(promoCode) }
        let o = try await client.call("POST", "/rides", body: .object(body), auth: true, headers: ["Idempotency-Key": key])
        guard let id = o["rideId"]?.string else { throw ApiException(502, nil, "We could not start your ride.") }
        return id
    }

    /// With `waitFor` (the status the screen already shows) the server holds the answer until the status changes, up to `waitSeconds`.
    public func ride(_ id: String, waitFor: String? = nil, waitSeconds: Int = 20, dest: String? = nil) async throws -> RideView {
        let o: JSON
        if let waitFor {
            var path = "/rides/\(id)?waitFor=\(waitFor)&wait=\(waitSeconds)"
            if let dest, let enc = dest.addingPercentEncoding(withAllowedCharacters: .alphanumerics) { path += "&dest=\(enc)" }
            o = try await client.call("GET", path, auth: true, patient: true)
        } else { o = try await client.call("GET", "/rides/\(id)", auth: true) }
        guard let r = parseRide(o) else { throw ApiException(502, nil, "We could not load that ride.") }
        return r
    }

    public func activeRideId() async throws -> String? { try await client.call("GET", "/rides/active", auth: true)["rideId"]?.string }

    public func rides(scope: String) async throws -> [RideListItem] {
        try await client.call("GET", "/rides?scope=\(scope)", auth: true).items().compactMap { o in
            guard let id = o["id"]?.string, let status = o["status"]?.string else { return nil }
            var drop: MapPoint?
            if let lat = o["dropoff"]?["lat"]?.double, let lng = o["dropoff"]?["lng"]?.double { drop = MapPoint(lat, lng) }
            return RideListItem(id: id, shortCode: o["shortCode"]?.string ?? "", status: status, paymentMethod: o["paymentMethod"]?.string ?? "", category: o["category"]?.string ?? "",
                                createdAt: o["createdAt"]?.string ?? "", scheduledFor: o["scheduledFor"]?.string, pickupAddress: o["pickupAddress"]?.string, dropoffAddress: o["dropoffAddress"]?.string,
                                fareKobo: o["fareKobo"]?.long, estimate: estimate(o["estimate"]), dropoff: drop)
        }
    }

    public func driverLocation(_ rideId: String) async throws -> DriverAnswer {
        let o = try await client.call("GET", "/rides/\(rideId)/driver-location", auth: true)
        let pickupM = o["pickupTravelledM"]?.int ?? 0, tripM = o["tripTravelledM"]?.int ?? 0, fare = o["runningFareKobo"]?.long
        var fix: CarFix?
        if let lat = o["lat"]?.double, let lng = o["lng"]?.double {
            fix = CarFix(point: MapPoint(lat, lng), atMs: o["at"]?.long ?? Int64(Date().timeIntervalSince1970 * 1000), pickupTravelledM: pickupM, tripTravelledM: tripM, runningFareKobo: fare)
        }
        return DriverAnswer(fix: fix, shareYourLocation: o["shareYourLocation"]?.bool ?? false, pickupTravelledM: pickupM, tripTravelledM: tripM, runningFareKobo: fare, safetyCheckOpen: o["safetyCheck"]?.object != nil,
                            stopover: o["stopover"]?["startedAt"]?.string.flatMap { s -> Int64? in let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f.date(from: s).map { Int64($0.timeIntervalSince1970 * 1000) } }.map { StopoverView(startedAtMs: $0, ratePerMinuteKobo: o["stopover"]?["ratePerMinuteKobo"]?.long ?? 0, riderSaidNo: o["stopover"]?["riderSaidNo"]?.bool ?? false) })
    }

    /// The rider says the stop is not a stopover: waiting stops being charged from now, and the driver is told.
    public func stopoverNo(_ rideId: String) async throws { _ = try await client.call("POST", "/rides/\(rideId)/stopover/no", body: [:], auth: true) }

    /// Answers "are you okay?" for the trip. Not okay tells the team at once.
    public func answerSafetyCheck(_ rideId: String, ok: Bool) async throws {
        _ = try await client.call("POST", "/rides/\(rideId)/safety-check", body: ["ok": .bool(ok)], auth: true)
    }

    /// The rider's own position, sent only when the server says the driver's phone has gone quiet; it keeps the trip's distance and end on record.
    public func sendMyLocation(_ rideId: String, _ p: MapPoint) async throws {
        _ = try await client.call("POST", "/rides/\(rideId)/rider-location", body: ["lat": .number(p.lat), "lng": .number(p.lng), "atMs": .number(Double(Int64(Date().timeIntervalSince1970 * 1000)))], auth: true)
    }

    public func cancel(_ rideId: String, reason: String?) async throws {
        try await client.call("POST", "/rides/\(rideId)/cancel", body: reason.map { ["reason": .string($0)] } ?? [:], auth: true)
    }

    public func rate(_ rideId: String, stars: Int, tags: [String], comment: String) async throws {
        var body: [String: JSON] = ["stars": .number(Double(stars)), "tags": .array(tags.map { .string($0) })]
        let c = comment.trimmingCharacters(in: .whitespacesAndNewlines)
        if !c.isEmpty { body["comment"] = .string(c) }
        try await client.call("POST", "/rides/\(rideId)/rating", body: .object(body), auth: true)
    }

    public func receipt(_ rideId: String) async throws -> Receipt {
        let o = try await client.call("GET", "/rides/\(rideId)/receipt", auth: true)
        let lines = (o["lines"]?.array ?? []).map { ReceiptLine(kind: $0["kind"]?.string ?? "", label: $0["label"]?.string ?? "", amountKobo: $0["amountKobo"]?.long ?? 0) }
        return Receipt(lines: lines, totalKobo: o["totalKobo"]?.long ?? 0, discountKobo: o["discountKobo"]?.long ?? 0, promoCode: o["promoCode"]?.string, payableKobo: o["payableKobo"]?.long ?? (o["totalKobo"]?.long ?? 0))
    }

    /// True when the alert was stored.
    public func sos(key: String, at: MapPoint?) async throws -> Bool { try await client.sos(key: key, at: at) }

    // MARK: wallet

    public func homeCards() async throws -> [HomeCard] {
        try await client.call("GET", "/app/home-cards", auth: true).items().map { HomeCard(id: $0["id"]?.string ?? UUID().uuidString, kind: $0["kind"]?.string ?? "announcement", title: $0["title"]?.string ?? "", body: $0["body"]?.string ?? "") }
    }

    public func wallet() async throws -> Wallet {
        let o = try await client.call("GET", "/wallet", auth: true)
        return Wallet(balanceKobo: o["balanceKobo"]?.long ?? 0, availableKobo: o["availableKobo"]?.long ?? 0)
    }

    public func walletTransactions() async throws -> [WalletTx] {
        try await client.call("GET", "/wallet/transactions", auth: true).items().map { WalletTx(kind: $0["kind"]?.string ?? "", memo: $0["memo"]?.string, at: $0["at"]?.string ?? "", amountKobo: $0["amountKobo"]?.long ?? 0) }
    }

    /// Trips reported as not paid in cash, which block new requests until they are paid.
    public func owed() async throws -> [OwedTrip] {
        try await client.call("GET", "/rider/owed", auth: true).items().map { OwedTrip(rideId: $0["rideId"]?.string ?? "", code: $0["rideCode"]?.string ?? "", amountKobo: $0["amountKobo"]?.long ?? 0) }.filter { !$0.rideId.isEmpty }
    }

    /// Starts the payment for one of them: the same Paystack page and the same question afterwards as a top-up.
    public func payOwed(rideId: String) async throws -> TopUpStart {
        try await TopUps.start(client, amountKobo: 0, path: "/rider/owed/\(rideId)/pay")
    }

    /// Starts a Paystack payment; returns the page to open and the reference to ask about afterwards.
    public func topUp(amountKobo: Kobo) async throws -> TopUpStart { try await TopUps.start(client, amountKobo: amountKobo) }

    /// How a payment went, as confirmed by Paystack to the server.
    public func topUpStatus(_ reference: String) async throws -> TopUpOutcome { try await TopUps.status(client, reference: reference) }

    // MARK: scheduled rides

    public func schedule(key: String, category: String, method: String, from: MapPoint, fromAddress: String?, to: MapPoint, toAddress: String?, distanceM: Int, durationS: Int, firstPickupIso: String, weeks: Int?) async throws -> ScheduleView {
        var body: [String: JSON] = [
            "category": .string(category), "paymentMethod": .string(method),
            "pickup": ["lat": .number(from.lat), "lng": .number(from.lng)], "dropoff": ["lat": .number(to.lat), "lng": .number(to.lng)],
            "distanceM": .number(Double(max(1, distanceM))), "durationS": .number(Double(durationS)),
            "firstPickupAt": .string(firstPickupIso), "repeat": weeks == nil ? "none" : "weekly",
        ]
        if let weeks { body["weeks"] = .number(Double(weeks)) }
        if let fromAddress { body["pickupAddress"] = .string(fromAddress) }
        if let toAddress { body["dropoffAddress"] = .string(toAddress) }
        let o = try await client.call("POST", "/ride-schedules", body: .object(body), auth: true, headers: ["Idempotency-Key": key])
        guard let s = parseSchedule(o) else { throw ApiException(502, nil, "We could not save the schedule.") }
        return s
    }

    public func schedules() async throws -> [ScheduleView] { try await client.call("GET", "/ride-schedules", auth: true).items().compactMap(parseSchedule) }

    public func cancelSchedule(_ id: String) async throws { try await client.call("POST", "/ride-schedules/\(id)/cancel", body: [:], auth: true) }

    // MARK: sign-in is shared with the driver app (ApiClient); the rider adds a role check

    public func requestOtp(phone: String, byEmail: Bool, signUp: Bool = false) async throws -> OtpInfo { try await client.requestOtp(phone: phone, byEmail: byEmail, signUp: signUp) }
    public func verifyOtp(phone: String, code: String) async throws -> Session { try await client.verifyOtp(phone: phone, code: code) }
    public func register(ticket: String, name: String, email: String? = nil) async throws -> Session { try await client.register(ticket: ticket, role: "rider", fullName: name, email: email) }
    public func logout() async { await client.logout() }
    public func dropSession() { client.session = nil }
}
