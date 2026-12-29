import Foundation
import NinejaCore

public struct Vehicle: Equatable, Sendable {
    public var make: String
    public var model: String
    public var year: Int
    public var plate: String
    public var colour: String
    public var category = ""
    public var arrangement = ""
    public var ownerName = ""
    public var ownerPhone = ""
}

/// The share of earnings that goes toward the vehicle, who chose it, and whether the driver may change it.
public struct VehicleTerms: Equatable, Sendable {
    public var percent: Double
    public var setByOwner: Bool
    public var canChange: Bool
    public var ownerName: String
    public var targetKobo: Kobo?
    public var paidKobo: Kobo
    public var remainingKobo: Kobo?
    public var accepted = true
}

/// Where a driver stands on a vehicle payment plan.
public struct PlanSummary: Equatable, Sendable { public var status: String; public var totalKobo: Kobo; public var paidKobo: Kobo; public var outstandingKobo: Kobo; public var overdueKobo: Kobo; public var nextDueOn: String? }

public struct BankAccount: Equatable, Sendable { public var bank: String; public var number: String; public var holder: String }

public struct DriverProfile: Equatable, Sendable {
    public var name = ""
    public var phone = ""
    public var email = ""
    public var emailVerified = true
    public var gender = ""
    public var nin: String?
    public var active = true
    public var vehicle: Vehicle?
    public var bank: BankAccount?
    // everything the driver gave at sign-up and onboarding
    public var photoId: String?
    public var dateOfBirth = ""
    public var lassdri = ""
    public var address = ""
    public var kinName = ""
    public var kinPhone = ""
    public var kinRelationship = ""
    public var kinAddress = ""
    public var contactPreference = ""
    public var ratingAverage: Double?
    public var plan: PlanSummary?
    public var arrangement = ""

    public var ratingText: String {
        // riders rate drivers; a driver nobody has rated yet has full marks
        String(format: "%.1f", ratingAverage ?? 5)
    }

    /// Shown until the real details arrive from the server.
    public static let empty = DriverProfile()
}

public struct Rider: Equatable, Sendable { public var name: String }

public struct RideOffer: Equatable, Sendable {
    public var code: String
    public var category: String
    public var payment: String
    public var pickupKm: Double
    public var pickupMin: Int
    public var fare: Kobo
    public var pickup: String
    public var dropoff: String
    public var rider: Rider
    /// The server's id for the ride.
    public var rideId = ""

    public static let none = RideOffer(code: "", category: "", payment: "Cash", pickupKm: 0, pickupMin: 0, fare: 0, pickup: "", dropoff: "", rider: Rider(name: "Rider"))
}

/// The receipt lines as the server prices them. The fare is the sum of the lines; rounding is its own line.
public struct FareLine: Equatable, Sendable { public var label: String; public var amount: Kobo; public var signed = false }

/// The vehicle line of a trip's earnings, as the server worked it out AFTER the service charge and the Lagos tax: the driver's own vehicle payment
/// savings ("savings") or a business vehicle's repayment ("business"). `outstandingKobo` is nil when there is no target to reach.
public struct VehicleLineInfo: Equatable, Sendable {
    public var kind: String
    public var label: String
    public var percent: Double
    public var amountKobo: Kobo
    public var cumulativeKobo: Kobo
    public var outstandingKobo: Kobo?
    public init(kind: String, label: String, percent: Double, amountKobo: Kobo, cumulativeKobo: Kobo, outstandingKobo: Kobo?) {
        self.kind = kind; self.label = label; self.percent = percent; self.amountKobo = amountKobo; self.cumulativeKobo = cumulativeKobo; self.outstandingKobo = outstandingKobo
    }
}

public struct FareReceipt: Equatable, Sendable {
    public var lines: [FareLine]
    public var total: Kobo
    public var serviceCharge: Kobo
    public var earn: Kobo
    public var serviceRatePercent = 12
    public var vehicleDeduction: Kobo = 0
    public var vehicleSharePercent = 0
    public var vehicle: VehicleLineInfo? = nil
    public static let empty = FareReceipt(lines: [], total: 0, serviceCharge: 0, earn: 0)
}

extension FareReceipt {
    /// What the driver keeps from this trip, after the part set aside for their vehicle.
    public var keep: Kobo { earn - vehicleDeduction }
    /// On a cash trip the driver is handed the whole fare; this much of it is then taken from their wallet (booking fee, tax, service charge,
    /// the vehicle's share). Below zero when the platform owes them, for example on a promo trip.
    public var cashTakenFromWallet: Kobo { total - keep }
    /// The line under a cash trip's receipt: the full amount taken from the wallet, not just the service charge.
    public var cashWalletNote: String {
        let taken = cashTakenFromWallet
        if taken <= 0 {
            return "You keep the \(naira(total, forceDecimals: true)) you collect" + (taken < 0 ? ", and \(naira(-taken, forceDecimals: true)) is added to your wallet." : ".")
        }
        let parts = vehicleDeduction > 0 ? "the booking fee, tax, the \(naira(serviceCharge, forceDecimals: true)) service charge and \(naira(vehicleDeduction, forceDecimals: true)) for your vehicle"
                                          : "the booking fee, tax and the \(naira(serviceCharge, forceDecimals: true)) service charge"
        return "Of the \(naira(total, forceDecimals: true)) you collect, \(naira(taken, forceDecimals: true)) is taken from your wallet: \(parts). You keep \(naira(keep, forceDecimals: true))."
    }
}

public struct TripRecord: Equatable, Identifiable, Sendable {
    public var code: String
    public var whenText: String
    public var receipt: FareReceipt
    public var pickup: String
    public var dropoff: String
    public var distanceKm: Double
    public var durationSeconds: Int
    public var payment: String
    public var rider: Rider
    /// The way to the pickup, and the time spent on stopovers and on waiting, so the log accounts for the whole trip.
    public var pickupKm = 0.0
    public var stopoverSeconds = 0
    public var waitingSeconds = 0
    /// The server's id for the trip, and (only for a cash trip the driver said was not paid) where support has got to with it:
    /// "OPEN" or "BILL_PENDING" while it waits, "RECEIVED" or "BILLED" once settled.
    public var rideId = ""
    public var cashIssue: String?
    public var paymentNotReceived: Bool { cashIssue == "OPEN" || cashIssue == "BILL_PENDING" }
    public var id: String { code }
}

public enum TxDirection: Sendable { case `in`, out }

public struct WalletTx: Equatable, Identifiable, Sendable {
    public var title: String; public var whenText: String; public var amount: Kobo; public var direction: TxDirection
    public var id: String { "\(whenText)|\(title)|\(amount)" }
}

public struct PayoutRecord: Equatable, Sendable { public var whenText: String; public var amount: Kobo; public var status: String }

/// One row of "Before you go online". `soft` checks are advice: they do not stop the driver going online. `fix` names the phone setting the button opens.
public struct Check: Equatable, Identifiable, Sendable {
    public var ok: Bool
    public var title: String
    public var detail: String
    public var action: String?
    public var soft = false
    public var fix: String?
    public var id: String { title }
    public init(_ ok: Bool, _ title: String, _ detail: String, action: String? = nil, soft: Bool = false, fix: String? = nil) {
        self.ok = ok; self.title = title; self.detail = detail; self.action = action; self.soft = soft; self.fix = fix
    }
}

/// What each document is called on screen.
public func documentLabel(_ kind: String) -> String {
    switch kind {
    case "drivers_licence": return "Driver's licence"
    case "nin": return "NIN slip or card"
    case "lassdri": return "LASDRI card"
    case "vehicle_photo": return "Vehicle photo"
    case "insurance": return "Insurance policy"
    case "selfie": return "Your photo"
    default:
        let t = kind.replacingOccurrences(of: "_", with: " ")
        return t.prefix(1).uppercased() + t.dropFirst()
    }
}

/// One trip's contribution to the driver's vehicle payment savings.
public struct SavingsContribution: Equatable, Sendable { public var at: String; public var tripCode: String; public var amountKobo: Kobo; public var percent: Double; public var remainingAfterKobo: Kobo }

/// The driver's vehicle payment savings ("My Car, Payment in Progress"): money set aside from trip earnings toward what is still owed on their car.
/// It is NOT the spendable wallet. Every figure is worked out by the server; the app only shows it.
public struct VehicleSavings: Equatable, Sendable {
    public var status: String; public var outstandingKobo: Kobo; public var savedKobo: Kobo; public var remainingKobo: Kobo
    public var percentPaid: Int; public var percent: Double; public var needsAgreement: Bool; public var explanation: String; public var contributions: [SavingsContribution]
}

/// What the driver owes the platform (commission on cash trips that took the wallet below zero) and how later money has paid it back.
public struct DebtEntry: Equatable, Sendable { public var at: String; public var reason: String; public var debtChangeKobo: Kobo; public var debtAfterKobo: Kobo }
public struct DebtSummary: Equatable, Sendable { public var outstandingKobo: Kobo; public var incurredKobo: Kobo; public var recoveredKobo: Kobo; public var history: [DebtEntry] }

/// The trip audio notice the driver agrees to. `enabled` is false when the server has recording switched off (then nothing is recorded and nothing is asked).
public struct RecordingPolicy: Equatable, Sendable { public var enabled: Bool; public var version: String; public var text: String; public var accepted: Bool }

// MARK: - Destination Mode (Preferred Route)

/// The place a driver chose for Preferred Route: while it is on they are offered only rides going there.
public struct PreferredRoute: Equatable, Sendable { public var label: String; public var lat: Double; public var lng: Double }
/// Whether Destination Mode is on, and how many of the day's uses are left.
public struct DestinationModeState: Equatable, Sendable {
    public var active: PreferredRoute?
    public var usesToday: Int
    public var usesLeft: Int
    public var limit: Int
    public init(active: PreferredRoute? = nil, usesToday: Int = 0, usesLeft: Int = 2, limit: Int = 2) { self.active = active; self.usesToday = usesToday; self.usesLeft = usesLeft; self.limit = limit }
}

// MARK: - what the server sends

/// An offer from the server: a rider wants a trip and this driver is first in line.
public struct ServerOffer: Equatable, Sendable {
    public var rideId: String
    public var code: String
    public var secondsLeft: Int
    public var category: String
    public var paymentMethod: String
    public var pickup: MapPoint
    public var pickupAddress: String?
    public var dropoff: MapPoint
    public var dropoffAddress: String?
    public var pickupKm: Double?
    public var expectedKobo: Kobo?
    public var riderName: String
}

/// The ride the driver is on, so the app can pick up where it left off.
public struct ServerRide: Equatable, Sendable {
    public var rideId: String
    public var code: String
    public var status: String
    public var category: String
    public var paymentMethod: String
    public var pickup: MapPoint
    public var pickupAddress: String?
    public var dropoff: MapPoint
    public var dropoffAddress: String?
    public var expectedKobo: Kobo?
    public var riderName: String
    /// Metres the server has counted from this phone's GPS: on the way to the pickup, and with the rider.
    public var pickupTravelledM = 0
    public var tripTravelledM = 0
    /// The rider's number, given to the assigned driver for the length of the trip so the phone's dialler can call it. Never shown on screen.
    public var riderPhone: String?
    /// Changes whenever the rider changes the drop-off, and the newest change, so the app can follow the new route.
    public var destinationVersion = ""
    public var destinationChange: DestinationChange?
    /// The one ride accepted to start after this one, when there is one.
    public var nextTrip: NextTripInfo?
    /// True while the server is asking "are you okay?" for this trip (the car has not moved for 5 minutes).
    public var safetyCheckOpen = false
    /// Whether stopovers are on offer for this trip (the fee is set), and the one running now.
    public var stopoverAvailable = false
    public var stopover: StopoverInfo?
}

/// A stopover in progress: when it began (epoch ms) and whether the rider said it is not one. The first 90 seconds are free.
public struct StopoverInfo: Equatable, Sendable {
    public var startedAtMs: Int64
    public var riderSaidNo: Bool
}

/// A ride waiting behind the current trip: who and where, so the driver knows what comes next.
public struct NextTripInfo: Equatable, Sendable {
    public var rideId: String
    public var code: String
    public var pickupAddress: String?
    public var dropoffAddress: String?
    public var riderName: String
}

public struct ServerFare: Equatable, Sendable {
    public var lines: [(label: String, amount: Kobo)]
    public var totalKobo: Kobo
    public var commissionKobo: Kobo
    public var driverEarnKobo: Kobo
    public var taxKobo: Kobo
    public var vehicleDeductionKobo: Kobo = 0
    /// The service charge rate staff have set, in percent; nil from an older server.
    public var serviceRatePercent: Int?
    /// How the rider paid: "wallet" or "cash".
    public var paymentMethod = "cash"
    /// What the server says about the money: "PAID" only once it has really moved.
    public var paymentStatus = ""
    /// The vehicle line after the service charge and tax, if the driver has one.
    public var vehicle: VehicleLineInfo? = nil
    /// The wallet after this trip settled, and the minimum it must hold for the next offer (a cash trip's commission can take it below).
    public var walletKobo: Kobo? = nil
    public var minimumWalletKobo: Kobo? = nil

    public static func == (a: ServerFare, b: ServerFare) -> Bool {
        a.totalKobo == b.totalKobo && a.commissionKobo == b.commissionKobo && a.driverEarnKobo == b.driverEarnKobo && a.taxKobo == b.taxKobo
            && a.vehicleDeductionKobo == b.vehicleDeductionKobo && a.vehicle == b.vehicle && a.paymentMethod == b.paymentMethod && a.paymentStatus == b.paymentStatus
            && a.lines.map { "\($0.label)=\($0.amount)" } == b.lines.map { "\($0.label)=\($0.amount)" }
    }
}

/// One way of getting a vehicle, as the sign-up screen offers it.
public struct Arrangement: Equatable, Identifiable, Sendable {
    public var code: String; public var name: String; public var description: String
    public var asksForVehicle: Bool; public var asksForOwner: Bool; public var hasPaymentPlan: Bool
    /// "Payment in progress": the application asks what is still owed on the car and the share of earnings to set aside.
    public var asksForPaymentDetails = false
    public var id: String { code }
}

public struct ServerDoc: Equatable, Sendable { public var kind: String; public var number: String?; public var fileId: String?; public var expiresOn: String? }

/// The driver's application as staff see it: where it stands, anything they asked to change, and what was entered (so it can be corrected).
public struct ServerApplication: Equatable, Sendable {
    public var status: String
    public var arrangement: String
    public var reviewNote: String?
    public var email: String
    public var contactPreference: String
    public var dateOfBirth: String
    public var nin: String
    public var lassdri: String
    public var address: String
    public var kinName: String
    public var kinPhone: String
    public var kinRelationship: String
    public var kinAddress: String
    public var category: String
    public var plate: String
    public var make: String
    public var colour: String
    public var ownerName: String
    public var ownerPhone: String
    public var documents: [ServerDoc]
    public var deductionBps = 0
    /// "Payment in progress": what the driver said they still owe, in kobo (0 when not asked).
    public var owedKobo: Kobo = 0
    /// What staff asked to be fixed: about_you, next_of_kin, vehicle, or a document kind (selfie is the driver photo). Empty when nothing specific was named.
    public var changeItems: [String] = []
}

/// Everything the application form collects, ready to send.
public struct ApplicationForm: Sendable {
    public var arrangement: String
    public var category: String
    public var plate: String
    public var make: String
    public var colour: String
    public var ownerName: String
    public var ownerPhone: String
    public var email: String
    public var contactPreference: String
    public var dateOfBirth: String
    public var nin: String
    public var lassdri: String
    public var address: String
    public var kinName: String
    public var kinPhone: String
    public var kinRelationship: String
    public var kinAddress: String
    public var documents: [ServerDoc]
    public var deductionBps = 0
    public var owedKobo: Kobo = 0
    /// What the driver accepted about the vehicle, or nil for an arrangement that has no agreement.
    public var agreement: ServerAgreement? = nil
}

public struct ServerAgreement: Sendable {
    public var fullyPaid = false
}

/// What the server said after sending an email code. The code itself is never in the answer.
public struct EmailCodeInfo: Sendable { public var alreadyVerified: Bool; public var expiresInSeconds: Int; public var resendAfterSeconds: Int; public var codeLength: Int }

/// The settlement page: where the driver is paid, and how the vehicle is paid for.
public struct ServerSettlement: Equatable, Sendable {
    public var done: Bool; public var needsAgreement: Bool; public var kind: String; public var vehicle: String
    public var ownerName: String; public var ownerPhone: String; public var percent: Double
    public var canChange: Bool; public var waiting: Bool; public var targetKobo: Kobo?
}

public struct AppConfig: Equatable, Sendable { public var forceUpdate: Bool; public var updateUrl: String? }

public struct TodayTotals: Equatable, Sendable { public var trips: Int; public var earnedKobo: Kobo; public var distanceM: Int64; public var durationS: Int64; public var keptKobo: Kobo = 0; public var vehicleKobo: Kobo = 0 }

/// One line of a day's money as the server worked it out; kind is plain, minus, plus or total.
public struct DayRow: Equatable, Sendable, Identifiable {
    public var id: String { label }
    public var label: String; public var amountKobo: Kobo; public var kind: String
    public init(label: String, amountKobo: Kobo, kind: String) { self.label = label; self.amountKobo = amountKobo; self.kind = kind }
}

/// One calendar day (Nigeria time) of the driver's earnings, every figure already worked out by the server.
public struct DayEarnings: Equatable, Sendable {
    public var date: String; public var trips: Int; public var earnedKobo: Kobo; public var keptKobo: Kobo; public var cashKobo: Kobo; public var walletKobo: Kobo
    public var breakdown: [DayRow]; public var hand: [DayRow]
    public init(date: String, trips: Int, earnedKobo: Kobo, keptKobo: Kobo, cashKobo: Kobo, walletKobo: Kobo, breakdown: [DayRow], hand: [DayRow]) {
        self.date = date; self.trips = trips; self.earnedKobo = earnedKobo; self.keptKobo = keptKobo; self.cashKobo = cashKobo; self.walletKobo = walletKobo; self.breakdown = breakdown; self.hand = hand
    }
}

/// What a driver can be paid out: wallet-trip earnings less the fees of cash trips. Top-ups are kept for those fees and never paid out.
public struct PayoutAvailable: Equatable, Sendable {
    public var payable: Kobo; public var keptForFees: Kobo; public var owed: Kobo
    public init(payable: Kobo = 0, keptForFees: Kobo = 0, owed: Kobo = 0) { self.payable = payable; self.keptForFees = keptForFees; self.owed = owed }
}
