import XCTest
import NinejaCore
@testable import RiderKit
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// A pretend server: answers each request by calling `handler`, and remembers what it was asked.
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
    var hasPermission: Bool
    var onReading: (@MainActor (Reading) -> Void)?
    init(permission: Bool = true) { hasPermission = permission }
    func start(_ onReading: @escaping @MainActor (Reading) -> Void) { self.onReading = onReading }
    func stop() { onReading = nil }
}

@MainActor
final class RiderViewModelTests: XCTestCase {
    private var servers: [PretendServer] = []

    private func make(session: Session? = nil, permission: Bool = true, manyRideTypes: Bool = true) -> (vm: RiderViewModel, server: PretendServer, storage: MemorySessionStorage, place: PretendLocation) {
        let server = PretendServer(); let storage = MemorySessionStorage(session)
        let client = ApiClient(baseURL: "https://api.test", appVersion: "1.0", storage: storage, deviceId: "dev", lockKey: UUID().uuidString, transport: server)
        let place = PretendLocation(permission: permission)
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let vm = RiderViewModel(client: client, location: DeviceLocation(source: place), defaults: defaults, pause: { _ in try? await Task.sleep(nanoseconds: 1_000_000) })
        // the app starts with only 9jaRide until the server answers; these tests are about several ride types, which come back later, so they start with three
        if manyRideTypes { vm.categoryNames = [("regular", "Regular"), ("comfort", "Comfort"), ("package", "Send Package")] }
        servers.append(server)
        // stop every background loop when the test ends, so one test cannot slow down the next
        addTeardownBlock { @MainActor in vm.endRide(); vm.chat.stop(); vm.pollJob?.cancel(); vm.resendJob?.cancel(); vm.searchJob?.cancel() }
        return (vm, server, storage, place)
    }

    private func eventually(_ what: String = "", _ ok: @MainActor () -> Bool) async {
        for _ in 0..<1200 { if ok() { return }; try? await Task.sleep(nanoseconds: 5_000_000) }
        XCTFail("never happened: \(what)")
    }

    private let otpAnswer = #"{"sent":true,"sentTo":"sms","expiresInSeconds":300,"resendAfterSeconds":60,"codeLength":6,"testMode":false}"#
    private let loginAnswer = #"{"accessToken":"a1","refreshToken":"r1","role":"rider"}"#

    // MARK: reading a ride

    func testARideIsReadWithItsDriverAndFormattedPlate() {
        let o = JSON(parsing: #"""
        {"id":"r1","shortCode":"7K3M-92QD","status":"DRIVER_ASSIGNED","paymentMethod":"wallet","pickup":{"lat":6.5,"lng":3.3},"dropoff":{"lat":6.6,"lng":3.4},
         "estimate":{"lowKobo":150000,"highKobo":210000},"tracking":{"pickupTravelledM":120,"tripTravelledM":0},"canEditDestination":true,"destinationVersion":"v2",
         "driver":{"name":"Chidi","rating":4.8,"vehicle":{"make":"Toyota Corolla","colour":"Silver","plate":"KJA482AB"}}}
        """#)!
        let r = parseRide(o)!
        XCTAssertEqual(r.id, "r1"); XCTAssertEqual(r.status, "DRIVER_ASSIGNED"); XCTAssertEqual(r.paymentMethod, "wallet")
        XCTAssertEqual(r.estimate, FareRange(low: 150_000, high: 210_000))
        XCTAssertEqual(r.driver?.plate, "KJA-482AB")
        XCTAssertEqual(r.pickupTravelledM, 120)
        XCTAssertTrue(r.canEditDestination)
        XCTAssertEqual(r.destinationVersion, "v2")
        XCTAssertNil(parseRide(JSON(parsing: #"{"status":"x"}"#)!)) // no id: not a ride
    }

    // MARK: signing in

    func testTypingANumberKeepsOnlyElevenDigits() {
        let (vm, _, _, _) = make()
        vm.onPhoneChange("0803 123 4567 89")
        XCTAssertEqual(vm.phoneDigits, "08031234567")
        XCTAssertTrue(vm.phoneValid)
        XCTAssertEqual(vm.maskedPhoneText, "080 *** 4567")
    }

    func testAnInvalidNumberOrMissingNameNeverReachesTheServer() {
        let (vm, server, _, _) = make()
        vm.sendCode(needName: false)
        XCTAssertEqual(vm.message, "Enter your 11-digit mobile number.")
        vm.onPhoneChange("08031234567")
        vm.sendCode(needName: true)
        XCTAssertEqual(vm.message, "Enter your full name.")
        XCTAssertTrue(server.seen.isEmpty)
    }

    func testAskingForACodeOpensTheCodeScreenWithTheServersCooldown() async {
        let (vm, server, _, _) = make()
        server.handler = { _ in (200, self.otpAnswer) }
        vm.onPhoneChange("08031234567")
        vm.sendCode(needName: false)
        await eventually("code screen") { vm.current == .otp }
        XCTAssertEqual(vm.otpLength, 6)
        XCTAssertGreaterThan(vm.resendSeconds, 0)
        XCTAssertTrue(server.seen[0].body.contains("+2348031234567"))
        XCTAssertTrue(server.seen[0].body.contains(#""purpose":"signin""#))
    }

    func testTwoQuickTapsSendOnlyOneCode() async {
        let (vm, server, _, _) = make()
        server.handler = { _ in (200, self.otpAnswer) }
        vm.onPhoneChange("08031234567")
        vm.sendCode(needName: false)
        vm.requestCode() // the second tap, while the first request is on its way
        await eventually("code screen") { vm.current == .otp }
        XCTAssertEqual(server.seen.filter { $0.path == "/auth/otp/request" }.count, 1)
    }

    func testEmailCodesAreOnlyOfferedWhenSigningIn() async {
        let (vm, server, _, _) = make()
        server.handler = { _ in (200, #"{"sent":true,"sentTo":"email","maskedEmail":"a***@example.com","resendAfterSeconds":60,"codeLength":6}"#) }
        vm.onPhoneChange("08031234567")
        vm.sendCode(needName: false)
        await eventually("code") { vm.current == .otp && !vm.busy }
        XCTAssertTrue(vm.canChooseEmailCode)
        vm.requestCode(byEmail: true)
        await eventually("email code asked for") { server.seen.count == 2 }
        XCTAssertTrue(server.seen.last!.body.contains(#""channel":"email""#))
        await eventually("answered") { !vm.busy }
        XCTAssertEqual(vm.codeSentToEmail, "a***@example.com")

        let (signup, s2, _, _) = make()
        s2.handler = { _ in (200, self.otpAnswer) }
        signup.onPhoneChange("08031234567"); signup.fullName = "Ada Obi"
        signup.sendCode(needName: true)
        XCTAssertFalse(signup.canChooseEmailCode)
        await eventually("signup code") { signup.current == .otp && !signup.busy }
        signup.requestCode(byEmail: true) // not allowed while creating an account: a text goes instead
        await eventually("second request") { s2.seen.count == 2 }
        XCTAssertTrue(s2.seen[1].body.contains(#""channel":"sms""#))
        XCTAssertTrue(s2.seen[1].body.contains(#""purpose":"signup""#))
    }

    func testANumberThatAlreadyHasAnAccountIsToldSoBeforeAnyCodeIsSent() async {
        let (vm, server, _, _) = make()
        server.handler = { _ in (409, #"{"message":"This number already has an account. Please sign in instead.","code":"phone_registered"}"#) }
        vm.onPhoneChange("08031234567"); vm.fullName = "Ada Obi"
        vm.sendCode(needName: true)
        await eventually("message") { vm.message != nil }
        XCTAssertEqual(vm.message, "This number already has an account. Please sign in instead.")
        XCTAssertEqual(vm.current, .splash)
    }

    func testARiderIsSignedInAndSentToTheLocationScreenWhenLocationIsNotAllowedYet() async {
        let (vm, server, storage, _) = make(permission: false)
        server.handler = { r in
            if r.path == "/auth/otp/request" { return (200, self.otpAnswer) }
            if r.path == "/auth/otp/verify" { return (200, self.loginAnswer) }
            return (200, "{}")
        }
        vm.onPhoneChange("08031234567"); vm.sendCode(needName: false)
        await eventually("otp") { vm.current == .otp }
        vm.onOtpChange("123456") // the last digit starts the check by itself
        await eventually("signed in") { vm.current == .locationPermission }
        XCTAssertEqual(storage.load()?.accessToken, "a1")
        XCTAssertEqual(vm.toast?.title, "Sign in successful")
    }

    func testADriversNumberIsTurnedAwayAndNotKeptSignedIn() async {
        let (vm, server, storage, _) = make()
        server.handler = { r in r.path == "/auth/otp/verify" ? (200, #"{"accessToken":"a","refreshToken":"r","role":"driver"}"#) : (200, self.otpAnswer) }
        vm.onPhoneChange("08031234567"); vm.sendCode(needName: false)
        await eventually("otp") { vm.current == .otp }
        vm.onOtpChange("123456")
        await eventually("refused") { vm.dialog == .notAllowed }
        XCTAssertNil(storage.load())
    }

    func testANewNumberWithANameIsRegisteredAsARiderAndItsEmailIsKept() async {
        let (vm, server, storage, _) = make()
        server.handler = { r in
            switch r.path {
            case "/auth/otp/request": return (200, self.otpAnswer)
            case "/auth/otp/verify": return (422, #"{"message":"registration required","code":"registration_required","registrationTicket":"tick"}"#)
            case "/auth/register": return (200, self.loginAnswer)
            default: return (200, "{}")
            }
        }
        vm.onPhoneChange("08031234567"); vm.fullName = "Ada Obi"; vm.email = "Ada@Example.com"
        vm.sendCode(needName: true)
        await eventually("otp") { vm.current == .otp }
        vm.onOtpChange("123456")
        await eventually("registered") { storage.load() != nil }
        let reg = server.seen.first { $0.path == "/auth/register" }!
        XCTAssertTrue(reg.body.contains(#""role":"rider""#))
        XCTAssertTrue(reg.body.contains(#""fullName":"Ada Obi""#))
        XCTAssertTrue(reg.body.contains(#""email":"ada@example.com""#))
        XCTAssertTrue(reg.body.contains(#""registrationTicket":"tick""#))
    }

    func testAWrongCodeShowsTheServersWords() async {
        let (vm, server, _, _) = make()
        server.handler = { r in r.path == "/auth/otp/verify" ? (401, #"{"message":"invalid or expired code"}"#) : (200, self.otpAnswer) }
        vm.onPhoneChange("08031234567"); vm.sendCode(needName: false)
        await eventually("otp") { vm.current == .otp }
        vm.onOtpChange("111111")
        await eventually("message") { vm.message != nil }
        XCTAssertEqual(vm.message, "invalid or expired code")
    }

    // MARK: booking

    private let a = Place(address: "Ikeja", point: MapPoint(6.60, 3.35))
    private let b = Place(address: "Lekki", point: MapPoint(6.45, 3.50))

    private func bookingServer(_ server: PretendServer, wallet: Int64 = 500_000) {
        server.handler = { r in
            switch (r.method, r.path.split(separator: "?").first.map(String.init) ?? r.path) {
            case ("POST", "/maps/route"): return (200, #"{"distanceM":15000,"durationS":1800,"polyline":"_p~iF~ps|U_ulLnnqC","source":"mapbox"}"#)
            case ("POST", "/rides/quote"):
                let low = r.body.contains("comfort") ? 300_000 : 200_000
                return (200, #"{"quoteId":"q-\#(low)","expectedKobo":\#(low + 50_000),"lowKobo":\#(low),"highKobo":\#(low + 100_000)}"#)
            case ("GET", "/wallet"): return (200, #"{"balanceKobo":\#(wallet),"availableKobo":\#(wallet)}"#)
            case ("POST", "/rides"): return (200, #"{"rideId":"r1"}"#)
            case ("GET", "/rides/r1"): return (200, #"{"id":"r1","status":"SEARCHING_DRIVER","createdAt":"2026-10-14T10:00:00Z","pickup":{"lat":6.6,"lng":3.35},"dropoff":{"lat":6.45,"lng":3.5}}"#)
            default: return (200, "{}")
            }
        }
    }

    func testChoosingBothPlacesPricesEachKindOfRideOnTheRoadRoute() async {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        bookingServer(server)
        vm.pickup = a; vm.activeField = 1
        vm.choosePlace(b)
        XCTAssertEqual(vm.current, .selectRide)
        await eventually("fares") { !vm.quotesLoading && vm.quotes.count == 3 }
        XCTAssertEqual(vm.route?.distanceM, 15_000)
        XCTAssertFalse(vm.route?.estimated ?? true)
        XCTAssertEqual(vm.quotes["comfort"]?.lowKobo, 300_000)
        XCTAssertNil(vm.quotesError)
    }

    func testARideKindThatCannotBePricedIsSkippedAndTheNextOneIsChosen() async {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        server.handler = { r in
            if r.path == "/rides/quote" { return r.body.contains("regular") ? (400, #"{"message":"not on offer"}"#) : (200, #"{"quoteId":"q","expectedKobo":1,"lowKobo":1,"highKobo":2}"#) }
            return (200, "{}")
        }
        vm.pickup = a; vm.dropoff = b
        vm.goToRideSelection()
        await eventually("fares") { !vm.quotesLoading && !vm.quotes.isEmpty }
        XCTAssertNil(vm.quotes["regular"])
        XCTAssertNotEqual(vm.selectedCategory, "regular")
    }

    func testABusyFareServiceIsAskedAgainByItselfUntilTheFaresArrive() async {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        final class Count: @unchecked Sendable { var n = 0 }
        let asked = Count()
        server.handler = { r in
            guard r.path == "/rides/quote" else { return (200, "{}") }
            asked.n += 1
            return asked.n <= 3 ? (503, "{}") : (200, #"{"quoteId":"q","expectedKobo":250000,"lowKobo":200000,"highKobo":300000}"#) // the first round fails
        }
        vm.pickup = a; vm.dropoff = b
        vm.goToRideSelection()
        await eventually("fares after asking again") { !vm.quotes.isEmpty }
        XCTAssertNil(vm.quotesError) // no error and no Try again: the skeleton stayed until the fares came
        XCTAssertFalse(vm.quotesLoading)
    }

    func testAFareTheServerRefusesSaysSoAtOnce() async {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        server.handler = { r in r.path == "/rides/quote" ? (400, #"{"message":"outside the service area"}"#) : (200, "{}") }
        vm.pickup = a; vm.dropoff = b
        vm.goToRideSelection()
        await eventually("error") { vm.quotesError != nil }
        XCTAssertTrue(vm.quotes.isEmpty)
    }

    func testACashRideIsRequestedOnceWithOneKeyAndThenFollowed() async {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        bookingServer(server)
        vm.pickup = a; vm.dropoff = b; vm.payMethod = "cash"
        vm.goToRideSelection()
        await eventually("fares") { vm.quotes.count == 3 }
        vm.requestRide(); vm.requestRide() // a double tap
        await eventually("ride followed") { vm.ride?.id == "r1" }
        let requests = server.seen.filter { $0.method == "POST" && $0.path == "/rides" }
        XCTAssertEqual(requests.count, 1)
        XCTAssertNotNil(requests[0].headers["Idempotency-Key"])
        XCTAssertTrue(requests[0].body.contains(#""paymentMethod":"cash""#))
        XCTAssertEqual(vm.current, .main)
        vm.endRide()
    }

    func testAWalletRideWithTooLittleMoneyOpensTheTopUpPromptInsteadOfRequesting() async {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        bookingServer(server, wallet: 100_000) // less than the top of the fare range
        vm.pickup = a; vm.dropoff = b; vm.payMethod = "wallet"
        vm.goToRideSelection()
        await eventually("fares and wallet") { vm.quotes.count == 3 && vm.wallet != nil }
        vm.requestRide()
        XCTAssertEqual(vm.current, .walletHold)
        XCTAssertTrue(server.seen.filter { $0.method == "POST" && $0.path == "/rides" }.isEmpty)
    }

    func testTypingInABoxThatHoldsAPlaceStartsANewSearchFromWhatWasAdded() {
        let (vm, _, _, _) = make()
        XCTAssertEqual(vm.insertedText(before: "Ikeja City Mall", after: "Ikeja City Mall Lagos"), " Lagos")
        XCTAssertEqual(vm.insertedText(before: "Ikeja", after: "Ikeja"), "")
        XCTAssertEqual(vm.insertedText(before: "abc", after: "abXc"), "X")
    }

    func testRecentPlacesAreTheLastThreeDifferentDestinations() {
        let (vm, _, _, _) = make()
        func item(_ id: String, _ drop: String?, _ status: String = "TRIP_COMPLETED") -> RideListItem {
            RideListItem(id: id, shortCode: id, status: status, paymentMethod: "cash", category: "regular", createdAt: "", scheduledFor: nil, pickupAddress: "x", dropoffAddress: drop, fareKobo: 1, estimate: nil, dropoff: drop == nil ? nil : MapPoint(6, 3))
        }
        vm.history = [item("1", "Lekki Phase 1, Lagos"), item("2", "Lekki Phase 1, Ikate"), item("3", "Yaba, Lagos"), item("4", nil), item("5", "Surulere", "CANCELLED_BY_RIDER"), item("6", "Ikeja, Lagos"), item("7", "Ajah, Lagos")]
        XCTAssertEqual(vm.recentPlaces.map(\.address), ["Lekki Phase 1, Lagos", "Yaba, Lagos", "Ikeja, Lagos"]) // "Lekki Phase 1" once, cancelled and address-less ones skipped
        XCTAssertEqual(vm.tripCount, 6)
    }

    // MARK: scheduled rides

    private func lagosDate(_ y: Int, _ m: Int, _ d: Int) -> Date { nigeriaCalendar.date(from: DateComponents(year: y, month: m, day: d))! }

    func testAScheduledRideStartsAtTheChosenTimeOnNigeriasClock() {
        let (vm, _, _, _) = make()
        vm.schedHour = 8; vm.schedMinute = 30
        XCTAssertEqual(isoString(vm.firstRideAt(lagosDate(2026, 10, 15))), "2026-10-15T07:30:00Z") // Lagos is one hour ahead of UTC
    }

    func testEachChosenWeekdayStartsOnItsFirstOccurrenceOnOrAfterTheFirstDate() {
        let (vm, _, _, _) = make()
        let thursday = lagosDate(2026, 10, 15)
        let cal = nigeriaCalendar
        func day(_ d: Date) -> String { let c = cal.dateComponents([.year, .month, .day], from: d); return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!) }
        XCTAssertEqual(day(vm.nextOrSame(.thursday, from: thursday)), "2026-10-15") // the same day counts
        XCTAssertEqual(day(vm.nextOrSame(.monday, from: thursday)), "2026-10-19")
        XCTAssertEqual(day(vm.nextOrSame(.sunday, from: thursday)), "2026-10-18")
        XCTAssertEqual(day(vm.nextOrSame(.wednesday, from: thursday)), "2026-10-21")
    }

    func testTheNumberOfWeeksIsKeptWithinTheServersLimits() {
        let (vm, _, _, _) = make()
        XCTAssertEqual(vm.scheduleWeeks, 12)
        vm.schedDays = [.monday]; XCTAssertEqual(vm.scheduleWeeks, 12)
        vm.schedDays = [.monday, .tuesday, .wednesday]; XCTAssertEqual(vm.scheduleWeeks, 10)
        vm.schedDays = Set(Weekday.allCases); XCTAssertEqual(vm.scheduleWeeks, 4) // 7 days x 4 weeks = 28 of the 30 allowed
    }

    func testAScheduleNeedsBothPlacesAndADay() {
        let (vm, _, _, _) = make()
        XCTAssertFalse(vm.scheduleReady)
        vm.pickup = a; vm.dropoff = b
        XCTAssertFalse(vm.scheduleReady)
        vm.schedDate = lagosDate(2026, 10, 20)
        XCTAssertTrue(vm.scheduleReady)
        vm.schedWeekly = true
        XCTAssertFalse(vm.scheduleReady) // weekly needs days and a first date
        vm.schedDays = [.friday]; vm.schedFirstDate = lagosDate(2026, 10, 20)
        XCTAssertTrue(vm.scheduleReady)
    }

    // MARK: wallet

    func testATopUpOpensPaystackInsideTheAppAndIsAskedAboutWhenTheRiderComesBack() async {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        server.handler = { r in
            if r.method == "POST" && r.path == "/wallet/topups" { return (200, #"{"reference":"topup_9","authorizationUrl":"https://checkout.paystack.com/abc"}"#) }
            if r.path == "/wallet/topups/topup_9" { return (200, #"{"state":"success","amountKobo":250000}"#) }
            if r.path == "/wallet" { return (200, #"{"balanceKobo":250000,"availableKobo":250000}"#) }
            return (200, "{}")
        }
        vm.startTopUp(250_000)
        await eventually("checkout") { vm.current == .checkout }
        XCTAssertEqual(vm.checkoutUrl, "https://checkout.paystack.com/abc")
        XCTAssertTrue(server.seen.first { $0.path == "/wallet/topups" }!.body.contains("250000"))
        vm.finishCheckout()
        await eventually("told") { vm.dialog == .notice }
        XCTAssertEqual(vm.notice, "Payment received. ₦2,500 has been added to your wallet.")
        XCTAssertNil(vm.checkoutUrl)
        await eventually("wallet refreshed") { vm.wallet?.balanceKobo == 250_000 }
    }

    func testAPaymentThatWasNeverStartedIsNotAskedAbout() {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        vm.checkTopUp()
        XCTAssertTrue(server.seen.isEmpty)
    }

    // MARK: rating, cancelling, categories

    func testChangingTheStarsDropsCommentsThatBelongToAnotherLevel() {
        let (vm, _, _, _) = make()
        vm.setStars(5); vm.toggleTag("Great service"); vm.toggleTag("Clean vehicle")
        XCTAssertEqual(vm.ratingTags, ["Great service", "Clean vehicle"])
        vm.setStars(1)
        XCTAssertTrue(vm.ratingTags.isEmpty)
        vm.setStars(4); vm.toggleTag("Good service"); vm.toggleTag("Good service")
        XCTAssertTrue(vm.ratingTags.isEmpty) // toggled off again
    }

    func testCategoryNamesComeFromTheServerWithAReadableFallback() async {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"), manyRideTypes: false)
        XCTAssertEqual(vm.categoryLabel("regular"), "9jaRide")
        XCTAssertEqual(vm.categories, ["regular"]) // the only ride until the server says otherwise
        XCTAssertEqual(vm.categoryLabel("airport_pickup"), "Airport pickup")
        server.handler = { _ in (200, #"{"items":[{"code":"regular","label":"Economy"},{"code":"xl","label":"Big car"}]}"#) }
        vm.loadCategories()
        await eventually("categories") { vm.categories == ["regular", "xl"] }
        XCTAssertEqual(vm.categoryLabel("xl"), "Big car")
    }

    func testTheInboxMarksAMessageReadAtOnce() async {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        server.handler = { r in r.method == "GET" ? (200, #"{"items":[{"id":"m1","title":"Welcome to 9jaRide","body":"Hi Ada","createdAt":"2026-10-12T09:00:00Z","read":false}]}"#) : (200, "{}") }
        vm.refreshInbox()
        await eventually("inbox") { vm.inbox.count == 1 }
        XCTAssertEqual(vm.unreadMessages, 1)
        vm.readMessage("m1")
        XCTAssertEqual(vm.unreadMessages, 0)
        await eventually("server told") { server.seen.contains { $0.path == "/me/messages/m1/read" } }
    }

    func testLoggingOutClearsTheSessionAndGoesToTheWelcomeScreen() async {
        let (vm, server, storage, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        server.handler = { _ in (204, "") }
        vm.profile = Profile(id: "1", name: "Ada", phone: "x")
        vm.logout()
        await eventually("welcome") { vm.current == .welcome }
        XCTAssertNil(storage.load())
        XCTAssertNil(vm.profile)
    }

    func testComingBackToTheAppAsksForTheRideAgainAndAFinishedRideIsLeftAlone() async {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        server.handler = { s in
            if s.path.hasPrefix("/rides/r1") { return (200, #"{"id":"r1","status":"SEARCHING_DRIVER","createdAt":"2026-10-14T10:00:00Z","pickup":{"lat":6.6,"lng":3.35},"dropoff":{"lat":6.45,"lng":3.5}}"#) }
            return (200, "{}")
        }
        vm.startWatching("r1")
        await eventually("first answer") { vm.ride?.status == "SEARCHING_DRIVER" }
        let before = server.seen.filter { $0.path.hasPrefix("/rides/r1") }.count
        vm.onVisible(false); vm.onVisible(true)
        await eventually("asked again") { server.seen.filter { $0.path.hasPrefix("/rides/r1") }.count > before }
        // a ride that is over is not watched again
        vm.ride = vm.ride.map { var r = $0; r.status = "TRIP_COMPLETED"; return r }
        vm.pollJob?.cancel(); vm.stopHelpers()
        try? await Task.sleep(nanoseconds: 100_000_000) // anything already on its way has landed
        let n = server.seen.count
        vm.onVisible(true)
        try? await Task.sleep(nanoseconds: 60_000_000)
        XCTAssertFalse(server.seen.dropFirst(n).contains { $0.path.hasPrefix("/rides/r1") })
    }

    func testAnUnpaidCashTripIsShownAndPayingItOpensThePaymentPage() async {
        let (vm, server, _, _) = make(session: Session(accessToken: "a", refreshToken: "r", role: "rider"))
        server.handler = { s in
            if s.path == "/rider/owed" { return (200, #"{"totalKobo":350000,"items":[{"rideId":"r9","rideCode":"AB12","amountKobo":350000,"status":"OPEN"}]}"#) }
            if s.path == "/rider/owed/r9/pay" { return (200, #"{"reference":"topup_1","authorizationUrl":"https://pay.test/topup_1","amountKobo":350000}"#) }
            return (200, "{}")
        }
        vm.refreshOwed()
        await eventually("owed") { vm.owedKobo == 350_000 }
        XCTAssertEqual(vm.owed.first?.code, "AB12")
        vm.payOwed(vm.owed[0])
        await eventually("checkout") { vm.checkoutUrl == "https://pay.test/topup_1" }
        XCTAssertEqual(vm.pendingTopUp.reference, "topup_1")
        XCTAssertEqual(vm.current, .checkout)
    }
}
