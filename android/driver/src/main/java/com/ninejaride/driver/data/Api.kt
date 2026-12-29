package com.ninejaride.driver.data

import android.content.Context
import com.ninejaride.core.data.ApiClient
import com.ninejaride.core.data.ApiException
import com.ninejaride.core.data.Session
import com.ninejaride.driver.BuildConfig
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** An offer from the server: a rider wants a trip and this driver is first in line. */
class ServerOffer(
    val rideId: String, val code: String, val secondsLeft: Int, val category: String, val paymentMethod: String,
    val pickup: com.ninejaride.core.data.MapPoint, val pickupAddress: String?, val dropoff: com.ninejaride.core.data.MapPoint, val dropoffAddress: String?,
    val pickupKm: Double?, val expectedKobo: Long?, val riderName: String,
)

/** The ride the driver is on, so the app can pick up where it left off. */
class ServerRide(val rideId: String, val code: String, val status: String, val category: String, val paymentMethod: String,
                 val pickup: com.ninejaride.core.data.MapPoint, val pickupAddress: String?, val dropoff: com.ninejaride.core.data.MapPoint, val dropoffAddress: String?,
                 val expectedKobo: Long?, val riderName: String,
                 /** Metres the server has counted from this phone's GPS: on the way to the pickup, and with the rider. */
                 val pickupTravelledM: Int = 0, val tripTravelledM: Int = 0,
                 /** The rider's number, given to the assigned driver for the length of the trip so the phone's dialler can call it. Never shown on screen. */
                 val riderPhone: String? = null,
                 /** Changes whenever the rider changes the drop-off, and the newest change, so the app can follow the new route. */
                 val destinationVersion: String = "",
                 val destinationChange: com.ninejaride.core.data.DestinationChange? = null,
                 /** The one ride accepted to start after this one, when there is one. */
                 val nextTrip: NextTripInfo? = null,
                 /** True while the server is asking "are you okay?" for this trip (the car has not moved for 5 minutes). */
                 val safetyCheckOpen: Boolean = false,
                 /** Whether stopovers are on offer for this trip (the fee is set), and the one running now. */
                 val stopoverAvailable: Boolean = false, val stopover: StopoverInfo? = null)

/** A stopover in progress: when it began (epoch ms) and whether the rider said it is not one. The first 90 seconds are free. */
class StopoverInfo(val startedAtMs: Long, val riderSaidNo: Boolean)

/** A ride waiting behind the current trip: who and where, so the driver knows what comes next. */
class NextTripInfo(val rideId: String, val code: String, val pickupAddress: String?, val dropoffAddress: String?, val riderName: String)

class WalletInfo(val balanceKobo: Long, val minimumKobo: Long?)

class ServerFare(val lines: List<Pair<String, Long>>, val totalKobo: Long, val commissionKobo: Long, val driverEarnKobo: Long, val taxKobo: Long, val vehicleDeductionKobo: Long = 0, /** How the rider paid: "wallet" or "cash". */ val paymentMethod: String = "cash", /** What the server says about the money: "PAID" only once it has really moved. */ val paymentStatus: String = "", /** The vehicle line after the service charge and tax, if the driver has one. */ val vehicle: com.ninejaride.driver.state.VehicleLineInfo? = null, /** The service charge rate staff have set, in percent; null from an older server. */ val serviceRatePercent: Int? = null, /** The wallet after this trip settled, and the minimum it must hold for the next offer. */ val walletKobo: Long? = null, val minimumWalletKobo: Long? = null)

/** One way of getting a vehicle, as the sign-up screen offers it. */
class Arrangement(val code: String, val name: String, val description: String, val asksForVehicle: Boolean, val asksForOwner: Boolean, val hasPaymentPlan: Boolean, val asksForPaymentDetails: Boolean = false)

class ServerDoc(val kind: String, val number: String?, val fileId: String?, val expiresOn: String?)

/** The driver's application as staff see it: where it stands, anything they asked to change, and what was entered (so it can be corrected). */
class ServerApplication(
    val status: String, val arrangement: String, val reviewNote: String?,
    val email: String, val contactPreference: String, val dateOfBirth: String, val nin: String, val lassdri: String, val address: String,
    val kinName: String, val kinPhone: String, val kinRelationship: String, val kinAddress: String,
    val category: String, val plate: String, val make: String, val colour: String, val ownerName: String, val ownerPhone: String,
    val documents: List<ServerDoc>, val deductionBps: Int = 0,
    /** "Payment in progress": what the driver said they still owe, in kobo (0 when not asked). */
    val owedKobo: Long = 0,
    /** What staff asked to be fixed: about_you, next_of_kin, vehicle, or a document kind (selfie is the driver photo). Empty when nothing specific was named. */
    val changeItems: List<String> = emptyList(),
)

/** Everything the application form collects, ready to send. */
class ApplicationForm(
    val arrangement: String, val category: String, val plate: String, val make: String, val colour: String, val ownerName: String, val ownerPhone: String,
    val email: String, val contactPreference: String, val dateOfBirth: String, val nin: String, val lassdri: String, val address: String,
    val kinName: String, val kinPhone: String, val kinRelationship: String, val kinAddress: String,
    val documents: List<ServerDoc>, val deductionBps: Int = 0, val owedKobo: Long = 0,
    /** What the driver accepted about the vehicle, or null for an arrangement that has no agreement. */
    val agreement: ServerAgreement? = null,
)

class ServerAgreement(val fullyPaid: Boolean = false)

/** What the server said after sending an email code. The code itself is never in the answer. */
class EmailCodeInfo(val alreadyVerified: Boolean, val expiresInSeconds: Int, val resendAfterSeconds: Int, val codeLength: Int)

/** The settlement page: where the driver is paid, and how the vehicle is paid for. */
class ServerSettlement(
    val done: Boolean, val needsAgreement: Boolean, val kind: String, val vehicle: String, val ownerName: String, val ownerPhone: String,
    val percent: Double, val canChange: Boolean, val waiting: Boolean, val targetKobo: Long?,
)

class AppConfig(val forceUpdate: Boolean, val updateUrl: String?, val batteryTips: List<BatteryTip>)

/** The calls the driver app makes, on top of the shared client. */
class Api(context: Context) {
    val client = ApiClient(context, BuildConfig.API_BASE_URL, BuildConfig.VERSION_NAME)

    val session: Session? get() = client.session

    suspend fun requestOtp(phone: String, byEmail: Boolean, signUp: Boolean = false) = client.requestOtp(phone, byEmail, signUp)

    /** A number with no account throws ApiException(422, "registration_required"); a rider account is turned away. */
    suspend fun verifyOtp(phone: String, code: String): Session {
        val s = client.verifyOtp(phone, code)
        if (s.role != "driver") {
            client.session = null // a rider must not stay signed in inside the driver app
            throw ApiException(403, "not_a_driver", "This number is not registered as a driver.")
        }
        return s
    }

    /** Finishes sign-up for a number that passed the code check. */
    suspend fun register(ticket: String, fullName: String): Session = client.register(ticket, "driver", fullName)

    /** The ways to get a vehicle, and the ride types (code to name) a driver can sign up for now. The second is empty from a server that does not say. */
    suspend fun signupOptions(): Pair<List<Arrangement>, List<Pair<String, String>>> {
        val r = client.call("GET", "/driver/application/arrangements", auth = true)
        val arrangements = r["items"]?.jsonArray?.map {
            val o = it.jsonObject
            Arrangement(o.str("code") ?: "", o.str("name") ?: "", o.str("description") ?: "", o["asksForVehicle"]?.jsonPrimitive?.booleanOrNull == true, o["asksForOwner"]?.jsonPrimitive?.booleanOrNull == true, o["hasPaymentPlan"]?.jsonPrimitive?.booleanOrNull == true, o["asksForPaymentDetails"]?.jsonPrimitive?.booleanOrNull == true)
        } ?: emptyList()
        val types = r["categories"]?.jsonArray?.map { val o = it.jsonObject; (o.str("code") ?: "") to (o.str("label") ?: "") } ?: emptyList()
        return arrangements to types
    }

    /** Null when the driver has not applied yet. */
    suspend fun application(): ServerApplication? {
        val o = client.call("GET", "/driver/application", auth = true)
        val status = o.str("status") ?: return null
        val pe = o.obj("personal"); val kin = pe?.obj("nextOfKin"); val v = o.obj("vehicle"); val ow = o.obj("owner")
        return ServerApplication(
            status, o.str("arrangement") ?: "own", o.str("reviewNote"),
            pe?.str("email") ?: "", pe?.str("contactPreference") ?: "whatsapp", pe?.str("dateOfBirth")?.take(10) ?: "", pe?.str("nin") ?: "", pe?.str("lassdri") ?: "", pe?.str("address") ?: "",
            kin?.str("name") ?: "", kin?.str("phone") ?: "", kin?.str("relationship") ?: "", kin?.str("address") ?: "",
            v?.str("category") ?: "regular", v?.str("plate") ?: "", v?.str("make") ?: "", v?.str("colour") ?: "", ow?.str("name") ?: "", ow?.str("phone") ?: "",
            o["documents"]?.jsonArray?.map { val d = it.jsonObject; ServerDoc(d.str("kind") ?: "", d.str("number"), d.str("fileId"), d.str("expiresOn")?.take(10)) } ?: emptyList(),
            (o.lng("deductionBps") ?: 0).toInt(), o.obj("payment")?.lng("outstandingKobo") ?: 0,
            o["changeItems"]?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull } ?: emptyList(),
        )
    }

    /** Sends one photo as proof of a document; returns the id to attach to the application. */
    suspend fun uploadFile(bytes: ByteArray, filename: String, mime: String): String =
        client.upload("/files", bytes, filename, mime).str("id") ?: throw ApiException(500, null, "The upload did not work. Please try again.")

    suspend fun submitApplication(f: ApplicationForm) {
        client.call("POST", "/driver/application", buildJsonObject {
            put("arrangement", f.arrangement)
            put("vehicle", buildJsonObject { put("category", f.category); if (f.plate.isNotBlank()) { put("make", f.make); put("colour", f.colour); put("plate", f.plate) } })
            if (f.ownerName.isNotBlank()) { put("owner", buildJsonObject { put("name", f.ownerName); put("phone", f.ownerPhone) }); put("deductionBps", f.deductionBps) }
            if (f.owedKobo > 0) { put("payment", buildJsonObject { put("outstandingKobo", f.owedKobo) }); put("deductionBps", f.deductionBps) }
            put("personal", buildJsonObject {
                put("email", f.email); put("contactPreference", f.contactPreference); if (f.dateOfBirth.isNotBlank()) put("dateOfBirth", f.dateOfBirth)
                put("nin", f.nin); put("lassdri", f.lassdri); put("address", f.address)
                put("nextOfKin", buildJsonObject { put("name", f.kinName); put("phone", f.kinPhone); if (f.kinRelationship.isNotBlank()) put("relationship", f.kinRelationship); put("address", f.kinAddress) })
            })
            f.agreement?.let { ag ->
                put("agreement", buildJsonObject {
                    put("accepted", true)
                    if (ag.fullyPaid) put("fullyPaid", true)
                })
            }
            put("documents", JsonArray(f.documents.map { d -> buildJsonObject { put("kind", d.kind); d.number?.let { put("number", it) }; put("fileId", d.fileId ?: ""); d.expiresOn?.let { put("expiresOn", it) } } }))
        }.toString(), auth = true)
    }

    // ---- the email address is proved with a code before the application can go on
    /** The address this account has already proved, or null. */
    suspend fun emailStatus(): String? = client.call("GET", "/driver/email", auth = true).str("verifiedEmail")

    suspend fun sendEmailCode(email: String): EmailCodeInfo {
        val o = client.call("POST", "/driver/email/code", buildJsonObject { put("email", email) }.toString(), auth = true)
        return EmailCodeInfo(o.str("alreadyVerified") == "true", (o.lng("expiresInSeconds") ?: 300).toInt(), (o.lng("resendAfterSeconds") ?: 60).toInt(), (o.lng("codeLength") ?: 6).toInt())
    }

    /** Returns the address the server confirmed. */
    suspend fun verifyEmailCode(email: String, code: String): String =
        client.call("POST", "/driver/email/verify", buildJsonObject { put("email", email); put("code", code) }.toString(), auth = true).str("email") ?: email

    private fun JsonObject.dbl2(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull

    /** The vehicle line the server sent with a trip (null when the trip had none). */
    private fun JsonObject?.toVehicleLine(): com.ninejaride.driver.state.VehicleLineInfo? = this?.let {
        com.ninejaride.driver.state.VehicleLineInfo(it.str("kind") ?: "", it.str("label") ?: "Vehicle payment", it.dbl2("percent") ?: 0.0, it.lng("amountKobo") ?: 0, it.lng("cumulativeKobo") ?: 0, it.lng("outstandingKobo"))
    }

    /** The driver as the platform holds them: sign-up details, onboarding answers, the vehicle, rating and payment plan. */
    suspend fun profile(): com.ninejaride.driver.state.DriverProfile {
        val o = client.call("GET", "/driver/profile", auth = true)
        val p = o.obj("personal"); val kin = p?.obj("nextOfKin"); val v = o.obj("vehicle"); val pl = o.obj("plan")
        val dob = p?.str("dateOfBirth")?.take(10)?.takeIf { it.length == 10 }?.let { "${it.substring(8, 10)}/${it.substring(5, 7)}/${it.substring(0, 4)}" } ?: ""
        return com.ninejaride.driver.state.DriverProfile(
            name = com.ninejaride.core.format.properName(o.str("name") ?: ""), phone = o.str("phone")?.let { if (it.startsWith("+234")) "0" + it.drop(4) else it } ?: "", email = p?.str("email") ?: "", emailVerified = true,
            gender = "", nin = p?.str("nin"), active = o.str("status") == "active",
            vehicle = v?.let { com.ninejaride.driver.state.Vehicle("", it.str("make") ?: "", 0, com.ninejaride.core.format.formatPlate(it.str("plate") ?: ""), it.str("colour") ?: "", it.str("categoryLabel") ?: it.str("category") ?: "", it.str("arrangement") ?: "", it.obj("owner")?.str("name") ?: "", it.obj("owner")?.str("phone") ?: "") },
            bank = null, photoId = o.str("photoFileId"), dateOfBirth = dob, lassdri = p?.str("lassdri") ?: "", address = p?.str("address") ?: "",
            kinName = kin?.str("name") ?: "", kinPhone = kin?.str("phone")?.let { if (it.startsWith("+234")) "0" + it.drop(4) else it } ?: "", kinRelationship = kin?.str("relationship") ?: "", kinAddress = kin?.str("address") ?: "",
            contactPreference = p?.str("contactPreference") ?: "", ratingAverage = o.dbl2("rating"), arrangement = o.obj("application")?.str("arrangement") ?: "",
            plan = pl?.let { com.ninejaride.driver.state.PlanSummary(it.str("status") ?: "", it.lng("totalKobo") ?: 0, it.lng("paidKobo") ?: 0, it.lng("outstandingKobo") ?: 0, it.lng("overdueKobo") ?: 0, it.str("nextDueOn")?.take(10)) },
        )
    }

    suspend fun setPhoto(fileId: String) { client.call("POST", "/driver/profile/photo", buildJsonObject { put("fileId", fileId) }.toString(), auth = true) }
    suspend fun fileBytes(fileId: String): ByteArray = client.download("/files/$fileId")

    class Today(val trips: Int, val earnedKobo: Long, val distanceM: Long, val durationS: Long, val keptKobo: Long = 0, val vehicleKobo: Long = 0)

    /** One calendar day of earnings (Nigeria time), worked out by the server. */
    suspend fun dayEarnings(date: String): com.ninejaride.driver.state.DayEarnings {
        val o = client.call("GET", "/driver/earnings?date=$date", auth = true)
        fun rows(k: String) = o[k]?.jsonArray?.map { r -> r.jsonObject.let { com.ninejaride.driver.state.DayRow(it.str("label") ?: "", it.lng("amountKobo") ?: 0, it.str("kind") ?: "plain") } } ?: emptyList()
        return com.ninejaride.driver.state.DayEarnings(o.str("date") ?: date, (o.lng("trips") ?: 0).toInt(), o.lng("earnedKobo") ?: 0, o.lng("keptKobo") ?: 0, o.lng("cashKobo") ?: 0, o.lng("walletKobo") ?: 0, rows("breakdown"), rows("hand"))
    }

    /** Finished trips, newest first, and today's totals. */
    suspend fun trips(): Pair<List<com.ninejaride.driver.state.TripRecord>, Today> {
        val o = client.call("GET", "/driver/trips", auth = true)
        val zone = java.time.ZoneId.of("Africa/Lagos")
        val now = java.time.LocalDate.now(zone)
        val fmt = java.time.format.DateTimeFormatter.ofPattern("d MMM, h:mm a", java.util.Locale.ENGLISH)
        val items = o["items"]?.jsonArray?.map {
            val t = it.jsonObject
            val total = t.lng("totalKobo") ?: 0; val tax = t.lng("taxKobo") ?: 0; val commission = t.lng("commissionKobo") ?: 0
            val at = runCatching { java.time.Instant.parse(t.str("at")).atZone(zone) }.getOrNull()
            val whenText = at?.let { z -> (if (z.toLocalDate() == now) "Today, " else "") + z.format(if (z.toLocalDate() == now) java.time.format.DateTimeFormatter.ofPattern("h:mm a", java.util.Locale.ENGLISH) else fmt) } ?: ""
            com.ninejaride.driver.state.TripRecord(
                t.str("code") ?: "", whenText,
                com.ninejaride.driver.state.FareReceipt(t["fareLines"]?.jsonArray?.map { l -> l.jsonObject.let { com.ninejaride.driver.state.FareLine(it.str("label") ?: "", it.lng("amountKobo") ?: 0L) } }?.takeIf { it.isNotEmpty() } ?: listOf(com.ninejaride.driver.state.FareLine("Trip fare", total - tax), com.ninejaride.driver.state.FareLine("Tax", tax)), total, commission, t.lng("earnedKobo") ?: 0, t["serviceRatePercent"]?.jsonPrimitive?.doubleOrNull?.let { Math.round(it).toInt() } ?: if (total > tax) Math.round(commission * 100.0 / (total - tax)).toInt() else 0, t.lng("vehicleDeductionKobo") ?: 0, 0, t.obj("vehicle").toVehicleLine()),
                t.str("pickup") ?: "", t.str("dropoff") ?: "", (t.lng("distanceM") ?: 0) / 1000.0, (t.lng("durationS") ?: 0).toInt(),
                if (t.str("paymentMethod") == "cash") "Cash" else "Wallet", com.ninejaride.driver.state.Rider(t.str("rider") ?: "Rider"),
                pickupKm = (t.lng("pickupDistanceM") ?: 0) / 1000.0, stopoverSeconds = (t.lng("stopoverS") ?: 0).toInt(), waitingSeconds = (t.lng("waitingS") ?: 0).toInt(),
                rideId = t.str("id") ?: "", cashIssue = t.str("cashIssue"),
            )
        } ?: emptyList()
        val td = o.obj("today")
        return items to Today((td?.lng("trips") ?: 0).toInt(), td?.lng("earnedKobo") ?: 0, td?.lng("distanceM") ?: 0, td?.lng("durationS") ?: 0, td?.lng("keptKobo") ?: 0, td?.lng("vehicleDeductionKobo") ?: 0)
    }

    /** What the driver owes, how much has been recovered, and each step, as the server worked it out from the wallet ledger. */
    suspend fun debt(): com.ninejaride.driver.state.DebtSummary {
        val o = client.call("GET", "/driver/debt", auth = true)
        val history = o["history"]?.jsonArray?.map {
            val e = it.jsonObject
            val kind = e.str("kind") ?: ""
            val reason = when {
                kind == "trip_cash" -> "Service charge on a cash trip"
                kind == "trip_wallet" -> "Earnings from a wallet trip"
                kind == "topup" -> "Wallet top-up"
                kind == "bonus" -> "Bonus"
                else -> e.str("memo") ?: kind.replace('_', ' ').replaceFirstChar { c -> c.uppercase() }
            }
            com.ninejaride.driver.state.DebtEntry(e.str("at")?.take(10) ?: "", reason, e.lng("debtChangeKobo") ?: 0, e.lng("debtAfterKobo") ?: 0)
        } ?: emptyList()
        return com.ninejaride.driver.state.DebtSummary(o.lng("outstandingKobo") ?: 0, o.lng("incurredKobo") ?: 0, o.lng("recoveredKobo") ?: 0, history)
    }

    // ---- Destination Mode (Preferred Route)
    private fun destinationModeState(o: JsonObject): com.ninejaride.driver.state.DestinationModeState {
        val a = o["active"] as? JsonObject
        val active = a?.let { x ->
            val label = x.str("label"); val lat = (x["lat"] as? JsonPrimitive)?.doubleOrNull; val lng = (x["lng"] as? JsonPrimitive)?.doubleOrNull
            if (label != null && lat != null && lng != null) com.ninejaride.driver.state.PreferredRoute(label, lat, lng) else null
        }
        fun n(k: String, d: Int) = (o[k] as? JsonPrimitive)?.longOrNull?.toInt() ?: d
        return com.ninejaride.driver.state.DestinationModeState(active, n("usesToday", 0), n("usesLeft", 0), n("limit", 2))
    }
    suspend fun destinationMode() = destinationModeState(client.call("GET", "/driver/destination-mode", auth = true))
    /** Turns it on for a place; this uses one of the day's two. */
    suspend fun startPreferredRoute(place: com.ninejaride.core.data.Place) =
        destinationModeState(client.call("POST", "/driver/destination-mode/start", buildJsonObject { put("label", place.address.take(160)); put("lat", place.point.lat); put("lng", place.point.lng) }.toString(), auth = true))
    suspend fun stopPreferredRoute() = destinationModeState(client.call("POST", "/driver/destination-mode/stop", auth = true))

    /** Whether trip audio is switched on, the notice wording, and whether this driver has agreed to it. */
    suspend fun recordingPolicy(): com.ninejaride.driver.state.RecordingPolicy {
        val o = client.call("GET", "/driver/recording/policy", auth = true)
        return com.ninejaride.driver.state.RecordingPolicy((o["enabled"] as? JsonPrimitive)?.booleanOrNull == true, o.str("version") ?: "", o.str("text") ?: "", (o["accepted"] as? JsonPrimitive)?.booleanOrNull == true)
    }

    suspend fun acceptRecordingPolicy(version: String) { client.call("POST", "/driver/recording/consent", buildJsonObject { put("version", version) }.toString(), auth = true) }

    suspend fun payoutAvailable(): PayoutAvailable? {
        val j = client.call("GET", "/payouts/available", auth = true)
        return PayoutAvailable(j.lng("payableKobo") ?: 0, j.lng("keptForFeesKobo") ?: 0, j.lng("owedKobo") ?: 0)
    }
    suspend fun walletBalance(): Long = client.call("GET", "/wallet", auth = true).lng("balanceKobo") ?: 0
    /** The balance and, from a server that says, the least the wallet must hold to go online and be offered trips. */
    suspend fun wallet(): WalletInfo = client.call("GET", "/wallet", auth = true).let { WalletInfo(it.lng("balanceKobo") ?: 0, it.lng("minimumKobo")) }

    suspend fun walletTransactions(): List<com.ninejaride.driver.state.WalletTx> = client.call("GET", "/wallet/transactions", auth = true)["items"]?.jsonArray?.map {
        val t = it.jsonObject
        val amount = t.lng("amountKobo") ?: 0
        com.ninejaride.driver.state.WalletTx(t.str("memo") ?: (t.str("kind") ?: "Wallet").replace('_', ' ').replaceFirstChar { c -> c.uppercase() }, t.str("at")?.take(10) ?: "", Math.abs(amount), if (amount >= 0) com.ninejaride.driver.state.TxDirection.In else com.ninejaride.driver.state.TxDirection.Out)
    } ?: emptyList()

    suspend fun settlement(): ServerSettlement {
        val o = client.call("GET", "/driver/settlement", auth = true)
        val v = o.obj("vehicle"); val t = o.obj("terms"); val ow = t?.obj("owner")
        val vehicle = v?.let { listOfNotNull(it.str("make"), it.str("colour"), com.ninejaride.core.format.formatPlate(it.str("plate") ?: "").ifBlank { null }).joinToString(" · ") } ?: ""
        return ServerSettlement(
            o["done"]?.jsonPrimitive?.booleanOrNull == true, o["needsAgreement"]?.jsonPrimitive?.booleanOrNull == true, t?.str("kind") ?: "own", vehicle,
            ow?.str("name") ?: "", ow?.str("phone") ?: "", t?.dbl2("percent") ?: 0.0, (t?.get("canChange") as? JsonPrimitive)?.booleanOrNull == true,
            (t?.get("waiting") as? JsonPrimitive)?.booleanOrNull == true, t?.lng("targetKobo"),
        )
    }
    /** "I agree". The share is sent only when the driver is allowed to choose it. */
    suspend fun acceptAgreement(bps: Int?) {
        client.call("POST", "/driver/vehicle-terms/accept", buildJsonObject { bps?.let { put("deductionBps", it) } }.toString(), auth = true)
    }
    /** The driver's vehicle payment savings: null when they have no plan. The server works out every figure. */
    suspend fun vehicleSavings(): com.ninejaride.driver.state.VehicleSavings? {
        val o = client.call("GET", "/driver/vehicle-savings", auth = true)
        val p = o.obj("plan") ?: return null
        val rows = o["contributions"]?.jsonArray?.map {
            val c = it.jsonObject
            com.ninejaride.driver.state.SavingsContribution(c.str("at")?.take(10) ?: "", c.str("tripCode") ?: "", c.lng("amountKobo") ?: 0, c.dbl2("percent") ?: 0.0, c.lng("remainingAfterKobo") ?: 0)
        } ?: emptyList()
        return com.ninejaride.driver.state.VehicleSavings(
            p.str("status") ?: "", p.lng("outstandingKobo") ?: 0, p.lng("savedKobo") ?: 0, p.lng("remainingKobo") ?: 0, (p.lng("percentPaid") ?: 0).toInt(), p.dbl2("percent") ?: 0.0,
            (p["needsAgreement"] as? JsonPrimitive)?.booleanOrNull == true, o.str("explanation") ?: "", rows,
        )
    }
    /** The driver accepts the terms an administrator approved (or changed). Nothing is set aside until they do. */
    /** The driver sets their own share of each trip (whole percent). The server holds it to the approved limits and says so in plain words if it is outside them. */
    suspend fun changeVehicleShare(bps: Int) { client.call("POST", "/driver/vehicle-savings/share", "{\"bps\":$bps,\"agree\":true}", auth = true) }
    suspend fun acceptVehicleSavings() { client.call("POST", "/driver/vehicle-savings/accept", "{}", auth = true) }
    suspend fun completeSettlement() { client.call("POST", "/driver/settlement/complete", "{}", auth = true) }

    /** Null when the driver has no vehicle with a share to pay. */
    suspend fun vehicleTerms(): com.ninejaride.driver.state.VehicleTerms? {
        val t = client.call("GET", "/driver/vehicle-terms", auth = true).obj("terms") ?: return null
        return com.ninejaride.driver.state.VehicleTerms(
            t.dbl2("percent") ?: 0.0, t.str("setBy") == "owner", (t["canChange"] as? JsonPrimitive)?.booleanOrNull == true, t.obj("owner")?.str("name") ?: "",
            t.lng("targetKobo"), t.lng("paidKobo") ?: 0, t.lng("remainingKobo"), (t["accepted"] as? JsonPrimitive)?.booleanOrNull != false,
        )
    }
    suspend fun setVehicleShare(bps: Int) { client.call("PUT", "/driver/vehicle-terms", buildJsonObject { put("deductionBps", bps) }.toString(), auth = true) }

    suspend fun appConfig(): AppConfig {
        val o = client.call("GET", "/app/config")
        val tips = (o["batteryGuidance"] as? JsonArray)?.map { t ->
            val ob = t.jsonObject
            BatteryTip(
                brands = ob["brands"]?.jsonArray?.map { it.jsonPrimitive.content } ?: listOf("all"),
                title = ob["title"]?.jsonPrimitive?.contentOrNull ?: "",
                steps = ob["steps"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList(),
            )
        } ?: emptyList()
        return AppConfig(o["forceUpdate"]?.jsonPrimitive?.booleanOrNull ?: false, o["updateUrl"]?.jsonPrimitive?.contentOrNull, tips)
    }

    suspend fun reportProblem(key: String, topic: String, message: String) {
        client.call("POST", "/support/tickets", kotlinx.serialization.json.buildJsonObject { put("topic", kotlinx.serialization.json.JsonPrimitive(topic)); put("message", kotlinx.serialization.json.JsonPrimitive(message)) }.toString(), auth = true, headers = mapOf("Idempotency-Key" to key))
    }

    /** The driver says the rider did not hand over the cash: the trip is held out of earnings and support is told. */
    suspend fun reportCashNotReceived(rideId: String, key: String, message: String) {
        client.call("POST", "/driver/rides/$rideId/cash-not-received", kotlinx.serialization.json.buildJsonObject { put("message", kotlinx.serialization.json.JsonPrimitive(message)) }.toString(), auth = true, headers = mapOf("Idempotency-Key" to key))
    }

    suspend fun cashReceived(rideId: String) { client.call("POST", "/driver/rides/$rideId/cash-received", "{}", auth = true) }

    suspend fun myReports(): List<com.ninejaride.core.ui.components.MyReport> = client.call("GET", "/support/tickets", auth = true)["items"]?.jsonArray?.map {
        val o = it.jsonObject
        com.ninejaride.core.ui.components.MyReport(o["code"]?.jsonPrimitive?.contentOrNull ?: "", o["topic"]?.jsonPrimitive?.contentOrNull ?: "", o["message"]?.jsonPrimitive?.contentOrNull ?: "", o["status"]?.jsonPrimitive?.contentOrNull ?: "OPEN", o["resolution"]?.jsonPrimitive?.contentOrNull)
    } ?: emptyList()


    /** With [waitSeconds] the server holds the answer until an offer arrives, so this is one request in place of many. */
    suspend fun offer(waitSeconds: Int = 0): ServerOffer? = parseOffer(client.call("GET", if (waitSeconds > 0) "/driver/offer?wait=$waitSeconds" else "/driver/offer", auth = true, patient = waitSeconds > 0))

    /** Whether a NIN, LASDRI number or licence number is free for this driver. Yes or no only: it never says who has it. */
    suspend fun identifierAvailable(kind: String, value: String): Boolean =
        client.call("GET", "/driver/application/identifier?kind=$kind&value=${java.net.URLEncoder.encode(value, "UTF-8")}", auth = true)["available"]?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content == "true" } ?: true

    suspend fun activeRide(): ServerRide? {
        val o = client.call("GET", "/driver/rides/active", auth = true).obj("ride") ?: return null
        return ServerRide(
            o.str("rideId")!!, o.str("code") ?: "", o.str("status") ?: "", o.str("category") ?: "Ride", o.str("paymentMethod") ?: "cash",
            pt(o.obj("pickup")), o.obj("pickup")?.str("address"), pt(o.obj("dropoff")), o.obj("dropoff")?.str("address"), o.lng("expectedKobo"), o.obj("rider")?.str("name") ?: "Rider",
            (o.obj("tracking")?.lng("pickupTravelledM") ?: 0).toInt(), (o.obj("tracking")?.lng("tripTravelledM") ?: 0).toInt(),
            o.obj("rider")?.str("phone"), o.str("destinationVersion") ?: "", com.ninejaride.core.data.parseDestinationChange(o.obj("destinationChange")),
            o.obj("nextTrip")?.let { n -> NextTripInfo(n.str("rideId") ?: return@let null, n.str("code") ?: "", n.obj("pickup")?.str("address"), n.str("dropoffAddress"), n.str("riderName") ?: "Rider") },
            o.obj("safetyCheck") != null,
            o.obj("stopover")?.get("available")?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content == "true" } ?: false,
            o.obj("stopover")?.obj("open")?.let { s -> StopoverInfo(runCatching { java.time.Instant.parse(s.str("startedAt")!!).toEpochMilli() }.getOrDefault(System.currentTimeMillis()), (s["riderSaidNo"] as? kotlinx.serialization.json.JsonPrimitive)?.content == "true") },
        )
    }

    /** True when the ride is now this driver's; false when it was taken, timed out or cancelled. */
    suspend fun accept(rideId: String): Boolean = client.call("POST", "/driver/rides/$rideId/accept", "{}", auth = true)["ok"]?.jsonPrimitive?.booleanOrNull == true
    suspend fun decline(rideId: String) { client.call("POST", "/driver/rides/$rideId/decline", "{}", auth = true) }
    /** Answers "are you okay?" for the trip. Not okay tells the team at once. */
    suspend fun answerSafetyCheck(rideId: String, ok: Boolean) { client.call("POST", "/rides/$rideId/safety-check", buildJsonObject { put("ok", ok) }.toString(), auth = true) }
    suspend fun startStopover(rideId: String) { client.call("POST", "/driver/rides/$rideId/stopover/start", "{}", auth = true) }
    suspend fun endStopover(rideId: String) { client.call("POST", "/driver/rides/$rideId/stopover/end", "{}", auth = true) }
    /** Flags the rider for the support team (insult, harassment, confrontation, other). The rider is not told. */
    suspend fun flagRider(rideId: String, reason: String, note: String) { client.call("POST", "/driver/rides/$rideId/flag-rider", buildJsonObject { put("reason", reason); if (note.isNotBlank()) put("note", note.trim()) }.toString(), auth = true) }
    suspend fun arrive(rideId: String) { client.call("POST", "/driver/rides/$rideId/arrive", "{}", auth = true) }
    suspend fun startTrip(rideId: String) { client.call("POST", "/driver/rides/$rideId/start", "{}", auth = true) }
    suspend fun cancelRide(rideId: String, reason: String?) {
        client.call("POST", "/driver/rides/$rideId/cancel", buildJsonObject { reason?.let { put("reason", it) } }.toString(), auth = true)
    }

    /** [endedAt] is when End trip was tapped (epoch ms) and [attempts] the times a tap could not be sent: the server bills the trip up to the real end and keeps the attempts as proof. */
    suspend fun completeTrip(rideId: String, distanceM: Int, durationS: Int, waitingS: Int, endedAt: Long? = null, attempts: List<Long> = emptyList()): ServerFare {
        val body = buildJsonObject {
            put("distanceM", distanceM); put("durationS", durationS); put("waitingS", waitingS)
            endedAt?.let { put("endedAt", it) }
            if (attempts.isNotEmpty()) put("attempts", kotlinx.serialization.json.JsonArray(attempts.takeLast(20).map { kotlinx.serialization.json.JsonPrimitive(it) }))
        }
        val o = client.call("POST", "/driver/rides/$rideId/complete", body.toString(), auth = true)
        val lines = o["lines"]?.jsonArray?.map { val l = it.jsonObject; (l.str("label") ?: "") to (l.lng("amountKobo") ?: 0L) } ?: emptyList()
        return ServerFare(lines, o.lng("totalKobo") ?: 0, o.lng("commissionKobo") ?: 0, o.lng("driverEarnKobo") ?: 0, o.lng("taxKobo") ?: 0, o.lng("vehicleDeductionKobo") ?: 0, o.str("paymentMethod") ?: "cash", o.str("paymentStatus") ?: "", o.obj("vehicle").toVehicleLine(), o["serviceRatePercent"]?.jsonPrimitive?.doubleOrNull?.let { Math.round(it).toInt() }, o.lng("walletKobo"), o.lng("minimumWalletKobo"))
    }

    suspend fun sos(key: String, at: com.ninejaride.core.data.MapPoint?) {
        client.call("POST", "/sos", buildJsonObject { at?.let { put("location", buildJsonObject { put("lat", it.lat); put("lng", it.lng) }) } }.toString(), auth = true, headers = mapOf("Idempotency-Key" to key))
    }

    /** This phone is now the one the driver is online on. Any other phone with the account is told to go offline. */
    suspend fun claimOnline() { client.call("POST", "/driver/online", "{}", auth = true) }
    suspend fun releaseOnline() { client.call("POST", "/driver/offline", "{}", auth = true) }

    suspend fun logout() = client.logout()
}

internal fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
internal fun JsonObject.lng(k: String) = (this[k] as? JsonPrimitive)?.longOrNull
internal fun JsonObject.dbl(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull
internal fun JsonObject.obj(k: String) = this[k] as? JsonObject
internal fun pt(o: JsonObject?) = com.ninejaride.core.data.MapPoint(o?.dbl("lat") ?: 0.0, o?.dbl("lng") ?: 0.0)

/** Reads the answer of GET /driver/offer; null when there is no offer. */
fun parseOffer(json: JsonObject): ServerOffer? {
    val o = json.obj("offer") ?: return null
    return ServerOffer(
        o.str("rideId")!!, o.str("code") ?: "", (o.lng("secondsLeft") ?: 0).toInt(), o.str("category") ?: "Ride", o.str("paymentMethod") ?: "cash",
        pt(o.obj("pickup")), o.obj("pickup")?.str("address"), pt(o.obj("dropoff")), o.obj("dropoff")?.str("address"),
        o.dbl("pickupKm"), o.obj("estimate")?.lng("expectedKobo"), o.obj("rider")?.str("name") ?: "Rider",
    )
}


/** What a driver can be paid out: wallet-trip earnings less the fees of cash trips. Top-ups are kept for those fees and never paid out. */
data class PayoutAvailable(val payable: Long = 0, val keptForFees: Long = 0, val owed: Long = 0)
