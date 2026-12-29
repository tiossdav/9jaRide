import Foundation
import Observation
import NinejaCore

public enum DriverDest: Hashable, Sendable {
    case splash, signIn, signUp, apply, applicationStatus, settlement, otp, locationPermission, main, inbox, goOnlineChecks
    case dailyEarnings, payout, bankAccountForm, transactions, fundWallet
    /// Paystack's payment page, shown inside the app.
    case checkout
    case personalDetails, vehicleDetails, bonus, help, deleteAccount, updateRequired
    case tripDetails(String)
}

public enum DriverDialog: Hashable, Sendable { case appearance, recordingPolicy, verifying, approved, otpMethod, signedIn, goOnline, goOffline, sos, logout, dateFilter, notRegistered, locationDenied }

/// Where a ride is, for the driver.
public enum Phase: Hashable, Sendable { case none, offer, toPickup, waiting, inTrip, collect, complete, sosSent }

/// The tabs at the bottom of the driver's home screen.
public enum DriverTab: Int, CaseIterable, Sendable { case home, earnings, trips, account }

public let stopReasons = ["Traffic", "Vehicle issue", "Rider request", "Security concern"]

/// "Are you sure?": `action` runs only if the driver taps the confirm button.
public struct DriverConfirm {
    public var title: String; public var text: String; public var label: String; public var danger: Bool; public var action: () -> Void
    /// The other button ("Not now" unless said), and what it does besides closing the question.
    public var cancelLabel = "Not now"; public var onCancel: (() -> Void)?
}

/// A short notice shown over the next screen. `warn` shows a warning icon, not a tick.
public struct DriverToast: Equatable, Sendable { public var title: String; public var text: String; public var warn: Bool }

/// Everything typed into the application, in one saveable piece: closing the app (or the camera taking over) loses nothing.
public struct ApplicationFields: Codable, Equatable, Sendable {
    public var arrangementCode = ""
    public var vehicleCategory = "regular"
    public var email = ""
    public var contactPreference = "email" // the application is answered by email; the choice was removed
    public var dateOfBirth = ""
    public var nin = ""
    public var lassdri = ""
    public var address = ""
    public var kinName = ""
    public var kinPhone = ""
    public var kinRelationship = ""
    public var kinAddress = ""
    public var plate = ""
    public var make = ""
    public var colour = ""
    public var ownerName = ""
    public var ownerPhone = ""
    /// For someone else's car: the share of earnings (in percent) that goes toward it.
    public var sharePercent = "20"
    /// "Payment in progress": what the driver still owes on the car, in naira as typed.
    public var owedText = ""
    public var licenceNumber = ""
    public var licenceExpiry = ""
    public var insuranceNumber = ""
    public var insuranceExpiry = ""
    /// The terms the driver ticked "I accept" for (see AgreementRules). Empty until they tick; cleared the moment a figure changes.
    public var agreedSig = ""
    /// document kind -> uploaded file id
    public var uploads: [String: String] = [:]
    public var step = 0
    /// The phone number this draft belongs to, so another person's draft is never loaded.
    public var phone = ""
    public init() {}
}

/// Everything the driver app decides. SwiftUI screens read it and call its functions; it owns no views, so it can be tested without a screen.
@MainActor @Observable
public final class DriverViewModel {
    // MARK: wiring

    @ObservationIgnored public let client: ApiClient
    @ObservationIgnored public let api: DriverApi
    @ObservationIgnored public let platform: DriverPlatform
    public let location: DeviceLocation
    public let sharingStatus: SharingStatus
    @ObservationIgnored public let sharing: OnlineSharing
    @ObservationIgnored let defaults: UserDefaults
    @ObservationIgnored let registerPush: (ApiClient) async -> Void
    @ObservationIgnored let pause: (TimeInterval) async -> Void
    @ObservationIgnored let pendingTopUp: PendingTopUp
    @ObservationIgnored public let recorder: TripRecorder
    @ObservationIgnored let recordings: RecordingUploader
    @ObservationIgnored let recordingStore: RecordingStore
    /// Shrinks a picked photo to a JPEG small enough for mobile data, turned the right way up (the app implements it with ImageIO).
    @ObservationIgnored let shrinkPhoto: (Data) -> Data?

    public init(client: ApiClient, platform: DriverPlatform, location: DeviceLocation, supportFolder: URL, defaults: UserDefaults = .standard,
                registerPush: @escaping (ApiClient) async -> Void = { _ in },
                shrinkPhoto: @escaping (Data) -> Data? = { $0 },
                pause: @escaping (TimeInterval) async -> Void = { try? await Task.sleep(nanoseconds: UInt64($0 * 1_000_000_000)) }) {
        self.client = client
        self.api = DriverApi(client)
        self.platform = platform
        self.location = location
        self.defaults = defaults
        self.appearance = defaults.string(forKey: "driver_appearance") ?? "light"
        self.registerPush = registerPush
        self.shrinkPhoto = shrinkPhoto
        self.pause = pause
        self.pendingTopUp = PendingTopUp(defaults: defaults)
        self.recorder = TripRecorder(platform: platform, defaults: defaults)
        let store = RecordingStore(folder: supportFolder.appendingPathComponent("trip-audio", isDirectory: true), defaults: defaults)
        self.recordingStore = store
        self.recordings = RecordingUploader(store: store, client: client)
        let status = SharingStatus()
        self.sharingStatus = status
        self.sharing = OnlineSharing(client: client, queue: LocationQueue(file: supportFolder.appendingPathComponent("location_queue.jsonl")), status: status, flags: OnlineFlags(defaults: defaults), pause: pause)
        MapsGateway.client = client // place search, addresses and routes go through the server
        let rideBox = self.chatRideBox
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
            appVisible: { true } // a driver on a trip keeps the app in front
        )
        self.destination = DestinationController(client: { client }, rideId: { [weak self] in self?.realRideId }, busy: loading, onChanged: { [weak self] _ in self?.destinationChanged() })
        self.sharing.onOffer = { [weak self] offer in self?.offerArrived(offer) }
        self.sharing.onStopped = { [weak self] reason in self?.sharingStopped(reason) }
    }

    // MARK: navigation

    public var root: DriverDest = .splash
    public var path: [DriverDest] = []
    public var tab: DriverTab = .home
    public var dialog: DriverDialog?
    public var current: DriverDest { path.last ?? root }
    public func push(_ d: DriverDest) { path.append(d) }
    public func pop() { if !path.isEmpty { path.removeLast() } }
    public func reset(_ d: DriverDest) { root = d; path = [] }

    /// Asks first; `action` runs only if the driver taps the confirm button.
    public var pendingConfirm: DriverConfirm?
    public func confirm(title: String, text: String, label: String, danger: Bool = false, cancelLabel: String = "Not now", onCancel: (() -> Void)? = nil, action: @escaping () -> Void) {
        pendingConfirm = DriverConfirm(title: title, text: text, label: label, danger: danger, action: action, cancelLabel: cancelLabel, onCancel: onCancel)
    }

    /// Shown at the top of whatever comes next, with no button to press.
    public var toast: DriverToast?
    func say(_ title: String, _ text: String) { toast = DriverToast(title: title, text: text, warn: true) }
    func good(_ title: String, _ text: String) { toast = DriverToast(title: title, text: text, warn: false) }

    // MARK: sign-in

    public var phoneDigits = ""
    /// True when the code is to go by email (sign-in only): the server sends it to the address saved on the account.
    public var emailCode = false
    /// Where the last code went, for the words on the code screen: a masked email address, or nil for a text.
    public var codeSentToEmail: String?
    public var otp = ""
    /// How many digits the code has, and whether the server is using its fixed test code. Both come from the server with each request.
    public var otpLength = 6
    public var otpTestMode = false
    public var fullName = ""
    public var resendSeconds = 170
    public var busy = false
    public var message: String?
    public var updateUrl: String?
    @ObservationIgnored var signingUp = false
    @ObservationIgnored var ticket: String?
    @ObservationIgnored var resendJob: Task<Void, Never>?

    // MARK: the application

    public var application: ServerApplication?
    public var arrangements: [Arrangement] = []
    /// The ride types sign-up offers, from the server; this one only until it has answered.
    public var rideTypes: [(code: String, label: String)] = [("regular", "9jaRide")]
    public var applyStep = 0
    public var applying = false
    // the email address is proved with a code sent to it, on the personal details step
    /// The address the server confirmed. The email counts as verified only while it is exactly this.
    public var emailVerified = ""
    public var emailProofCode = ""
    public var emailProofSentTo = ""
    public var emailProofLength = 6
    public var emailProofSending = false
    public var emailProofBusy = false
    public var emailProofWait = 0
    public var emailProofMessage: String?
    public var emailProofIsError = false
    var emailWaitTask: Task<Void, Never>?
    public var applyError: String?
    public var form = ApplicationFields()
    /// What is wrong with a single field ("nin", "lassdri", "plate", "licenceNumber"), shown right under it. Cleared when the person edits that field.
    public var fieldErrors: [String: String] = [:]
    /// The live check of the NIN, LASDRI and licence numbers, for the little icon at the end of each box: checking, free or taken. Nothing when it was not checked or could not be.
    public var identifierState: [String: FieldCheck] = [:]
    @ObservationIgnored var identifierChecks: [String: Task<Void, Never>] = [:]
    public var uploading: String?
    /// The driver's photo as picked (a small JPEG), shown on the "About you" step.
    public var photoPreview: Data?
    /// Documents (and the photo) replaced during this update. A flagged one must be replaced, not sent again.
    public var replaced: [String] = []
    @ObservationIgnored var draftSaver: Task<Void, Never>?

    // the vehicle payment and earnings agreement
    public var agreement: ServerSettlement?
    public var agreementShare = ""
    public var agreementTicked = false
    public var settling = false
    public var settleError: String?

    // MARK: profile, wallet, earnings

    public var filterStart: Date?
    public var filterEnd: Date?
    public var profile = DriverProfile.empty
    /// The profile photo, once loaded (JPEG or PNG bytes).
    public var photo: Data?
    public var photoBusy = false
    public var photoError: String?
    /// What went toward the vehicle today, and the terms of that share.
    public var vehicleSharedToday: Kobo = 0
    public var vehicleTerms: VehicleTerms?
    public var termsBusy = false
    public var termsError: String?
    public var walletKobo: Kobo = 0
    /// The least the wallet must hold to go online and to be offered a trip (₦1,000; the server says the real figure with the wallet).
    public var walletMinimumKobo: Kobo = 100_000
    /// How much more the wallet needs before the next trip offer; 0 when it holds enough.
    public var walletShortKobo: Kobo { max(0, walletMinimumKobo - walletKobo) }
    /// Nil until the server has answered; the Payout screen shows nothing payable until then.
    public var payoutAvailable: PayoutAvailable?
    public var earningsKobo: Kobo = 0
    /// The day the Daily earnings screen shows (nil until it is opened) and that day's figures from the server.
    public var earningsDay: Date?
    public var dayEarnings: DayEarnings?
    /// True while the app is on screen: loads that keep trying stop when it goes to the background, and start again when it comes back.
    @ObservationIgnored var shown = true
    /// True once each has arrived: until then the screens show skeletons, not "No trips yet" or "No transactions yet".
    @ObservationIgnored public lazy var tripsLoad = AutoLoad { [weak self] in self?.shown ?? false }
    @ObservationIgnored public lazy var moneyLoad = AutoLoad { [weak self] in self?.shown ?? false }
    @ObservationIgnored public lazy var inboxLoad = AutoLoad { [weak self] in self?.shown ?? false }
    public var tripsToday = 0
    public var kmToday = 0.0
    public var hoursToday = 0.0
    public var bonusKobo: Kobo = 0
    public var trips: [TripRecord] = []
    public var transactions: [WalletTx] = []
    public var payouts: [PayoutRecord] = []
    /// What the driver owes and how it has been paid back; nil until the server has answered.
    public var debt: DebtSummary?
    /// Money set aside toward the car the driver is still paying for. Kept apart from `walletKobo`: it cannot be spent or withdrawn.
    public var vehicleSavings: VehicleSavings?
    public var savingsError: String?
    /// The driver's messages from 9jaRide (the welcome message), newest first.
    public var inbox: [InboxMessage] = []
    public var unreadMessages: Int { inbox.filter { !$0.read }.count }
    /// The trip audio notice and whether the driver has agreed to it; nil until the server has answered (until then nothing is recorded).
    public var recordingPolicy: RecordingPolicy?
    /// The Paystack page being shown inside the app (see `DriverDest.checkout`).
    public var checkoutUrl: String?

    // MARK: report a problem

    public var reportSending = false
    public var reportNotice: String?
    public var reports: [MyReport] = []
    @ObservationIgnored var reportKey: String?
    /// Set while the report form is open for "the rider did not pay the cash": sending it reports the trip as unpaid and takes the driver home.
    public var reportCashRideId: String?

    // MARK: going online

    public var online = false
    /// Destination Mode: whether Preferred Route is on, the uses left today, and whether the place is being chosen right now.
    public var destinationMode = DestinationModeState()
    public var routePicking = false
    public var routeError: String?
    /// Bumped when the driver comes back from a settings page, so the checks are read again.
    public var checksTick = 0
    @ObservationIgnored var lastOfferShown: String?
    @ObservationIgnored var pollJob: Task<Void, Never>?

    // MARK: the ride

    public var phase = Phase.none
    public var offer = RideOffer.none
    /// What the last finished trip paid, from the server's own figures.
    public var receipt = FareReceipt.empty
    @ObservationIgnored var realRideId: String?
    public var offerSeconds = 15
    /// A ride offered while the current trip is nearly over. It is answered on the trip screen and does not touch the current trip.
    public var nextOffer: ServerOffer?
    public var nextOfferSeconds = 0
    /// The ride waiting behind the current trip, once accepted.
    public var nextTrip: NextTripInfo?
    @ObservationIgnored var nextOfferJob: Task<Void, Never>?
    public var waitingSeconds = 0
    public var tripSeconds = 0
    public var tripKm = 0.0
    /// True while the End trip tap could not be sent: the trip is over, and the phone keeps trying with the tap's own time, so a bad network never adds to the fare.
    public var endPending = false
    /// True while the server is asking "are you okay?" for this trip (the car has not moved for 5 minutes).
    public var safetyCheckOpen = false
    /// Stopover: the rider stops along the trip to get something. Offered only when the fee is set; the stop running now, with whether the rider said it is not one.
    public var stopoverAvailable = false
    /// Flag the rider (insult, harassment, confrontation) for the support team, from the trip-complete screen. The rider is not told.
    public var flagOpen = false
    /// Light (how the app has always looked, and the default), dark, or whatever the phone is set to.
    public var appearance = "light" // light | dark | system
    public func chooseAppearance(_ v: String) { appearance = v; defaults.set(v, forKey: "driver_appearance"); dialog = nil }
    public var flagReason = "insult"
    public var flagNote = ""
    public var stopover: StopoverInfo?
    @ObservationIgnored var endTappedAt: Int64 = 0
    @ObservationIgnored var endAttempts: [Int64] = []
    @ObservationIgnored var endRetryJob: Task<Void, Never>?
    /// Live figures for the ride in progress: minutes and metres left to the pickup or drop-off, and what the server has counted as driven.
    public var etaMin: Int?
    public var remainingM: Int?
    public var pickupTravelledM = 0
    public var tripTravelledM = 0
    /// Within reach of the drop-off: the screen tells the driver they have arrived, and they end the trip.
    public var atDestination: Bool { phase == .inTrip && (remainingM ?? Int.max) <= 80 }
    public var stopReason: String?
    public var sosSteps = 1
    public var sosAdmin: String?
    @ObservationIgnored var rideJob: Task<Void, Never>?
    /// The pickup and drop-off of the ride in hand, for the map pins.
    public var pickupPoint = MapPoint(0, 0)
    public var dropoffPoint = MapPoint(0, 0)
    public var routeToPickup: [MapPoint] = []
    public var routeTrip: [MapPoint] = []
    public var carPoint: MapPoint?
    /// The next manoeuvre on the road, shown in the banner at the top of the navigation screens. Nil when the map provider gave no steps.
    public var nextTurn: NextTurn?
    /// How the finished trip was paid, as the server reported it.
    public var paidByWallet = false
    /// True once the server says the money has moved. A wallet trip is shown as Paid only when this is true.
    public var paymentConfirmed = false
    /// The rider's number for the dialler, known once the trip is accepted. Not shown anywhere.
    public var riderPhone: String?
    @ObservationIgnored let chatRideBox = LockedBox<String?>(nil)
    public private(set) var chat: ChatController!
    /// True while the chat covers the trip screen.
    public var chatOpen = false
    /// Slow work (a request to the server) shows "Please wait..." over the whole screen while it runs.
    public let loading = BusyTracker()
    public private(set) var destination: DestinationController!
    // the live route, like a navigation app
    @ObservationIgnored var legRoute: [MapPoint] = []
    @ObservationIgnored var legSteps: [RouteStep] = []
    @ObservationIgnored var legDurationS = 0
    @ObservationIgnored var legLengthM = 0.0
    @ObservationIgnored var legRouteAt = Date.distantPast
    @ObservationIgnored var offRoad = 0
    @ObservationIgnored var rerouting = false
    @ObservationIgnored var glide: Task<Void, Never>?
    @ObservationIgnored var sosJob: Task<Void, Never>?
    @ObservationIgnored var phaseBeforeSos = Phase.none
    @ObservationIgnored var tripStartedPoint: MapPoint?

    /// Where this phone really is: the shared position while online, the map's own reading otherwise.
    public var devicePoint: MapPoint? { sharingStatus.last.flatMap { online ? $0 : nil } ?? location.point }
}
