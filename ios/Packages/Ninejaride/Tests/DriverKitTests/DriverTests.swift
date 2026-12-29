import XCTest
import NinejaCore
@testable import DriverKit
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

final class PretendServer: HTTPTransport, @unchecked Sendable {
    struct Seen { var method: String; var path: String; var auth: String?; var body: String; var headers: [String: String] }
    private let lock = NSLock()
    private var log: [Seen] = []
    var handler: (Seen) throws -> (Int, String) = { _ in (200, "{}") }
    var seen: [Seen] { lock.lock(); defer { lock.unlock() }; return log }
    func send(_ request: URLRequest) async throws -> (data: Data, status: Int) {
        let url = request.url!
        let s = Seen(method: request.httpMethod ?? "GET", path: url.path + (url.query.map { "?" + $0 } ?? ""), auth: request.value(forHTTPHeaderField: "Authorization"),
                     body: String(decoding: request.httpBody ?? Data(), as: UTF8.self), headers: request.allHTTPHeaderFields ?? [:])
        lock.lock(); log.append(s); lock.unlock()
        if (url.query ?? "").contains("wait") { try? await Task.sleep(nanoseconds: 20_000_000) } // a held request waits, as the real server does
        let (status, text) = try handler(s)
        return (Data(text.utf8), status)
    }
}

@MainActor
final class PretendLocation: LocationSource {
    var hasPermission = true
    func start(_ onReading: @escaping @MainActor (Reading) -> Void) {}
    func stop() {}
}

private func tempFolder() -> URL {
    let u = FileManager.default.temporaryDirectory.appendingPathComponent("ninejaride-test-\(UUID().uuidString)", isDirectory: true)
    try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
    return u
}

private func makeClient(_ server: PretendServer, session: Session? = Session(accessToken: "a", refreshToken: "r", role: "driver")) -> (ApiClient, MemorySessionStorage) {
    let storage = MemorySessionStorage(session)
    return (ApiClient(baseURL: "https://api.test", appVersion: "1.0", storage: storage, deviceId: "dev", lockKey: UUID().uuidString, transport: server), storage)
}

// MARK: - the queue of GPS readings

final class LocationQueueTests: XCTestCase {
    private func queue() -> LocationQueue { LocationQueue(file: tempFolder().appendingPathComponent("q.jsonl")) }
    private func fix(_ n: Int, at ms: Int64 = 1_760_000_000_000) -> Fix { Fix(lat: 6.5 + Double(n) / 1000, lng: 3.3, accuracyM: 8, speedKmh: 30, mock: false, recordedAtMs: ms + Int64(n)) }

    func testReadingsAreKeptInOrderAndRemovedOnlyWhenDropped() {
        let q = queue()
        for i in 0..<5 { q.add(fix(i)) }
        XCTAssertEqual(q.size(), 5)
        XCTAssertEqual(q.peek(3).count, 3)
        XCTAssertEqual(q.size(), 5) // looking is not removing
        q.drop(3)
        XCTAssertEqual(q.size(), 2)
        q.drop(10)
        XCTAssertEqual(q.size(), 0)
    }

    func testTheQueueSurvivesBeingOpenedAgain() {
        let file = tempFolder().appendingPathComponent("q.jsonl")
        LocationQueue(file: file).add(fix(1))
        XCTAssertEqual(LocationQueue(file: file).size(), 1) // a killed app or a reboot loses nothing
    }

    func testOnlyTheNewestFiveThousandAreKept() {
        let q = queue()
        for i in 0..<(LocationQueue.maxPoints + 20) { q.add(fix(i)) }
        XCTAssertEqual(q.size(), LocationQueue.maxPoints)
        XCTAssertTrue(q.peek(1)[0].contains("6.52")) // the oldest 20 went
    }

    func testAReadingIsWrittenTheWayTheServerExpectsItAndReadBackWithItsTime() {
        let line = LocationQueue.encode(Fix(lat: 6.5244, lng: 3.3792, accuracyM: 12.5, speedKmh: 40, mock: true, recordedAtMs: 1_760_000_123_456))
        let j = JSON(parsing: line)!
        XCTAssertEqual(j["lat"]?.double, 6.5244)
        XCTAssertEqual(j["accuracyM"]?.double, 12.5)
        XCTAssertEqual(j["speedKmh"]?.double, 40)
        XCTAssertEqual(j["mockLocation"]?.bool, true)
        XCTAssertEqual(LocationQueue.recordedAt(line), 1_760_000_123_456)
        let plain = JSON(parsing: LocationQueue.encode(Fix(lat: 1, lng: 2, accuracyM: nil, speedKmh: nil, mock: false, recordedAtMs: 1)))!
        XCTAssertNil(plain["accuracyM"]); XCTAssertNil(plain["mockLocation"])
    }
}

// MARK: - sharing while online

@MainActor
final class OnlineSharingTests: XCTestCase {
    private func make(now: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }) -> (OnlineSharing, PretendServer, LocationQueue, SharingStatus) {
        let server = PretendServer(); let (client, _) = makeClient(server)
        let queue = LocationQueue(file: tempFolder().appendingPathComponent("q.jsonl"))
        let status = SharingStatus()
        let flags = OnlineFlags(defaults: UserDefaults(suiteName: UUID().uuidString)!)
        let s = OnlineSharing(client: client, queue: queue, status: status, flags: flags, pause: { _ in try? await Task.sleep(nanoseconds: 2_000_000) }, now: now)
        return (s, server, queue, status)
    }

    private func fix(_ n: Int = 0, accuracy: Double? = 8, mock: Bool = false, at: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) -> Fix {
        Fix(lat: 6.5 + Double(n) / 1000, lng: 3.3, accuracyM: accuracy, speedKmh: nil, mock: mock, recordedAtMs: at)
    }

    private func eventually(_ what: String = "", _ ok: @MainActor () -> Bool) async {
        for _ in 0..<1200 { if ok() { return }; try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTFail("never happened: \(what)")
    }

    func testVagueReadingsAreIgnoredAndTheGoodOnesQueued() {
        let (s, _, q, status) = make()
        s.accept(fix(accuracy: 250)) // worse than 100 m: not worth sending
        XCTAssertEqual(q.size(), 0)
        s.accept(fix(1))
        XCTAssertEqual(q.size(), 1)
        XCTAssertEqual(status.pending, 1)
        XCTAssertNotNil(status.last)
    }

    func testAFakeLocationIsSentMarkedButNeverUsedAsWhereTheCarIs() {
        let (s, _, q, status) = make()
        s.accept(fix(mock: true))
        XCTAssertEqual(q.size(), 1)
        XCTAssertTrue(q.peek(1)[0].contains("mockLocation"))
        XCTAssertNil(status.last)
    }

    func testQueuedReadingsAreSentInOneBatchAndRemovedOnlyAfterTheServerTakesThem() async throws {
        let (s, server, q, status) = make()
        for i in 0..<3 { s.accept(fix(i)) }
        try await s.flush()
        let posts = server.seen.filter { $0.path == "/driver/location/batch" }
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(JSON(parsing: posts[0].body)?["points"]?.array?.count, 3)
        XCTAssertEqual(q.size(), 0)
        XCTAssertNotNil(status.lastUploadAtMs)
    }

    func testMoreThanOneHundredReadingsGoInSeveralBatches() async throws {
        let (s, server, q, _) = make()
        for i in 0..<230 { s.accept(fix(i)) }
        try await s.flush()
        XCTAssertEqual(server.seen.filter { $0.path == "/driver/location/batch" }.map { JSON(parsing: $0.body)?["points"]?.array?.count ?? 0 }, [100, 100, 30])
        XCTAssertEqual(q.size(), 0)
    }

    func testAnOutageKeepsEverythingForTheNextTry() async {
        let (s, server, q, _) = make()
        server.handler = { _ in (503, "{}") }
        s.accept(fix(1))
        do { try await s.flush(); XCTFail("should throw") } catch {}
        XCTAssertEqual(q.size(), 1)
    }

    func testABatchTheServerRefusesIsDroppedSoItCannotBlockTheRest() async throws {
        let (s, server, q, _) = make()
        server.handler = { _ in (400, #"{"message":"bad points"}"#) }
        s.accept(fix(1))
        try await s.flush()
        XCTAssertEqual(q.size(), 0)
    }

    func testReadingsOlderThanADayAreNotSent() async throws {
        let now: Int64 = 1_760_000_000_000
        let (s, server, q, _) = make(now: { now })
        s.accept(fix(1, at: now - 2 * LocationQueue.maxAgeMs)) // two days old
        s.accept(fix(2, at: now - 1000))
        try await s.flush()
        let sent = JSON(parsing: server.seen.last!.body)?["points"]?.array ?? []
        XCTAssertEqual(sent.count, 1)
        XCTAssertEqual(q.size(), 0)
    }

    func testAParkedCarKeepsLookingOnlineWithAHeartbeatUntilItsGpsGoesQuiet() {
        var clock: Int64 = 1_760_000_000_000
        let (s, _, q, status) = make(now: { clock })
        s.accept(fix(1, at: clock))
        q.drop(1) // everything has been sent
        clock += 20_000
        s.heartbeat()
        XCTAssertEqual(q.size(), 1) // the last position again, with the time now
        XCTAssertEqual(LocationQueue.recordedAt(q.peek(1)[0]), clock)
        s.heartbeat()
        XCTAssertEqual(q.size(), 1) // nothing is added while one is waiting
        q.drop(1)
        clock += 200_000 // three minutes without a real fix
        s.heartbeat()
        XCTAssertEqual(q.size(), 0)
        XCTAssertTrue(status.problem?.hasPrefix("Waiting for your location") ?? false)
    }

    func testBeingOnlineOnAnotherPhoneStopsSharingAndSaysWhy() async {
        let (s, server, _, status) = make()
        var told: String?
        s.onStopped = { told = $0 }
        server.handler = { r in
            if r.path == "/driver/location/batch" { return (409, #"{"message":"You are online on another phone.","code":"other_device"}"#) }
            return (200, #"{}"#)
        }
        s.start()
        s.accept(fix(1))
        await eventually("stopped") { told != nil }
        XCTAssertEqual(told, "You are online on another phone.")
        XCTAssertFalse(status.running)
        XCTAssertFalse(s.isOnline)
    }

    func testJustAfterTakingOverAnotherPhoneTheRefusalIsAnsweredByClaimingAgain() async {
        let (s, server, _, status) = make()
        var refusals = 0
        server.handler = { r in
            if r.path == "/driver/location/batch" { refusals += 1; return refusals == 1 ? (409, #"{"message":"online on another phone","code":"other_device"}"#) : (200, "{}") }
            return (200, "{}")
        }
        s.start(takeOver: true)
        s.accept(fix(1))
        await eventually("claimed again") { server.seen.contains { $0.path == "/driver/online" } }
        XCTAssertTrue(status.running) // not stopped
        s.stop()
    }

    func testBookingsAreWaitedForWithAHeldRequestAndHandedOver() async {
        let (s, server, _, _) = make()
        var heard: [String] = []
        s.onOffer = { heard.append($0?.rideId ?? "none") }
        server.handler = { r in
            if r.path.hasPrefix("/driver/offer") { return (200, #"{"offer":{"rideId":"r9","code":"ABCD-1234","secondsLeft":15,"category":"Regular","paymentMethod":"cash","pickup":{"lat":6.5,"lng":3.3,"address":"Ikeja"},"dropoff":{"lat":6.6,"lng":3.4},"rider":{"name":"Ada","rating":4.9}}}"#) }
            return (200, "{}")
        }
        s.start()
        await eventually("offer heard") { heard.contains("r9") }
        XCTAssertTrue(server.seen.contains { $0.path == "/driver/offer?wait=20" })
        s.stop()
        XCTAssertEqual(heard.last, "none") // going offline clears it
    }

    /// Near the end of a trip the server may offer one more ride, to start after this one (Sharing.watchOffers, and the same on Android), so the asking goes on during a trip.
    /// (This used to say the opposite: it was written before that feature and was never updated.)
    func testOnATripItKeepsAskingForOffersBecauseOneMoreRideMayBeOfferedNearTheEnd() async {
        let (s, server, _, _) = make()
        s.setTripMode(true)
        s.start()
        await eventually("asked") { server.seen.contains { $0.path.hasPrefix("/driver/offer") } }
        s.stop()
    }
}

// MARK: - trip audio

final class RecordingTests: XCTestCase {
    private func store() -> RecordingStore { RecordingStore(folder: tempFolder(), defaults: UserDefaults(suiteName: UUID().uuidString)!) }

    private func piece(_ store: RecordingStore, ride: String = "r1", no: Int, size: Int = 5_000, started: Int64, ended: Int64) {
        let part = store.partFile(rideId: ride, segmentNo: no)
        try? Data(repeating: 7, count: size).write(to: part)
        store.finish(part: part, rideId: ride, segmentNo: no, startedAtMs: started, endedAtMs: ended)
    }

    func testAFinishedPieceIsSavedWithItsDetailsAndWaitsOldestFirst() {
        let s = store()
        piece(s, no: 1, started: 2_000, ended: 3_000)
        piece(s, no: 0, started: 1_000, ended: 2_000)
        XCTAssertEqual(s.pending().map(\.segmentNo), [0, 1])
        XCTAssertEqual(s.pending()[0].rideId, "r1")
    }

    func testASilentPieceIsThrownAwayAndNeverSent() {
        let s = store()
        piece(s, no: 0, size: 100, started: 1, ended: 2)
        XCTAssertTrue(s.pending().isEmpty)
    }

    func testAPieceWithoutDetailsIsNeverSentAndOldLeftoversAreCleaned() {
        let s = store()
        let part = s.partFile(rideId: "r1", segmentNo: 0)
        try? Data(repeating: 1, count: 5_000).write(to: part)
        XCTAssertTrue(s.pending().isEmpty) // still being recorded, or the app died: no details file
        s.cleanOrphans(now: Date().addingTimeInterval(3_600))
        XCTAssertFalse(FileManager.default.fileExists(atPath: part.path))
    }

    func testPiecesAreNumberedOnWithoutRepeatingAfterARestart() {
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let folder = tempFolder()
        XCTAssertEqual(RecordingStore(folder: folder, defaults: defaults).nextSegmentNo(rideId: "r1"), 0)
        XCTAssertEqual(RecordingStore(folder: folder, defaults: defaults).nextSegmentNo(rideId: "r1"), 1)
        XCTAssertEqual(RecordingStore(folder: folder, defaults: defaults).nextSegmentNo(rideId: "r2"), 0)
    }

    func testPiecesAreSentOneAtATimeAndDeletedOnlyOnceTheServerHasThem() async {
        let s = store(); let server = PretendServer(); let (client, _) = makeClient(server)
        let now: Int64 = 1_760_000_000_000
        piece(s, no: 0, started: now - 700_000, ended: now - 100_000)
        piece(s, no: 1, started: now - 100_000, ended: now - 1_000)
        let up = RecordingUploader(store: s, client: client, now: { now })
        let done = await up.drain()
        XCTAssertTrue(done)
        XCTAssertTrue(s.pending().isEmpty)
        let posts = server.seen.filter { $0.path == "/driver/rides/r1/recordings" }
        XCTAssertEqual(posts.count, 2)
        XCTAssertTrue(posts[0].body.contains(#"name="segmentNo""#))
        XCTAssertTrue(posts[0].body.contains("part-0.m4a"))
    }

    func testAnOutageKeepsThePiecesAndARefusalOfTheFileDropsThem() async {
        let s = store(); let server = PretendServer(); let (client, _) = makeClient(server)
        let now: Int64 = 1_760_000_000_000
        piece(s, no: 0, started: now - 700_000, ended: now - 100_000)
        let up = RecordingUploader(store: s, client: client, now: { now })
        server.handler = { _ in (503, "{}") }
        var done = await up.drain()
        XCTAssertFalse(done)
        XCTAssertEqual(s.pending().count, 1) // tried again later
        server.handler = { _ in (401, #"{"message":"expired"}"#) }
        done = await up.drain()
        XCTAssertFalse(done)
        XCTAssertEqual(s.pending().count, 1) // signed out: kept until the driver signs in again
        server.handler = { _ in (400, #"{"message":"not audio"}"#) }
        done = await up.drain()
        XCTAssertTrue(done)
        XCTAssertTrue(s.pending().isEmpty) // it will never be taken: do not keep it
    }

    func testAudioThatNeverReachedTheServerIsNotKeptForever() async {
        let s = store(); let server = PretendServer(); let (client, _) = makeClient(server)
        let now: Int64 = 1_760_000_000_000
        piece(s, no: 0, started: now - 5 * 24 * 3_600_000, ended: now - 5 * 24 * 3_600_000 + 600_000)
        let up = RecordingUploader(store: s, client: client, now: { now })
        let done = await up.drain()
        XCTAssertTrue(done)
        XCTAssertTrue(s.pending().isEmpty)
        XCTAssertTrue(server.seen.isEmpty) // too old to be worth sending
    }
}

// MARK: - the server's offers and rides

final class ParsingTests: XCTestCase {
    func testAnOfferIsRead() {
        let o = parseOffer(JSON(parsing: #"{"offer":{"rideId":"r1","code":"AB12-CD34","secondsLeft":14,"category":"Comfort","paymentMethod":"wallet","pickup":{"lat":6.5,"lng":3.3,"address":"Ikeja City Mall"},"dropoff":{"lat":6.4,"lng":3.5},"pickupKm":1.2,"estimate":{"expectedKobo":226000},"rider":{"name":"Olaoluwa","rating":4.6}}}"#)!)!
        XCTAssertEqual(o.rideId, "r1"); XCTAssertEqual(o.secondsLeft, 14); XCTAssertEqual(o.pickupAddress, "Ikeja City Mall"); XCTAssertNil(o.dropoffAddress)
        XCTAssertEqual(o.expectedKobo, 226_000); XCTAssertEqual(o.riderName, "Olaoluwa")
        XCTAssertNil(parseOffer(JSON(parsing: #"{"offer":null}"#)!))
        XCTAssertNil(parseOffer(JSON(parsing: #"{}"#)!))
    }

    func testDocumentNamesAreReadable() {
        XCTAssertEqual(documentLabel("drivers_licence"), "Driver's licence")
        XCTAssertEqual(documentLabel("selfie"), "Your photo")
        XCTAssertEqual(documentLabel("road_worthiness"), "Road worthiness")
    }
}

// MARK: - the driver app as a whole

@MainActor
final class DriverViewModelTests: XCTestCase {
    private func make(session: Session? = Session(accessToken: "a", refreshToken: "r", role: "driver"), auth: LocationAuth = .always) -> (vm: DriverViewModel, server: PretendServer, platform: NoPlatform, storage: MemorySessionStorage) {
        let server = PretendServer(); let (client, storage) = makeClient(server, session: session)
        let platform = NoPlatform(); platform.locationAuth = auth
        let vm = DriverViewModel(client: client, platform: platform, location: DeviceLocation(source: PretendLocation()), supportFolder: tempFolder(), defaults: UserDefaults(suiteName: UUID().uuidString)!,
                                 pause: { _ in try? await Task.sleep(nanoseconds: 1_000_000) })
        addTeardownBlock { @MainActor in vm.sharing.stop(); vm.pollJob?.cancel(); vm.rideJob?.cancel(); vm.resendJob?.cancel(); vm.glide?.cancel(); vm.sosJob?.cancel(); vm.chat.stop() }
        return (vm, server, platform, storage)
    }

    private func eventually(_ what: String = "", _ ok: @MainActor () -> Bool) async {
        for _ in 0..<1200 { if ok() { return }; try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTFail("never happened: \(what)")
    }

    private let arrangements = #"{"items":[{"code":"own","name":"My Car — Fully Paid","description":"I own my vehicle outright.","asksForVehicle":true,"asksForOwner":false,"hasPaymentPlan":false},{"code":"third_party","name":"My Car — Payment in Progress","description":"x","asksForVehicle":true,"asksForOwner":true,"hasPaymentPlan":false},{"code":"own_payment_plan","name":"My Car — Payment in Progress","description":"x","asksForVehicle":true,"asksForOwner":false,"asksForPaymentDetails":true,"hasPaymentPlan":false},{"code":"business_vehicle","name":"Business Vehicle","description":"x","asksForVehicle":false,"asksForOwner":false,"hasPaymentPlan":false}]}"#

    // dates and the form

    func testDatesAreCheckedTheWayTheAppAsksForThem() {
        let (vm, _, _, _) = make()
        var cal = Calendar(identifier: .gregorian); cal.timeZone = nigeriaTime
        let nextYear = cal.component(.year, from: Date()) + 1
        XCTAssertEqual(vm.dateOrNull("15/06/\(nextYear)"), "\(nextYear)-06-15")
        XCTAssertEqual(vm.dateOrNull("5-6-\(nextYear)"), "\(nextYear)-06-05")
        XCTAssertNil(vm.dateOrNull("15/06/2001")) // a licence cannot have expired already
        XCTAssertNil(vm.dateOrNull("31/02/\(nextYear)")) // there is no 31 February
        XCTAssertNil(vm.dateOrNull("2030-01-01")) // day first, as the app shows it
        XCTAssertEqual(vm.dateOrNull("12/03/1992", future: false), "1992-03-12")
        XCTAssertNil(vm.dateOrNull("12/03/\(cal.component(.year, from: Date()) - 10)", future: false)) // under 18
    }

    func testEachStepSaysWhatIsMissingInTheAppsOwnWords() async {
        let (vm, server, _, _) = make()
        server.handler = { _ in (200, self.arrangements) }
        vm.arrangements = (try? await vm.api.arrangements()) ?? []
        XCTAssertEqual(vm.arrangements.count, 4)
        XCTAssertEqual(vm.applyProblem(), "Choose how you will drive with us.")
        vm.form.arrangementCode = "third_party"
        vm.applyStep = 1
        XCTAssertEqual(vm.applyProblem(), "Choose your date of birth. You must be at least 18.")
        vm.form.dateOfBirth = "12/03/1992"; XCTAssertEqual(vm.applyProblem(), "Enter your home address.")
        vm.form.address = "14 Allen Avenue, Ikeja"; XCTAssertEqual(vm.applyProblem(), "Your NIN is 11 digits.")
        vm.form.nin = "12345678901"; XCTAssertEqual(vm.applyProblem(), "Enter your LASDRI number.")
        vm.form.lassdri = "LAS123"; XCTAssertEqual(vm.applyProblem(), "Enter a valid email address.")
        vm.form.email = "ada@example.com"; XCTAssertEqual(vm.applyProblem(), "Verify your email address with the code we send to it.")
        vm.emailVerified = "Ada@Example.com"; XCTAssertEqual(vm.applyProblem(), "Add your photo. Riders and our team need to recognise you.")
        vm.form.email = "other@example.com"; XCTAssertEqual(vm.applyProblem(), "Verify your email address with the code we send to it.") // a changed address needs a fresh code
        vm.form.email = "ada@example.com"
        vm.form.uploads["selfie"] = "file-1"; XCTAssertNil(vm.applyProblem())
        vm.applyStep = 2
        XCTAssertEqual(vm.applyProblem(), "Enter your next of kin's full name.")
        vm.form.kinName = "Folake"; XCTAssertEqual(vm.applyProblem(), "Enter your next of kin's 11-digit phone number.")
        vm.form.kinPhone = "08030000010"; XCTAssertEqual(vm.applyProblem(), "Enter your next of kin's address.")
        vm.form.kinAddress = "Ikeja"; XCTAssertNil(vm.applyProblem())
        vm.applyStep = 3
        XCTAssertEqual(vm.applyProblem(), "Check the plate number.")
        vm.form.plate = "KJA-482AB"; XCTAssertEqual(vm.applyProblem(), "Enter the model and colour of the vehicle.")
        vm.form.make = "Toyota Corolla"; vm.form.colour = "Silver"; XCTAssertEqual(vm.applyProblem(), "Enter the name of the person who owns the car.")
        vm.form.ownerName = "Mr Bello"; XCTAssertEqual(vm.applyProblem(), "Enter the owner's 11-digit phone number.")
        vm.form.ownerPhone = "08031112222"; vm.form.sharePercent = "95"
        XCTAssertEqual(vm.applyProblem(), "Choose what share of your earnings goes toward the car, between 1% and 90%.")
        vm.form.sharePercent = "20"; XCTAssertNil(vm.applyProblem())
    }

    func testPaymentInProgressAsksWhatIsStillOwedAndTheShare() async {
        let (vm, server, _, _) = make()
        server.handler = { _ in (200, self.arrangements) }
        vm.arrangements = (try? await vm.api.arrangements()) ?? []
        XCTAssertEqual(vm.arrangements.first { $0.code == "own_payment_plan" }?.asksForPaymentDetails, true)
        XCTAssertEqual(vm.arrangements.first { $0.code == "own" }?.asksForPaymentDetails, false)
        vm.form.arrangementCode = "own_payment_plan"
        vm.applyStep = 3
        vm.form.plate = "KJA-482AB"; vm.form.make = "Toyota Corolla"; vm.form.colour = "Silver"
        XCTAssertEqual(vm.applyProblem(), "Enter how much you still owe on the vehicle.")
        vm.form.owedText = "2000000"; vm.form.sharePercent = "95"
        XCTAssertEqual(vm.applyProblem(), "Choose what share of your net earnings to set aside, from 0% to 50%.")
        vm.form.sharePercent = "20"
        XCTAssertEqual(vm.applyProblem(), "Read the terms and tick the box to accept them.") // never accepted for the driver
        vm.form.agreedSig = AgreementRules.sig(vm.form)
        XCTAssertNil(vm.applyProblem())
        vm.form.sharePercent = "25"; XCTAssertEqual(vm.applyProblem(), "Read the terms and tick the box to accept them.") // the terms changed: accept afresh
        vm.form.sharePercent = "20"
        XCTAssertEqual(vm.neededDocuments(), ["drivers_licence", "lassdri", "vehicle_photo", "insurance"]) // a car the driver brings: same papers as a fully paid one
    }

    func testVehicleAgreementsAreAcceptedByTheDriverOnly() {
        var f = ApplicationFields(); f.arrangementCode = "own"
        XCTAssertEqual(AgreementRules.problem(f), "Confirm that your car is fully paid for.")
        f.agreedSig = AgreementRules.sig(f); XCTAssertNil(AgreementRules.problem(f))
        f.arrangementCode = "own_payment_plan"; f.agreedSig = ""; f.owedText = "2000000"; f.sharePercent = "20"
        XCTAssertEqual(AgreementRules.problem(f), "Read the terms and tick the box to accept them.") // never ticked for the driver
        f.agreedSig = AgreementRules.sig(f); XCTAssertNil(AgreementRules.problem(f))
        f.sharePercent = "25"; XCTAssertFalse(AgreementRules.accepted(f)) // a figure changed after ticking
        // a business vehicle and the platform plan ask the driver for nothing: an administrator assigns the vehicle and the default plan applies
        f.arrangementCode = "business_vehicle"; XCTAssertNil(AgreementRules.problem(f))
        f.arrangementCode = "platform_plan"; XCTAssertNil(AgreementRules.problem(f))
        XCTAssertEqual(AgreementRules.kobo("15,000"), 1_500_000)
    }

    func testABusinessVehicleSkipsTheVehicleStep() async {
        let (vm, server, _, _) = make()
        server.handler = { _ in (200, self.arrangements) }
        vm.arrangements = (try? await vm.api.arrangements()) ?? []
        vm.form.arrangementCode = "own"; XCTAssertEqual(vm.applySteps, [0, 1, 2, 3, 4])
        vm.form.arrangementCode = "own_payment_plan"; XCTAssertEqual(vm.applySteps, [0, 1, 2, 3, 4])
        vm.form.arrangementCode = "business_vehicle"; XCTAssertEqual(vm.applySteps, [0, 1, 2, 4]) // step 5 (the vehicle) is skipped
        vm.applyStep = 2; vm.form.kinName = "Folake"; vm.form.kinPhone = "08030000010"; vm.form.kinAddress = "Ikeja"
        vm.applyNext(); XCTAssertEqual(vm.applyStep, 4) // next of kin goes straight to the documents
        vm.applyBack(); XCTAssertEqual(vm.applyStep, 2) // and back again
    }

    func testMoneyIsShownWithSeparatorsAndStoredAsPlainDigits() {
        XCTAssertEqual(groupThousands("1000"), "1,000")
        XCTAssertEqual(groupThousands("10000"), "10,000")
        XCTAssertEqual(groupThousands("1000000"), "1,000,000")
        XCTAssertEqual(groupThousands("2500000"), "2,500,000")
        XCTAssertEqual(groupThousands("999"), "999")
        XCTAssertEqual(moneyDigits("2,500,000"), "2500000")
        XCTAssertEqual(moneyDigits("007"), "7")
        XCTAssertEqual(moneyDigits("0"), "0")
        XCTAssertEqual(moneyDigits(""), "")
        XCTAssertEqual(moneyDigits("12ab34"), "1234")
        XCTAssertEqual(moneyDigits("1,000.50"), "1000") // never 100,050
    }

    func testTheDocumentsStepAsksForWhatTheArrangementNeeds() async {
        let (vm, server, _, _) = make()
        server.handler = { _ in (200, self.arrangements) }
        vm.arrangements = (try? await vm.api.arrangements()) ?? []
        vm.form.arrangementCode = "own"
        XCTAssertEqual(vm.neededDocuments(), ["drivers_licence", "lassdri", "vehicle_photo", "insurance"])
        vm.form.arrangementCode = "business_vehicle" // the business looks after the vehicle
        XCTAssertEqual(vm.neededDocuments(), ["drivers_licence", "lassdri"])
        vm.applyStep = 4
        XCTAssertEqual(vm.applyProblem(), "Enter your driver's licence number.")
        vm.form.licenceNumber = "ABC12345"
        XCTAssertEqual(vm.applyProblem(), "Choose when your licence expires. It must be in the future.")
        var cal = Calendar(identifier: .gregorian); cal.timeZone = nigeriaTime
        vm.form.licenceExpiry = "01/01/\(cal.component(.year, from: Date()) + 2)"
        XCTAssertEqual(vm.applyProblem(), "Upload a photo for: Driver's licence, LASDRI card.")
        vm.form.uploads = ["drivers_licence": "f1", "lassdri": "f2"]
        XCTAssertNil(vm.applyProblem())
    }

    func testTheApplicationIsSavedOnThePhoneAndComesBackForTheSameNumberOnly() {
        let (vm, _, _, _) = make()
        vm.phoneDigits = "08031234567"
        vm.form.arrangementCode = "own"; vm.form.nin = "123"; vm.form.uploads["selfie"] = "f1"; vm.applyStep = 2
        vm.saveDraft()
        // a fresh app, same phone number
        let defaults = vm.defaults
        let server = PretendServer(); let (client, _) = makeClient(server)
        let again = DriverViewModel(client: client, platform: NoPlatform(), location: DeviceLocation(source: PretendLocation()), supportFolder: tempFolder(), defaults: defaults)
        again.phoneDigits = "08031234567"
        XCTAssertTrue(again.loadDraft())
        XCTAssertEqual(again.form.nin, "123"); XCTAssertEqual(again.form.uploads["selfie"], "f1"); XCTAssertEqual(again.applyStep, 2)
        let other = DriverViewModel(client: client, platform: NoPlatform(), location: DeviceLocation(source: PretendLocation()), supportFolder: tempFolder(), defaults: defaults)
        other.phoneDigits = "08099999999"
        XCTAssertFalse(other.loadDraft()) // another person's draft is never shown
    }

    func testANumberAlreadyRegisteredIsMarkedOnItsFieldAndBlocksTheStep() async {
        let (vm, server, _, _) = make()
        server.handler = { _ in (200, #"{"available":false}"#) }
        vm.checkIdentifier(field: "nin", kind: "nin", value: "12345678901", ready: true)
        await eventually("marked") { vm.fieldErrors["nin"] != nil }
        XCTAssertEqual(vm.fieldErrors["nin"], "This NIN is already registered.")
        vm.checkIdentifier(field: "nin", kind: "nin", value: "1234", ready: false) // edited: the mark goes
        XCTAssertNil(vm.fieldErrors["nin"])
    }

    func testTheLiveCheckShowsCheckingThenFreeOrTakenAndNothingWhenItCouldNotBeMade() async {
        let (vm, server, _, _) = make()
        server.handler = { _ in (200, #"{"available":true}"#) }
        vm.checkIdentifier(field: "nin", kind: "nin", value: "12345678901", ready: true)
        await eventually("free") { vm.identifierState["nin"] == .ok }
        XCTAssertNil(vm.fieldErrors["nin"])
        vm.checkIdentifier(field: "nin", kind: "nin", value: "123", ready: false) // edited: the tick goes
        XCTAssertNil(vm.identifierState["nin"])

        server.handler = { _ in (200, #"{"available":false}"#) }
        vm.checkIdentifier(field: "lassdri", kind: "lassdri", value: "LAS1234", ready: true)
        await eventually("taken") { vm.identifierState["lassdri"] == .taken }
        XCTAssertEqual(vm.fieldErrors["lassdri"], "This LASDRI number is already registered.")

        server.handler = { _ in (500, #"{"message":"down"}"#) }
        vm.checkIdentifier(field: "licenceNumber", kind: "drivers_licence", value: "ABC12345AA01", ready: true)
        try? await Task.sleep(nanoseconds: 300_000_000)
        XCTAssertNotEqual(vm.identifierState["licenceNumber"], .ok) // a check that failed is never shown as a tick
        XCTAssertNil(vm.fieldErrors["licenceNumber"])               // and does not stop the driver
    }

    func testTheServerRefusingANumberTakesTheDriverBackToItsStep() async {
        let (vm, server, _, _) = make()
        server.handler = { r in
            if r.method == "POST" && r.path == "/driver/application" { return (409, #"{"message":"This NIN is already registered.","code":"duplicate_identifier","field":"nin"}"#) }
            return (200, self.arrangements)
        }
        vm.arrangements = (try? await vm.api.arrangements()) ?? []
        vm.form.arrangementCode = "own"; vm.applyStep = 4
        vm.submitApplication()
        await eventually("refused") { vm.fieldErrors["nin"] != nil }
        XCTAssertEqual(vm.applyStep, 1)
        XCTAssertEqual(vm.applyError, "Please correct the number marked in red.")
        XCTAssertFalse(vm.applying)
    }

    func testSubmittingTwiceQuicklySendsTheApplicationOnce() async {
        let (vm, server, _, _) = make()
        server.handler = { r in
            if r.method == "POST" && r.path == "/driver/application" { return (200, #"{"id":"a1"}"#) }
            if r.path == "/driver/application" { return (200, #"{"status":"SUBMITTED","arrangement":"own"}"#) }
            return (200, self.arrangements)
        }
        vm.arrangements = (try? await vm.api.arrangements()) ?? []
        vm.form.arrangementCode = "own"; vm.form.email = "ada@example.com"
        vm.submitApplication(); vm.submitApplication()
        await eventually("sent") { vm.current == .applicationStatus }
        XCTAssertEqual(server.seen.filter { $0.method == "POST" && $0.path == "/driver/application" }.count, 1)
        XCTAssertEqual(vm.dialog, .verifying)
    }

    // sign-in

    func testARidersNumberIsTurnedAway() async {
        let (vm, server, _, storage) = make(session: nil)
        server.handler = { r in
            if r.path == "/auth/otp/request" { return (200, #"{"sent":true,"codeLength":6,"resendAfterSeconds":60}"#) }
            return (200, #"{"accessToken":"a","refreshToken":"r","role":"rider"}"#)
        }
        vm.onPhoneChange("08031234567"); vm.sendCode()
        await eventually("otp") { vm.current == .otp && !vm.busy }
        vm.onOtpChange("123456")
        await eventually("refused") { vm.dialog == .notRegistered }
        XCTAssertNil(storage.load())
    }

    func testADriverWithNoApplicationGoesToTheApplication() async {
        let (vm, server, _, _) = make(session: nil)
        server.handler = { r in
            switch r.path {
            case "/auth/otp/request": return (200, #"{"sent":true,"codeLength":6,"resendAfterSeconds":60}"#)
            case "/auth/otp/verify": return (200, #"{"accessToken":"a","refreshToken":"r","role":"driver"}"#)
            case "/driver/application": return (200, "{}")
            default: return (200, self.arrangements)
            }
        }
        vm.onPhoneChange("08031234567"); vm.sendCode()
        await eventually("otp") { vm.current == .otp && !vm.busy }
        vm.onOtpChange("123456")
        await eventually("application") { vm.current == .apply }
        XCTAssertEqual(vm.arrangements.count, 4)
        XCTAssertEqual(vm.form.arrangementCode, "own")
    }

    func testAnApprovedDriverWhoFinishedTheAgreementGoesStraightOn() async {
        let (vm, server, _, _) = make()
        server.handler = { r in
            switch r.path {
            case "/driver/application": return (200, #"{"status":"APPROVED","arrangement":"own"}"#)
            case "/driver/settlement": return (200, #"{"done":true,"needsAgreement":false}"#)
            default: return (200, "{}")
            }
        }
        vm.finishSignIn()
        await eventually("location screen") { vm.current == .locationPermission }
    }

    func testAnUnfinishedApplicationGoesToItsStatusPage() async {
        let (vm, server, _, _) = make()
        server.handler = { r in r.path == "/driver/application" ? (200, #"{"status":"SUBMITTED","arrangement":"own"}"#) : (200, "{}") }
        vm.finishSignIn()
        await eventually("status") { vm.current == .applicationStatus }
        XCTAssertEqual(vm.application?.status, "SUBMITTED")
    }

    // going online and the ride

    func testGoingOnlineNeedsLocationAndShowsOfflineWithAReasonIfItIsDenied() {
        let (vm, _, platform, _) = make(auth: .denied)
        vm.confirmGoOnline()
        XCTAssertFalse(vm.online)
        XCTAssertEqual(vm.dialog, .locationDenied)
        platform.locationAuth = .always
        vm.confirmGoOnline()
        XCTAssertTrue(vm.online)
        XCTAssertTrue(platform.sharing)
        vm.confirmGoOffline()
        XCTAssertFalse(vm.online)
        XCTAssertFalse(platform.sharing)
    }

    func testTheChecksStopTheDriverForRealProblemsButOnlyAdviseAboutAlerts() {
        let (vm, _, platform, _) = make(auth: .whileUsing)
        vm.profile = DriverProfile(); vm.profile.active = true
        vm.profile.vehicle = Vehicle(make: "", model: "Camry", year: 0, plate: "KJA-482AB", colour: "Blue")
        platform.notificationsAllowed = false
        vm.walletKobo = 50_000 // ₦500: below the ₦1,000 a driver needs to go online and be offered trips
        XCTAssertFalse(vm.goOnlineChecks.filter { !$0.soft }.allSatisfy { $0.ok })
        XCTAssertEqual(vm.walletShortKobo, 50_000)
        vm.walletKobo = 100_000
        let hard = vm.goOnlineChecks.filter { !$0.soft }
        XCTAssertTrue(hard.allSatisfy { $0.ok }) // account, vehicle and wallet (exactly ₦1,000) are fine
        XCTAssertTrue(vm.alertAdvice) // but location is not "always" and alerts are off
        XCTAssertEqual(vm.goOnlineChecks.filter { $0.soft && !$0.ok }.compactMap(\.fix).sorted(), ["location", "notifications"])
        vm.askGoOnline()
        XCTAssertEqual(vm.dialog, .goOnline) // advice does not stand in the way
        vm.dialog = nil
        vm.walletKobo = -50_000
        XCTAssertFalse(vm.goOnlineChecks.filter { !$0.soft }.allSatisfy { $0.ok })
        vm.askGoOnline()
        XCTAssertEqual(vm.current, .goOnlineChecks)
    }

    private func rideServer(_ server: PretendServer, paymentMethod: String = "cash", paymentStatus: String = "") {
        server.handler = { r in
            switch (r.method, r.path.split(separator: "?").first.map(String.init) ?? r.path) {
            case ("POST", "/driver/rides/r1/accept"): return (200, #"{"ok":true}"#)
            case ("GET", "/driver/rides/active"): return (200, #"{"ride":{"rideId":"r1","code":"AB12-CD34","status":"DRIVER_ASSIGNED","pickup":{"lat":6.5,"lng":3.3},"dropoff":{"lat":6.6,"lng":3.4},"rider":{"name":"Ada","phone":"+2348031234567"}}}"#)
            case ("POST", "/maps/route"): return (200, #"{"distanceM":5000,"durationS":600,"polyline":"_p~iF~ps|U_ulLnnqC","source":"mapbox"}"#)
            case ("POST", "/driver/rides/r1/complete"): return (200, #"{"lines":[{"label":"Booking Fee","amountKobo":100000},{"label":"Distance","amountKobo":126000}],"totalKobo":226000,"commissionKobo":27120,"driverEarnKobo":198880,"taxKobo":3000,"paymentMethod":"\#(paymentMethod)","paymentStatus":"\#(paymentStatus)"}"#)
            case ("POST", _): return (200, #"{"ok":true}"#)
            default: return (200, "{}")
            }
        }
    }

    func testAnOfferRingsAndAnsweringItStopsTheRing() async {
        let (vm, server, platform, _) = make()
        rideServer(server)
        vm.online = true
        vm.offerArrived(ServerOffer(rideId: "r1", code: "AB12-CD34", secondsLeft: 15, category: "Regular", paymentMethod: "cash", pickup: MapPoint(6.5, 3.3), pickupAddress: "Ikeja", dropoff: MapPoint(6.6, 3.4),
                                    dropoffAddress: "Lekki", pickupKm: 1.2, expectedKobo: 226_000, riderName: "Ada"))
        XCTAssertEqual(vm.phase, .offer)
        XCTAssertEqual(platform.alertRide, "r1")
        XCTAssertEqual(vm.offer.fare, 226_000)
        XCTAssertEqual(vm.offer.pickupMin, 3)
        vm.accept()
        await eventually("heading to pickup") { vm.phase == .toPickup }
        XCTAssertNil(platform.alertRide)
        XCTAssertTrue(platform.tripPrecision) // fast, exact position while the rider watches
        vm.go(.none)
        vm.rideJob?.cancel()
    }

    func testTheSameOfferIsNotShownTwiceAndAStaleOneIsIgnored() {
        let (vm, _, _, _) = make()
        vm.online = true
        func offer(_ id: String, left: Int) -> ServerOffer { ServerOffer(rideId: id, code: "C", secondsLeft: left, category: "", paymentMethod: "cash", pickup: MapPoint(0, 0), pickupAddress: nil, dropoff: MapPoint(0, 0), dropoffAddress: nil, pickupKm: nil, expectedKobo: nil, riderName: "A") }
        vm.offerArrived(offer("r1", left: 1)) // about to run out: not worth ringing
        XCTAssertEqual(vm.phase, .none)
        vm.offerArrived(offer("r1", left: 15))
        XCTAssertEqual(vm.phase, .offer)
        vm.decline()
        XCTAssertEqual(vm.phase, .none)
        vm.offerArrived(offer("r1", left: 15)) // the server still holds it for a moment: it is not shown again
        XCTAssertEqual(vm.phase, .none)
        vm.offerArrived(nil)
        vm.offerArrived(offer("r2", left: 15))
        XCTAssertEqual(vm.phase, .offer)
        vm.go(.none); vm.rideJob?.cancel()
    }

    func testAWholeTripFromAcceptingToRatingThePassenger() async {
        let (vm, server, platform, _) = make()
        rideServer(server, paymentMethod: "wallet", paymentStatus: "PAID")
        vm.online = true
        vm.recorder.setAllowed(true) // the server has audio on and the driver agreed
        vm.offerArrived(ServerOffer(rideId: "r1", code: "AB12-CD34", secondsLeft: 15, category: "Regular", paymentMethod: "wallet", pickup: MapPoint(6.5, 3.3), pickupAddress: "Ikeja", dropoff: MapPoint(6.6, 3.4),
                                    dropoffAddress: "Lekki", pickupKm: 1.2, expectedKobo: 226_000, riderName: "Ada"))
        vm.accept()
        await eventually("to pickup") { vm.phase == .toPickup }
        vm.arrived()
        await eventually("waiting") { vm.phase == .waiting }
        XCTAssertNil(platform.recordingRide) // nothing is recorded while waiting at the pickup
        vm.startTrip()
        await eventually("in trip") { vm.phase == .inTrip }
        XCTAssertEqual(platform.recordingRide, "r1") // the audio starts when the trip begins, and only because it is allowed
        vm.tripKm = 5.2; vm.tripSeconds = 640
        vm.endTrip()
        await eventually("collect") { vm.phase == .collect }
        XCTAssertNil(platform.recordingRide) // the trip is over: the audio stops here
        XCTAssertEqual(vm.receipt.total, 226_000)
        XCTAssertEqual(vm.receipt.earn, 198_880)
        XCTAssertEqual(vm.receipt.serviceRatePercent, 12)
        XCTAssertTrue(vm.paidByWallet)
        XCTAssertTrue(vm.paymentConfirmed) // a wallet trip is "Paid" only once the server says so
        let complete = server.seen.first { $0.path == "/driver/rides/r1/complete" }!
        XCTAssertTrue(complete.body.contains(#""distanceM":5200"#))
        XCTAssertGreaterThanOrEqual(JSON(parsing: complete.body)?["durationS"]?.int ?? 0, 640) // the trip clock keeps ticking (fast, in this test)
        vm.cashCollected()
        XCTAssertEqual(vm.phase, .complete) // riders rate drivers; the driver is not asked to rate the rider
        XCTAssertFalse(server.seen.contains { $0.path == "/rides/r1/rating" })
        vm.finishRide()
        XCTAssertEqual(vm.phase, .none)
        XCTAssertEqual(vm.tab, .home)
    }

    func testACashTripIsNotShownAsPaidUntilTheServerSaysSo() async {
        let (vm, server, _, _) = make()
        rideServer(server, paymentMethod: "wallet", paymentStatus: "PENDING")
        vm.online = true
        vm.realRideId = "r1"
        vm.go(.inTrip)
        vm.endTrip()
        await eventually("collect") { vm.phase == .collect }
        XCTAssertTrue(vm.paidByWallet)
        XCTAssertFalse(vm.paymentConfirmed)
    }

    func testAnEndTripThatFailsKeepsTheDriverOnTheTripWithANotice() async {
        let (vm, server, _, _) = make()
        server.handler = { r in r.path.hasSuffix("/complete") ? (500, "{}") : (200, "{}") }
        vm.realRideId = "r1"; vm.go(.inTrip)
        vm.endTrip()
        await eventually("notice") { vm.toast != nil }
        XCTAssertEqual(vm.phase, .inTrip)
        XCTAssertEqual(vm.toast?.title, "Could not end the trip")
        XCTAssertEqual(vm.toast?.text, "Something went wrong. Please try again.")
    }

    func testTheSosAlertIsSentOnceWithItsOwnKeyAndCanBeCancelled() async {
        let (vm, server, _, _) = make()
        server.handler = { _ in (200, #"{"stored":true}"#) }
        vm.go(.inTrip)
        vm.sendSos()
        XCTAssertEqual(vm.phase, .sosSent)
        await eventually("sent") { vm.sosSteps == 2 }
        let sos = server.seen.first { $0.path == "/sos" }!
        XCTAssertNotNil(sos.headers["Idempotency-Key"])
        vm.cancelSos()
        XCTAssertEqual(vm.phase, .inTrip) // back to where the trip was
    }

    func testTheVehicleAgreementNeedsATickAndAShareInRange() async {
        let (vm, server, _, _) = make()
        server.handler = { r in
            if r.path == "/driver/settlement" { return (200, #"{"done":false,"needsAgreement":true,"vehicle":{"make":"Toyota","colour":"Silver","plate":"KJA482AB"},"terms":{"kind":"third_party","percent":20,"canChange":true,"owner":{"name":"Mr Bello"}}}"#) }
            return (200, "{}")
        }
        await vm.openSettlement()
        XCTAssertEqual(vm.current, .settlement)
        XCTAssertEqual(vm.agreement?.vehicle, "Toyota · Silver · KJA-482AB")
        XCTAssertEqual(vm.agreementShare, "20")
        vm.agreementShare = "95"
        vm.finishSettlement()
        XCTAssertEqual(vm.settleError, "Choose a share between 0% and 50% for a car you are paying for, or 1% and 90% otherwise.")
        vm.agreementShare = "25"
        vm.finishSettlement()
        XCTAssertEqual(vm.settleError, "Tick the box to say you agree.")
        XCTAssertEqual(vm.agreementExample().cut, 250_000) // 25% of N10,000
        vm.agreementTicked = true
        vm.finishSettlement()
        await eventually("accepted") { vm.current == .locationPermission }
        XCTAssertTrue(server.seen.first { $0.path == "/driver/vehicle-terms/accept" }!.body.contains("2500"))
    }

    func testTheWalletTopUpFlowAsksTheServerAndCreditsOnlyOnItsAnswer() async {
        let (vm, server, _, _) = make()
        server.handler = { r in
            if r.method == "POST" && r.path == "/wallet/topups" { return (200, #"{"reference":"topup_3","authorizationUrl":"https://checkout.paystack.com/x"}"#) }
            if r.path == "/wallet/topups/topup_3" { return (200, #"{"state":"success","amountKobo":500000}"#) }
            if r.path == "/wallet" { return (200, #"{"balanceKobo":500000}"#) }
            return (200, "{}")
        }
        vm.topUp(500_000)
        await eventually("checkout") { vm.current == .checkout }
        vm.finishCheckout()
        await eventually("toast") { vm.toast?.title == "Payment received" }
        XCTAssertFalse(vm.toast?.warn ?? true)
        await eventually("balance") { vm.walletKobo == 500_000 }
    }

    func testSayingTheCashWasNotReceivedReportsTheTripAndTakesTheDriverHome() async {
        let (vm, server, _, _) = make()
        server.handler = { s in s.path.hasSuffix("/cash-not-received") ? (200, #"{"status":"OPEN","ticketCode":"TK1"}"#) : (200, #"{"items":[]}"#) }
        vm.reset(.main); vm.realRideId = "ride-1"; vm.phase = .collect
        vm.reportCashNotPaid()
        XCTAssertEqual(vm.current, .help)
        XCTAssertEqual(vm.reportCashRideId, "ride-1")
        vm.sendReport(topic: "payment", message: "The rider did not give me the cash")
        await eventually("home") { vm.current == .main && vm.phase == .none && vm.reportCashRideId == nil }
        let sent = server.seen.first { $0.path == "/driver/rides/ride-1/cash-not-received" }
        XCTAssertNotNil(sent)
        XCTAssertNotNil(sent?.headers["Idempotency-Key"])
        XCTAssertTrue(sent?.body.contains("did not give me the cash") == true)
        XCTAssertFalse(server.seen.contains { $0.path == "/support/tickets" }, "the cash report must not also go in as an ordinary report")
    }

    func testBackingOutOfTheCashReportLeavesTheTripAsItWas() async {
        let (vm, server, _, _) = make()
        vm.reset(.main); vm.realRideId = "ride-1"; vm.phase = .collect
        vm.reportCashNotPaid(); vm.pop(); vm.reportCashRideId = nil // the form clears it when it goes away
        XCTAssertEqual(vm.phase, .collect)
        XCTAssertFalse(server.seen.contains { $0.path.contains("cash-not-received") })
    }

    func testAnOrdinaryReportStillGoesToSupportAndStaysOnTheForm() async {
        let (vm, server, _, _) = make()
        server.handler = { s in (200, s.path.hasPrefix("/support/tickets") && s.method == "GET" ? #"{"items":[]}"# : "{}") }
        vm.reset(.main); vm.push(.help)
        vm.sendReport(topic: "app", message: "The map is slow")
        await eventually("sent") { vm.reportNotice != nil }
        XCTAssertEqual(vm.current, .help)
        XCTAssertTrue(server.seen.contains { $0.path == "/support/tickets" && $0.method == "POST" })
    }

    func testTripsCarryTheirIdAndWhereTheCashReportHasGot() async throws {
        let (vm, server, _, _) = make()
        server.handler = { _ in (200, #"{"items":[{"id":"ride-9","code":"AB12","at":"2026-12-26T10:00:00Z","paymentMethod":"cash","pickup":"A","dropoff":"B","rider":"Ada","totalKobo":350000,"taxKobo":3000,"commissionKobo":40000,"earnedKobo":300000,"cashIssue":"OPEN","paymentNotReceived":true},{"id":"ride-8","code":"CD34","at":"2026-12-26T09:00:00Z","paymentMethod":"cash","pickup":"A","dropoff":"B","rider":"Ada","totalKobo":100000,"taxKobo":0,"commissionKobo":0,"earnedKobo":0}],"today":{"trips":1}}"#) }
        let (trips, _) = try await vm.api.trips()
        XCTAssertEqual(trips[0].rideId, "ride-9")
        XCTAssertTrue(trips[0].paymentNotReceived)
        XCTAssertEqual(trips[1].rideId, "ride-8")
        XCTAssertFalse(trips[1].paymentNotReceived)
        XCTAssertNil(trips[1].cashIssue)
    }

    func testConfirmingTheCashWasReceivedCallsTheServerAndRefreshesTrips() async {
        let (vm, server, _, _) = make()
        server.handler = { s in s.path.hasSuffix("/cash-received") ? (200, #"{"status":"RECEIVED"}"#) : (200, #"{"items":[]}"#) }
        var t = TripRecord(code: "AB12", whenText: "", receipt: .empty, pickup: "A", dropoff: "B", distanceKm: 1, durationSeconds: 60, payment: "Cash", rider: Rider(name: "Ada"))
        t.rideId = "ride-9"; t.cashIssue = "OPEN"
        vm.confirmCashReceived(t)
        XCTAssertEqual(vm.pendingConfirm?.label, "Yes, payment received")
        vm.pendingConfirm?.action()
        await eventually("sent") { server.seen.contains { $0.path == "/driver/rides/ride-9/cash-received" } }
    }
}

// MARK: - changing the share of each trip

final class VehicleShareTests: XCTestCase {
    func testChangingTheShareSendsTheNewPercentAsBasisPointsWithAgreement() async throws {
        let server = PretendServer(); let (client, _) = makeClient(server)
        try await DriverApi(client).changeVehicleShare(bps: 2000)
        let post = server.seen.first { $0.path == "/driver/vehicle-savings/share" }
        XCTAssertEqual(post?.method, "POST")
        XCTAssertTrue(post?.body.contains(#""bps":2000"#) == true)
        XCTAssertTrue(post?.body.contains(#""agree":true"#) == true)
    }
}

final class PayoutAvailableTests: XCTestCase {
    func testThePayableAmountComesFromTheServerNotFromTheWalletBalance() async throws {
        let server = PretendServer(); let (client, _) = makeClient(server)
        server.handler = { _ in (200, #"{"payableKobo":300000,"keptForFeesKobo":150000,"owedKobo":0,"walletKobo":450000}"#) }
        let a = try await DriverApi(client).payoutAvailable()
        XCTAssertEqual(a, PayoutAvailable(payable: 300_000, keptForFees: 150_000, owed: 0))
        XCTAssertEqual(server.seen.first?.path, "/payouts/available")
    }
}
