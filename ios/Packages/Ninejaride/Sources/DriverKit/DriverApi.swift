import Foundation
import NinejaCore

private func pt(_ o: JSON?) -> MapPoint { MapPoint(o?["lat"]?.double ?? 0, o?["lng"]?.double ?? 0) }

private func showDate(_ iso: String?) -> String {
    guard let iso, iso.count >= 10 else { return "" }
    let d = Array(iso.prefix(10))
    return String(d[8...9]) + "/" + String(d[5...6]) + "/" + String(d[0...3])
}

private func localPhone(_ p: String?) -> String {
    guard let p else { return "" }
    return p.hasPrefix("+234") ? "0" + p.dropFirst(4) : p
}

/// Reads the answer of GET /driver/offer; nil when there is no offer.
public func parseOffer(_ json: JSON) -> ServerOffer? {
    guard let o = json["offer"], o.object != nil, let id = o["rideId"]?.string else { return nil }
    return ServerOffer(
        rideId: id, code: o["code"]?.string ?? "", secondsLeft: o["secondsLeft"]?.int ?? 0, category: o["category"]?.string ?? "Ride", paymentMethod: o["paymentMethod"]?.string ?? "cash",
        pickup: pt(o["pickup"]), pickupAddress: o["pickup"]?["address"]?.string, dropoff: pt(o["dropoff"]), dropoffAddress: o["dropoff"]?["address"]?.string,
        pickupKm: o["pickupKm"]?.double, expectedKobo: o["estimate"]?["expectedKobo"]?.long, riderName: o["rider"]?["name"]?.string ?? "Rider")
}

/// The calls the driver app makes, on top of the shared client.
public final class DriverApi: @unchecked Sendable {
    public let client: ApiClient
    public init(_ client: ApiClient) { self.client = client }

    public var session: Session? { client.session }

    public func requestOtp(phone: String, byEmail: Bool, signUp: Bool = false) async throws -> OtpInfo { try await client.requestOtp(phone: phone, byEmail: byEmail, signUp: signUp) }

    /// A number with no account throws ApiException(422, "registration_required"); a rider account is turned away.
    public func verifyOtp(phone: String, code: String) async throws -> Session {
        let s = try await client.verifyOtp(phone: phone, code: code)
        if s.role != "driver" {
            client.session = nil // a rider must not stay signed in inside the driver app
            throw ApiException(403, "not_a_driver", "This number is not registered as a driver.")
        }
        return s
    }

    /// Finishes sign-up for a number that passed the code check.
    public func register(ticket: String, fullName: String) async throws -> Session { try await client.register(ticket: ticket, role: "driver", fullName: fullName) }

    public func arrangements() async throws -> [Arrangement] { try await signupOptions().arrangements }

    /// The ways to get a vehicle, and the ride types a driver can sign up for now. The second is empty from a server that does not say.
    public func signupOptions() async throws -> (arrangements: [Arrangement], rideTypes: [(code: String, label: String)]) {
        let r = try await client.call("GET", "/driver/application/arrangements", auth: true)
        let arrangements: [Arrangement] = r.items().compactMap { a in
            guard let code = a["code"]?.string else { return nil }
            return Arrangement(code: code, name: a["name"]?.string ?? "", description: a["description"]?.string ?? "", asksForVehicle: a["asksForVehicle"]?.bool == true, asksForOwner: a["asksForOwner"]?.bool == true, hasPaymentPlan: a["hasPaymentPlan"]?.bool == true, asksForPaymentDetails: a["asksForPaymentDetails"]?.bool == true)
        }
        let types: [(code: String, label: String)] = (r["categories"]?.array ?? []).compactMap { c in c["code"]?.string.map { (code: $0, label: c["label"]?.string ?? $0) } }
        return (arrangements, types)
    }

    /// Nil when the driver has not applied yet.
    public func application() async throws -> ServerApplication? {
        let o = try await client.call("GET", "/driver/application", auth: true)
        guard let status = o["status"]?.string else { return nil }
        let pe = o["personal"], kin = pe?["nextOfKin"], v = o["vehicle"], ow = o["owner"]
        return ServerApplication(
            status: status, arrangement: o["arrangement"]?.string ?? "own", reviewNote: o["reviewNote"]?.string,
            email: pe?["email"]?.string ?? "", contactPreference: pe?["contactPreference"]?.string ?? "email", dateOfBirth: String((pe?["dateOfBirth"]?.string ?? "").prefix(10)),
            nin: pe?["nin"]?.string ?? "", lassdri: pe?["lassdri"]?.string ?? "", address: pe?["address"]?.string ?? "",
            kinName: kin?["name"]?.string ?? "", kinPhone: kin?["phone"]?.string ?? "", kinRelationship: kin?["relationship"]?.string ?? "", kinAddress: kin?["address"]?.string ?? "",
            category: v?["category"]?.string ?? "regular", plate: v?["plate"]?.string ?? "", make: v?["make"]?.string ?? "", colour: v?["colour"]?.string ?? "",
            ownerName: ow?["name"]?.string ?? "", ownerPhone: ow?["phone"]?.string ?? "",
            documents: (o["documents"]?.array ?? []).map { ServerDoc(kind: $0["kind"]?.string ?? "", number: $0["number"]?.string, fileId: $0["fileId"]?.string, expiresOn: $0["expiresOn"]?.string.map { String($0.prefix(10)) }) },
            deductionBps: o["deductionBps"]?.int ?? 0, owedKobo: o["payment"]?["outstandingKobo"]?.long ?? 0, changeItems: (o["changeItems"]?.array ?? []).compactMap { $0.string })
    }

    /// Sends one photo as proof of a document; returns the id to attach to the application.
    public func uploadFile(_ data: Data, filename: String, mime: String) async throws -> String {
        guard let id = try await client.upload("/files", data: data, filename: filename, mime: mime)["id"]?.string else { throw ApiException(500, nil, "The upload did not work. Please try again.") }
        return id
    }

    public func submitApplication(_ f: ApplicationForm) async throws {
        var vehicle: [String: JSON] = ["category": .string(f.category)]
        if !f.plate.isEmpty { vehicle["make"] = .string(f.make); vehicle["colour"] = .string(f.colour); vehicle["plate"] = .string(f.plate) }
        var kin: [String: JSON] = ["name": .string(f.kinName), "phone": .string(f.kinPhone), "address": .string(f.kinAddress)]
        if !f.kinRelationship.isEmpty { kin["relationship"] = .string(f.kinRelationship) }
        var personal: [String: JSON] = ["email": .string(f.email), "contactPreference": .string(f.contactPreference), "nin": .string(f.nin), "lassdri": .string(f.lassdri), "address": .string(f.address), "nextOfKin": .object(kin)]
        if !f.dateOfBirth.isEmpty { personal["dateOfBirth"] = .string(f.dateOfBirth) }
        var body: [String: JSON] = [
            "arrangement": .string(f.arrangement), "vehicle": .object(vehicle), "personal": .object(personal),
            "documents": .array(f.documents.map { d in
                var j: [String: JSON] = ["kind": .string(d.kind), "fileId": .string(d.fileId ?? "")]
                if let n = d.number { j["number"] = .string(n) }
                if let e = d.expiresOn { j["expiresOn"] = .string(e) }
                return .object(j)
            }),
        ]
        if !f.ownerName.isEmpty { body["owner"] = ["name": .string(f.ownerName), "phone": .string(f.ownerPhone)]; body["deductionBps"] = .number(Double(f.deductionBps)) }
        if f.owedKobo > 0 { body["payment"] = ["outstandingKobo": .number(Double(f.owedKobo))]; body["deductionBps"] = .number(Double(f.deductionBps)) }
        if let ag = f.agreement {
            var a: [String: JSON] = ["accepted": .bool(true)]
            if ag.fullyPaid { a["fullyPaid"] = .bool(true) }
            body["agreement"] = .object(a)
        }
        try await client.call("POST", "/driver/application", body: .object(body), auth: true)
    }

    // MARK: the email address is proved with a code before the application can go on

    /// The address this account has already proved, or nil.
    public func emailStatus() async throws -> String? {
        let o = try await client.call("GET", "/driver/email", auth: true)
        return o["verifiedEmail"]?.string
    }

    public func sendEmailCode(_ email: String) async throws -> EmailCodeInfo {
        let o = try await client.call("POST", "/driver/email/code", body: ["email": .string(email)], auth: true)
        return EmailCodeInfo(alreadyVerified: o["alreadyVerified"]?.bool ?? false, expiresInSeconds: o["expiresInSeconds"]?.int ?? 300, resendAfterSeconds: o["resendAfterSeconds"]?.int ?? 60, codeLength: o["codeLength"]?.int ?? 6)
    }

    /// Returns the address the server confirmed.
    public func verifyEmailCode(_ email: String, code: String) async throws -> String {
        let o = try await client.call("POST", "/driver/email/verify", body: ["email": .string(email), "code": .string(code)], auth: true)
        return o["email"]?.string ?? email
    }

    /// The driver as the platform holds them: sign-up details, onboarding answers, the vehicle, rating and payment plan.
    public func profile() async throws -> DriverProfile {
        let o = try await client.call("GET", "/driver/profile", auth: true)
        let p = o["personal"], kin = p?["nextOfKin"], v = o["vehicle"], pl = o["plan"]
        var out = DriverProfile()
        out.name = properName(o["name"]?.string ?? ""); out.phone = localPhone(o["phone"]?.string); out.email = p?["email"]?.string ?? ""
        out.nin = p?["nin"]?.string; out.active = o["status"]?.string == "active"
        if let v, v.object != nil {
            out.vehicle = Vehicle(make: "", model: v["make"]?.string ?? "", year: 0, plate: formatPlate(v["plate"]?.string ?? ""), colour: v["colour"]?.string ?? "",
                                  category: v["categoryLabel"]?.string ?? v["category"]?.string ?? "", arrangement: v["arrangement"]?.string ?? "", ownerName: v["owner"]?["name"]?.string ?? "", ownerPhone: v["owner"]?["phone"]?.string ?? "")
        }
        out.photoId = o["photoFileId"]?.string; out.dateOfBirth = showDate(p?["dateOfBirth"]?.string); out.lassdri = p?["lassdri"]?.string ?? ""; out.address = p?["address"]?.string ?? ""
        out.kinName = kin?["name"]?.string ?? ""; out.kinPhone = localPhone(kin?["phone"]?.string); out.kinRelationship = kin?["relationship"]?.string ?? ""; out.kinAddress = kin?["address"]?.string ?? ""
        out.contactPreference = p?["contactPreference"]?.string ?? ""; out.ratingAverage = o["rating"]?.double; out.arrangement = o["application"]?["arrangement"]?.string ?? ""
        if let pl, pl.object != nil {
            out.plan = PlanSummary(status: pl["status"]?.string ?? "", totalKobo: pl["totalKobo"]?.long ?? 0, paidKobo: pl["paidKobo"]?.long ?? 0, outstandingKobo: pl["outstandingKobo"]?.long ?? 0, overdueKobo: pl["overdueKobo"]?.long ?? 0, nextDueOn: pl["nextDueOn"]?.string.map { String($0.prefix(10)) })
        }
        return out
    }

    public func setPhoto(_ fileId: String) async throws { try await client.call("POST", "/driver/profile/photo", body: ["fileId": .string(fileId)], auth: true) }
    public func fileBytes(_ fileId: String) async throws -> Data { try await client.download("/files/\(fileId)") }

    /// One calendar day of earnings (Nigeria time, `date` is yyyy-MM-dd), worked out by the server.
    public func dayEarnings(date: String) async throws -> DayEarnings {
        let o = try await client.call("GET", "/driver/earnings?date=\(date)", auth: true)
        func rows(_ k: String) -> [DayRow] { (o[k]?.array ?? []).map { DayRow(label: $0["label"]?.string ?? "", amountKobo: $0["amountKobo"]?.long ?? 0, kind: $0["kind"]?.string ?? "plain") } }
        return DayEarnings(date: o["date"]?.string ?? date, trips: o["trips"]?.int ?? 0, earnedKobo: o["earnedKobo"]?.long ?? 0, keptKobo: o["keptKobo"]?.long ?? 0,
                           cashKobo: o["cashKobo"]?.long ?? 0, walletKobo: o["walletKobo"]?.long ?? 0, breakdown: rows("breakdown"), hand: rows("hand"))
    }

    /// Finished trips, newest first, and today's totals.
    public func trips() async throws -> (trips: [TripRecord], today: TodayTotals) {
        let o = try await client.call("GET", "/driver/trips", auth: true)
        let cal = nigeriaCalendar
        let today = cal.startOfDay(for: Date())
        let timeFmt = DateFormatter(); timeFmt.locale = Locale(identifier: "en_US_POSIX"); timeFmt.timeZone = nigeriaTime; timeFmt.dateFormat = "h:mm a"
        let dayFmt = DateFormatter(); dayFmt.locale = Locale(identifier: "en_US_POSIX"); dayFmt.timeZone = nigeriaTime; dayFmt.dateFormat = "d MMM, h:mm a"
        let items: [TripRecord] = (o["items"]?.array ?? []).map { t in
            let total = t["totalKobo"]?.long ?? 0, tax = t["taxKobo"]?.long ?? 0, commission = t["commissionKobo"]?.long ?? 0
            var whenText = ""
            if let at = parseIso(t["at"]?.string) { whenText = cal.isDate(at, inSameDayAs: today) ? "Today, " + timeFmt.string(from: at) : dayFmt.string(from: at) }
            let rate = t["serviceRatePercent"]?.double.map { Int($0.rounded()) } ?? (total > tax ? Int((Double(commission) * 100.0 / Double(total - tax)).rounded()) : 0)
            let fareLines = (t["fareLines"]?.array ?? []).map { FareLine(label: $0["label"]?.string ?? "", amount: $0["amountKobo"]?.long ?? 0) }
            let receipt = FareReceipt(lines: fareLines.isEmpty ? [FareLine(label: "Trip fare", amount: total - tax), FareLine(label: "Tax", amount: tax)] : fareLines, total: total, serviceCharge: commission, earn: t["earnedKobo"]?.long ?? 0, serviceRatePercent: rate, vehicleDeduction: t["vehicleDeductionKobo"]?.long ?? 0, vehicle: Self.vehicleLine(t["vehicle"]))
            return TripRecord(code: t["code"]?.string ?? "", whenText: whenText, receipt: receipt, pickup: t["pickup"]?.string ?? "", dropoff: t["dropoff"]?.string ?? "", distanceKm: Double(t["distanceM"]?.long ?? 0) / 1000.0,
                              durationSeconds: t["durationS"]?.int ?? 0, payment: t["paymentMethod"]?.string == "cash" ? "Cash" : "Wallet", rider: Rider(name: t["rider"]?.string ?? "Rider"),
                              pickupKm: Double(t["pickupDistanceM"]?.long ?? 0) / 1000.0, stopoverSeconds: t["stopoverS"]?.int ?? 0, waitingSeconds: t["waitingS"]?.int ?? 0,
                              rideId: t["id"]?.string ?? "", cashIssue: t["cashIssue"]?.string)
        }
        let td = o["today"]
        return (items, TodayTotals(trips: td?["trips"]?.int ?? 0, earnedKobo: td?["earnedKobo"]?.long ?? 0, distanceM: td?["distanceM"]?.long ?? 0, durationS: td?["durationS"]?.long ?? 0,
                                   keptKobo: td?["keptKobo"]?.long ?? 0, vehicleKobo: td?["vehicleDeductionKobo"]?.long ?? 0))
    }

    /// "No, I was not paid": takes the trip's money back and opens the support ticket, in one step. Saying it twice changes nothing.
    public func reportCashNotReceived(rideId: String, key: String, message: String) async throws {
        try await client.call("POST", "/driver/rides/\(rideId)/cash-not-received", body: ["message": .string(message)], auth: true, headers: ["Idempotency-Key": key])
    }

    /// "Yes, payment received", later, from the Trips tab: the trip counts for the driver again.
    public func cashReceived(rideId: String) async throws {
        try await client.call("POST", "/driver/rides/\(rideId)/cash-received", auth: true)
    }

    /// What the driver owes, how much has been recovered, and each step, as the server worked it out from the wallet ledger.
    public func debt() async throws -> DebtSummary {
        let o = try await client.call("GET", "/driver/debt", auth: true)
        let history: [DebtEntry] = (o["history"]?.array ?? []).map { e in
            let kind = e["kind"]?.string ?? ""
            let reason: String
            switch kind {
            case "trip_cash": reason = "Service charge on a cash trip"
            case "trip_wallet": reason = "Earnings from a wallet trip"
            case "topup": reason = "Wallet top-up"
            case "bonus": reason = "Bonus"
            default: let t = kind.replacingOccurrences(of: "_", with: " "); reason = e["memo"]?.string ?? (t.prefix(1).uppercased() + t.dropFirst())
            }
            return DebtEntry(at: String((e["at"]?.string ?? "").prefix(10)), reason: reason, debtChangeKobo: e["debtChangeKobo"]?.long ?? 0, debtAfterKobo: e["debtAfterKobo"]?.long ?? 0)
        }
        return DebtSummary(outstandingKobo: o["outstandingKobo"]?.long ?? 0, incurredKobo: o["incurredKobo"]?.long ?? 0, recoveredKobo: o["recoveredKobo"]?.long ?? 0, history: history)
    }

    // MARK: Destination Mode (Preferred Route)

    private func destinationModeState(_ o: JSON) -> DestinationModeState {
        var active: PreferredRoute?
        if let a = o["active"], let label = a["label"]?.string, let lat = a["lat"]?.double, let lng = a["lng"]?.double { active = PreferredRoute(label: label, lat: lat, lng: lng) }
        return DestinationModeState(active: active, usesToday: o["usesToday"]?.int ?? 0, usesLeft: o["usesLeft"]?.int ?? 0, limit: o["limit"]?.int ?? 2)
    }
    public func destinationMode() async throws -> DestinationModeState { destinationModeState(try await client.call("GET", "/driver/destination-mode", auth: true)) }
    /// Turns it on for a place; this uses one of the day's two.
    public func startPreferredRoute(_ place: Place) async throws -> DestinationModeState {
        destinationModeState(try await client.call("POST", "/driver/destination-mode/start", body: ["label": .string(String(place.address.prefix(160))), "lat": .number(place.point.lat), "lng": .number(place.point.lng)], auth: true))
    }
    public func stopPreferredRoute() async throws -> DestinationModeState { destinationModeState(try await client.call("POST", "/driver/destination-mode/stop", auth: true)) }

    /// Whether trip audio is switched on, the notice wording, and whether this driver has agreed to it.
    public func recordingPolicy() async throws -> RecordingPolicy {
        let o = try await client.call("GET", "/driver/recording/policy", auth: true)
        return RecordingPolicy(enabled: o["enabled"]?.bool == true, version: o["version"]?.string ?? "", text: o["text"]?.string ?? "", accepted: o["accepted"]?.bool == true)
    }

    public func acceptRecordingPolicy(version: String) async throws { try await client.call("POST", "/driver/recording/consent", body: ["version": .string(version)], auth: true) }

    public func payoutAvailable() async throws -> PayoutAvailable {
        let j = try await client.call("GET", "/payouts/available", auth: true)
        return PayoutAvailable(payable: j["payableKobo"]?.long ?? 0, keptForFees: j["keptForFeesKobo"]?.long ?? 0, owed: j["owedKobo"]?.long ?? 0)
    }
    public func walletBalance() async throws -> Kobo { try await client.call("GET", "/wallet", auth: true)["balanceKobo"]?.long ?? 0 }
    /// The balance and, from a server that says, the least the wallet must hold to go online and be offered trips.
    public func wallet() async throws -> (balanceKobo: Kobo, minimumKobo: Kobo?) { let o = try await client.call("GET", "/wallet", auth: true); return (o["balanceKobo"]?.long ?? 0, o["minimumKobo"]?.long) }

    public func walletTransactions() async throws -> [WalletTx] {
        try await client.call("GET", "/wallet/transactions", auth: true).items().map { t in
            let amount = t["amountKobo"]?.long ?? 0
            let kind = (t["kind"]?.string ?? "Wallet").replacingOccurrences(of: "_", with: " ")
            return WalletTx(title: t["memo"]?.string ?? (kind.prefix(1).uppercased() + kind.dropFirst()), whenText: String((t["at"]?.string ?? "").prefix(10)), amount: abs(amount), direction: amount >= 0 ? .in : .out)
        }
    }

    public func settlement() async throws -> ServerSettlement {
        let o = try await client.call("GET", "/driver/settlement", auth: true)
        let v = o["vehicle"], t = o["terms"], ow = t?["owner"]
        let vehicle = [v?["make"]?.string, v?["colour"]?.string, v?["plate"]?.string.map(formatPlate).flatMap { $0.isEmpty ? nil : $0 }].compactMap { $0 }.joined(separator: " · ")
        return ServerSettlement(done: o["done"]?.bool == true, needsAgreement: o["needsAgreement"]?.bool == true, kind: t?["kind"]?.string ?? "own", vehicle: vehicle, ownerName: ow?["name"]?.string ?? "",
                                ownerPhone: ow?["phone"]?.string ?? "", percent: t?["percent"]?.double ?? 0, canChange: t?["canChange"]?.bool == true, waiting: t?["waiting"]?.bool == true, targetKobo: t?["targetKobo"]?.long)
    }

    /// "I agree". The share is sent only when the driver is allowed to choose it.
    public func acceptAgreement(bps: Int?) async throws {
        try await client.call("POST", "/driver/vehicle-terms/accept", body: bps.map { ["deductionBps": .number(Double($0))] } ?? [:], auth: true)
    }
    /// The driver's vehicle payment savings; nil when they have no plan. The server works out every figure.
    public func vehicleSavings() async throws -> VehicleSavings? {
        let o = try await client.call("GET", "/driver/vehicle-savings", auth: true)
        guard let p = o["plan"], p.object != nil else { return nil }
        let rows: [SavingsContribution] = (o["contributions"]?.array ?? []).map { c in
            SavingsContribution(at: String((c["at"]?.string ?? "").prefix(10)), tripCode: c["tripCode"]?.string ?? "", amountKobo: c["amountKobo"]?.long ?? 0, percent: c["percent"]?.double ?? 0, remainingAfterKobo: c["remainingAfterKobo"]?.long ?? 0)
        }
        return VehicleSavings(status: p["status"]?.string ?? "", outstandingKobo: p["outstandingKobo"]?.long ?? 0, savedKobo: p["savedKobo"]?.long ?? 0, remainingKobo: p["remainingKobo"]?.long ?? 0,
                              percentPaid: p["percentPaid"]?.int ?? 0, percent: p["percent"]?.double ?? 0, needsAgreement: p["needsAgreement"]?.bool == true, explanation: o["explanation"]?.string ?? "", contributions: rows)
    }
    /// The driver accepts the terms an administrator approved (or changed). Nothing is set aside until they do.
    /// The driver sets their own share of each trip (whole percent). The server holds it to the approved limits and says so in plain words if it is outside them.
    public func changeVehicleShare(bps: Int) async throws { try await client.call("POST", "/driver/vehicle-savings/share", body: ["bps": .number(Double(bps)), "agree": .bool(true)], auth: true) }
    public func acceptVehicleSavings() async throws { try await client.call("POST", "/driver/vehicle-savings/accept", body: [:], auth: true) }
    public func completeSettlement() async throws { try await client.call("POST", "/driver/settlement/complete", body: [:], auth: true) }

    /// Nil when the driver has no vehicle with a share to pay.
    public func vehicleTerms() async throws -> VehicleTerms? {
        guard let t = try await client.call("GET", "/driver/vehicle-terms", auth: true)["terms"], t.object != nil else { return nil }
        return VehicleTerms(percent: t["percent"]?.double ?? 0, setByOwner: t["setBy"]?.string == "owner", canChange: t["canChange"]?.bool == true, ownerName: t["owner"]?["name"]?.string ?? "",
                            targetKobo: t["targetKobo"]?.long, paidKobo: t["paidKobo"]?.long ?? 0, remainingKobo: t["remainingKobo"]?.long, accepted: t["accepted"]?.bool != false)
    }
    public func setVehicleShare(bps: Int) async throws { try await client.call("PUT", "/driver/vehicle-terms", body: ["deductionBps": .number(Double(bps))], auth: true) }

    public func appConfig() async throws -> AppConfig {
        let o = try await client.call("GET", "/app/config")
        return AppConfig(forceUpdate: o["forceUpdate"]?.bool ?? false, updateUrl: o["updateUrl"]?.string)
    }

    public func reportProblem(key: String, topic: String, message: String) async throws { try await client.reportProblem(key: key, topic: topic, message: message) }
    public func myReports() async throws -> [MyReport] { try await client.myReports() }

    /// With `waitSeconds` the server holds the answer until an offer arrives, so this is one request in place of many.
    public func offer(waitSeconds: Int = 0) async throws -> ServerOffer? {
        parseOffer(try await client.call("GET", waitSeconds > 0 ? "/driver/offer?wait=\(waitSeconds)" : "/driver/offer", auth: true, patient: waitSeconds > 0))
    }

    /// Whether a NIN, LASDRI number or licence number is free for this driver. Yes or no only: it never says who has it.
    public func identifierAvailable(kind: String, value: String) async throws -> Bool {
        let enc = value.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? value
        let o = try await client.call("GET", "/driver/application/identifier?kind=\(kind)&value=\(enc)", auth: true)
        return o["available"]?.bool ?? (o["available"]?.string != "false")
    }

    public func activeRide() async throws -> ServerRide? {
        let o = try await client.call("GET", "/driver/rides/active", auth: true)
        guard let r = o["ride"], r.object != nil, let id = r["rideId"]?.string else { return nil }
        return ServerRide(
            rideId: id, code: r["code"]?.string ?? "", status: r["status"]?.string ?? "", category: r["category"]?.string ?? "Ride", paymentMethod: r["paymentMethod"]?.string ?? "cash",
            pickup: pt(r["pickup"]), pickupAddress: r["pickup"]?["address"]?.string, dropoff: pt(r["dropoff"]), dropoffAddress: r["dropoff"]?["address"]?.string,
            expectedKobo: r["expectedKobo"]?.long, riderName: r["rider"]?["name"]?.string ?? "Rider",
            pickupTravelledM: r["tracking"]?["pickupTravelledM"]?.int ?? 0, tripTravelledM: r["tracking"]?["tripTravelledM"]?.int ?? 0, riderPhone: r["rider"]?["phone"]?.string,
            destinationVersion: r["destinationVersion"]?.string ?? "", destinationChange: parseDestinationChange(r["destinationChange"]),
            nextTrip: r["nextTrip"]?["rideId"]?.string.map { NextTripInfo(rideId: $0, code: r["nextTrip"]?["code"]?.string ?? "", pickupAddress: r["nextTrip"]?["pickup"]?["address"]?.string, dropoffAddress: r["nextTrip"]?["dropoffAddress"]?.string, riderName: r["nextTrip"]?["riderName"]?.string ?? "Rider") }, safetyCheckOpen: r["safetyCheck"]?.object != nil,
            stopoverAvailable: r["stopover"]?["available"]?.bool ?? false,
            stopover: r["stopover"]?["open"]?["startedAt"]?.string.flatMap { Self.isoMs($0) }.map { StopoverInfo(startedAtMs: $0, riderSaidNo: r["stopover"]?["open"]?["riderSaidNo"]?.bool ?? false) })
    }

    private static func isoMs(_ s: String) -> Int64? {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s).map { Int64($0.timeIntervalSince1970 * 1000) }
    }

    /// True when the ride is now this driver's; false when it was taken, timed out or cancelled.
    public func accept(_ rideId: String) async throws -> Bool { try await client.call("POST", "/driver/rides/\(rideId)/accept", body: [:], auth: true)["ok"]?.bool == true }
    public func decline(_ rideId: String) async throws { try await client.call("POST", "/driver/rides/\(rideId)/decline", body: [:], auth: true) }
    /// Answers "are you okay?" for the trip. Not okay tells the team at once.
    public func answerSafetyCheck(_ rideId: String, ok: Bool) async throws { _ = try await client.call("POST", "/rides/\(rideId)/safety-check", body: ["ok": .bool(ok)], auth: true) }
    public func startStopover(_ rideId: String) async throws { _ = try await client.call("POST", "/driver/rides/\(rideId)/stopover/start", body: [:], auth: true) }
    public func endStopover(_ rideId: String) async throws { _ = try await client.call("POST", "/driver/rides/\(rideId)/stopover/end", body: [:], auth: true) }
    /// Flags the rider for the support team (insult, harassment, confrontation, other). The rider is not told.
    public func flagRider(_ rideId: String, reason: String, note: String) async throws {
        var body: [String: JSON] = ["reason": .string(reason)]
        if !note.trimmingCharacters(in: .whitespaces).isEmpty { body["note"] = .string(note.trimmingCharacters(in: .whitespaces)) }
        _ = try await client.call("POST", "/driver/rides/\(rideId)/flag-rider", body: .object(body), auth: true)
    }
    public func arrive(_ rideId: String) async throws { try await client.call("POST", "/driver/rides/\(rideId)/arrive", body: [:], auth: true) }
    public func startTrip(_ rideId: String) async throws { try await client.call("POST", "/driver/rides/\(rideId)/start", body: [:], auth: true) }
    public func cancelRide(_ rideId: String, reason: String?) async throws { try await client.call("POST", "/driver/rides/\(rideId)/cancel", body: reason.map { ["reason": .string($0)] } ?? [:], auth: true) }

    /// `endedAt` is when End trip was tapped (epoch ms) and `attempts` the times a tap could not be sent: the server bills the trip up to the real end and keeps the attempts as proof.
    public func completeTrip(_ rideId: String, distanceM: Int, durationS: Int, waitingS: Int, endedAt: Int64? = nil, attempts: [Int64] = []) async throws -> ServerFare {
        var body: JSON = ["distanceM": .number(Double(distanceM)), "durationS": .number(Double(durationS)), "waitingS": .number(Double(waitingS))]
        if case .object(var o) = body {
            if let endedAt { o["endedAt"] = .number(Double(endedAt)) }
            if !attempts.isEmpty { o["attempts"] = .array(attempts.suffix(20).map { .number(Double($0)) }) }
            body = .object(o)
        }
        let o = try await client.call("POST", "/driver/rides/\(rideId)/complete", body: body, auth: true)
        let lines = (o["lines"]?.array ?? []).map { (label: $0["label"]?.string ?? "", amount: $0["amountKobo"]?.long ?? 0) }
        return ServerFare(lines: lines, totalKobo: o["totalKobo"]?.long ?? 0, commissionKobo: o["commissionKobo"]?.long ?? 0, driverEarnKobo: o["driverEarnKobo"]?.long ?? 0, taxKobo: o["taxKobo"]?.long ?? 0,
                          vehicleDeductionKobo: o["vehicleDeductionKobo"]?.long ?? 0, serviceRatePercent: o["serviceRatePercent"]?.double.map { Int($0.rounded()) }, paymentMethod: o["paymentMethod"]?.string ?? "cash", paymentStatus: o["paymentStatus"]?.string ?? "", vehicle: Self.vehicleLine(o["vehicle"]), walletKobo: o["walletKobo"]?.long, minimumWalletKobo: o["minimumWalletKobo"]?.long)
    }

    /// The vehicle line the server sent with a trip (nil when the trip had none).
    static func vehicleLine(_ v: JSON?) -> VehicleLineInfo? {
        guard let v, v["kind"]?.string != nil else { return nil }
        return VehicleLineInfo(kind: v["kind"]?.string ?? "", label: v["label"]?.string ?? "Vehicle payment", percent: v["percent"]?.double ?? 0,
                               amountKobo: v["amountKobo"]?.long ?? 0, cumulativeKobo: v["cumulativeKobo"]?.long ?? 0, outstandingKobo: v["outstandingKobo"]?.long)
    }

    public func sos(key: String, at: MapPoint?) async throws { _ = try await client.sos(key: key, at: at) }


    /// This phone is now the one the driver is online on. Any other phone with the account is told to go offline.
    public func claimOnline() async throws { try await client.call("POST", "/driver/online", body: [:], auth: true) }
    public func releaseOnline() async throws { try await client.call("POST", "/driver/offline", body: [:], auth: true) }

    public func logout() async { await client.logout() }
}
