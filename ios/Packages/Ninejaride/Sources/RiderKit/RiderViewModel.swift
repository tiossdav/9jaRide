import Foundation
import Observation
import NinejaCore

/// Where the rider is in the app. The first screen is the root; every screen pushed on top of it goes in `path`.
public enum Dest: Hashable, Sendable {
    case splash, welcome, signUp, signIn, otp, locationPermission, main
    case whereTo, setOnMap, selectRide, walletHold, scheduleForm, scheduleConfirm
    case tripDetails(String), receipt(String), reportProblem(String)
    case wallet, topUp
    /// Paystack's payment page, shown inside the app.
    case checkout
    case personalDetails, refer, help, deleteAccount, inbox
}

/// Sheets and dialogs drawn over whatever screen is showing.
public enum Dialog: Hashable, Sendable { case otpDone, notAllowed, cancelRide, noDriver, logout, appearance, schedDate, schedTime, schedFirstDate, scheduleDone, cancelScheduled, tripsFilter, notice }

/// A short confirmation shown over the next screen.
public struct Toast: Equatable, Sendable { public var title: String; public var text: String }

/// "Are you sure?": `action` runs only if the rider taps the confirm button.
public struct ConfirmRequest {
    public var title: String
    public var text: String
    public var label: String
    public var danger: Bool
    public var action: () -> Void
}

/// Monday = 1 ... Sunday = 7, the same numbers the Android app used.
public enum Weekday: Int, CaseIterable, Hashable, Sendable {
    case monday = 1, tuesday, wednesday, thursday, friday, saturday, sunday
    public var short: String { ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][rawValue - 1] }
}

public let cancelReasons = ["Driver is taking too long", "I changed my plans", "Booked by mistake", "Driver asked me to cancel", "Other"]

/// Shown until the server's cards arrive, or when they cannot be fetched. Same wording as the server's starting set.
public let defaultHomeCards: [HomeCard] = [
    HomeCard(id: "d-invite", kind: "invite", title: "Invite & Earn ₦1,000", body: "Invite your friends to 9jaRide and earn rewards when they complete their first eligible ride."),
    HomeCard(id: "d-note", kind: "announcement", title: "Welcome to 9jaRide", body: "Safe, fairly priced rides across Nigeria. Book now or schedule ahead."),
    HomeCard(id: "d-safe1", kind: "safety", title: "Check before you ride", body: "Verify your driver's name, photo and vehicle plate before you get in."),
    HomeCard(id: "d-safe2", kind: "safety", title: "Share your trip", body: "Let someone you trust know where you are going, and keep the SOS button within reach."),
    HomeCard(id: "d-feat", kind: "feature", title: "Schedule ahead", body: "Book a ride for later, or set it to repeat every week."),
    HomeCard(id: "d-feat2", kind: "feature", title: "Pay your way", body: "Pay from your wallet or in cash. Top up your wallet in a few taps."),
    HomeCard(id: "d-safe3", kind: "safety", title: "Use SOS if you need help", body: "The SOS button on your trip screen alerts our safety team with your location."),
]

/// Everything the rider app decides. SwiftUI screens read it and call its functions; it owns no views, so it can be tested without a screen.
@MainActor @Observable
public final class RiderViewModel {
    // MARK: wiring

    @ObservationIgnored public let client: ApiClient
    @ObservationIgnored public let api: RiderApi
    public let location: DeviceLocation
    @ObservationIgnored let defaults: UserDefaults
    @ObservationIgnored let registerPush: (ApiClient) async -> Void
    /// Waits this many seconds. Tests replace it with a very short wait.
    @ObservationIgnored let pause: (TimeInterval) async -> Void
    @ObservationIgnored let pendingTopUp: PendingTopUp

    /// Shrinks a picked photo to a JPEG small enough for mobile data, turned the right way up (the app implements it with ImageIO).
    @ObservationIgnored let shrinkPhoto: (Data) -> Data?

    public init(client: ApiClient, location: DeviceLocation, defaults: UserDefaults = .standard,
                registerPush: @escaping (ApiClient) async -> Void = { _ in },
                shrinkPhoto: @escaping (Data) -> Data? = { $0 },
                pause: @escaping (TimeInterval) async -> Void = { try? await Task.sleep(nanoseconds: UInt64($0 * 1_000_000_000)) }) {
        self.client = client
        self.api = RiderApi(client)
        self.location = location
        self.defaults = defaults
        self.registerPush = registerPush
        self.shrinkPhoto = shrinkPhoto
        self.pause = pause
        self.pendingTopUp = PendingTopUp(defaults: defaults)
        self.appearance = defaults.string(forKey: "rider_appearance") ?? "dark"
        MapsGateway.client = client // place search, addresses and routes go through the server
        let rideBox = self.chatRideBox, visibleBox = self.visibleBox
        self.chat = ChatController(
            fetch: { after, wait in
                guard let id = rideBox.value else { throw ApiException(404, nil, "no ride") }
                return try await client.chatPage(rideId: id, after: after, waitSeconds: wait)
            },
            send: { text, clientId in
                guard let id = rideBox.value else { throw ApiException(404, nil, "no ride") }
                return try await client.chatSend(rideId: id, text: text, clientId: clientId)
            },
            markRead: { upTo in if let id = rideBox.value { try await client.chatRead(rideId: id, upTo: upTo) } },
            appVisible: { visibleBox.value }
        )
        self.destination = DestinationController(client: { client }, rideId: { [weak self] in self?.ride?.id }, busy: loading, onChanged: { [weak self] _ in self?.destinationChanged() })
    }

    // MARK: navigation

    public var root: Dest = .splash
    public var path: [Dest] = []
    public var tab = 0
    public var dialog: Dialog?
    public var notice: String?
    public var current: Dest { path.last ?? root }

    /// Asks "are you sure?" first; `action` runs only if the rider taps the confirm button.
    public var pendingConfirm: ConfirmRequest?
    public func confirm(title: String, text: String, label: String, danger: Bool = false, action: @escaping () -> Void) {
        pendingConfirm = ConfirmRequest(title: title, text: text, label: label, danger: danger, action: action)
    }

    public func push(_ d: Dest) { path.append(d) }
    public func pop() { if !path.isEmpty { path.removeLast() } }
    public func reset(_ d: Dest) { root = d; path = [] }
    public func say(_ text: String) { notice = text; dialog = .notice }

    // MARK: appearance

    public var appearance: String // system | light | dark
    public func chooseAppearance(_ v: String) { appearance = v; defaults.set(v, forKey: "rider_appearance"); dialog = nil }

    // MARK: sign-in and sign-up

    public var phoneDigits = ""
    public var fullName = ""
    /// Optional. When given, the welcome message is emailed too.
    public var email = ""
    public var emailOk: Bool { email.trimmingCharacters(in: .whitespaces).isEmpty || looksLikeEmail(email) }
    /// True when the code was asked for by email (sign-in only): the server sends it to the address saved on the account.
    public var emailCode = false
    /// Where the last code went, for the words on the code screen: a masked email address, or nil for a text.
    public var codeSentToEmail: String?
    public var otp = ""
    /// How many digits the code has, and whether the server is using its fixed test code. Both come from the server with each request.
    public var otpLength = 6
    public var otpTestMode = false
    public var resendSeconds = 170
    public var busy = false
    public var message: String?
    /// Shown at the top of whatever comes next, with no button to press.
    public var toast: Toast?
    public var profile: Profile?
    /// The profile photo, once loaded (JPEG or PNG bytes).
    public var photo: Data?
    public var photoBusy = false
    public var photoError: String?
    @ObservationIgnored var ticket: String?
    @ObservationIgnored var resendJob: Task<Void, Never>?
    /// True while the rider is creating an account: the server then checks the number is free before it sends any code.
    @ObservationIgnored var signingUp = false

    // MARK: categories and the home strip

    /// The categories on offer right now, in the order an admin set. Filled from the server; this one is only the first-run fallback.
    public var categoryNames: [(code: String, label: String)] = [("regular", "9jaRide")]
    public var categories: [String] { categoryNames.map(\.code) }
    public func categoryLabel(_ c: String) -> String {
        categoryNames.first { $0.code == c }?.label ?? c.replacingOccurrences(of: "_", with: " ").prefix(1).uppercased() + c.replacingOccurrences(of: "_", with: " ").dropFirst()
    }
    public var homeCards = defaultHomeCards
    @ObservationIgnored var homeCardsAt = Date.distantPast

    // MARK: places and booking

    public var pickup: Place?
    public var dropoff: Place?
    public var pickupText = ""
    public var dropoffText = ""
    public var activeField = 1 // 0 pickup, 1 drop-off
    public var suggestions: [Place] = []
    public var searching = false
    /// Why the last search could not run (for example, search is not set up on the server), shown under the box.
    public var searchProblem: String?
    public var mapPinAddress: String?
    @ObservationIgnored var mapPinPoint: MapPoint?
    @ObservationIgnored var searchJob: Task<Void, Never>?
    /// Bumped each time the rider taps "my location", so the map moves back to them even if they had panned away.
    public var focusTick = 0
    /// Where the set-on-map screen opens when a searched place is being checked on the map before it is confirmed.
    public var previewStart: MapPoint?

    public var route: RouteInfo?
    /// A fare per category. A category with no fare (the server could not price it) is simply absent.
    public var quotes: [String: Quote] = [:]
    public var quotesLoading = false
    public var quotesError: String?
    public var selectedCategory = "regular"
    public var payMethod = "cash"
    public var requesting = false
    @ObservationIgnored var rideKey: String?

    // promo code
    public var promoText = ""
    public var promo: PromoResult?
    public var promoMessage: String?
    public var promoChecking = false

    // MARK: the ride in progress

    public var ride: RideView?
    public var driverPoint: MapPoint?
    public var driverEtaMin: Int?
    public var tripEtaMin: Int?
    /// The road still to go to the drop-off, from where the driver is now.
    public var tripRoute: [MapPoint] = []
    /// The road from the driver to the pickup.
    public var pickupRoute: [MapPoint] = []
    /// Metres of road left to the pickup / the drop-off, from the latest route.
    public var toPickupM: Int?
    public var toDropM: Int?
    /// Metres the driver has really driven (from their GPS): to the pickup, and with the rider.
    public var pickupTravelledM = 0
    public var tripTravelledM = 0
    @ObservationIgnored var lastSharedAt: Date = .distantPast
    /// From the latest position answer; the ride itself carries the figure from when it was last fetched.
    public var runningFareKobo: Kobo?
    /// True while the server is asking "are you okay?" for this trip (the car has not moved for 5 minutes).
    public var safetyCheckOpen = false
    /// The stopover running now, if the driver started one.
    public var stopover: StopoverView?
    /// When the driver's phone last reported, and the clock the screen compares it with. A reading older than 30 s is shown as not live.
    public var carAtMs: Int64 = 0
    public var nowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    public var carLive: Bool { carAtMs > 0 && nowMs - carAtMs <= 30_000 }
    public var searchSeconds = 0
    /// True when the ride has not been heard about for a while: the screen says so quietly and a pull down asks again.
    public var rideStale = false
    public var rating = 5
    public var ratingTags: Set<String> = []
    public var ratingSent = false
    public var ratingComment = ""
    /// True for the moment after feedback is sent, so the thank-you shows.
    public var feedbackThanks = false
    public var sosOpen = false
    public var sosSteps = 0
    /// A finished ride waiting to be rated.
    public var tripDone: RideView?
    public var cancelReason: String?
    @ObservationIgnored var tripRouteFor: String?
    @ObservationIgnored var pollJob: Task<Void, Never>?
    @ObservationIgnored var lastAnswerAt = Date()
    @ObservationIgnored var carJob: Task<Void, Never>?
    @ObservationIgnored var clockJob: Task<Void, Never>?
    @ObservationIgnored var carAnim: Task<Void, Never>?
    @ObservationIgnored var etaAt = Date.distantPast
    @ObservationIgnored let watchedStatuses: Set<String> = ["DRIVER_ASSIGNED", "DRIVER_ARRIVED", "IN_TRANSIT"]
    /// Whether the app is on screen. The phone's GPS and the live position of the car are only used while it is.
    public internal(set) var visible = true
    @ObservationIgnored let visibleBox = LockedBox(true)
    // the live route
    @ObservationIgnored var legRoute: [MapPoint] = []
    @ObservationIgnored var legFor: String?
    @ObservationIgnored var legDurationS = 0
    @ObservationIgnored var legLengthM = 0.0
    @ObservationIgnored var offRoad = 0
    @ObservationIgnored var carTarget: MapPoint?

    // MARK: report a problem

    public var reportSending = false
    public var reportNotice: String?
    public var reports: [MyReport] = []
    @ObservationIgnored var reportKey: String?

    // MARK: SOS

    @ObservationIgnored var sosKey: String?

    // MARK: inbox

    /// The person's messages from 9jaRide (the welcome message), newest first.
    public var inbox: [InboxMessage] = []
    public var unreadMessages: Int { inbox.filter { !$0.read }.count }

    // MARK: wallet

    public var wallet: Wallet?
    public var walletTx: [WalletTx] = []
    /// Trips the driver says were not paid in cash: the rider cannot book until they are paid.
    public var owed: [OwedTrip] = []
    public var owedKobo: Kobo { owed.reduce(0) { $0 + $1.amountKobo } }
    var payingOwed = false
    /// The Paystack page being shown inside the app (see `Dest.checkout`).
    public var checkoutUrl: String?
    public var topUpAmount: Kobo = 200_000
    public var toppingUp = false

    // MARK: trips

    public var history: [RideListItem] = []
    public var schedules: [ScheduleView] = []
    /// True once each has arrived: until then the screens show skeletons, not "No trips yet" or "No activity yet". A failed load is
    /// asked again by itself while the app is on screen.
    @ObservationIgnored public lazy var tripsLoad = AutoLoad { [weak self] in self?.visible ?? false }
    @ObservationIgnored public lazy var walletLoad = AutoLoad { [weak self] in self?.visible ?? false }
    @ObservationIgnored public lazy var inboxLoad = AutoLoad { [weak self] in self?.visible ?? false }
    public var tripsTab = 0 // 0 history, 1 scheduled
    public var filterUpTo: Date?
    public var receipt: Receipt?
    /// The ride the receipt is for: where, when, who drove.
    public var receiptRide: RideView?
    /// The trip the receipt on screen (or about to be) belongs to.
    @ObservationIgnored var receiptFor: String?
    @ObservationIgnored var receiptTask: Task<Void, Never>?
    public var detailRide: RideView?

    // MARK: chat and drop-off changes

    @ObservationIgnored let chatRideBox = LockedBox<String?>(nil)
    public private(set) var chat: ChatController!
    /// True while the chat covers the ride screen.
    public var chatOpen = false
    /// Slow work (a request to the server) shows "Please wait..." over the whole screen while it runs.
    public let loading = BusyTracker()
    public private(set) var destination: DestinationController!

    // MARK: scheduled rides

    public var schedWeekly = false
    public var schedDate: Date?
    public var schedFirstDate: Date?
    /// The time of day for a scheduled ride, as hours and minutes on Nigeria's clock.
    public var schedHour = 8
    public var schedMinute = 0
    public var schedDays: Set<Weekday> = []
    public var schedSaving = false
    @ObservationIgnored var schedKeys: [String] = []
    public var cancelTarget: ScheduleView?

}
