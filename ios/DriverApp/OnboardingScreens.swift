import SwiftUI
import NinejaCore
import NinejaUI
import DriverKit

/// Name and number for a new driver; the code and everything after it work as in sign-in.
struct SignUpScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        ScreenPage {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    ScreenHeader("Create your account", onBack: { vm.message = nil; vm.pop() }).padding(.horizontal, -20)
                    Txt("Drive with 9jaRide Pro and earn on your own time.", 13.5, 500, color: C.muted)
                    InputField("Full name", text: $vm.fullName, placeholder: "As on your driver's licence", capitalization: .words)
                    PhoneField(digits: Binding(get: { vm.phoneDigits }, set: { vm.onPhoneChange($0) }))
                    Txt(vm.message ?? "We will send a one-time code to confirm it is you.", 12.5, 500, color: vm.message != nil ? C.red : C.muted)
                    Btn("Continue", enabled: vm.phoneValid && vm.fullName.trimmingCharacters(in: .whitespaces).count >= 2 && !vm.busy) { vm.startSignUp() }
                    HStack(spacing: 0) {
                        Txt("Already have an account?  ", 13, 500, color: C.muted)
                        Button { vm.message = nil; vm.pop() } label: { Txt("Sign in", 13, 700, color: C.greenAccent) }
                    }.frame(maxWidth: .infinity)
                }.padding(20)
            }.scrollDismissesKeyboard(.interactively)
        }
    }
}

private let categories = [("regular", "Regular"), ("comfort", "Comfort")]
/// Documents that must be photographed on the spot: the driver's own face and the car. Everything else may also come from the gallery.
private let cameraOnly: Set<String> = ["selfie", "vehicle_photo"]

private func ymd(_ d: Date) -> String { lagos(d, "yyyy-MM-dd") }

struct ApplyScreen: View {
    @Bindable var vm: DriverViewModel
    @State private var request: PictureRequest?

    private var heading: String {
        switch vm.applyStep {
        case 0: return "How will you drive with us?"
        case 1: return "About you"
        case 2: return "Next of kin"
        case 3: return vm.chosen?.hasPaymentPlan == true ? "Which vehicle do you want?" : "Your vehicle"
        default: return "Upload your documents"
        }
    }

    var body: some View {
        let step = vm.applyStep
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader(heading, onBack: { vm.applyBack() },
                             trailing: AnyView(Txt(vm.updateMode ? "Update \((vm.applySteps.firstIndex(of: step) ?? 0) + 1) of \(vm.applySteps.count)" : "Step \(step + 1) of 5", 12.5, 600, color: C.muted)))
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        switch step {
                        case 0: arrangementStep
                        case 1: aboutStep
                        case 2: kinStep
                        case 3: vehicleStep
                        default: documentsStep
                        }
                        if let e = vm.applyError { Txt(e, 13, 600, color: C.red) }
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                }.scrollDismissesKeyboard(.interactively)
                Btn(!vm.isLastApplyStep ? "Continue" : (vm.applying ? "Sending..." : "Send application"), enabled: !vm.applying && vm.uploading == nil && (step > 0 || !vm.arrangements.isEmpty)) { vm.applyNext() }
                    .padding(.horizontal, 20).padding(.vertical, 12)
            }
        }
        .pictureSource($request) { kind, data in vm.uploadDocument(kind: kind, photoData: data) }
    }

    private func edit(_ field: Binding<String>) -> Binding<String> { Binding(get: { field.wrappedValue }, set: { field.wrappedValue = $0; vm.applyError = nil; vm.saveDraft() }) }

    // 0
    @ViewBuilder private var arrangementStep: some View {
        Txt("Pick the one that fits you.", 13.5, 500, color: C.muted)
        if vm.arrangements.isEmpty { Txt("Could not load the options. Check your connection and go back to try again.", 13, 600, color: C.red) }
        ForEach(vm.arrangements) { a in ChoiceCard(a.name, detail: a.description, selected: vm.form.arrangementCode == a.code) { vm.form.arrangementCode = a.code; vm.form.agreedSig = ""; vm.saveDraft() } }
    }

    // 1
    @ViewBuilder private var aboutStep: some View {
        Txt("PERSONAL INFORMATION", 11, 500, color: C.muted, spacing: 1)
        if !vm.fullName.isEmpty { Txt("\(vm.fullName)  ·  \(vm.phoneDigits)", 13.5, 600, color: C.muted) }
        DateField("Date of birth", text: edit($vm.form.dateOfBirth), range: Date(timeIntervalSince1970: -2_208_988_800 + 86400 * 365 * 40)...(Calendar.current.date(byAdding: .year, value: -18, to: Date()) ?? Date()))
        InputField("Home address", text: edit($vm.form.address), placeholder: "House number, street, area, city", capitalization: .words)
        InputField("NIN (National Identification Number)", text: Binding(get: { vm.form.nin }, set: { v in
            vm.form.nin = String(v.filter(\.isNumber).prefix(11)); vm.applyError = nil
            vm.checkIdentifier(field: "nin", kind: "nin", value: vm.form.nin, ready: vm.form.nin.count == 11); vm.saveDraft()
        }), placeholder: "11 digits", keyboard: .numberPad, error: vm.fieldErrors["nin"])
        Txt("We check this number for you. There is no card photo to upload.", 12, 500, color: C.muted)
        InputField("LASDRI number", text: Binding(get: { vm.form.lassdri }, set: { v in
            vm.form.lassdri = v.uppercased(); vm.applyError = nil
            vm.checkIdentifier(field: "lassdri", kind: "lassdri", value: vm.form.lassdri, ready: vm.form.lassdri.trimmingCharacters(in: .whitespaces).count >= 4); vm.saveDraft()
        }), placeholder: "Your LASDRI card number", capitalization: .characters, error: vm.fieldErrors["lassdri"])
        InputField("Email address", text: Binding(get: { vm.form.email }, set: { vm.form.email = $0.trimmingCharacters(in: .whitespaces); vm.applyError = nil; vm.saveDraft() }), placeholder: "you@example.com", keyboard: .emailAddress, capitalization: .never)
        EmailProofBox(vm: vm).task { vm.loadEmailStatus() }
        driverPhoto
        Txt("HOW SHOULD WE REACH YOU ABOUT YOUR APPLICATION?", 11, 500, color: C.muted, spacing: 1)
        HStack(spacing: 8) {
            PillChoice("WhatsApp", selected: vm.form.contactPreference == "whatsapp") { vm.form.contactPreference = "whatsapp"; vm.saveDraft() }
            PillChoice("Email", selected: vm.form.contactPreference == "email") { vm.form.contactPreference = "email"; vm.saveDraft() }
        }
    }

    // 2
    @ViewBuilder private var kinStep: some View {
        Txt("Someone we can reach in an emergency.", 13.5, 500, color: C.muted)
        InputField("Full name", text: edit($vm.form.kinName), placeholder: "Next of kin's full name", capitalization: .words)
        InputField("Phone number", text: Binding(get: { vm.form.kinPhone }, set: { vm.form.kinPhone = String($0.filter(\.isNumber).prefix(11)); vm.applyError = nil; vm.saveDraft() }), placeholder: "0803 000 0010", keyboard: .phonePad)
        InputField("Relationship (optional)", text: edit($vm.form.kinRelationship), placeholder: "Spouse, parent, sibling...", capitalization: .words)
        InputField("Address", text: edit($vm.form.kinAddress), placeholder: "Next of kin's address", capitalization: .words)
    }

    // 3
    @ViewBuilder private var vehicleStep: some View {
        let a = vm.chosen
        Txt("CATEGORY", 11, 500, color: C.muted, spacing: 1)
        HStack(spacing: 8) { ForEach(categories, id: \.0) { c in PillChoice(c.1, selected: vm.form.vehicleCategory == c.0) { vm.form.vehicleCategory = c.0; vm.saveDraft() } } }
        Txt("Our team will inspect the vehicle and confirm the category before you are approved.", 12.5, 500, color: C.muted)
        if a?.code == "business_vehicle" {
            CardBox {
                Txt("Business Vehicle", 15, 700)
                Txt("Once you are approved, the business or fleet partner assigns a vehicle to you. It sets the vehicle repayment, which is recorded separately from the 9jaRide Pro service charge, and you will see it before you start. You only need to be verified yourself; the business looks after the vehicle.", 13, 500, color: C.muted).padding(.top, 4)
            }
        }
        if a?.asksForVehicle == true {
            PlateField(text: Binding(get: { vm.form.plate }, set: { vm.form.plate = $0; vm.fieldErrors["plate"] = nil; vm.applyError = nil; vm.saveDraft() }), error: vm.fieldErrors["plate"])
            Txt("Three letters, three digits, two letters", 12, 500, color: C.muted)
            InputField("Model", text: edit($vm.form.make), placeholder: "Toyota Corolla", capitalization: .words)
            InputField("Colour", text: edit($vm.form.colour), placeholder: "Silver", capitalization: .words)
            Txt(a?.asksForOwner == true ? "Who you are paying for the vehicle: details below." : (a?.asksForPaymentDetails == true ? "The vehicle is yours. Tell us what you still owe below." : "The vehicle is yours."), 12.5, 600, color: C.muted)
        }
        if a?.asksForPaymentDetails == true {
            Txt("WHAT YOU STILL OWE", 11, 500, color: C.muted, spacing: 1)
            InputField("Amount you still owe on the vehicle (₦)", text: Binding(get: { vm.form.owedText }, set: { vm.form.owedText = String($0.filter { $0.isNumber || $0 == "." }.prefix(12)); vm.applyError = nil; vm.saveDraft() }), placeholder: "e.g. 2000000", keyboard: .decimalPad)
            Txt("Our team checks this against your documents before approving.", 12, 500, color: C.muted)
            InputField("Share of your earnings to set aside (%)", text: Binding(get: { vm.form.sharePercent }, set: { vm.form.sharePercent = String($0.filter { $0.isNumber || $0 == "." }.prefix(5)); vm.applyError = nil; vm.saveDraft() }), placeholder: "e.g. 20", keyboard: .decimalPad)
            Txt("This share of what you earn on each trip is saved toward the balance, apart from your wallet. Our team confirms the final share, and nothing is taken until you accept it.", 12, 500, color: C.muted)
        }
        if a?.asksForOwner == true {
            Txt("WHO OWNS THE CAR", 11, 500, color: C.muted, spacing: 1)
            InputField("Owner name", text: edit($vm.form.ownerName), placeholder: "Full name of the owner", capitalization: .words)
            InputField("Owner phone number", text: Binding(get: { vm.form.ownerPhone }, set: { vm.form.ownerPhone = String($0.filter(\.isNumber).prefix(11)); vm.applyError = nil; vm.saveDraft() }), placeholder: "0803 000 0010", keyboard: .phonePad)
            InputField("Share of your earnings toward the car (%)", text: Binding(get: { vm.form.sharePercent }, set: { vm.form.sharePercent = String($0.filter { $0.isNumber || $0 == "." }.prefix(5)); vm.applyError = nil; vm.saveDraft() }), placeholder: "e.g. 20", keyboard: .decimalPad)
            Txt("This share comes off each trip you earn and goes to the owner, like a regular repayment. You can change it later.", 12, 500, color: C.muted)
        }
        AgreementBox(vm: vm)
    }

    // photo on step 1
    @ViewBuilder private var driverPhoto: some View {
        let has = vm.form.uploads["selfie"] != nil
        Txt("YOUR PHOTO", 11, 500, color: C.muted, spacing: 1)
        CardBox {
            HStack(spacing: 14) {
                ZStack {
                    Circle().fill(C.greenTint)
                    if let img = vm.photoPreview.flatMap({ UIImage(data: $0) }) { Image(uiImage: img).resizable().scaledToFill().clipShape(Circle()).accessibilityLabel("Your photo") }
                    else { Icon24(Ic.user, has ? C.greenAccent : C.disabled, 38) }
                }.frame(width: 84, height: 84).overlay(Circle().stroke(has ? C.greenAccent : C.border, lineWidth: 1.5))
                VStack(alignment: .leading, spacing: 4) {
                    Txt(has ? "Photo added" : "Add a clear photo of your face", 14.5, 700)
                    Txt("Face the camera in good light, with no sunglasses or hat. This is the photo riders and our team will see.", 12.5, 500, color: C.muted)
                }
            }
            Btn(vm.uploading == "selfie" ? "Uploading..." : (has ? "Retake photo" : "Take photo"), enabled: vm.uploading == nil, height: 46, size: 14.5) { request = PictureRequest(kind: "selfie", camera: true) }.padding(.top, 10)
        }
    }

    // 4
    @ViewBuilder private var documentsStep: some View {
        Txt("Take a clear photo of each document, or choose one from your gallery. The photo of the car must be taken with the camera. Make sure the details can be read.", 13.5, 500, color: C.muted)
        let kinds = vm.neededDocuments().filter { !vm.updateMode || vm.updateItems.contains($0) }
        let future = (Calendar.current.date(byAdding: .day, value: 1, to: Date()) ?? Date())...(Calendar.current.date(byAdding: .year, value: 30, to: Date()) ?? Date())
        ForEach(kinds, id: \.self) { kind in
            let done = vm.form.uploads[kind] != nil
            CardBox {
                HStack { Txt(documentLabel(kind), 15, 700); Spacer(); if done { Chip("Uploaded") } }
                switch kind {
                case "drivers_licence":
                    InputField("Licence number", text: Binding(get: { vm.form.licenceNumber }, set: { v in
                        vm.form.licenceNumber = v.uppercased(); vm.applyError = nil
                        vm.checkIdentifier(field: "licenceNumber", kind: "drivers_licence", value: vm.form.licenceNumber, ready: vm.form.licenceNumber.trimmingCharacters(in: .whitespaces).count >= 4); vm.saveDraft()
                    }), placeholder: "ABC12345AA01", capitalization: .characters, error: vm.fieldErrors["licenceNumber"]).padding(.top, 8)
                    DateField("Expiry date", text: edit($vm.form.licenceExpiry), range: future).padding(.top, 8)
                case "lassdri": Txt("A clear photo of the front of your LASDRI card. Make sure the number and your name can be read.", 12.5, 500, color: C.muted).padding(.top, 8)
                case "vehicle_photo": Txt("A clear photo of the car showing the plate number. It must be taken with the camera.", 12.5, 500, color: C.muted).padding(.top, 8)
                case "insurance":
                    Txt("Required. A photo of your current motor insurance policy or certificate for this car (a JPEG, PNG or WebP photo, up to 8 MB). The expiry date must be in the future.", 12.5, 500, color: C.muted).padding(.top, 8)
                    InputField("Policy number", text: edit($vm.form.insuranceNumber), placeholder: "Policy number").padding(.top, 8)
                    DateField("Expiry date", text: edit($vm.form.insuranceExpiry), range: future).padding(.top, 8)
                default: EmptyView()
                }
                let busy = vm.uploading != nil
                if cameraOnly.contains(kind) {
                    Btn(vm.uploading == kind ? "Uploading..." : (done ? "Retake photo" : "Take photo"), kind: done ? .outline : .primary, enabled: !busy, height: 46, size: 14.5) { request = PictureRequest(kind: kind, camera: true) }.padding(.top, 10)
                } else {
                    HStack(spacing: 8) {
                        Btn(vm.uploading == kind ? "Uploading..." : (done ? "Retake" : "Take photo"), kind: done ? .outline : .primary, enabled: !busy, height: 46, size: 14) { request = PictureRequest(kind: kind, camera: true) }
                        Btn("From gallery", kind: .outline, enabled: !busy, height: 46, size: 14) { request = PictureRequest(kind: kind, camera: false) }
                    }.padding(.top, 10)
                }
            }
        }
    }
}

/// Where the application stands. The page asks the server every 15 seconds; when the application is approved the congratulations box takes the driver on.
struct ApplicationStatusScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        let app = vm.application
        ScreenPage {
            ScrollView {
                VStack(spacing: 0) {
                    Spacer().frame(height: 90)
                    switch app?.status {
                    case "REJECTED":
                        Chip("Not approved", fg: C.red, bg: C.orangeTint)
                        Txt("We could not approve your application", 22, 800, align: .center).padding(.top, 14)
                        if let n = app?.reviewNote { CardBox { Txt("Reason", 12, 600, color: C.muted); Txt(n, 14, 500) }.padding(.top, 10) }
                    case "CHANGES_REQUESTED":
                        Chip("Changes needed", fg: C.orangeIcon, bg: C.orangeTint)
                        Txt("Please update your application", 22, 800, align: .center).padding(.top, 14)
                        if let n = app?.reviewNote { CardBox { Txt("What we need", 12, 600, color: C.muted); Txt(n, 14, 500) }.padding(.top, 10) }
                        if let app, !app.changeItems.isEmpty {
                            let rows: [(String, String)] = [("about_you", "About you"), ("selfie", "Driver photo"), ("next_of_kin", "Next of kin"), ("vehicle", "Vehicle details")] + app.documents.filter { $0.kind != "selfie" }.map { ($0.kind, documentLabel($0.kind)) }
                            CardBox {
                                ForEach(rows, id: \.0) { k, label in
                                    let bad = app.changeItems.contains(k)
                                    HStack(spacing: 10) { Txt(bad ? "Needs update" : "Looks good", 11.5, 700, color: bad ? C.orangeIcon : C.greenAccent); Txt(label, 14, bad ? 700 : 500); Spacer() }.padding(.vertical, 5)
                                }
                            }.padding(.top, 12)
                            Txt("Only the items marked \"Needs update\" have to be changed. Everything else stays as you entered it.", 12.5, 500, color: C.muted, align: .center).padding(.top, 6)
                        }
                        Btn(app?.changeItems.isEmpty == false ? "Update now" : "Update my application") { Task { await vm.openApplication() } }.padding(.top, 14)
                    case "APPROVED":
                        Chip("Approved")
                        Txt("Congratulations! \u{1F389}", 24, 800, align: .center).padding(.top, 14)
                        Txt("Your profile has been approved. You can now proceed to the next step.", 15, 600, align: .center).padding(.top, 8)
                        Btn("Continue") { vm.continueAfterApproval() }.padding(.top, 18)
                    default:
                        Chip("Under review")
                        Txt("Thank you for signing up", 24, 800, align: .center).padding(.top, 14)
                        Txt("Our agents will review your application.", 15, 600, align: .center).padding(.top, 8)
                        Txt("We will send you a notification \(app?.contactPreference == "email" ? "by email at \(app?.email ?? "")" : "on WhatsApp") as soon as there is a decision. You can close the app and come back; we will keep your place.", 14, 500, color: C.muted, align: .center).padding(.top, 6)
                        Btn("Check status") { vm.checkStatus() }.padding(.top, 18)
                    }
                    Btn("Sign out", kind: .outline) { vm.confirm(title: "Sign out?", text: "You will need your phone number and a code to sign in again.", label: "Yes, sign out") { vm.logout() } }.padding(.top, 12)
                    Spacer().frame(height: 24)
                }.padding(.horizontal, 20)
            }
            .refreshable { vm.refreshApplication() }
        }
        .task(id: app?.status) {
            switch app?.status {
            case "SUBMITTED": if vm.dialog == nil { vm.dialog = .verifying }
            case "APPROVED": vm.dialog = .approved
            default: break
            }
        }
        .task {
            while !Task.isCancelled { try? await Task.sleep(nanoseconds: 15_000_000_000); if vm.dialog == nil { vm.refreshApplication() } }
        }
    }
}

struct VerifyingSheet: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        SheetOverlay {
            VStack(spacing: 12) {
                Txt("Profile Under Verification", 19, 800, align: .center)
                Txt("Your profile is still under verification. One of our agents will review your information soon.", 14, 500, color: C.muted, align: .center)
                Btn("Got it") { vm.dialog = nil }
            }.padding(20).background(C.surface)
        }
    }
}

struct ApprovedSheet: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        SheetOverlay {
            VStack(spacing: 12) {
                Txt("Congratulations! \u{1F389}", 21, 800, align: .center)
                Txt("Your profile has been approved. You can now proceed to the next step.", 14, 500, color: C.muted, align: .center)
                Btn("Continue") { vm.continueAfterApproval() }
            }.padding(20).background(C.surface)
        }
    }
}

/// Vehicle Payment & Earnings Agreement. It appears only when there is an arrangement to agree to.
struct SettlementScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        let a = vm.agreement
        let owner = (a?.ownerName).flatMap { $0.isEmpty ? nil : $0 } ?? (a?.kind == "business" ? "the business" : "the owner")
        let example = vm.agreementExample()
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Vehicle Payment & Earnings Agreement")
                Txt("Please read this, then accept to start driving", 13, 500, color: C.muted).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        if let a {
                            CardBox { Txt("YOUR VEHICLE", 11, 500, color: C.muted, spacing: 1); Txt(a.vehicle.isEmpty ? "Not assigned yet" : a.vehicle, 15, 700).padding(.top, 4) }
                            if a.kind != "savings" {
                                CardBox {
                                    Txt(a.kind == "business" ? "THE BUSINESS" : "PAID TO", 11, 500, color: C.muted, spacing: 1)
                                    Txt(owner.prefix(1).uppercased() + owner.dropFirst(), 15, 700).padding(.top, 4)
                                    if !a.ownerPhone.isEmpty { Txt(a.ownerPhone, 13, 500, color: C.muted) }
                                }
                            }
                            CardBox {
                                Txt("THE ARRANGEMENT", 11, 500, color: C.muted, spacing: 1)
                                Txt(a.kind == "savings" ? "You are paying for this vehicle. The share of your earnings below is set aside from every trip into your Vehicle Payment Savings toward the balance you still owe, and recorded separately as your vehicle payment contribution. It is not company revenue or a service charge, you cannot withdraw it, and it stops by itself when the balance is paid." : a.kind == "business" ? "\(owner) provides this vehicle under an agreed arrangement. Your vehicle repayment is recorded separately from the 9jaRide Pro service charge and any business or fleet revenue share." : "You are paying for this vehicle. The share of your earnings you agreed is set aside toward the remaining payment to \(owner) and recorded separately as your vehicle payment contribution. It is not company revenue or a service charge.", 13.5, 500).padding(.top, 4)
                                if let t = a.targetKobo { Txt("Payments stop once \(naira(t)) has been paid.", 13, 600, color: C.muted).padding(.top, 6) }
                            }
                            if a.canChange {
                                InputField("Your share of each trip's earnings (%)", text: Binding(get: { vm.agreementShare }, set: { vm.agreementShare = String($0.filter { $0.isNumber || $0 == "." }.prefix(5)); vm.settleError = nil }), placeholder: "1 to 90", keyboard: .decimalPad)
                                Txt("You choose this. You can change it later from the Vehicle page; the change applies from your next trip.", 12, 500, color: C.muted)
                            } else {
                                CardBox {
                                    HStack { Txt("Share of your earnings", 13.5, 600); Spacer(); Txt("\(vm.agreementShare)%", 18, 800) }
                                    Txt(a.kind == "savings" ? "Set by 9jaRide when your application was approved. You cannot change it here; contact support if it needs to change." : "Set by \(owner). You cannot change it here; ask them if it needs to change.", 12.5, 500, color: C.muted).padding(.top, 4)
                                }
                            }
                            CardBox {
                                Txt("WHAT THIS MEANS", 11, 500, color: C.muted, spacing: 1)
                                Txt("For every \(naira(1_000_000)) you earn:", 13.5, 600).padding(.top, 4)
                                HStack { Txt(a.kind == "savings" ? "Set aside toward your vehicle" : "Goes to \(owner)", 13.5, 500, color: C.muted); Spacer(); Txt(naira(example.cut), 14, 700, color: C.redText) }.padding(.top, 4)
                                HStack { Txt(a.kind == "savings" ? "Goes to your wallet" : "You keep", 13.5, 500, color: C.muted); Spacer(); Txt(naira(example.keep), 14, 800) }
                                Txt("This is taken from your earnings on each trip, automatically. You will see it on every receipt.", 12.5, 500, color: C.muted).padding(.top, 6)
                            }
                            Button { vm.agreementTicked.toggle(); vm.settleError = nil } label: {
                                HStack(spacing: 12) {
                                    RoundedRectangle(cornerRadius: 6).fill(vm.agreementTicked ? C.greenAccent : C.raised).frame(width: 22, height: 22)
                                        .overlay(RoundedRectangle(cornerRadius: 6).stroke(vm.agreementTicked ? C.greenAccent : C.border, lineWidth: 1.5))
                                        .overlay { if vm.agreementTicked { Icon24(Ic.check, .white, 16, stroke: 2.6) } }
                                    Txt("I have read this and I agree to the arrangement above.", 13.5, 600)
                                    Spacer(minLength: 0)
                                }
                                .padding(14).background(vm.agreementTicked ? C.greenTint : C.surface, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(vm.agreementTicked ? C.greenAccent : C.border, lineWidth: 1.5))
                            }.buttonStyle(.plain).accessibilityAddTraits(vm.agreementTicked ? .isSelected : []).accessibilityLabel("I agree")
                            if let e = vm.settleError { Txt(e, 13, 600, color: C.red) }
                        } else { Txt("We could not load your arrangement. Check your connection and go back.", 13.5, 600, color: C.red) }
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                }.scrollDismissesKeyboard(.interactively)
                Btn(vm.settling ? "Saving..." : "Accept and continue", enabled: !vm.settling && a != nil) { vm.finishSettlement() }.padding(20)
            }
        }
    }
}
