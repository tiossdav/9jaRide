package com.ninejaride.driver.state

import com.ninejaride.core.format.Kobo
import com.ninejaride.core.format.naira

data class Vehicle(
    val make: String, val model: String, val year: Int, val plate: String, val colour: String,
    val category: String = "", val arrangement: String = "", val ownerName: String = "", val ownerPhone: String = "",
)

/** The share of earnings that goes toward the vehicle, who chose it, and whether the driver may change it. */
data class VehicleTerms(val percent: Double, val setByOwner: Boolean, val canChange: Boolean, val ownerName: String, val targetKobo: Long?, val paidKobo: Long, val remainingKobo: Long?, val accepted: Boolean = true)

/** One trip's contribution to the driver's vehicle payment savings. */
data class SavingsContribution(val at: String, val tripCode: String, val amountKobo: Long, val percent: Double, val remainingAfterKobo: Long)

/**
 * The driver's vehicle payment savings ("My Car, Payment in Progress"): money set aside from trip earnings toward what is still owed on their car.
 * It is NOT the spendable wallet. Every figure is worked out by the server; the app only shows it.
 */
data class VehicleSavings(
    val status: String, val outstandingKobo: Long, val savedKobo: Long, val remainingKobo: Long, val percentPaid: Int, val percent: Double,
    val needsAgreement: Boolean, val explanation: String, val contributions: List<SavingsContribution>,
)

/** Where a driver stands on a vehicle payment plan. */
data class PlanSummary(val status: String, val totalKobo: Long, val paidKobo: Long, val outstandingKobo: Long, val overdueKobo: Long, val nextDueOn: String?)

data class BankAccount(val bank: String, val number: String, val holder: String)

data class DriverProfile(
    val name: String,
    val phone: String,
    val email: String,
    val emailVerified: Boolean,
    val gender: String,
    val nin: String?,
    val active: Boolean,
    val vehicle: Vehicle?,
    val bank: BankAccount?,
    // everything the driver gave at sign-up and onboarding
    val photoId: String? = null,
    val dateOfBirth: String = "",
    val lassdri: String = "",
    val address: String = "",
    val kinName: String = "",
    val kinPhone: String = "",
    val kinRelationship: String = "",
    val kinAddress: String = "",
    val contactPreference: String = "",
    val ratingAverage: Double? = null,
    val plan: PlanSummary? = null,
    val arrangement: String = "",
) {
    /** Riders rate drivers; a driver nobody has rated yet has full marks. */
    val ratingText: String get() = "%.1f".format(ratingAverage ?: 5.0)
}

/** Shown until the real details arrive from the server. */
val EMPTY_PROFILE = DriverProfile(name = "", phone = "", email = "", emailVerified = true, gender = "", nin = null, active = true, vehicle = null, bank = null)

data class Rider(val name: String)

data class RideOffer(
    val code: String,
    val category: String,
    val payment: String,
    val pickupKm: Double,
    val pickupMin: Int,
    val fare: Kobo,
    val pickup: String,
    val dropoff: String,
    val rider: Rider,
    /** The server's id for the ride. Empty in demo mode. */
    val rideId: String = "",
)

/** The receipt lines as the server prices them. The fare is the sum of the lines; rounding is its own line. */
data class FareLine(val label: String, val amount: Kobo, val signed: Boolean = false)

/**
 * The vehicle line of a trip's earnings, as the server worked it out AFTER the service charge and the Lagos tax: either the driver's own vehicle payment
 * savings ("savings") or a business vehicle's repayment ("business"). [outstandingKobo] is null when there is no target to reach.
 */
data class VehicleLineInfo(val kind: String, val label: String, val percent: Double, val amountKobo: Kobo, val cumulativeKobo: Kobo, val outstandingKobo: Kobo?)

data class FareReceipt(val lines: List<FareLine>, val total: Kobo, val serviceCharge: Kobo, val earn: Kobo, val serviceRatePercent: Int = 12, val vehicleDeduction: Kobo = 0, val vehicleSharePercent: Int = 0, val vehicle: VehicleLineInfo? = null) {
    /** What the driver keeps from this trip, after the part set aside for their vehicle. */
    val keep: Kobo get() = earn - vehicleDeduction
    /** On a cash trip the driver is handed the whole fare; this much of it is then taken from their wallet (booking fee, tax, service charge,
     *  the vehicle's share). Below zero when the platform owes them, for example on a promo trip. */
    val cashTakenFromWallet: Kobo get() = total - keep
    /** The line under a cash trip's receipt: the full amount taken from the wallet, not just the service charge. */
    val cashWalletNote: String get() {
        val taken = cashTakenFromWallet
        if (taken <= 0) return "You keep the ${naira(total, true)} you collect" + (if (taken < 0) ", and ${naira(-taken, true)} is added to your wallet." else ".")
        val parts = if (vehicleDeduction > 0) "the booking fee, tax, the ${naira(serviceCharge, true)} service charge and ${naira(vehicleDeduction, true)} for your vehicle"
        else "the booking fee, tax and the ${naira(serviceCharge, true)} service charge"
        return "Of the ${naira(total, true)} you collect, ${naira(taken, true)} is taken from your wallet: $parts. You keep ${naira(keep, true)}."
    }
}

data class TripRecord(
    val code: String,
    val whenText: String,
    val receipt: FareReceipt,
    val pickup: String,
    val dropoff: String,
    val distanceKm: Double,
    val durationSeconds: Int,
    val payment: String,
    val rider: Rider,
    /** The way to the pickup, and the time spent on stopovers and on waiting, so the log accounts for the whole trip. */
    val pickupKm: Double = 0.0,
    val stopoverSeconds: Int = 0,
    val waitingSeconds: Int = 0,
    /** The trip's id on the server, and where a "cash not received" report has got to (OPEN, BILL_PENDING), if one was made. */
    val rideId: String = "",
    val cashIssue: String? = null,
) {
    val paymentNotReceived: Boolean get() = cashIssue == "OPEN" || cashIssue == "BILL_PENDING"
}

enum class TxDirection { In, Out }

data class WalletTx(val title: String, val whenText: String, val amount: Kobo, val direction: TxDirection)

data class PayoutRecord(val whenText: String, val amount: Kobo, val status: String)

/** One row of "Before you go online". */
/** [soft] checks are advice: they do not stop the driver going online. [fix] names the phone setting the button opens. */
data class Check(val ok: Boolean, val title: String, val detail: String, val action: String? = null, val soft: Boolean = false, val fix: String? = null)

val DEMO_PROFILE = DriverProfile(
    name = "Victor Taiwo",
    phone = "0803 000 0010",
    email = "victortaiwo57@gmail.com",
    emailVerified = false,
    gender = "Male",
    nin = null,
    active = true,
    vehicle = Vehicle("Toyota", "Camry", 2013, "FKJ-222AB", "Blue"),
    bank = null,
)

val DEMO_OFFER = RideOffer(
    code = "7K3M-92QD",
    category = "Regular",
    payment = "Cash",
    pickupKm = 1.2,
    pickupMin = 4,
    fare = 226_000,
    pickup = "CXX4+65G, Akobo, Ibadan, Oyo",
    dropoff = "Iwo Road, Ibadan, Nigeria",
    rider = Rider("Olaoluwa"),
)

/** The trip in the design: 0.65 km, 9m 15s, cash. Service charge is 12% of the fare. */
val DEMO_RECEIPT = FareReceipt(
    lines = listOf(
        FareLine("Booking Fee", 100_000),
        FareLine("Distance fee · 0.65 km", 11_700),
        FareLine("Time fee · 9m 15s", 111_300),
        FareLine("Waiting fee · 1m 20s", 0),
        FareLine("LSG Tax", 3_000),
    ),
    total = 226_000,
    serviceCharge = 27_120,
    earn = 198_880,
)

/** What each document is called on screen. */
fun documentLabel(kind: String): String = when (kind) {
    "drivers_licence" -> "Driver's licence"
    "nin" -> "NIN slip or card"
    "lassdri" -> "LASDRI card"
    "vehicle_photo" -> "Vehicle photo"
    "insurance" -> "Insurance policy"
    "selfie" -> "Your photo"
    else -> kind.replace('_', ' ').replaceFirstChar { it.uppercase() }
}

/** What the driver owes the platform (commission on cash trips that took the wallet below zero) and how later money has paid it back. */
data class DebtEntry(val at: String, val reason: String, val debtChangeKobo: Long, val debtAfterKobo: Long)
data class DebtSummary(val outstandingKobo: Long, val incurredKobo: Long, val recoveredKobo: Long, val history: List<DebtEntry>)

/** The place a driver chose for Preferred Route: while it is on they are offered only rides going there. */
data class PreferredRoute(val label: String, val lat: Double, val lng: Double)
/** Whether Destination Mode is on, and how many of the day's uses are left. */
data class DestinationModeState(val active: PreferredRoute? = null, val usesToday: Int = 0, val usesLeft: Int = 2, val limit: Int = 2)

/** The trip audio notice the driver agrees to. [enabled] is false when the server has recording switched off (then nothing is recorded and nothing is asked). */
data class RecordingPolicy(val enabled: Boolean, val version: String, val text: String, val accepted: Boolean)

/** One line of a day's money as the server worked it out; kind is plain, minus, plus or total. */
data class DayRow(val label: String, val amountKobo: Long, val kind: String)

/** One calendar day (Nigeria time) of the driver's earnings, every figure already worked out by the server. */
data class DayEarnings(val date: String, val trips: Int, val earnedKobo: Long, val keptKobo: Long, val cashKobo: Long, val walletKobo: Long, val breakdown: List<DayRow>, val hand: List<DayRow>)
