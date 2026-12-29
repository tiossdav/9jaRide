package com.ninejaride.driver.state

import com.ninejaride.core.data.chatPage
import com.ninejaride.core.data.chatRead
import com.ninejaride.core.data.chatSend
import androidx.compose.ui.graphics.asImageBitmap
import com.ninejaride.core.format.Kobo
import com.ninejaride.core.format.naira
import android.Manifest
import android.app.Application
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Looper
import androidx.core.content.ContextCompat
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.ninejaride.driver.BuildConfig
import com.ninejaride.driver.data.Api
import com.ninejaride.core.data.ApiException
import androidx.compose.ui.graphics.asImageBitmap
import com.ninejaride.core.format.plateProblem
import com.ninejaride.core.format.properName
import com.ninejaride.driver.data.ApplicationForm
import com.ninejaride.driver.data.Arrangement
import com.ninejaride.driver.data.ServerDoc
import com.ninejaride.driver.data.ServerSettlement
import com.ninejaride.driver.data.BatteryGuidance
import com.ninejaride.driver.data.ServerApplication
import com.ninejaride.driver.data.BatteryTip
import com.ninejaride.driver.location.LocationService
import com.ninejaride.driver.location.LocationStatus
import android.os.PowerManager
import com.ninejaride.core.data.MapPoint
import com.ninejaride.core.data.Routing
import com.ninejaride.core.ui.components.Tab
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

sealed interface Dest {
    data object Splash : Dest
    data object SignIn : Dest
    data object SignUp : Dest
    data object Apply : Dest
    data object ApplicationStatus : Dest
    data object Settlement : Dest
    data object Otp : Dest
    data object LocationPermission : Dest
    data object Main : Dest
    data object Inbox : Dest
    data object GoOnlineChecks : Dest
    data object DailyEarnings : Dest
    data object Payout : Dest
    data object BankAccountForm : Dest
    data object Transactions : Dest
    data object FundWallet : Dest
    /** Paystack's payment page, shown inside the app. */
    data object Checkout : Dest
    data object PersonalDetails : Dest
    data object VehicleDetails : Dest
    data object Bonus : Dest
    data object Help : Dest
    data object DeleteAccount : Dest
    data object UpdateRequired : Dest
    data class TripDetails(val code: String) : Dest
}

enum class Dialog { Appearance, RecordingPolicy, Verifying, Approved, OtpMethod, SignedIn, GoOnline, GoOffline, Sos, Logout, DateFilter, NotRegistered, LocationDenied, Battery }

/** The sheet that asks "are you sure?" before an action runs. */
enum class Phase { None, Offer, ToPickup, Waiting, InTrip, Collect, Complete, SosSent }

val STOP_REASONS = listOf("Traffic", "Vehicle issue", "Rider request", "Security concern")

/**
 * Everything the screens show, and everything they can do.
 *
 * With DEMO_MODE the whole app runs on the design's sample data and a scripted ride, so every screen can be seen and
 * clicked through with no server. With DEMO_MODE off, sign-in and the app-config check go to the real backend; the
 * rest is still sample data until the matching server endpoints exist (see the README).
 */
class DriverViewModel(app: Application) : AndroidViewModel(app) {
    private val api = Api(app)
    /** The shared client, for screens that call the server themselves (the referral panel). */
    val apiClient get() = api.client
    val demo = BuildConfig.DEMO_MODE

    // ------------------------------------------------------------------ navigation
    val stack = mutableStateListOf<Dest>(Dest.Splash)
    var tab by mutableStateOf(Tab.Home)
    var dialog by mutableStateOf<Dialog?>(null)
    val current: Dest get() = stack.last()

    fun push(d: Dest) { stack.add(d) }
    fun pop() { if (stack.size > 1) stack.removeAt(stack.lastIndex) }
    fun reset(d: Dest) { stack.clear(); stack.add(d) }

    // ------------------------------------------------------------------ sign-in
    var phoneDigits by mutableStateOf("")
    /** True when the code is to go by email (sign-in only): the server sends it to the address saved on the account. */
    var emailCode by mutableStateOf(false)
    /** Where the last code went, for the words on the code screen: a masked email address, or null for a text. */
    var codeSentToEmail by mutableStateOf<String?>(null)
    private var signingUp = false
    var otp by mutableStateOf("")
    /** How many digits the code has, and whether the server is using its fixed test code. Both come from the server with each request. */
    var otpLength by mutableIntStateOf(6)
    var otpTestMode by mutableStateOf(false)
    var fullName by mutableStateOf("")
    private var ticket: String? = null
    var resendSeconds by mutableIntStateOf(170)
    var busy by mutableStateOf(false)
    var message by mutableStateOf<String?>(null)
    var updateUrl by mutableStateOf<String?>(null)
    /** Battery-saver steps shown the first time the driver goes online. From the server when reachable, else built in. */
    var batteryTips by mutableStateOf<List<BatteryTip>>(BatteryGuidance.DEFAULTS)

    val phoneValid get() = phoneDigits.length == 11 && phoneDigits.startsWith("0")
    val maskedPhone get() = if (phoneDigits.length == 11) phoneDigits.take(3) + " *** " + phoneDigits.takeLast(4) else phoneDigits

    fun onPhoneChange(v: String) { phoneDigits = v.filter { it.isDigit() }.take(11); message = null }

    fun startSignIn() {
        if (!phoneValid) { message = "Enter your 11-digit mobile number."; return }
        signingUp = false
        dialog = Dialog.OtpMethod // text or email
    }

    /** Sign-up asks for a name first; the code and the rest follow the same path as signing in. */
    fun startSignUp() {
        if (fullName.trim().length < 2) { message = "Enter your full name."; return }
        if (!phoneValid) { message = "Enter your 11-digit mobile number."; return }
        signingUp = true // a new number is confirmed by text only, so there is nothing to choose
        emailCode = false
        sendCode()
    }

    private var resendJob: Job? = null

    fun sendCode() {
        if (busy) return // a second tap while one request is in flight must not send a second code
        dialog = null
        message = null
        viewModelScope.launch {
            busy = true
            try {
                var wait = 60
                if (!demo) api.requestOtp(intlPhone(), emailCode && !signingUp, signUp = signingUp).let { otpLength = it.codeLength; otpTestMode = it.testMode; codeSentToEmail = if (it.sentTo == "email") it.maskedEmail else null; wait = it.resendAfterSeconds }
                otp = ""
                resendSeconds = wait
                push(Dest.Otp)
                resendJob?.cancel()
                resendJob = launch { while (resendSeconds > 0) { delay(1000); resendSeconds-- } }
            } catch (e: ApiException) {
                message = e.message
            } finally { busy = false }
        }
    }

    fun resend() { if (resendSeconds == 0) sendCode() }

    fun onOtpChange(v: String) {
        val code = v.filter { it.isDigit() }.take(otpLength)
        if (code == otp) return // the box can hand back the same code when it redraws: that must not send it a second time
        otp = code; message = null
        if (otp.length == otpLength && !busy) verify() // no button to press once the code is complete
    }

    fun verify() {
        if (otp.length != otpLength) return
        viewModelScope.launch {
            busy = true
            message = null
            try {
                if (!demo) api.verifyOtp(intlPhone(), otp)
                signedIn()
            } catch (e: ApiException) {
                val t = e.ticket
                if (e.code == "registration_required" && t != null) {
                    // right code, new number: make the account, using the name given at sign-up
                    ticket = t
                    if (fullName.trim().length >= 2) completeRegistration() else { message = "Welcome! Tell us your name to finish."; reset(Dest.SignUp) }
                } else if (e.code == "not_a_driver") dialog = Dialog.NotRegistered
                else message = e.message
            } finally { busy = false }
        }
    }

    fun completeRegistration() {
        val t = ticket ?: return
        if (fullName.trim().length < 2) { message = "Enter your full name."; return }
        viewModelScope.launch {
            busy = true
            try {
                api.register(t, fullName.trim())
                ticket = null
                signedIn()
            } catch (e: ApiException) { message = e.message } finally { busy = false }
        }
    }

    /** Shown at the top of whatever comes next, with no button to press. */
    var toast by mutableStateOf<Pair<String, String>?>(null)
    /** True for a notice about something that went wrong: it gets a warning icon, not a tick. */
    var toastWarn by mutableStateOf(false)

    private fun signedIn() {
        toastWarn = false; toast = "Sign in successful" to "You have signed in to your account."
        finishSignIn()
    }

    /** A driver goes on to the app once approved; a new or unfinished one goes to onboarding first. */
    fun finishSignIn() {
        dialog = null
        if (demo) { reset(Dest.LocationPermission); return }
        viewModelScope.launch { routeByApplication(reset = Dest.LocationPermission) }
    }

    fun locationDone() {
        reset(Dest.Main)
        tab = Tab.Home
    }

    private fun intlPhone() = "+234" + phoneDigits.drop(1)

    // ------------------------------------------------------------------ onboarding
    var application by mutableStateOf<ServerApplication?>(null)
    val arrangements = mutableStateListOf<Arrangement>()
    var applyStep by mutableIntStateOf(0)
    var applying by mutableStateOf(false)
    var applyError by mutableStateOf<String?>(null)
    var arrangementCode by mutableStateOf("")

    // personal information
    var email by mutableStateOf("")
    var contactPreference by mutableStateOf("email") // the application is answered by email; the choice was removed
    var dateOfBirth by mutableStateOf("")
    var nin by mutableStateOf("")
    /** What is wrong with a single field ("nin", "lassdri", "plate", "licenceNumber"), shown right under it. Cleared when the person edits that field. */
    val fieldErrors = androidx.compose.runtime.mutableStateMapOf<String, String>()
    /** The live check of the NIN, LASDRI and licence numbers, for the little icon at the end of each box: checking, free, or taken. Nothing when it was not checked or could not be. */
    val identifierState = androidx.compose.runtime.mutableStateMapOf<String, com.ninejaride.core.ui.components.FieldCheck>()
    private val identifierChecks = mutableMapOf<String, kotlinx.coroutines.Job>()

    /** Asks the server, a moment after the person stops typing, whether this number is already registered, so they hear about it before sending the form. */
    fun checkIdentifier(field: String, kind: String, value: String, ready: Boolean) {
        identifierChecks.remove(field)?.cancel()
        fieldErrors.remove(field)
        identifierState.remove(field)
        if (demo || !ready) return
        identifierChecks[field] = viewModelScope.launch {
            delay(600)
            identifierState[field] = com.ninejaride.core.ui.components.FieldCheck.Checking
            // a check that could not be made lets the person carry on (the server checks again), and shows no tick: nothing was confirmed
            val free: Boolean? = try { api.identifierAvailable(kind, value) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { null }
            when (free) {
                true -> identifierState[field] = com.ninejaride.core.ui.components.FieldCheck.Ok
                false -> {
                    identifierState[field] = com.ninejaride.core.ui.components.FieldCheck.Taken
                    fieldErrors[field] = when (kind) { "nin" -> "This NIN is already registered."; "lassdri" -> "This LASDRI number is already registered."; else -> "This driver's licence number is already registered." }
                }
                null -> identifierState.remove(field)
            }
        }
    }
    var lassdri by mutableStateOf("")
    var address by mutableStateOf("")
    var kinName by mutableStateOf("")
    var kinPhone by mutableStateOf("")
    var kinRelationship by mutableStateOf("")
    var kinAddress by mutableStateOf("")

    // vehicle
    var vehicleCategory by mutableStateOf("regular")
    /** The ride types sign-up offers, from the server; this one only until it has answered. */
    val rideTypes = mutableStateListOf("regular" to "9jaRide")
    var plate by mutableStateOf("")
    var make by mutableStateOf("")
    var colour by mutableStateOf("")
    var ownerName by mutableStateOf("")
    var ownerPhone by mutableStateOf("")
    /** For someone else's car: the share of earnings (in percent) that goes toward it. */
    var sharePercent by mutableStateOf("20")
    /** "Payment in progress": what the driver still owes on the car, in naira as typed. */
    var owedText by mutableStateOf("")

    // the vehicle agreement the driver accepts while applying (see AgreementRules)
    var agreedSig by mutableStateOf("")
    fun agreementFields() = AgreementFields(arrangementCode, owedText, sharePercent)

    // the email address is proved with a code sent to it, on the personal details step
    /** The address the server confirmed. The email counts as verified only while it is exactly this. */
    var emailVerified by mutableStateOf("")
    var emailProofCode by mutableStateOf(""); var emailProofSentTo by mutableStateOf(""); var emailProofLength by mutableStateOf(6)
    var emailProofSending by mutableStateOf(false); var emailProofBusy by mutableStateOf(false); var emailProofWait by mutableStateOf(0)
    var emailProofMessage by mutableStateOf<String?>(null); var emailProofIsError by mutableStateOf(false)
    val emailLooksValid get() = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$").matches(email.trim())
    val emailIsVerified get() = emailVerified.isNotEmpty() && emailVerified.equals(email.trim(), ignoreCase = true)
    private var emailWaitJob: Job? = null

    /** Asks the server whether this driver has already proved an address (a driver who comes back to the form). */
    fun loadEmailStatus() { viewModelScope.launch { runCatching { api.emailStatus() }.getOrNull()?.let { emailVerified = it } } }

    private fun startEmailWait(seconds: Int) {
        emailWaitJob?.cancel(); emailProofWait = seconds
        if (seconds <= 0) return
        emailWaitJob = viewModelScope.launch { while (emailProofWait > 0) { delay(1000); emailProofWait-- } }
    }

    fun sendEmailProof() {
        val address = email.trim().lowercase()
        viewModelScope.launch {
            emailProofSending = true; emailProofMessage = null
            try {
                val r = api.sendEmailCode(address)
                if (r.alreadyVerified) { emailVerified = address; return@launch }
                emailProofSentTo = address; emailProofCode = ""; emailProofLength = r.codeLength
                emailProofIsError = false; emailProofMessage = "We sent a code to $address. It works for ${maxOf(1, r.expiresInSeconds / 60)} minutes."
                startEmailWait(r.resendAfterSeconds)
            } catch (e: ApiException) {
                emailProofIsError = true; emailProofMessage = if (e.status == 0) "No connection. Check your network and try again." else e.message
            } finally { emailProofSending = false }
        }
    }

    fun verifyEmailProof() {
        val address = email.trim().lowercase()
        viewModelScope.launch {
            emailProofBusy = true; emailProofMessage = null
            try {
                emailVerified = api.verifyEmailCode(address, emailProofCode.trim())
                emailProofSentTo = ""; emailProofCode = ""
            } catch (e: ApiException) {
                emailProofIsError = true; emailProofMessage = if (e.status == 0) "No connection. Check your network and try again." else e.message
            } finally { emailProofBusy = false }
        }
    }
    private fun owedKobo(): Long = Math.round((owedText.toDoubleOrNull() ?: 0.0) * 100)

    // documents: the numbers and dates typed in, and the id of the photo uploaded for each
    var licenceNumber by mutableStateOf("")
    var licenceExpiry by mutableStateOf("")
    var insuranceNumber by mutableStateOf("")
    var insuranceExpiry by mutableStateOf("")
    val uploads = androidx.compose.runtime.mutableStateMapOf<String, String>() // document kind -> uploaded file id
    var uploading by mutableStateOf<String?>(null)
    /** The driver's photo as picked, shown on the "About you" step. */
    var photoPreview by mutableStateOf<androidx.compose.ui.graphics.ImageBitmap?>(null)

    val chosen: Arrangement? get() = arrangements.firstOrNull { it.code == arrangementCode }

    /** The documents asked for on the last step, in order. The driver's own photo is asked for on the "About you" step. */
    fun neededDocuments(): List<String> {
        val a = chosen ?: return emptyList()
        return buildList {
            add("drivers_licence"); add("lassdri") // the NIN is checked by a service, so no photo of it is asked for
            if (a.asksForVehicle) { add("vehicle_photo"); add("insurance") } // a car the driver brings needs a current insurance policy
        }
    }

    /** Decides where a signed-in driver goes: straight in once approved, otherwise to the application. Returns false if the server could not be asked. */
    private suspend fun routeByApplication(reset: Dest): Boolean {
        val app = try { api.application() } catch (e: ApiException) { if (e.isNetwork) return false else null }
        application = app
        when {
            app == null -> openApplication()
            // approved: the settlement step comes first (once); a driver who finished it goes straight in
            app.status == "APPROVED" -> if (settlementDone()) { loadAccount(); reset(reset) } else { reset(Dest.ApplicationStatus); dialog = Dialog.Approved }
            else -> reset(Dest.ApplicationStatus)
        }
        return true
    }

    /** Opens the form from the first step, filled in with what was sent before when staff asked for changes. */
    /** When staff named what to fix, the driver sees only those steps; everything else stays as entered. */
    val updateItems: List<String> get() = application?.takeIf { it.status == "CHANGES_REQUESTED" }?.changeItems.orEmpty()
    val updateMode: Boolean get() = updateItems.isNotEmpty()
    /** Documents (and the photo) replaced during this update. A flagged one must be replaced, not sent again. */
    val replaced = mutableStateListOf<String>()

    private fun stepOf(item: String) = when (item) { "about_you", "selfie" -> 1; "next_of_kin" -> 2; "vehicle" -> 3; else -> 4 }
    /** The steps to go through: all five, or only the ones staff flagged. */
    /**
     * The steps to go through: all five, or only the ones staff flagged. A business vehicle has no vehicle step (3): the driver enters nothing about it,
     * an administrator assigns the vehicle and the business's default plan applies.
     */
    val applySteps: List<Int> get() = if (updateMode) updateItems.map(::stepOf).distinct().sorted() else if (arrangementCode == "business_vehicle") listOf(0, 1, 2, 4) else listOf(0, 1, 2, 3, 4)
    val isLastApplyStep: Boolean get() = applyStep == applySteps.last()

    // ---- the application in progress is kept on the phone, so closing the app (or the camera app taking over) loses nothing
    private val draftPrefs get() = getApplication<Application>().getSharedPreferences("application_draft", android.content.Context.MODE_PRIVATE)
    private var draftWatch: Job? = null

    /** The fields of the form, in one place, as the draft stores them. */
    private fun draftFields() = mapOf(
        "arrangement" to arrangementCode, "category" to vehicleCategory, "email" to email, "contact" to contactPreference, "dob" to dateOfBirth,
        "nin" to nin, "lassdri" to lassdri, "address" to address, "kinName" to kinName, "kinPhone" to kinPhone, "kinRel" to kinRelationship,
        "kinAddress" to kinAddress, "plate" to plate, "make" to make, "colour" to colour, "ownerName" to ownerName, "ownerPhone" to ownerPhone,
        "agreed" to agreedSig,
        "share" to sharePercent, "owed" to owedText, "licence" to licenceNumber, "licenceExp" to licenceExpiry, "insurance" to insuranceNumber, "insuranceExp" to insuranceExpiry,
        "step" to applyStep.toString(), "uploads" to uploads.entries.joinToString(",") { it.key + "=" + it.value },
    )

    private fun saveDraft() {
        if (application != null && application?.status != "REJECTED") return // a sent application is on the server
        draftPrefs.edit().apply { draftFields().forEach { (k, v) -> putString(k, v) }; putString("phone", phoneDigits) }.apply()
    }

    private fun loadDraft(): Boolean {
        val p = draftPrefs
        if (p.getString("phone", null) != phoneDigits.ifEmpty { p.getString("phone", "") }) return false // another person's draft
        if (!p.contains("arrangement")) return false
        fun g(k: String) = p.getString(k, "") ?: ""
        arrangementCode = g("arrangement"); vehicleCategory = g("category").ifEmpty { "regular" }; email = g("email"); contactPreference = "email"
        dateOfBirth = g("dob"); nin = g("nin"); lassdri = g("lassdri"); address = g("address"); kinName = g("kinName"); kinPhone = g("kinPhone")
        kinRelationship = g("kinRel"); kinAddress = g("kinAddress"); plate = g("plate"); make = g("make"); colour = g("colour"); ownerName = g("ownerName")
        ownerPhone = g("ownerPhone"); sharePercent = g("share").ifEmpty { "20" }; owedText = g("owed"); licenceNumber = g("licence"); licenceExpiry = g("licenceExp"); insuranceNumber = g("insurance"); insuranceExpiry = g("insuranceExp")
        agreedSig = g("agreed")
        uploads.clear(); g("uploads").split(",").filter { it.contains("=") }.forEach { uploads[it.substringBefore("=")] = it.substringAfter("=") }
        applyStep = g("step").toIntOrNull() ?: 0
        return true
    }

    fun clearDraft() { draftPrefs.edit().clear().apply() }

    /** Saves the form half a second after anything in it changes. */
    private fun watchDraft() {
        if (draftWatch?.isActive == true) return
        draftWatch = viewModelScope.launch {
            androidx.compose.runtime.snapshotFlow { draftFields() }.collect { delay(500); saveDraft() }
        }
    }

    fun openApplication() {
        applyError = null; replaced.clear()
        val restored = application == null && loadDraft()
        application?.let { prefill(it) }
        if (!restored) applyStep = if (updateMode) applySteps.first() else 0
        watchDraft()
        viewModelScope.launch {
            fun useOptions(o: Pair<List<Arrangement>, List<Pair<String, String>>>) {
                val (ways, types) = o
                arrangements.clear(); arrangements.addAll(ways)
                if (types.isNotEmpty()) { rideTypes.clear(); rideTypes.addAll(types) }
                // a saved or earlier form may hold a type or a way of driving that is no longer offered
                if (rideTypes.none { it.first == vehicleCategory }) vehicleCategory = rideTypes.first().first
                if (arrangementCode !in arrangements.map { it.code } && arrangements.isNotEmpty()) arrangementCode = arrangements.first().code
            }
            if (arrangements.isEmpty()) runCatching { api.signupOptions() }.getOrNull()?.let(::useOptions)
            if (rideTypes.none { it.first == vehicleCategory }) vehicleCategory = rideTypes.first().first
            if (arrangementCode.isEmpty()) arrangementCode = arrangements.firstOrNull()?.code ?: "own"
            reset(Dest.Apply)
            // no connection: the first step shows skeleton options and they are asked for again by itself until they arrive
            if (arrangements.isEmpty()) com.ninejaride.core.data.loadUntilDone({ shown && current == Dest.Apply && arrangements.isEmpty() }) { api.signupOptions() }?.let(::useOptions)
        }
    }

    private fun prefill(a: ServerApplication) {
        arrangementCode = a.arrangement; vehicleCategory = a.category
        email = a.email; contactPreference = "email"; nin = a.nin; lassdri = a.lassdri; address = a.address
        dateOfBirth = a.dateOfBirth.takeIf { it.length == 10 }?.let { "${it.substring(8, 10)}/${it.substring(5, 7)}/${it.substring(0, 4)}" } ?: ""
        kinName = a.kinName; kinPhone = a.kinPhone.replace("+234", "0"); kinRelationship = a.kinRelationship; kinAddress = a.kinAddress
        plate = a.plate; make = a.make; colour = a.colour; ownerName = a.ownerName; ownerPhone = a.ownerPhone.replace("+234", "0")
        if (a.deductionBps > 0) sharePercent = (a.deductionBps / 100.0).let { if (it % 1.0 == 0.0) it.toInt().toString() else it.toString() }
        if (a.owedKobo > 0) owedText = (a.owedKobo / 100.0).let { if (it % 1.0 == 0.0) it.toLong().toString() else it.toString() }
        uploads.clear()
        a.documents.forEach { d ->
            d.fileId?.let { uploads[d.kind] = it }
            fun show(iso: String?) = iso?.takeIf { it.length == 10 }?.let { "${it.substring(8, 10)}/${it.substring(5, 7)}/${it.substring(0, 4)}" } ?: ""
            when (d.kind) {
                "drivers_licence" -> { licenceNumber = d.number ?: ""; licenceExpiry = show(d.expiresOn) }
                "insurance" -> { insuranceNumber = d.number ?: ""; insuranceExpiry = show(d.expiresOn) }
            }
        }
    }

    /** Asks the server where the application stands. Approval shows the congratulations box; it never moves on by itself. */
    fun refreshApplication() {
        viewModelScope.launch {
            val app = runCatching { api.application() }.getOrNull() ?: return@launch
            application = app
            if (app.status == "APPROVED" && dialog != Dialog.Approved) dialog = Dialog.Approved
        }
    }

    /** The "Check status" button: asks the server and says where the application stands. */
    fun checkStatus() {
        viewModelScope.launch {
            val app = loading.run("Please wait while we check your application...") { runCatching { api.application() }.getOrNull() }
            if (app == null) { if (!loading.isBusy) say("No connection", "We could not check your status. Please try again."); return@launch }
            application = app
            when (app.status) {
                "SUBMITTED" -> dialog = Dialog.Verifying
                "APPROVED" -> dialog = Dialog.Approved
            }
        }
    }

    private suspend fun settlementDone(): Boolean = runCatching { api.settlement().done }.getOrDefault(false)

    /**
     * "Continue" in the congratulations box. A driver with their own vehicle goes straight on; one with someone else's car, or
     * a business's vehicle that has been assigned, first sees the vehicle payment and earnings agreement.
     */
    fun continueAfterApproval() {
        dialog = null
        viewModelScope.launch {
            val s = runCatching { api.settlement() }.getOrNull()
            when {
                s == null -> openSettlement()
                s.done && !s.needsAgreement -> { loadAccount(); reset(Dest.LocationPermission) }
                s.needsAgreement -> openSettlement()
                else -> { // nothing to agree to (own vehicle, or a business has not given a vehicle yet): finish the step and go on
                    runCatching { api.completeSettlement() }
                    loadAccount(); reset(Dest.LocationPermission)
                }
            }
        }
    }

    // ---- the vehicle payment and earnings agreement
    var agreement by mutableStateOf<ServerSettlement?>(null)
    var agreementShare by mutableStateOf("")
    var agreementTicked by mutableStateOf(false)
    var settling by mutableStateOf(false)
    var settleError by mutableStateOf<String?>(null)

    /** Opens the agreement for the vehicle the driver has. Used after approval, and later when a business gives them a vehicle. */
    fun openAgreement() { viewModelScope.launch { openSettlement() } }

    private suspend fun openSettlement() {
        val s = runCatching { api.settlement() }.getOrNull()
        agreement = s
        agreementShare = s?.percent?.let { if (it % 1.0 == 0.0) it.toInt().toString() else it.toString() } ?: ""
        agreementTicked = false
        settleError = null
        reset(Dest.Settlement)
    }

    /** What the share comes to on a round sum, so the driver can see it in naira before agreeing. */
    fun agreementExample(forEarned: Long = 1_000_000): Pair<Long, Long> {
        val pct = agreementShare.toDoubleOrNull() ?: agreement?.percent ?: 0.0
        val cut = Math.floor(forEarned * pct / 100.0).toLong()
        return cut to (forEarned - cut)
    }

    fun finishSettlement() {
        val a = agreement
        val pct = agreementShare.toDoubleOrNull()
        if (a != null && a.canChange && (pct == null || pct < 0.0 || pct > 90.0)) { settleError = "Choose a share between 0% and 50% for a car you are paying for, or 1% and 90% otherwise."; return }
        if (!agreementTicked) { settleError = "Tick the box to say you agree."; return }
        viewModelScope.launch {
            settling = true; settleError = null
            try {
                api.acceptAgreement(if (a?.canChange == true && pct != null) Math.round(pct * 100).toInt() else null)
                api.completeSettlement()
                toastWarn = false; toast = "Agreement accepted" to "You are ready to go online."
                loadAccount()
                reset(Dest.LocationPermission)
            } catch (e: ApiException) { settleError = if (e.status >= 500) "We could not save that. Please try again." else e.message } finally { settling = false }
        }
    }


    private fun dateOrNull(text: String, future: Boolean = true): String? {
        val m = Regex("^([0-9]{1,2})[/.-]([0-9]{1,2})[/.-]([0-9]{4})$").matchEntire(text.trim()) ?: return null
        val d = runCatching { java.time.LocalDate.of(m.groupValues[3].toInt(), m.groupValues[2].toInt(), m.groupValues[1].toInt()) }.getOrNull() ?: return null
        return d.takeIf { if (future) it.isAfter(java.time.LocalDate.now()) else it.isBefore(java.time.LocalDate.now().minusYears(18).plusDays(1)) }?.toString()
    }

    private val emailOk get() = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$").matches(email.trim())
    private fun phoneOk(v: String) = v.filter { it.isDigit() }.length == 11

    /** What is wrong with the current step, in words, or null when it can go on. Steps: 0 how, 1 you, 2 next of kin, 3 vehicle, 4 documents. */
    fun applyProblem(): String? {
        val a = chosen ?: return "Choose how you will drive with us."
        return when (applyStep) {
            0 -> null
            1 -> when {
                updateMode && "selfie" in updateItems && "selfie" !in replaced -> "Take a new photo of yourself. Our team asked for it to be replaced."
                dateOrNull(dateOfBirth, future = false) == null -> "Choose your date of birth. You must be at least 18."
                address.trim().length < 5 -> "Enter your home address."
                nin.filter { it.isDigit() }.length != 11 -> "Your NIN is 11 digits."
                lassdri.trim().length < 4 -> "Enter your LASDRI number."
                !emailOk -> "Enter a valid email address."
                !emailIsVerified -> "Verify your email address with the code we send to it."
                uploads["selfie"] == null -> "Add your photo. Riders and our team need to recognise you."
                else -> null
            }
            2 -> when {
                kinName.trim().length < 2 -> "Enter your next of kin's full name."
                !phoneOk(kinPhone) -> "Enter your next of kin's 11-digit phone number."
                kinAddress.trim().length < 5 -> "Enter your next of kin's address."
                else -> null
            }
            3 -> when {
                a.asksForVehicle && plateProblem(plate) != null -> "Check the plate number."
                a.asksForVehicle && (make.trim().length < 2 || colour.trim().length < 2) -> "Enter the model and colour of the vehicle."
                a.asksForOwner && ownerName.trim().length < 2 -> "Enter the name of the person who owns the car."
                a.asksForOwner && !phoneOk(ownerPhone) -> "Enter the owner's 11-digit phone number."
                a.asksForOwner && (sharePercent.toDoubleOrNull() ?: 0.0) !in 1.0..90.0 -> "Choose what share of your earnings goes toward the car, between 1% and 90%."
                a.asksForPaymentDetails && owedKobo() < 100 -> "Enter how much you still owe on the vehicle."
                a.asksForPaymentDetails && !AgreementRules.shareOk(sharePercent) -> "Choose what share of your net earnings to set aside, from 0% to 50%."
                else -> AgreementRules.problem(agreementFields(), agreedSig)
            }
            else -> when {
                licenceNumber.trim().length < 4 -> "Enter your driver's licence number."
                dateOrNull(licenceExpiry) == null -> "Choose when your licence expires. It must be in the future."
                a.asksForVehicle && insuranceNumber.trim().length < 3 -> "Enter the insurance policy number."
                a.asksForVehicle && dateOrNull(insuranceExpiry) == null -> "Choose when the insurance expires. It must be in the future."
                updateMode && updateItems.any { it !in setOf("about_you", "next_of_kin", "vehicle", "selfie") && it !in replaced } -> "Take a new photo of: " + updateItems.filter { it !in setOf("about_you", "next_of_kin", "vehicle", "selfie") && it !in replaced }.joinToString(", ") { documentLabel(it) } + "."
                neededDocuments().any { uploads[it] == null } -> "Upload a photo for: " + neededDocuments().filter { uploads[it] == null }.joinToString(", ") { documentLabel(it) } + "."
                else -> null
            }
        }
    }

    fun applyNext() {
        applyProblem()?.let {
            applyError = it
            if (applyStep == 3 && chosen?.asksForVehicle == true) plateProblem(plate)?.let { p -> fieldErrors["plate"] = p }
            return
        }
        // a number already shown as taken is not sent again until it is changed
        val blocked = listOf("nin" to 1, "lassdri" to 1, "plate" to 3, "licenceNumber" to 4).firstOrNull { (f, step) -> fieldErrors.containsKey(f) && applyStep == step }
        if (blocked != null) { applyError = "Please correct the number marked in red."; return }
        applyError = null
        if (isLastApplyStep) submitApplication() else applyStep = applySteps.first { it > applyStep }
    }

    fun applyBack() {
        applyError = null
        val before = applySteps.lastOrNull { it < applyStep }
        if (before != null) applyStep = before else if (application != null) reset(Dest.ApplicationStatus) else pop()
    }

    // ---- a picture on its way back from the camera or the gallery
    /**
     * Writes down, on the phone itself, which document the next picture is for (and where the camera saves it). The camera app can
     * need so much memory that Android closes or recreates this app while it is open; the picture then comes back to a fresh copy
     * that would otherwise not know what it was for, and the driver would be left at the start with nothing uploaded.
     */
    fun expectPicture(kind: String, cameraFile: String? = null) {
        draftPrefs.edit().putString("shot_kind", kind).putString("shot_uri", cameraFile).apply()
    }

    /** The camera or the gallery has answered. [galleryUri] is set when it was the gallery. */
    fun pictureArrived(galleryUri: android.net.Uri? = null) {
        val kind = draftPrefs.getString("shot_kind", null) ?: return
        val uri = galleryUri ?: draftPrefs.getString("shot_uri", null)?.let { android.net.Uri.parse(it) } ?: return
        draftPrefs.edit().remove("shot_kind").remove("shot_uri").apply()
        uploadDocument(kind, uri)
    }

    /** The driver backed out of the camera or gallery without a picture. */
    fun pictureCancelled() { draftPrefs.edit().remove("shot_kind").remove("shot_uri").apply() }

    /** Reads the picked photo, shrinks it so it uploads quickly on mobile data, and sends it. */
    fun uploadDocument(kind: String, uri: android.net.Uri) {
        viewModelScope.launch {
            if (loading.isBusy) return@launch // one thing at a time: a second upload waits for the first
            uploading = kind; applyError = null
            try {
                loading.run("Please wait while your document is being uploaded...") {
                    val bytes = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { shrinkedJpeg(uri) } ?: throw ApiException(0, null, "That photo could not be read. Try another.")
                    uploads[kind] = api.uploadFile(bytes, "$kind.jpg", "image/jpeg")
                    if (kind !in replaced) replaced.add(kind)
                    if (kind == "selfie") photoPreview = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, android.graphics.BitmapFactory.Options().apply { inSampleSize = 4 })?.asImageBitmap()
                }
            } catch (e: kotlinx.coroutines.CancellationException) { throw e
            } catch (e: ApiException) { applyError = if (e.status >= 500) "The upload did not work. Please try again." else e.message
            } catch (e: Throwable) { applyError = "That photo could not be used. Please take or choose it again." // a huge picture or a file that cannot be read must never close the app
            } finally { uploading = null }
        }
    }

    /** The picture as a JPEG small enough to send on mobile data, turned the right way up. Tries a smaller size if memory runs short. */
    private fun shrinkedJpeg(uri: android.net.Uri): ByteArray? {
        val cr = getApplication<Application>().contentResolver
        val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        cr.openInputStream(uri)?.use { android.graphics.BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0) return null
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 2000) sample *= 2
        var bmp: android.graphics.Bitmap? = null
        for (attempt in 0..2) {
            try {
                bmp = cr.openInputStream(uri)?.use { android.graphics.BitmapFactory.decodeStream(it, null, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample }) }
                break
            } catch (e: OutOfMemoryError) { sample *= 2 }
        }
        var pic = bmp ?: return null
        val turn = cr.openInputStream(uri)?.use { s ->
            runCatching {
                when (android.media.ExifInterface(s).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL)) {
                    android.media.ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                    android.media.ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                    android.media.ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                    else -> 0f
                }
            }.getOrDefault(0f)
        } ?: 0f
        if (turn != 0f) pic = runCatching { android.graphics.Bitmap.createBitmap(pic, 0, 0, pic.width, pic.height, android.graphics.Matrix().apply { postRotate(turn) }, true) }.getOrDefault(pic)
        val out = java.io.ByteArrayOutputStream()
        pic.compress(android.graphics.Bitmap.CompressFormat.JPEG, 82, out)
        return out.toByteArray()
    }

    /** What the driver accepted, only if they ticked for the terms as they now stand. */
    private fun agreement(): com.ninejaride.driver.data.ServerAgreement? {
        val f = agreementFields()
        if (!AgreementRules.accepted(f, agreedSig)) return null
        return when (AgreementRules.kind(f.arrangement)) {
            AgreementKind.FullyPaid -> com.ninejaride.driver.data.ServerAgreement(fullyPaid = true)
            AgreementKind.PaymentPlan -> com.ninejaride.driver.data.ServerAgreement()
            AgreementKind.None -> null
        }
    }

    private fun submitApplication() {
        val a = chosen ?: return
        fun doc(kind: String, number: String? = null, expires: String? = null) = ServerDoc(kind, number?.trim()?.takeIf { it.isNotEmpty() }, uploads[kind], expires?.let { dateOrNull(it) })
        val docs = (listOf("selfie") + neededDocuments()).map {
            when (it) {
                "drivers_licence" -> doc(it, licenceNumber, licenceExpiry)
                "insurance" -> doc(it, insuranceNumber, insuranceExpiry)
                else -> doc(it)
            }
        }
        val form = ApplicationForm(
            a.code, vehicleCategory, if (a.asksForVehicle) plate.trim().uppercase() else "", make.trim(), colour.trim(),
            if (a.asksForOwner) ownerName.trim() else "", "+234" + ownerPhone.filter { it.isDigit() }.drop(1),
            email.trim(), "email", dateOrNull(dateOfBirth, future = false) ?: "", nin.filter { it.isDigit() }, lassdri.trim().uppercase(), address.trim(),
            kinName.trim(), "+234" + kinPhone.filter { it.isDigit() }.drop(1), kinRelationship.trim(), kinAddress.trim(), docs,
            if (a.asksForOwner || a.asksForPaymentDetails) Math.round((sharePercent.toDoubleOrNull() ?: 0.0) * 100).toInt() else 0,
            if (a.asksForPaymentDetails) owedKobo() else 0,
            agreement(),
        )
        viewModelScope.launch {
            if (loading.isBusy) return@launch
            applying = true; applyError = null
            try {
                loading.run("Please wait while we verify your details and documents...") {
                    api.submitApplication(form)
                    application = api.application()
                    clearDraft()
                    reset(Dest.ApplicationStatus)
                    dialog = Dialog.Verifying
                }
            } catch (e: ApiException) {
                // The first send got through but its answer was lost, and this was the second: the application is with us, so show where it stands, not an error.
                if (e.code == "application_pending") {
                    val existing = runCatching { api.application() }.getOrNull()
                    if (existing != null) { application = existing; clearDraft(); reset(Dest.ApplicationStatus); dialog = Dialog.Verifying; return@launch }
                }
                // a number the server refuses is marked on its own field, on the step that has it; everything else typed is kept
                val field = e.field
                val step = when (field) { "nin", "lassdri" -> 1; "plate" -> 3; "licenceNumber" -> 4; else -> null }
                if (field != null && step != null) {
                    fieldErrors[field] = e.message
                    if (step in applySteps) applyStep = step
                    applyError = "Please correct the number marked in red."
                } else applyError = if (e.status >= 500) "We could not send that. Please try again." else e.message
            } finally { applying = false }
        }
    }


    // ------------------------------------------------------------------ start-up
    fun boot() {
        watchAlerts()
        // a hosted server that went to sleep starts now, while the splash screen is showing
        viewModelScope.launch {
            delay(1200)
            if (!demo) {
                val cfg = runCatching { api.appConfig() }.getOrNull()
                if (cfg?.forceUpdate == true) { updateUrl = cfg.updateUrl; reset(Dest.UpdateRequired); return@launch }
                if (cfg != null && cfg.batteryTips.isNotEmpty()) batteryTips = cfg.batteryTips
                if (api.session != null) {
                    // A restarted app picks up where it was: the location service may still be running.
                    online = LocationService.isOnline(getApplication())
                    // If the app was closed or the phone restarted, sharing stopped with it: pick it up again, or show offline.
                    if (online && !LocationService.start(getApplication())) online = false
                    val app = runCatching { api.application() }
                    val approved = app.getOrNull()?.status == "APPROVED"
                    if (app.isSuccess && !approved) { routeByApplication(Dest.Main); return@launch }
                    loadAccount()
                    reset(Dest.Main)
                    startRealRideLoop() // pick up a ride that was already in progress, and watch for new offers
                    return@launch
                }
            }
            reset(Dest.SignIn)
        }
    }

    // ---- report a problem
    var reportSending by mutableStateOf(false)
    var reportNotice by mutableStateOf<String?>(null)
    val reports = androidx.compose.runtime.mutableStateListOf<com.ninejaride.core.ui.components.MyReport>()
    private var reportKey: String? = null

    fun loadReports() { if (!demo) viewModelScope.launch { runCatching { api.myReports() }.getOrNull()?.let { reports.clear(); reports.addAll(it) } } }

    /** Set while the report form is for a cash trip the rider did not pay for. */
    var reportCashRideId by mutableStateOf<String?>(null)

    fun reportCashNotPaid() {
        reportNotice = null; reportKey = null
        reportCashRideId = realRideId
        push(Dest.Help)
    }

    /** "Yes, payment received" on a trip that was reported as unpaid. */
    fun confirmCashReceived(trip: TripRecord) {
        confirm("Payment received?", "Tap Yes only when you have been paid ${naira(trip.receipt.total)} in cash for this trip. The trip counts in your earnings again.", "Yes, payment received") {
            if (trip.rideId.isEmpty()) return@confirm
            viewModelScope.launch {
                try { api.cashReceived(trip.rideId); toastWarn = false; toast = "Thank you" to "The trip now counts in your earnings."; loadAccount() }
                catch (e: ApiException) { say("Not changed", if (e.status >= 500) "We could not do that. Please try again." else (e.message ?: "We could not do that.")); loadAccount() }
                catch (e: Exception) { say("Not changed", "We could not do that. Please try again.") }
            }
        }
    }

    private fun sendCashReport(rideId: String, message: String) {
        val key = reportKey ?: java.util.UUID.randomUUID().toString().also { reportKey = it }
        viewModelScope.launch {
            reportSending = true; reportNotice = null
            try {
                api.reportCashNotReceived(rideId, key, message)
                reportKey = null; reportCashRideId = null
                if (stack.lastOrNull() == Dest.Help) pop()
                finishRide()
                toastWarn = false; toast = "Report sent" to "The trip is held until the cash is received. Support will look into it."
                loadAccount()
            }
            catch (e: ApiException) { reportNotice = if (e.status >= 500) "We could not send that. Please try again." else e.message }
            catch (e: Exception) { reportNotice = "We could not send that. Please try again." }
            finally { reportSending = false }
        }
    }

    fun sendReport(topic: String, message: String) {
        reportCashRideId?.let { sendCashReport(it, message); return }
        if (demo) { reportNotice = "Demo mode: reports are not sent anywhere."; return }
        val key = reportKey ?: java.util.UUID.randomUUID().toString().also { reportKey = it }
        viewModelScope.launch {
            reportSending = true; reportNotice = null
            try { api.reportProblem(key, topic, message); reportKey = null; reportNotice = "Thank you. We have your report and will look into it."; loadReports() }
            catch (e: ApiException) { reportNotice = if (e.status >= 500) "We could not send that. Please try again." else e.message }
            finally { reportSending = false }
        }
    }

    fun logout() {
        dialog = null
        viewModelScope.launch {
            if (!demo) LocationService.stop(getApplication())
            api.logout()
            wentOnline(false)
            clearDraft(); phoneDigits = ""; otp = ""; fullName = ""; application = null; arrangementCode = ""; uploads.clear(); photo = null; profile = if (demo) DEMO_PROFILE else EMPTY_PROFILE; trips.clear(); transactions.clear(); inbox.clear(); tripsLoad.reset(); moneyLoad.reset(); inboxLoad.reset(); walletKobo = 0; payoutAvailable = null; earningsKobo = 0; tripsToday = 0; kmToday = 0.0
            reset(Dest.SignIn)
        }
    }

    fun selectTab(t: Tab) { tab = t }

    // ------------------------------------------------------------------ profile and wallet
    var filterStart by mutableStateOf<java.time.LocalDate?>(null)
    var filterEnd by mutableStateOf<java.time.LocalDate?>(null)
    val filterLabel: String?
        get() {
            val s = filterStart ?: return null
            val e = filterEnd ?: return null
            val f = java.time.format.DateTimeFormatter.ofPattern("d MMM", java.util.Locale.ENGLISH)
            return s.format(f) + " – " + e.format(f)
        }

    fun setFilter(start: java.time.LocalDate?, end: java.time.LocalDate?) { filterStart = start; filterEnd = end }

    /** The profile photo, once loaded. */
    var photo by mutableStateOf<androidx.compose.ui.graphics.ImageBitmap?>(null)
    var photoBusy by mutableStateOf(false)
    var photoError by mutableStateOf<String?>(null)
    /** What went toward the vehicle today, and the terms of that share. */
    var vehicleSharedToday by mutableLongStateOf(0L)
    var vehicleTerms by mutableStateOf<VehicleTerms?>(null)
    var termsBusy by mutableStateOf(false)
    var termsError by mutableStateOf<String?>(null)

    /** Saves a new share. Only possible when the driver chose it themselves; the server refuses otherwise. */
    fun saveShare(percent: Double) {
        viewModelScope.launch {
            termsBusy = true; termsError = null
            try { api.setVehicleShare(Math.round(percent * 100).toInt()); vehicleTerms = api.vehicleTerms(); toast = "Saved" to "The new share applies from your next trip." }
            catch (e: ApiException) { termsError = e.message } finally { termsBusy = false }
        }
    }

    /** Pulls everything the screens show from the server: profile, photo, trips, today's earnings and the wallet. */
    /** True while the app is on screen: loads that keep trying stop when it goes to the background, and start again when it comes back. */
    private var shown = true
    /** True once each has arrived: until then the screens show skeletons, not "No trips yet" or "No transactions yet". */
    val tripsLoad = com.ninejaride.core.data.AutoLoad(viewModelScope) { shown }
    val moneyLoad = com.ninejaride.core.data.AutoLoad(viewModelScope) { shown }
    val inboxLoad = com.ninejaride.core.data.AutoLoad(viewModelScope) { shown }

    fun loadAccount() {
        if (!demo) viewModelScope.launch { com.ninejaride.core.data.Push.register(getApplication(), api.client) } // so bookings reach this phone when the app is closed
        if (demo) return
        // The profile, the trips and the wallet are what the screens wait for: they load side by side, and each one that fails is
        // asked again by itself while the app is on screen (the screens show skeletons meanwhile).
        viewModelScope.launch {
            com.ninejaride.core.data.loadUntilDone({ shown }) { api.profile() }?.let { p ->
                profile = p
                if (p.photoId != null) loadPhoto(p.photoId)
            }
        }
        tripsLoad.load {
            val (list, today) = api.trips()
            trips.clear(); trips.addAll(list)
            tripsToday = today.trips; earningsKobo = if (today.vehicleKobo > 0) today.keptKobo else today.earnedKobo; vehicleSharedToday = today.vehicleKobo; kmToday = today.distanceM / 1000.0; hoursToday = today.durationS / 3600.0
        }
        moneyLoad.load {
            api.wallet().let { w -> walletKobo = w.balanceKobo; w.minimumKobo?.let { walletMinimumKobo = it } }
            val tx = api.walletTransactions(); transactions.clear(); transactions.addAll(tx)
            payoutAvailable = runCatching { api.payoutAvailable() }.getOrNull()
        }
        viewModelScope.launch {
            vehicleTerms = runCatching { api.vehicleTerms() }.getOrNull()
            if (vehicleTerms?.accepted == false && current == Dest.Main && phase == Phase.None) openSettlement()
            debt = runCatching { api.debt() }.getOrNull()
            vehicleSavings = runCatching { api.vehicleSavings() }.getOrNull()
            refreshInbox()
            loadRecordingPolicy()
            // audio from an earlier trip that could not be sent (no network) goes now
            launch { com.ninejaride.driver.recording.RecordingUploader.cleanOrphans(getApplication()); com.ninejaride.driver.recording.RecordingUploader.drain(getApplication(), api.client) }
        }
    }

    private suspend fun loadPhoto(id: String) {
        val bytes = runCatching { api.fileBytes(id) }.getOrNull() ?: return
        photo = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
    }

    /** Uploads a new profile photo and shows it. The old one stays on file but is no longer used. */
    fun changePhoto(uri: android.net.Uri) {
        if (demo) { photoError = "Demo mode: photos are not saved."; return }
        viewModelScope.launch {
            photoBusy = true; photoError = null
            try {
                val bytes = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { shrinkedJpeg(uri) } ?: throw ApiException(0, null, "That photo could not be read. Try another.")
                val id = api.uploadFile(bytes, "profile.jpg", "image/jpeg")
                api.setPhoto(id)
                profile = profile.copy(photoId = id)
                loadPhoto(id)
            } catch (e: ApiException) { photoError = if (e.status >= 500) "The upload did not work. Please try again." else e.message } finally { photoBusy = false }
        }
    }

    fun saveNin(nin: String) { profile = profile.copy(nin = nin) }

    var profile by mutableStateOf(if (demo) DEMO_PROFILE else EMPTY_PROFILE)
    var walletKobo by mutableLongStateOf(0L)
    /** The least the wallet must hold to go online and to be offered a trip (₦1,000; the server says the real figure with the wallet). Not in the demo. */
    var walletMinimumKobo by mutableLongStateOf(100_000L)
    private val minWalletKobo: Long get() = if (demo) 0L else walletMinimumKobo
    /** How much more the wallet needs before the next trip offer; 0 when it holds enough. */
    val walletShortKobo: Long get() = (minWalletKobo - walletKobo).coerceAtLeast(0L)
    /** Null until the server has answered; the Payout screen shows nothing payable until then. */
    var payoutAvailable by mutableStateOf<com.ninejaride.driver.data.PayoutAvailable?>(null)
    var earningsKobo by mutableLongStateOf(if (demo) 226_000L else 0L)
    var tripsToday by mutableIntStateOf(if (demo) 1 else 0)
    var kmToday by mutableStateOf(if (demo) 0.65 else 0.0)
    var hoursToday by mutableStateOf(0.0)
    var emailSent by mutableStateOf(false)
    /** The day the Daily earnings screen shows, and that day's figures from the server. */
    var earningsDay by mutableStateOf<java.time.LocalDate?>(null)
    var dayEarnings by mutableStateOf<DayEarnings?>(null)
    var dayLoading by mutableStateOf(false)
    fun showEarningsDay(d: java.time.LocalDate) {
        earningsDay = d; dayEarnings = null
        if (demo) { dayEarnings = DayEarnings(d.toString(), 0, 0, 0, 0, 0, emptyList(), emptyList()); return }
        dayLoading = true
        viewModelScope.launch {
            // asked again by itself until it arrives, while the driver is still on that day; an answer for a day they have left is ignored
            val got = com.ninejaride.core.data.loadUntilDone({ earningsDay == d && shown }) { api.dayEarnings(d.toString()) }
            if (earningsDay == d) { if (got != null) dayEarnings = got; dayLoading = false }
        }
    }
    var bonusKobo by mutableLongStateOf(0L)

    val trips = mutableStateListOf<TripRecord>().apply {
        if (demo) add(TripRecord("7K3M-92QD", "Today, 10:18 AM", DEMO_RECEIPT, "CXX4+65G, Akobo, Ibadan", "Iwo Road, Ibadan", 0.65, 555, "Cash", Rider("Olaoluwa")))
    }
    val transactions = mutableStateListOf<WalletTx>()
    // ------------------------------------------------------------------ Destination Mode (Preferred Route)
    /** Whether Preferred Route is on, the uses left today, and whether the place is being chosen right now. */
    var destinationMode by mutableStateOf(DestinationModeState())
    var routePicking by mutableStateOf(false)
    var routeError by mutableStateOf<String?>(null)

    fun loadDestinationMode() {
        if (demo) return
        viewModelScope.launch { runCatching { api.destinationMode() }.getOrNull()?.let { destinationMode = it } }
    }

    /** The Preferred Route button: turns it off when it is on, otherwise starts choosing a place (it needs the driver to be online, and a use left today). */
    fun preferredRouteTapped() {
        if (destinationMode.active != null) { stopPreferredRoute(); return }
        if (destinationMode.usesLeft <= 0) return
        if (!online) { say("Go online first", "Preferred Route works while you are online."); return }
        routeError = null
        routePicking = true
    }

    /** The driver picked a place: ask once, since this uses one of today's. */
    fun choosePreferredRoute(place: com.ninejaride.core.data.Place) {
        routePicking = false
        val m = destinationMode
        confirm("Use Preferred Route?", "You will get orders going to ${place.address.substringBefore(',')}. This uses 1 of your ${m.limit} for today (${m.usesLeft} left).", "Yes, use it", false) { startPreferredRoute(place) }
    }

    private fun startPreferredRoute(place: com.ninejaride.core.data.Place) {
        viewModelScope.launch {
            try { destinationMode = api.startPreferredRoute(place) }
            catch (e: ApiException) { say("Preferred Route", if (e.status >= 500) "Something went wrong. Please try again." else e.message.ifBlank { "We could not turn it on. Please try again." }); loadDestinationMode() }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { say("Preferred Route", "Please check your connection and try again.") }
        }
    }

    fun stopPreferredRoute() {
        viewModelScope.launch { runCatching { api.stopPreferredRoute() }.getOrNull()?.let { destinationMode = it } }
    }

    // ------------------------------------------------------------------ trip audio
    /** The trip audio notice and whether the driver has agreed to it; null until the server has answered (until then nothing is recorded). */
    var recordingPolicy by mutableStateOf<RecordingPolicy?>(null)

    fun loadRecordingPolicy() {
        if (demo) return
        viewModelScope.launch {
            runCatching { api.recordingPolicy() }.getOrNull()?.let {
                recordingPolicy = it
                com.ninejaride.driver.recording.TripRecorder.setAllowed(getApplication(), com.ninejaride.core.data.RecordingRules.allowed(it.enabled, it.accepted))
            }
        }
    }

    fun acceptRecordingPolicy() {
        val p = recordingPolicy ?: return
        server("Could not save your answer", "Please wait...") {
            api.acceptRecordingPolicy(p.version)
            recordingPolicy = p.copy(accepted = true)
            com.ninejaride.driver.recording.TripRecorder.setAllowed(getApplication(), com.ninejaride.core.data.RecordingRules.allowed(p.enabled, true))
            dialog = null
        }
    }

    /** True when tapping "I've arrived" should first ask for the microphone. */
    fun needsMicrophoneAtArrival(): Boolean = !demo && com.ninejaride.driver.recording.TripRecorder.needsMicrophonePermission(getApplication())

    /** The driver's messages from 9jaRide (the welcome message), newest first. */
    val inbox = mutableStateListOf<com.ninejaride.core.data.InboxMessage>()
    val unreadMessages: Int get() = inbox.count { !it.read }

    fun refreshInbox() {
        if (demo) return
        inboxLoad.load { val got = com.ninejaride.core.data.Inbox.load(api.client); inbox.clear(); inbox.addAll(got) }
    }

    fun readMessage(id: String) {
        val i = inbox.indexOfFirst { it.id == id }
        if (i >= 0) inbox[i] = inbox[i].copy(read = true)
        if (!demo) viewModelScope.launch { runCatching { com.ninejaride.core.data.Inbox.markRead(api.client, id) } }
    }

    /** What the driver owes and how it has been paid back; null until the server has answered. */
    var debt by mutableStateOf<DebtSummary?>(null)

    /** Money set aside toward the car the driver is still paying for. Kept apart from [walletKobo]: it cannot be spent or withdrawn. */
    var vehicleSavings by mutableStateOf<VehicleSavings?>(null)
    var savingsError by mutableStateOf<String?>(null)

    /** After an admin changed the terms, the driver has to accept them again before anything more is set aside. */
    fun acceptSavingsTerms() {
        viewModelScope.launch {
            savingsError = null
            try { api.acceptVehicleSavings(); vehicleSavings = runCatching { api.vehicleSavings() }.getOrNull() }
            catch (e: ApiException) { savingsError = if (e.status >= 500) "We could not save that. Please try again." else e.message }
        }
    }
    /** The driver changes their own share of each trip (the question they answered Yes to is their agreement). `done(true)` when it was saved. */
    fun changeVehicleShare(percent: Int, done: (Boolean) -> Unit) {
        viewModelScope.launch {
            savingsError = null
            try { api.changeVehicleShare(percent * 100); vehicleSavings = runCatching { api.vehicleSavings() }.getOrNull(); done(true) }
            catch (e: ApiException) { savingsError = if (e.status >= 500) "We could not save that. Please try again." else e.message; done(false) }
        }
    }
    val payouts = mutableStateListOf<PayoutRecord>()

    fun saveBank(bank: String, number: String) {
        profile = profile.copy(bank = BankAccount(bank, number, profile.name.uppercase()))
        pop()
    }

    fun sendVerificationEmail() { emailSent = true }

    /** Demo: the owner opened the link in their email. */
    fun emailVerifiedNow() { profile = profile.copy(emailVerified = true); emailSent = false }

    private val pendingTopUp = com.ninejaride.core.data.PendingTopUp(app)

    /** The Paystack page being shown inside the app (see [Dest.Checkout]). */
    var checkoutUrl by mutableStateOf<String?>(null)

    /** Real mode shows Paystack's page inside the app; the wallet is credited by the server once Paystack confirms, and [checkTopUp] reports back. */
    fun topUp(amount: Kobo) {
        if (demo) {
            walletKobo += amount
            transactions.add(0, WalletTx("Wallet top-up", "Just now", amount, TxDirection.In))
            pop()
            return
        }
        viewModelScope.launch {
            val start = loading.run("Please wait while we open the payment page...") {
                try { com.ninejaride.core.data.TopUps.start(api.client, amount) } catch (e: ApiException) { null }
            }
            if (start == null) { if (!loading.isBusy) say("Top-up not available", "We could not start the payment. Please try again."); return@launch }
            pendingTopUp.reference = start.reference // asked about again when the driver comes back, even if the app was closed
            checkoutUrl = start.url
            push(Dest.Checkout)
        }
    }

    /** The payment page has finished (or was closed): leave it and ask the server how the payment went. */
    fun finishCheckout() {
        checkoutUrl = null
        if (current == Dest.Checkout) pop()
        checkTopUp()
    }

    /** When the driver returns to the app after paying: ask how the payment went and say so. */
    private fun checkTopUp() {
        val reference = pendingTopUp.reference ?: return
        viewModelScope.launch {
            var outcome: com.ninejaride.core.data.TopUpOutcome? = null
            for (attempt in 1..4) {
                outcome = try { com.ninejaride.core.data.TopUps.status(api.client, reference) } catch (e: ApiException) {
                    if (e.status == 404) { pendingTopUp.reference = null; return@launch }
                    return@launch // no connection now: asked again next time
                }
                if (com.ninejaride.core.data.TopUps.isFinal(outcome)) break
                if (attempt < 4) delay(2500)
            }
            val o = outcome ?: return@launch
            if (com.ninejaride.core.data.TopUps.isFinal(o)) pendingTopUp.reference = null
            val (title, text) = com.ninejaride.core.data.TopUps.message(o)
            if (o.state == com.ninejaride.core.data.TopUpState.Success) {
                runCatching { api.walletBalance() }.getOrNull()?.let { walletKobo = it }; payoutAvailable = runCatching { api.payoutAvailable() }.getOrNull()
                runCatching { api.walletTransactions() }.getOrNull()?.let { transactions.clear(); transactions.addAll(it) }
                toastWarn = false; toast = title to text
                if (current == Dest.FundWallet) pop() // paid: leave the fund-wallet screen too
            } else say(title, text)
        }
    }

    val deleteBlockers: List<Check>
        get() = listOf(
            if (walletKobo < 0) Check(false, "Wallet owes ${naira(-walletKobo, true)}", "Top up to clear it", "Top up")
            else Check(true, "Wallet is clear", "Nothing owed"),
            Check(true, "No payout in progress", "Nothing is waiting to be paid"),
            if (phase != Phase.None) Check(false, "Ride in progress", "Finish the ride first") else Check(true, "No ride in progress", "You are not on a trip"),
        )

    // ------------------------------------------------------------------ going online
    var online by mutableStateOf(false)

    /** The same four checks as the design. Email only matters when there is a wallet debt to pay. */
    val goOnlineChecks: List<Check>
        get() {
            val v = profile.vehicle
            val out = mutableListOf<Check>()
            out += if (profile.active) Check(true, "Account active", "Approved by 9jaRide Pro") else Check(false, "Account not active", "Contact support")
            out += if (v != null) Check(true, "Vehicle added", "${v.model} · ${v.colour} · ${v.plate}") else if (profile.arrangement == "business_vehicle") Check(false, "Waiting for a vehicle", "Your business has not given you a vehicle yet") else Check(false, "No vehicle on your account", "Contact support")
            out += if (walletKobo >= minWalletKobo && walletKobo >= 0) Check(true, if (minWalletKobo > 0) "Wallet has at least ${naira(minWalletKobo)}" else "Wallet is clear", "Balance ${naira(walletKobo)}")
            else if (minWalletKobo > 0) Check(false, "Wallet balance is ${naira(walletKobo)}", "You need at least ${naira(minWalletKobo)} to go online. Top up ${naira(walletShortKobo)}.", "Top up")
            else Check(false, "Wallet balance is ${naira(walletKobo)}", "Top up at least ${naira(-walletKobo)} to continue", "Top up")
            if (demo && walletKobo < 0 && !profile.emailVerified) out += Check(false, "Email not verified", "Needed to fund your wallet", "Verify")
            if (!demo && recordingPolicy?.let { it.enabled && !it.accepted } == true) out += Check(false, "Agree to the trip audio notice", "Trip audio is recorded for safety from when the trip begins. Read it and agree to go online.", "Review", fix = "recording")
            if (vehicleTerms?.accepted == false) out += Check(false, "Agree to your vehicle arrangement", "You pay a share of your earnings toward this vehicle", "Review", fix = "agreement")
            // Booking alerts. These do not stop you going online, but without them a booking can be missed.
            checksTick
            val app = getApplication<Application>()
            if (!demo) {
                if (!com.ninejaride.driver.alert.BookingAlert.notificationsAllowed(app)) out += Check(false, "Booking alerts are off", "Allow notifications so new bookings can ring", "Allow", soft = true, fix = "notifications")
                if (!com.ninejaride.driver.alert.BookingAlert.fullScreenAllowed(app)) out += Check(false, "Bookings cannot open the screen", "Allow full-screen alerts so a booking shows over other apps", "Allow", soft = true, fix = "fullscreen")
                // Most phone makers add their own switches that block showing over the lock screen and starting from the background, and a reinstall puts them back to off.
                // The app cannot read them, so this is asked once per install, on every Android phone, and never names a brand.
                if (!dndPrefs().getBoolean("device_asked", false)) out += Check(false, "Let bookings show over this device", "In the app's permissions, allow it to show over other apps and on the lock screen, and to start and keep running in the background", "Open", soft = true, fix = "device")
                if (!dndAsked() && com.ninejaride.driver.alert.BookingAlert.dndSettingsAvailable(app) && com.ninejaride.driver.alert.BookingAlert.needsDndAccess(app)) out += Check(false, "Bookings may stay silent in Do Not Disturb", "Allow Do Not Disturb access so the booking ring is heard", "Allow", soft = true, fix = "dnd")
            }
            return out
        }

    fun askGoOnline() {
        // Only real problems (account, vehicle, wallet) stop the driver. Advice about alerts is shown in the confirmation, not in the way.
        if (goOnlineChecks.filter { !it.soft }.all { it.ok }) dialog = Dialog.GoOnline else push(Dest.GoOnlineChecks)
    }

    fun confirmGoOnline() { dialog = null; wentOnline(true) }
    fun confirmGoOffline() { dialog = null; wentOnline(false) }

    private var offerJob: Job? = null

    private var watchingAlerts = false
    private var lastOfferShown: String? = null

    /** Started from boot (not from the constructor, so the state it reads exists). */
    private fun watchAlerts() {
        if (watchingAlerts) return
        watchingAlerts = true
        // The alert rings for as long as an offer is on screen, and stops the moment it is answered or runs out.
        viewModelScope.launch {
            androidx.compose.runtime.snapshotFlow { phase }.collect { p ->
                val app = getApplication<Application>()
                if (p == Phase.Offer) com.ninejaride.driver.alert.BookingAlert.start(app, offer.rideId.ifEmpty { offer.code }, offer.rider.name, offer.pickup, offerSeconds)
                else com.ninejaride.driver.alert.BookingAlert.stop(app)
                // On a trip the position is asked for fast and exactly (the rider watches the car); otherwise slowly and cheaply.
                if (!demo) LocationService.setTrip(app, p == Phase.ToPickup || p == Phase.Waiting || p == Phase.InTrip)
            }
        }
        // If the server says this phone cannot be online (another phone took over, no usable vehicle, an agreement to accept),
        // the service stops itself; the screen must show offline too, with the reason, not stay "online".
        viewModelScope.launch {
            androidx.compose.runtime.snapshotFlow { LocationStatus.stoppedReason }.collect { reason ->
                if (reason != null) { online = false; destinationMode = destinationMode.copy(active = null); offerJob?.cancel(); say("You are offline", reason); LocationStatus.stoppedReason = null }
            }
        }
        // Answered on the incoming-booking screen (over the lock screen): follow it here.
        viewModelScope.launch {
            com.ninejaride.driver.alert.OfferAnswers.answer.collect { a ->
                if (a == null || demo) return@collect
                com.ninejaride.driver.alert.OfferAnswers.answer.value = null
                lastOfferShown = a.rideId
                if (a.accepted) {
                    // the ride is this driver's now: load it from the server so the pickup screen has everything
                    val r = runCatching { api.activeRide() }.getOrNull()
                    if (phase == Phase.InTrip) { nextOffer = null; nextTrip = r?.nextTrip } // accepted to start after the current trip: stay on it
                    else if (r != null) { rideJob?.cancel(); restoreRide(r) } else if (realRideId == a.rideId) beginPickupLeg()
                } else if (realRideId == a.rideId || phase == Phase.Offer) { rideJob?.cancel(); clearRide(); realRideId = null; phase = Phase.None }
            }
        }
        // The background service is the only thing asking the server for offers; they arrive here.
        viewModelScope.launch {
            com.ninejaride.driver.alert.OfferFeed.offer.collect { o ->
                if (o == null) { lastOfferShown = null; return@collect }
                if (!demo && online && phase == Phase.None && o.rideId != lastOfferShown && o.secondsLeft > 2) { lastOfferShown = o.rideId; showRealOffer(o) }
                // near the end of a trip the server may offer one more ride, to start after this one
                else if (!demo && online && phase == Phase.InTrip && nextTrip == null && nextOffer == null && o.rideId != realRideId && o.rideId != lastOfferShown && o.secondsLeft > 2) { lastOfferShown = o.rideId; showNextOffer(o) }
            }
        }
        // While online the service already follows the phone, so the Home map borrows its position instead of running a second listener.
        viewModelScope.launch {
            androidx.compose.runtime.snapshotFlow { LocationStatus.last }.collect { p -> if (p != null && online) deviceLocation = p }
        }
    }

    /** Bumped when the driver comes back from a settings page, so the checks are read again. */
    var checksTick by mutableIntStateOf(0)

    /** True when something about booking alerts is not set up. Shown as advice when going online. */
    val alertAdvice: Boolean get() = goOnlineChecks.any { it.soft && !it.ok }

    private val isXiaomi = android.os.Build.MANUFACTURER.lowercase().let { it.contains("xiaomi") || it.contains("redmi") || it.contains("poco") }
    private fun dndPrefs() = getApplication<Application>().getSharedPreferences("driver_state", android.content.Context.MODE_PRIVATE)

    /** Light (how the app has always looked, and the default), dark, or whatever the phone is set to. */
    var appearance by mutableStateOf(dndPrefs().getString("appearance", "light") ?: "light") // light | dark | system
    fun chooseAppearance(v: String) { appearance = v; dndPrefs().edit().putString("appearance", v).apply(); dialog = null }
    /** Some phones list the Do Not Disturb page but then say it is not available. So it is offered once and never pushed again. */
    private fun dndAsked() = dndPrefs().getBoolean("dnd_asked", false)

    /** Opens the phone setting that fixes a booking-alert check. */
    fun openAlertSetting(kind: String) {
        if (kind == "agreement") { openAgreement(); return }
        if (kind == "recording") { dialog = Dialog.RecordingPolicy; return }
        val app = getApplication<Application>()
        if (kind == "device") {
            dndPrefs().edit().putBoolean("device_asked", true).apply()
            // Xiaomi, Redmi and Poco have their own permissions page; everywhere else the app's own settings page has the permissions
            val miui = android.content.Intent("miui.intent.action.APP_PERM_EDITOR").putExtra("extra_pkgname", app.packageName)
            val details = android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:${app.packageName}"))
            if (!(isXiaomi && runCatching { app.startActivity(miui.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess)) runCatching { app.startActivity(details.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
            return
        }
        val intent = when (kind) {
            "notifications" -> android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, app.packageName)
            "fullscreen" -> if (android.os.Build.VERSION.SDK_INT >= 34) android.content.Intent(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, android.net.Uri.parse("package:${app.packageName}")) else null
            else -> { dndPrefs().edit().putBoolean("dnd_asked", true).apply(); android.content.Intent(android.provider.Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS) }
        } ?: return
        runCatching { app.startActivity(intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    private fun wentOnline(on: Boolean) {
        offerJob?.cancel()
        if (!demo) {
            // With a real server, "online" means the service is sharing the phone's position. No permission, no online.
            if (on && !LocationService.start(getApplication(), takeOver = true)) { online = false; dialog = Dialog.LocationDenied; return }
            if (on) viewModelScope.launch { // this phone takes over from any other with the account
                try { api.claimOnline() } catch (e: ApiException) {
                    // the wallet holds less than the minimum: the server will not send trips, so the app must not look online either
                    if (e.code == "wallet_too_low" && online) {
                        wentOnline(false)
                        runCatching { api.wallet() }.getOrNull()?.let { w -> walletKobo = w.balanceKobo; w.minimumKobo?.let { walletMinimumKobo = it } }
                        toastWarn = true; toast = "Top up to go online" to e.message
                    }
                } catch (_: Exception) { }
            }
            if (!on) { LocationService.stop(getApplication()); viewModelScope.launch { runCatching { api.releaseOnline() } } }
            if (on) stopDeviceLocation()
        }
        online = on
        if (!on) destinationMode = destinationMode.copy(active = null) // the server ends it too when the driver goes offline
        if (on && demo) scheduleOffer(6)
        if (on && !demo) startRealRideLoop()
        if (!on) { pollJob?.cancel(); rideEventsJob?.cancel() }
        if (on) maybeShowBatteryTips()
    }

    /** Called when the system permission prompt closes. */
    fun onPermissionResult() {
        if (LocationService.hasLocationPermission(getApplication())) confirmGoOnline() else dialog = Dialog.LocationDenied
    }

    /** Once, the first time the driver goes online, unless the phone already lets the app run freely in the background. */
    private fun maybeShowBatteryTips() {
        val ctx = getApplication<Application>()
        val prefs = ctx.getSharedPreferences("driver_state", android.content.Context.MODE_PRIVATE)
        val power = ctx.getSystemService(PowerManager::class.java)
        if (prefs.getBoolean("battery_prompt_done", false) || power?.isIgnoringBatteryOptimizations(ctx.packageName) == true) return
        prefs.edit().putBoolean("battery_prompt_done", true).apply()
        dialog = Dialog.Battery
    }

    // ------------------------------------------------------------------ the map
    /** Demo ride, somewhere in Ibadan. Real rides will bring their own coordinates from the server. */
    // Demo values until a real ride sets them. The screens read these two for the pickup and drop-off pins.
    var demoPickup by mutableStateOf(MapPoint(7.4303, 3.9568))
    var demoDropoff by mutableStateOf(MapPoint(7.4237, 3.9529))
    private val demoStart = MapPoint(7.4210, 3.9490)

    var routeToPickup by mutableStateOf<List<MapPoint>>(emptyList())
    var routeTrip by mutableStateOf<List<MapPoint>>(emptyList())
    var carPoint by mutableStateOf<MapPoint?>(null)
    /** Where this phone really is, once the driver has allowed location. Null until then. */
    var deviceLocation by mutableStateOf<MapPoint?>(null)
    private var locationListener: LocationListener? = null

    /** Starts following the phone's position for the Home map. Safe to call again; does nothing without permission. */
    fun startDeviceLocation() {
        if (locationListener != null) return
        val ctx = getApplication<Application>()
        val granted = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            .any { ContextCompat.checkSelfPermission(ctx, it) == PackageManager.PERMISSION_GRANTED }
        if (!granted) return
        val lm = ctx.getSystemService(LocationManager::class.java) ?: return
        // Written out in full: on Android 8 to 10 the interface's extra methods are not defaults, so a lambda would crash.
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) { deviceLocation = MapPoint(location.latitude, location.longitude) }
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
            @Deprecated("Deprecated in Java")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        }
        try {
            for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
                if (!lm.isProviderEnabled(provider)) continue
                lm.getLastKnownLocation(provider)?.let { deviceLocation = deviceLocation ?: MapPoint(it.latitude, it.longitude) }
                // Only used for the map before the driver goes online (online, the service supplies the position): slow and sparse.
                lm.requestLocationUpdates(provider, if (provider == LocationManager.GPS_PROVIDER) 15_000L else 45_000L, 25f, listener, Looper.getMainLooper())
            }
            locationListener = listener
        } catch (e: SecurityException) {
            // Permission was withdrawn between the check and the call: stay on the default view.
        }
    }

    private fun stopDeviceLocation() {
        locationListener?.let { l -> getApplication<Application>().getSystemService(LocationManager::class.java)?.removeUpdates(l) }
        locationListener = null
    }

    /** The app came to the front or went behind another. Nothing here needs the GPS while the screen is not being looked at. */
    fun setVisible(visible: Boolean) {
        shown = visible
        if (visible && !demo && api.session != null && current == Dest.Main && (!tripsLoad.loaded || !moneyLoad.loaded)) loadAccount() // it stopped trying while the app was away
        if (visible && !demo && api.session != null && earningsDay != null && dayEarnings == null) earningsDay?.let { showEarningsDay(it) }
        if (visible && !demo && api.session != null) checkTopUp()
        if (visible) { if (!online && current == Dest.Main) startDeviceLocation() } else stopDeviceLocation()
    }

    override fun onCleared() {
        stopDeviceLocation()
        super.onCleared()
    }

    private fun clearRide() { com.ninejaride.driver.recording.TripRecorder.stop(getApplication()); carPoint = null; routeToPickup = emptyList(); routeTrip = emptyList(); stopChat(); destination.clear() }

    // ---- the rider changing the drop-off during the trip
    /** Slow work (a request to the server) shows "Please wait..." over the whole screen while it runs. */
    val loading = com.ninejaride.core.ui.components.BusyTracker()
    /** The driver only hears about a change: the rider makes it. The notice says where the trip goes now. */
    val destination = com.ninejaride.core.data.DestinationController(viewModelScope, { api.client }, { realRideId }, loading, onChanged = {
        viewModelScope.launch { runCatching { api.activeRide() }.getOrNull()?.let { applyDestination(it) } }
    })
    init { com.ninejaride.core.data.MapsGateway.client = api.client } // place search, addresses and routes go through the server

    /** The server's view of the ride: if the rider changed the destination, the screens, route and fare follow it. */
    private fun applyDestination(r: com.ninejaride.driver.data.ServerRide) {
        if (r.rideId != realRideId) return
        val moved = com.ninejaride.core.data.Routing.haversineKm(demoDropoff, r.dropoff) > 0.01
        if (r.expectedKobo != null && r.expectedKobo != offer.fare) offer = offer.copy(fare = r.expectedKobo)
        if (!moved) return
        demoDropoff = r.dropoff
        offer = offer.copy(dropoff = r.dropoffAddress ?: offer.dropoff)
        legRoute = emptyList(); legSteps = emptyList(); nextTurn = null; legRouteAt = 0
        viewModelScope.launch { routeTrip = Routing.route(deviceLocation ?: demoPickup, r.dropoff) }
    }

    // ---- talking to the rider of the trip in progress
    /** The rider's number for the dialler, known once the trip is accepted. Not shown anywhere. */
    var riderPhone by mutableStateOf<String?>(null)
    private var chatRide: String? = null
    val chat = com.ninejaride.core.data.ChatController(
        viewModelScope,
        fetch = { after, wait -> api.client.chatPage(chatRide ?: throw ApiException(404, null, "no ride"), after, wait) },
        send = { text, clientId -> api.client.chatSend(chatRide ?: throw ApiException(404, null, "no ride"), text, clientId) },
        markRead = { upTo -> chatRide?.let { api.client.chatRead(it, upTo) } },
        appVisible = { true }, // a driver on a trip keeps the app in front
    )
    /** True while the chat covers the trip screen. */
    var chatOpen by mutableStateOf(false)

    private fun startChat() {
        val id = realRideId ?: return
        if (demo) return
        chatRide = id; chat.start(id)
        viewModelScope.launch { runCatching { api.activeRide() }.getOrNull()?.let { if (it.rideId == id) riderPhone = it.riderPhone } }
    }

    private fun stopChat() { chat.stop(); chatOpen = false; chatRide = null; riderPhone = null }

    // ------------------------------------------------------------------ the ride (scripted in demo mode)
    var phase by mutableStateOf(Phase.None)
    var offer by mutableStateOf(DEMO_OFFER)
    /** What the last finished trip paid: the sample receipt in demo mode, the server's own figures otherwise. */
    var receipt by mutableStateOf(DEMO_RECEIPT)
    private var realRideId: String? = null
    var offerSeconds by mutableIntStateOf(15)
    var waitingSeconds by mutableIntStateOf(0)
    var tripSeconds by mutableIntStateOf(0)
    var tripKm by mutableStateOf(0.0)
    /** Live figures for the ride in progress (null in the demo): minutes and metres left to the pickup or drop-off, and what the server has counted as driven. */
    var etaMin by mutableStateOf<Int?>(null)
    var remainingM by mutableStateOf<Int?>(null)
    var pickupTravelledM by mutableStateOf(0)
    var tripTravelledM by mutableStateOf(0)
    /** Within reach of the drop-off: the screen tells the driver they have arrived, and they end the trip. */
    val atDestination: Boolean get() = phase == Phase.InTrip && (remainingM ?: Int.MAX_VALUE) <= 80
    var stopReason by mutableStateOf<String?>(null)
    var sosSteps by mutableIntStateOf(1)
    var sosAdmin by mutableStateOf<String?>(null)
    private var rideJob: Job? = null

    // ------------------------------------------------------------------ real rides (a server, not the script)
    private var pollJob: Job? = null
    private var tripStartedPoint: MapPoint? = null

    private fun say(title: String, text: String) { toastWarn = true; toast = title to text }

    private var rideEventsJob: Job? = null

    /**
     * One look at the ride in progress. While the driver is on the way, waiting for the rider, or on the trip, it sees whether the ride is still on, and whether the
     * rider changed the drop-off (the screens, route and fare follow it, and a notice tells the driver). The first look only learns where things stand.
     */
    private suspend fun watchRide() {
        when (phase) {
            Phase.None -> {} // offers arrive from the background service
            Phase.ToPickup, Phase.Waiting -> {
                val r = api.activeRide()
                if (r == null) {
                    // The rider cancelled (or the ride ended some other way): nothing left to do here.
                    rideJob?.cancel(); clearRide(); realRideId = null; phase = Phase.None
                    say("Ride cancelled", "The rider cancelled this ride.")
                } else {
                    destination.observe(r.destinationVersion, listOfNotNull(r.destinationChange)); applyDestination(r)
                }
            }
            Phase.InTrip -> api.activeRide()?.let { r -> destination.observe(r.destinationVersion, listOfNotNull(r.destinationChange)); applyDestination(r); nextTrip = r.nextTrip; safetyCheckOpen = r.safetyCheckOpen; stopoverAvailable = r.stopoverAvailable; stopover = r.stopover }
            else -> {}
        }
    }

    /** While online: pick up a ride already in progress, then keep asking the server for offers and watching the ride. */
    private fun startRealRideLoop() {
        if (demo) return
        pollJob?.cancel()
        pollJob = viewModelScope.launch {
            runCatching { api.activeRide() }.getOrNull()?.let { restoreRide(it); resumePendingEnd(it.rideId) } ?: forgetPendingEnd()
            while (true) {
                try {
                    watchRide()
                } catch (e: ApiException) {
                    if (e.status == 401 || e.status == 403) return@launch // signed out or suspended: stop asking
                }
                delay(if (phase == Phase.None) 30_000 else 4_000) // only a ride in progress needs watching
            }
        }
        // A push that says the rider changed the drop-off looks at the ride at once, instead of waiting for the next turn of the loop above.
        rideEventsJob?.cancel()
        rideEventsJob = viewModelScope.launch {
            com.ninejaride.driver.alert.RideEvents.refresh.collect {
                try { if (phase != Phase.None) watchRide() } catch (e: ApiException) { /* the loop above deals with a signed-out phone */ }
            }
        }
    }

    private fun kmToMinutes(km: Double?) = if (km == null) 0 else Math.max(1, Math.round(km / 25.0 * 60).toInt())

    /** A ride offered while the current trip is nearly over. It is answered on the trip screen, and does not touch the current trip. */
    /** Flag the rider (insult, harassment, confrontation) for the support team, from the trip-complete screen. The rider is not told. */
    var flagOpen by mutableStateOf(false)
    var flagReason by mutableStateOf("insult")
    var flagNote by mutableStateOf("")
    fun sendFlag() {
        val id = realRideId ?: return
        val reason = flagReason; val note = flagNote
        flagOpen = false; flagNote = ""
        server("Could not send the flag") { api.flagRider(id, reason, note); say("Thank you", "The support team has been told. The rider is not told.") }
    }

    /** Stopover: the rider stops along the trip to get something. Offered only when the fee is set; the stop running now, with whether the rider said it is not one. */
    var stopoverAvailable by mutableStateOf(false)
    var stopover by mutableStateOf<com.ninejaride.driver.data.StopoverInfo?>(null)
    fun startStopover() {
        val id = realRideId ?: return
        server("Could not start the stopover") { api.startStopover(id); stopover = api.activeRide()?.stopover }
    }
    fun resumeTrip() {
        val id = realRideId ?: return
        server("Could not resume the trip") { api.endStopover(id); stopover = null }
    }

    /** True while the server is asking "are you okay?" for this trip (the car has not moved for 5 minutes). */
    var safetyCheckOpen by mutableStateOf(false)
    fun answerSafety(ok: Boolean) {
        val id = realRideId ?: return
        safetyCheckOpen = false
        viewModelScope.launch { runCatching { api.answerSafetyCheck(id, ok) } }
        if (!ok) say("The team has been told", "We have been told you need help. If you are in danger, use the SOS button now.")
    }

    var nextOffer by mutableStateOf<com.ninejaride.driver.data.ServerOffer?>(null)
    var nextOfferSeconds by mutableIntStateOf(0)
    /** The ride waiting behind the current trip, once accepted. */
    var nextTrip by mutableStateOf<com.ninejaride.driver.data.NextTripInfo?>(null)
    private var nextOfferJob: Job? = null

    private fun showNextOffer(o: com.ninejaride.driver.data.ServerOffer) {
        nextOffer = o; nextOfferSeconds = o.secondsLeft
        com.ninejaride.driver.alert.BookingAlert.start(getApplication(), o.rideId, o.riderName, o.pickupAddress ?: "Pickup point", o.secondsLeft)
        nextOfferJob?.cancel()
        nextOfferJob = viewModelScope.launch {
            while (nextOfferSeconds > 0 && nextOffer?.rideId == o.rideId) { delay(1000); nextOfferSeconds-- }
            if (nextOffer?.rideId == o.rideId) closeNextOffer() // not answered in time: the server moves on to another driver
        }
    }

    private fun closeNextOffer() { nextOfferJob?.cancel(); nextOffer = null; com.ninejaride.driver.alert.BookingAlert.stop(getApplication()) }

    fun acceptNextTrip() {
        val o = nextOffer ?: return
        closeNextOffer()
        viewModelScope.launch {
            try {
                loading.run("Please wait while the ride is being accepted...") {
                    if (api.accept(o.rideId)) nextTrip = runCatching { api.activeRide() }.getOrNull()?.nextTrip
                    else say("Too late", "That ride was taken or timed out.")
                }
            } catch (e: ApiException) { say("Could not accept", if (e.status >= 500) "Something went wrong. Please try again." else e.message) }
        }
    }

    fun declineNextTrip() {
        val o = nextOffer ?: return
        closeNextOffer()
        viewModelScope.launch { runCatching { api.decline(o.rideId) } }
    }

    private fun showRealOffer(o: com.ninejaride.driver.data.ServerOffer) {
        realRideId = o.rideId
        offer = RideOffer(
            code = o.code, category = o.category, payment = if (o.paymentMethod == "wallet") "Wallet" else "Cash", pickupKm = o.pickupKm ?: 0.0, pickupMin = kmToMinutes(o.pickupKm),
            fare = o.expectedKobo ?: 0L, pickup = o.pickupAddress ?: "Pickup point", dropoff = o.dropoffAddress ?: "Drop-off point", rider = Rider(o.riderName), rideId = o.rideId,
        )
        demoPickup = o.pickup; demoDropoff = o.dropoff
        carPoint = deviceLocation
        offerSeconds = o.secondsLeft
        routeToPickup = emptyList(); routeTrip = emptyList()
        viewModelScope.launch { routeTrip = Routing.route(o.pickup, o.dropoff) }
        deviceLocation?.let { from -> viewModelScope.launch { routeToPickup = Routing.route(from, o.pickup) } }
        phase = Phase.Offer
        rideJob?.cancel()
        rideJob = viewModelScope.launch {
            while (offerSeconds > 0 && phase == Phase.Offer) { delay(1000); offerSeconds-- }
            if (phase == Phase.Offer) { phase = Phase.None; realRideId = null } // not answered in time: the server moves to the next driver
        }
    }

    /** The app was closed or restarted mid-ride: show the screen the ride is up to. */
    private fun restoreRide(r: com.ninejaride.driver.data.ServerRide) {
        realRideId = r.rideId
        offer = RideOffer(r.code, r.category, if (r.paymentMethod == "wallet") "Wallet" else "Cash", 0.0, 0, r.expectedKobo ?: 0L, r.pickupAddress ?: "Pickup point", r.dropoffAddress ?: "Drop-off point", Rider(r.riderName), r.rideId)
        demoPickup = r.pickup; demoDropoff = r.dropoff
        viewModelScope.launch { routeTrip = Routing.route(r.pickup, r.dropoff) }
        when (r.status) {
            "DRIVER_ASSIGNED" -> beginPickupLeg()
            "DRIVER_ARRIVED" -> beginWaiting() // nothing is recorded while waiting at the pickup: recording starts when the trip begins
            else -> { beginTripLeg(); com.ninejaride.driver.recording.TripRecorder.startIfAllowed(getApplication(), r.rideId) }
        }
    }

    private fun beginPickupLeg() {
        phase = Phase.ToPickup
        startChat()
        deviceLocation?.let { from -> viewModelScope.launch { routeToPickup = Routing.route(from, demoPickup) } }
        rideJob?.cancel()
        etaMin = null; remainingM = null; pickupTravelledM = 0; tripTravelledM = 0
        legRoute = emptyList(); legSteps = emptyList(); nextTurn = null; offRoad = 0
        rideJob = viewModelScope.launch { var tick = 0; while (phase == Phase.ToPickup) { if (demo) carPoint = deviceLocation ?: carPoint else followRoad(); if (!demo && tick % 8 == 0) refreshProgress(); tick++; delay(1000) } }
    }

    /**
     * Asks the server how far this phone has driven (it keeps the count from the GPS readings, ignoring wild ones) and works out
     * the time and distance left to wherever the driver is heading. If the server noticed the arrival at the pickup, the screen follows.
     */
    private suspend fun refreshProgress() {
        val ride = runCatching { api.activeRide() }.getOrNull()
        if (ride != null) {
            pickupTravelledM = ride.pickupTravelledM; tripTravelledM = ride.tripTravelledM
            if (phase == Phase.InTrip && ride.tripTravelledM > 0) tripKm = ride.tripTravelledM / 1000.0 // the server's count is the one used
            if (phase == Phase.ToPickup && ride.status == "DRIVER_ARRIVED") { beginWaiting(); return }
        }
        if (legRoute.isEmpty() || System.currentTimeMillis() - legRouteAt > 30_000) reroute()
    }

    // ---- the live route, like a navigation app
    /** The road for the part of the trip in progress (to the pickup, or to the drop-off), as last fetched. */
    private var legRoute: List<MapPoint> = emptyList()
    private var legSteps: List<com.ninejaride.core.data.RouteStep> = emptyList()
    /** The next manoeuvre on the road, shown in the banner at the top of the navigation screens. Null when the map provider gave no steps. */
    var nextTurn by mutableStateOf<com.ninejaride.core.data.NextTurn?>(null)
    private var legDurationS = 0
    private var legLengthM = 0.0
    private var legRouteAt = 0L
    private var offRoad = 0
    private var rerouting = false
    private var glide: Job? = null

    /** Fetches a fresh road from where the driver is now. */
    private suspend fun reroute() {
        if (rerouting) return
        val me = deviceLocation ?: return
        rerouting = true
        try {
            val target = if (phase == Phase.ToPickup) demoPickup else demoDropoff
            val info = runCatching { Routing.routeInfo(me, target, withSteps = true) }.getOrNull() ?: return
            legRoute = info.points; legSteps = info.steps; legDurationS = info.durationS; legLengthM = com.ninejaride.core.data.RouteProgress.lengthM(info.points); legRouteAt = System.currentTimeMillis()
            offRoad = 0
            followRoad()
        } finally { rerouting = false }
    }

    /**
     * Once a second: puts the car on the road, draws only the road still ahead, and works out the time and distance left from
     * it. A driver who leaves the road for a few readings in a row gets a new route from where they are.
     */
    private fun followRoad() {
        val me = deviceLocation ?: return
        val fix = com.ninejaride.core.data.RouteProgress.locate(legRoute, me)
        if (fix == null) { moveCar(me); return }
        if (fix.offRouteM > com.ninejaride.core.data.RouteProgress.OFF_ROUTE_M) {
            offRoad++
            moveCar(me) // show where the car really is while a new route comes
            if (offRoad >= 3) viewModelScope.launch { reroute() }
            return
        }
        offRoad = 0
        moveCar(fix.onRoad)
        remainingM = fix.remainingM.toInt()
        nextTurn = com.ninejaride.core.data.RouteProgress.nextTurn(legRoute, legSteps, fix.onRoad)
        etaMin = com.ninejaride.core.data.RouteProgress.minutesLeft(legDurationS, legLengthM, fix.remainingM)
        if (phase == Phase.ToPickup) routeToPickup = fix.ahead else routeTrip = fix.ahead
    }

    /** Slides the car to its new place over about a second instead of jumping. */
    private fun moveCar(to: MapPoint) {
        val from = carPoint
        glide?.cancel()
        if (from == null || Routing.haversineKm(from, to) > 0.3) { carPoint = to; return }
        glide = viewModelScope.launch {
            for (i in 1..4) { carPoint = MapPoint(from.lat + (to.lat - from.lat) * i / 4.0, from.lng + (to.lng - from.lng) * i / 4.0); delay(220) }
        }
    }

    private fun beginWaiting() {
        waitingSeconds = 0
        phase = Phase.Waiting
        startChat()
        rideJob?.cancel()
        rideJob = viewModelScope.launch { while (phase == Phase.Waiting) { delay(1000); waitingSeconds++ } }
    }

    private fun beginTripLeg() {
        tripSeconds = 0; tripKm = 0.0; stopReason = null; etaMin = null; remainingM = null
        legRoute = emptyList(); legSteps = emptyList(); nextTurn = null; offRoad = 0
        tripStartedPoint = deviceLocation
        phase = Phase.InTrip
        startChat()
        rideJob?.cancel()
        rideJob = viewModelScope.launch {
            var last = deviceLocation
            var tick = 0
            while (phase == Phase.InTrip) {
                delay(1000)
                tripSeconds++
                val now = deviceLocation
                if (now != null) {
                    // distance really driven, from the phone's own readings; tiny moves are GPS noise and a sudden leap is not a car
                    if (last != null) { val d = Routing.haversineKm(last, now); if (d > 0.008 && d < 0.2) { tripKm += d; last = now } else if (d >= 0.2) last = now } else last = now
                    if (demo) carPoint = now
                }
                if (!demo) followRoad()
                if (!demo && tick % 8 == 0) refreshProgress()
                tick++
            }
        }
    }

    /** Runs a call to the server for the driver; a refusal is shown as a short notice instead of silently doing nothing. */
    private fun server(failTitle: String, wait: String = "Please wait...", block: suspend () -> Unit) {
        viewModelScope.launch {
            try { loading.run(wait) { block() } } catch (e: ApiException) { say(failTitle, if (e.status >= 500) "Something went wrong. Please try again." else e.message) }
        }
    }

    private fun scheduleOffer(afterSeconds: Int) {
        offerJob?.cancel()
        offerJob = viewModelScope.launch {
            delay(afterSeconds * 1000L)
            if (online && phase == Phase.None) showOffer()
        }
    }

    private fun showOffer() {
        offer = DEMO_OFFER.copy(code = demoTripCode())
        offerSeconds = 15
        carPoint = demoStart
        routeToPickup = emptyList(); routeTrip = emptyList()
        viewModelScope.launch { routeTrip = Routing.route(demoPickup, demoDropoff) }
        viewModelScope.launch { routeToPickup = Routing.route(demoStart, demoPickup) }
        phase = Phase.Offer
        rideJob?.cancel()
        rideJob = viewModelScope.launch {
            while (offerSeconds > 0 && phase == Phase.Offer) { delay(1000); offerSeconds-- }
            if (phase == Phase.Offer) { phase = Phase.None; scheduleOffer(20) } // ignored: counts against acceptance
        }
    }

    /** Asks first; [action] runs only if the driver taps the confirm button. */
    var pendingConfirm by mutableStateOf<com.ninejaride.core.ui.components.ConfirmRequest?>(null)
    /** A question with a Yes and a No of its own: Yes runs `onYes`, No closes the question and runs `onNo`. */
    fun askYesNo(title: String, text: String, onYes: () -> Unit, onNo: () -> Unit) {
        pendingConfirm = com.ninejaride.core.ui.components.ConfirmRequest(title, text, "Yes", false, onYes, "No", onNo)
    }
    fun confirm(title: String, text: String, label: String, danger: Boolean = false, action: () -> Unit) {
        pendingConfirm = com.ninejaride.core.ui.components.ConfirmRequest(title, text, label, danger, action)
    }

    fun decline() {
        rideJob?.cancel(); clearRide(); phase = Phase.None
        if (demo) { if (online) scheduleOffer(20) } else realRideId?.let { id -> realRideId = null; server("Could not decline") { api.decline(id) } }
    }

    fun accept() {
        if (!demo) {
            val id = realRideId ?: return
            viewModelScope.launch {
                try {
                    loading.run("Please wait while the ride is being accepted...") {
                        if (api.accept(id)) beginPickupLeg()
                        else { rideJob?.cancel(); clearRide(); realRideId = null; phase = Phase.None; say("Too late", "That ride was taken or timed out.") }
                    }
                } catch (e: ApiException) { say("Could not accept", if (e.status >= 500) "Something went wrong. Please try again." else e.message) }
            }
            return
        }
        rideJob?.cancel()
        phase = Phase.ToPickup
        // The car drives to the pickup along the road line over about 25 seconds.
        rideJob = viewModelScope.launch {
            val steps = 25
            for (i in 0..steps) {
                if (phase != Phase.ToPickup) break
                carPoint = Routing.pointAt(routeToPickup.ifEmpty { listOf(demoStart, demoPickup) }, i / steps.toDouble())
                delay(1000)
            }
        }
    }

    fun arrived() {
        if (!demo) { val id = realRideId ?: return; server("Could not update", "Please wait...") { api.arrive(id); beginWaiting() }; return }
        waitingSeconds = 0
        carPoint = demoPickup
        phase = Phase.Waiting
        rideJob?.cancel()
        rideJob = viewModelScope.launch { while (phase == Phase.Waiting) { delay(1000); waitingSeconds++ } }
    }

    fun noShow() = giveUp("Rider did not show up")

    fun cancelTrip() = giveUp(null)

    private fun giveUp(reason: String?) {
        if (demo) { rideJob?.cancel(); clearRide(); phase = Phase.None; if (online) scheduleOffer(20); return }
        val id = realRideId ?: return
        server("Could not cancel") { api.cancelRide(id, reason); rideJob?.cancel(); clearRide(); realRideId = null; phase = Phase.None }
    }

    fun startTrip() {
        if (!demo) { val id = realRideId ?: return; server("Could not start", "Please wait while the trip is being started...") { api.startTrip(id); beginTripLeg(); com.ninejaride.driver.recording.TripRecorder.startIfAllowed(getApplication(), id) }; return }
        tripSeconds = 0; tripKm = 0.0; stopReason = null
        phase = Phase.InTrip
        rideJob?.cancel()
        rideJob = viewModelScope.launch {
            while (phase == Phase.InTrip) {
                delay(1000)
                tripSeconds++
                if (tripKm < 0.65) tripKm = Math.min(0.65, tripKm + 0.65 / 20.0)
                carPoint = Routing.pointAt(routeTrip.ifEmpty { listOf(demoPickup, demoDropoff) }, tripKm / 0.65)
            }
        }
    }

    /** How the finished trip was paid, as the server reported it (or the offer in the demo). */
    var paidByWallet by mutableStateOf(false)
    /** True once the server says the money has moved. A wallet trip is shown as Paid only when this is true. */
    var paymentConfirmed by mutableStateOf(false)

    /** True while the End trip tap could not be sent: the trip is over, and the phone keeps trying with the tap's own time, so a bad network never adds to the fare. */
    var endPending by mutableStateOf(false)
    private var endTappedAt = 0L
    private val endAttempts = mutableListOf<Long>()
    private var endRetryJob: Job? = null

    fun endTrip() {
        if (demo) { rideJob?.cancel(); carPoint = demoDropoff; paidByWallet = offer.payment == "Wallet"; paymentConfirmed = paidByWallet; phase = Phase.Collect; return }
        val id = realRideId ?: return
        if (endPending) return
        endTappedAt = System.currentTimeMillis(); endAttempts.clear()
        val km = (tripKm * 1000).toInt(); val secs = tripSeconds; val wait = waitingSeconds
        viewModelScope.launch {
            try { loading.run("Please wait while the trip is being completed...") { sendEnd(id, km, secs, wait) } }
            catch (e: ApiException) {
                if (e.isNetwork) { endAttempts.add(System.currentTimeMillis()); keepTryingToEnd(id, km, secs, wait) }
                else say("Could not end the trip", if (e.status >= 500) "Something went wrong. Please try again." else e.message)
            }
        }
    }

    private suspend fun sendEnd(id: String, km: Int, secs: Int, wait: Int) {
        com.ninejaride.driver.location.LocationService.sendSavedReadings() // the whole route first, then the end of the trip
        val fare = api.completeTrip(id, km, secs, wait, endTappedAt, endAttempts.toList())
        fare.walletKobo?.let { walletKobo = it }; fare.minimumWalletKobo?.let { walletMinimumKobo = it } // a cash trip's commission can take it below the minimum
        endPending = false; endRetryJob?.cancel(); forgetPendingEnd()
        rideJob?.cancel()
        com.ninejaride.driver.recording.TripRecorder.stop(getApplication()) // the trip is over: the audio stops here
        receipt = FareReceipt(fare.lines.map { FareLine(it.first, it.second) }, fare.totalKobo, fare.commissionKobo, fare.driverEarnKobo, fare.serviceRatePercent ?: if (fare.totalKobo > 0) Math.round(fare.commissionKobo * 100.0 / Math.max(1L, fare.totalKobo - fare.taxKobo)).toInt() else 0,
            fare.vehicleDeductionKobo, vehicleTerms?.percent?.toInt() ?: 0, fare.vehicle)
        paidByWallet = fare.paymentMethod == "wallet"
        paymentConfirmed = fare.paymentStatus == "PAID"
        phase = Phase.Collect
        loadAccount() // today's earnings, the trip list and the wallet now include this trip
        destinationMode = destinationMode.copy(active = null); loadDestinationMode() // a finished trip ends Preferred Route: another use is needed for the next one
    }

    /** The tap is kept (and written down, in case the app is closed) and sent again every few seconds until it gets through. */
    private fun keepTryingToEnd(id: String, km: Int, secs: Int, wait: Int) {
        endPending = true
        dndPrefs().edit().putString("pending_end", "$id|$km|$secs|$wait|$endTappedAt|${endAttempts.joinToString(",")}").apply()
        endRetryJob?.cancel()
        endRetryJob = viewModelScope.launch {
            while (endPending) {
                delay(8_000)
                try { sendEnd(id, km, secs, wait) }
                catch (e: ApiException) {
                    if (e.isNetwork) endAttempts.add(System.currentTimeMillis())
                    else { endPending = false; forgetPendingEnd(); say("Could not end the trip", e.message) }
                }
            }
        }
    }

    private fun forgetPendingEnd() { dndPrefs().edit().remove("pending_end").apply() }

    /** The app was closed with an End trip still waiting to be sent: carry on sending it for the trip that is still open. */
    private fun resumePendingEnd(rideId: String) {
        val parts = dndPrefs().getString("pending_end", null)?.split("|") ?: return
        if (parts.size < 5 || parts[0] != rideId) { forgetPendingEnd(); return }
        endTappedAt = parts[4].toLongOrNull() ?: System.currentTimeMillis()
        endAttempts.clear(); if (parts.size > 5) endAttempts.addAll(parts[5].split(",").mapNotNull { it.toLongOrNull() })
        keepTryingToEnd(rideId, parts[1].toIntOrNull() ?: 0, parts[2].toIntOrNull() ?: 0, parts[3].toIntOrNull() ?: 0)
    }

    /** Cash trip: the service charge comes out of the wallet, which can take it below zero. */
    fun cashCollected() {
        if (!demo) { phase = Phase.Complete; return } // the server settled the trip when it ended
        val r = DEMO_RECEIPT
        walletKobo -= r.serviceCharge
        transactions.add(0, WalletTx("9jaRide service charge · trip ${offer.code}", "Just now", r.serviceCharge, TxDirection.Out))
        earningsKobo += r.earn
        tripsToday += 1
        kmToday += 0.65
        trips.add(0, TripRecord(offer.code, "Today, just now", r, offer.pickup, offer.dropoff, 0.65, 555, offer.payment, offer.rider))
        phase = Phase.Complete
    }

    fun finishRide() {
        clearRide()
        realRideId = null
        phase = Phase.None
        tab = Tab.Home
        closeNextOffer()
        // A ride was waiting behind this trip: the server made it the current one when this ended, so go straight to it
        if (nextTrip != null && !demo) { nextTrip = null; viewModelScope.launch { runCatching { api.activeRide() }.getOrNull()?.let { restoreRide(it) } } } else nextTrip = null
        if (online && demo) scheduleOffer(25)
    }

    // ------------------------------------------------------------------ SOS
    private var sosJob: Job? = null
    private var phaseBeforeSos = Phase.None

    fun askSos() { dialog = Dialog.Sos }

    fun sendSos() {
        dialog = null
        phaseBeforeSos = phase
        sosSteps = 1
        sosAdmin = null
        phase = Phase.SosSent
        sosJob?.cancel()
        sosJob = viewModelScope.launch {
            if (demo) { delay(1500); sosSteps = 2; delay(5000); sosSteps = 3; sosAdmin = "Safety team (demo)"; return@launch }
            // Real alert: each step is ticked only when it has really happened. "Admin has acknowledged" is not ticked here, because
            // nothing tells this phone when staff acknowledge; it stays as a plain note instead of pretending.
            try {
                api.sos(java.util.UUID.randomUUID().toString(), deviceLocation ?: demoPickup.takeIf { realRideId != null })
                sosSteps = 2
            } catch (e: ApiException) { say("The alert could not be sent", "Call 112 now.") }
        }
    }

    fun cancelSos() {
        sosJob?.cancel()
        phase = if (phaseBeforeSos == Phase.SosSent) Phase.None else phaseBeforeSos
    }

    private fun demoTripCode(): String {
        val a = "ABCDEFGHJKMNPQRSTVWXYZ23456789"
        fun four() = (1..4).map { a.random() }.joinToString("")
        return four() + "-" + four()
    }

    companion object {}
}
