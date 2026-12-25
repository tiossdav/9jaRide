import Foundation
import NinejaCore

// The application: five short steps, photos, the vehicle agreement.
extension DriverViewModel {
    public var chosen: Arrangement? { arrangements.first { $0.code == form.arrangementCode } }

    /// The documents asked for on the last step, in order. The driver's own photo is asked for on the "About you" step.
    public func neededDocuments() -> [String] {
        guard let a = chosen else { return [] }
        var out = ["drivers_licence", "lassdri"] // the NIN is checked by a service, so no photo of it is asked for
        if a.asksForVehicle { out += ["vehicle_photo", "insurance"] } // a car the driver brings needs a current insurance policy
        return out
    }

    /// When staff named what to fix, the driver sees only those steps; everything else stays as entered.
    public var updateItems: [String] { application?.status == "CHANGES_REQUESTED" ? (application?.changeItems ?? []) : [] }
    public var updateMode: Bool { !updateItems.isEmpty }

    private func stepOf(_ item: String) -> Int {
        switch item { case "about_you", "selfie": return 1; case "next_of_kin": return 2; case "vehicle": return 3; default: return 4 }
    }

    /// The steps to go through: all five, or only the ones staff flagged.
    /// A business vehicle has no vehicle step (3): the driver enters nothing about it, an administrator assigns the vehicle and the business's default plan applies.
    public var applySteps: [Int] { updateMode ? Array(Set(updateItems.map(stepOf))).sorted() : (form.arrangementCode == "business_vehicle" ? [0, 1, 2, 4] : [0, 1, 2, 3, 4]) }
    public var isLastApplyStep: Bool { applyStep == applySteps.last }

    // MARK: where a signed-in driver goes

    /// Decides where a signed-in driver goes: straight in once approved, otherwise to the application. False if the server could not be asked.
    @discardableResult
    func routeByApplication(then destination: DriverDest) async -> Bool {
        let app: ServerApplication?
        do { app = try await api.application() } catch let e as ApiException { if e.isNetwork { return false } else { app = nil } } catch { return false }
        application = app
        if app == nil { await openApplication() }
        else if app?.status == "APPROVED" {
            if await settlementDone() { defaults.set(true, forKey: Self.approvedKey); loadAccount(); reset(destination) } else { reset(.applicationStatus); dialog = .approved }
        } else { reset(.applicationStatus) }
        return true
    }

    private func settlementDone() async -> Bool { (try? await api.settlement().done) ?? false }

    /// Opens the form from the first step, filled in with what was sent before when staff asked for changes.
    public func openApplication() async {
        applyError = nil; replaced = []
        let restored = application == nil && loadDraft()
        if let a = application { prefill(a) }
        if !restored { applyStep = updateMode ? (applySteps.first ?? 0) : 0 }
        if arrangements.isEmpty, let options = try? await api.signupOptions() {
            arrangements = options.arrangements
            if !options.rideTypes.isEmpty { rideTypes = options.rideTypes }
        }
        // a saved or earlier form may hold a type that is no longer offered
        if !rideTypes.contains(where: { $0.code == form.vehicleCategory }) { form.vehicleCategory = rideTypes[0].code }
        if form.arrangementCode.isEmpty { form.arrangementCode = arrangements.first?.code ?? "own" }
        if !arrangements.isEmpty && !arrangements.contains(where: { $0.code == form.arrangementCode }) { form.arrangementCode = arrangements[0].code }
        reset(.apply)
        // no connection: the first step shows skeleton options and they are asked for again by itself until they arrive
        guard arrangements.isEmpty else { return }
        Task { [weak self] in
            guard let self, let options = await loadUntilDone(wanted: { [weak self] in self?.shown == true && self?.current == .apply && self?.arrangements.isEmpty == true }, { try await self.api.signupOptions() }) else { return }
            self.arrangements = options.arrangements
            if !options.rideTypes.isEmpty { self.rideTypes = options.rideTypes }
            if !self.rideTypes.contains(where: { $0.code == self.form.vehicleCategory }) { self.form.vehicleCategory = self.rideTypes[0].code }
            if !self.arrangements.isEmpty && !self.arrangements.contains(where: { $0.code == self.form.arrangementCode }) { self.form.arrangementCode = self.arrangements[0].code }
        }
    }

    private func prefill(_ a: ServerApplication) {
        form.arrangementCode = a.arrangement
        form.vehicleCategory = a.category
        form.email = a.email; form.contactPreference = "email"; form.nin = a.nin; form.lassdri = a.lassdri; form.address = a.address
        form.dateOfBirth = a.dateOfBirth.count == 10 ? "\(a.dateOfBirth.dropFirst(8))/\(a.dateOfBirth.dropFirst(5).prefix(2))/\(a.dateOfBirth.prefix(4))" : ""
        form.kinName = a.kinName; form.kinPhone = a.kinPhone.replacingOccurrences(of: "+234", with: "0"); form.kinRelationship = a.kinRelationship; form.kinAddress = a.kinAddress
        form.plate = a.plate; form.make = a.make; form.colour = a.colour; form.ownerName = a.ownerName; form.ownerPhone = a.ownerPhone.replacingOccurrences(of: "+234", with: "0")
        if a.owedKobo > 0 { let n = Double(a.owedKobo) / 100.0; form.owedText = n.truncatingRemainder(dividingBy: 1) == 0 ? String(Int64(n)) : String(n) }
        if a.deductionBps > 0 { let p = Double(a.deductionBps) / 100.0; form.sharePercent = p.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(p)) : String(p) }
        form.uploads = [:]
        func show(_ iso: String?) -> String { guard let iso, iso.count == 10 else { return "" }; return "\(iso.dropFirst(8))/\(iso.dropFirst(5).prefix(2))/\(iso.prefix(4))" }
        for d in a.documents {
            if let f = d.fileId { form.uploads[d.kind] = f }
            if d.kind == "drivers_licence" { form.licenceNumber = d.number ?? ""; form.licenceExpiry = show(d.expiresOn) }
            if d.kind == "insurance" { form.insuranceNumber = d.number ?? ""; form.insuranceExpiry = show(d.expiresOn) }
        }
    }

    // MARK: the draft kept on the phone

    private var draftKey: String { "driver_application_draft" }

    /// Saves the form (call it when anything in it changes; the screen does, with onChange).
    public func saveDraft() {
        if application != nil && application?.status != "REJECTED" { return } // a sent application is on the server
        var f = form; f.step = applyStep; f.phone = phoneDigits
        if let data = try? JSONEncoder().encode(f) { defaults.set(data, forKey: draftKey) }
    }

    func loadDraft() -> Bool {
        guard let data = defaults.data(forKey: draftKey), let f = try? JSONDecoder().decode(ApplicationFields.self, from: data) else { return false }
        if !phoneDigits.isEmpty && f.phone != phoneDigits { return false } // another person's draft
        if f.arrangementCode.isEmpty { return false }
        form = f
        applyStep = f.step
        return true
    }

    public func clearDraft() { defaults.removeObject(forKey: draftKey) }

    // MARK: the live checks of a number against the other drivers

    /// Asks the server, a moment after the person stops typing, whether this number is already registered, so they hear about it before sending the form.
    public func checkIdentifier(field: String, kind: String, value: String, ready: Bool) {
        identifierChecks[field]?.cancel(); identifierChecks[field] = nil
        fieldErrors[field] = nil
        identifierState[field] = nil
        if !ready { return }
        identifierChecks[field] = Task { [weak self] in
            guard let self else { return }
            await self.pause(0.6)
            if Task.isCancelled { return }
            self.identifierState[field] = .checking
            // a check that could not be made lets the person carry on (the server checks again) and shows no tick: nothing was confirmed
            let free = try? await self.api.identifierAvailable(kind: kind, value: value)
            if Task.isCancelled { return }
            switch free {
            case .some(true): self.identifierState[field] = .ok
            case .some(false):
                self.identifierState[field] = .taken
                switch kind {
                case "nin": self.fieldErrors[field] = "This NIN is already registered."
                case "lassdri": self.fieldErrors[field] = "This LASDRI number is already registered."
                default: self.fieldErrors[field] = "This driver's licence number is already registered."
                }
            case .none: self.identifierState[field] = nil
            }
        }
    }

    // MARK: validation

    /// A day typed as day/month/year as an ISO date, or nil. `future` asks for a date after today (a licence's expiry); otherwise for a person at least 18.
    func dateOrNull(_ text: String, future: Bool = true) -> String? {
        let parts = text.trimmingCharacters(in: .whitespaces).split(whereSeparator: { "/.-".contains($0) }).map(String.init)
        guard parts.count == 3, let d = Int(parts[0]), let m = Int(parts[1]), let y = Int(parts[2]), parts[2].count == 4 else { return nil }
        var cal = Calendar(identifier: .gregorian); cal.timeZone = nigeriaTime
        guard let date = cal.date(from: DateComponents(year: y, month: m, day: d)), cal.component(.day, from: date) == d, cal.component(.month, from: date) == m else { return nil }
        let today = cal.startOfDay(for: Date())
        if future { if date <= today { return nil } }
        else { guard let limit = cal.date(byAdding: .year, value: -18, to: today), date <= limit else { return nil } }
        return String(format: "%04d-%02d-%02d", y, m, d)
    }

    private var emailValid: Bool { looksLikeEmail(form.email) }
    private func phoneOk(_ v: String) -> Bool { v.filter { $0.isASCII && $0.isNumber }.count == 11 }

    /// What is wrong with the current step, in words, or nil when it can go on. Steps: 0 how, 1 you, 2 next of kin, 3 vehicle, 4 documents.
    public func applyProblem() -> String? {
        guard let a = chosen else { return "Choose how you will drive with us." }
        let f = form
        switch applyStep {
        case 0: return nil
        case 1:
            if updateMode && updateItems.contains("selfie") && !replaced.contains("selfie") { return "Take a new photo of yourself. Our team asked for it to be replaced." }
            if dateOrNull(f.dateOfBirth, future: false) == nil { return "Choose your date of birth. You must be at least 18." }
            if f.address.trimmingCharacters(in: .whitespaces).count < 5 { return "Enter your home address." }
            if f.nin.filter({ $0.isASCII && $0.isNumber }).count != 11 { return "Your NIN is 11 digits." }
            if f.lassdri.trimmingCharacters(in: .whitespaces).count < 4 { return "Enter your LASDRI number." }
            if !emailValid { return "Enter a valid email address." }
            if !emailIsVerified { return "Verify your email address with the code we send to it." }
            if f.uploads["selfie"] == nil { return "Add your photo. Riders and our team need to recognise you." }
            return nil
        case 2:
            if f.kinName.trimmingCharacters(in: .whitespaces).count < 2 { return "Enter your next of kin's full name." }
            if !phoneOk(f.kinPhone) { return "Enter your next of kin's 11-digit phone number." }
            if f.kinAddress.trimmingCharacters(in: .whitespaces).count < 5 { return "Enter your next of kin's address." }
            return nil
        case 3:
            if a.asksForVehicle && plateProblem(f.plate) != nil { return "Check the plate number." }
            if a.asksForVehicle && (f.make.trimmingCharacters(in: .whitespaces).count < 2 || f.colour.trimmingCharacters(in: .whitespaces).count < 2) { return "Enter the model and colour of the vehicle." }
            if a.asksForOwner && f.ownerName.trimmingCharacters(in: .whitespaces).count < 2 { return "Enter the name of the person who owns the car." }
            if a.asksForOwner && !phoneOk(f.ownerPhone) { return "Enter the owner's 11-digit phone number." }
            if a.asksForOwner, !(1.0...90.0).contains(Double(f.sharePercent) ?? 0) { return "Choose what share of your earnings goes toward the car, between 1% and 90%." }
            if a.asksForPaymentDetails && owedKobo(f) < 100 { return "Enter how much you still owe on the vehicle." }
            if a.asksForPaymentDetails, !AgreementRules.shareOk(f.sharePercent) { return "Choose what share of your net earnings to set aside, from 0% to 50%." }
            return AgreementRules.problem(f)
        default:
            if f.licenceNumber.trimmingCharacters(in: .whitespaces).count < 4 { return "Enter your driver's licence number." }
            if dateOrNull(f.licenceExpiry) == nil { return "Choose when your licence expires. It must be in the future." }
            if a.asksForVehicle && f.insuranceNumber.trimmingCharacters(in: .whitespaces).count < 3 { return "Enter the insurance policy number." }
            if a.asksForVehicle && dateOrNull(f.insuranceExpiry) == nil { return "Choose when the insurance expires. It must be in the future." }
            let notDocs: Set<String> = ["about_you", "next_of_kin", "vehicle", "selfie"]
            let unreplaced = updateItems.filter { !notDocs.contains($0) && !replaced.contains($0) }
            if updateMode && !unreplaced.isEmpty { return "Take a new photo of: " + unreplaced.map(documentLabel).joined(separator: ", ") + "." }
            let missing = neededDocuments().filter { f.uploads[$0] == nil }
            if !missing.isEmpty { return "Upload a photo for: " + missing.map(documentLabel).joined(separator: ", ") + "." }
            return nil
        }
    }

    public func applyNext() {
        if let problem = applyProblem() {
            applyError = problem
            if applyStep == 3 && chosen?.asksForVehicle == true, let p = plateProblem(form.plate) { fieldErrors["plate"] = p }
            return
        }
        // a number already shown as taken is not sent again until it is changed
        let blocked = [("nin", 1), ("lassdri", 1), ("plate", 3), ("licenceNumber", 4)].first { fieldErrors[$0.0] != nil && applyStep == $0.1 }
        if blocked != nil { applyError = "Please correct the number marked in red."; return }
        applyError = nil
        if isLastApplyStep { submitApplication() } else if let next = applySteps.first(where: { $0 > applyStep }) { applyStep = next }
        saveDraft()
    }

    public func applyBack() {
        applyError = nil
        if let before = applySteps.last(where: { $0 < applyStep }) { applyStep = before }
        else if application != nil { reset(.applicationStatus) }
        else { pop() }
    }

    // MARK: photos

    /// Shrinks a picked photo so it uploads quickly on mobile data, and sends it.
    public func uploadDocument(kind: String, photoData: Data) {
        if loading.isBusy { return } // one thing at a time: a second upload waits for the first
        uploading = kind; applyError = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.uploading = nil }
            do {
                _ = try await self.loading.run("Please wait while your document is being uploaded...") {
                    guard let bytes = self.shrinkPhoto(photoData) else { throw ApiException(0, nil, "That photo could not be read. Try another.") }
                    self.form.uploads[kind] = try await self.api.uploadFile(bytes, filename: "\(kind).jpg", mime: "image/jpeg")
                    if !self.replaced.contains(kind) { self.replaced.append(kind) }
                    if kind == "selfie" { self.photoPreview = bytes }
                    self.saveDraft()
                }
            } catch let e as ApiException { self.applyError = e.status >= 500 ? "The upload did not work. Please try again." : e.message }
            catch { self.applyError = "That photo could not be used. Please take or choose it again." }
        }
    }

    // MARK: sending

    /// What the driver typed as still owed, in kobo.
    private func owedKobo(_ f: ApplicationFields) -> Kobo { Kobo(((Double(f.owedText) ?? 0) * 100).rounded()) }

    /// After an administrator changed the terms, the driver has to accept them again before anything more is set aside.
    public func acceptSavingsTerms() {
        Task { [weak self] in
            guard let self else { return }
            self.savingsError = nil
            do {
                try await self.api.acceptVehicleSavings()
                self.vehicleSavings = (try? await self.api.vehicleSavings()) ?? nil
            } catch let e as ApiException { self.savingsError = e.status >= 500 ? "We could not save that. Please try again." : e.message }
            catch { self.savingsError = "We could not save that. Please try again." }
        }
    }

    /// The driver changes their own share of each trip (the question they answered Yes to is their agreement). `done(true)` when it was saved.
    public func changeVehicleShare(percent: Int, done: @escaping (Bool) -> Void) {
        Task { [weak self] in
            guard let self else { return }
            self.savingsError = nil
            do {
                try await self.api.changeVehicleShare(bps: percent * 100)
                self.vehicleSavings = (try? await self.api.vehicleSavings()) ?? nil
                done(true)
            } catch let e as ApiException { self.savingsError = e.status >= 500 ? "We could not save that. Please try again." : e.message; done(false) }
            catch { self.savingsError = "We could not save that. Please try again."; done(false) }
        }
    }

    /// What the driver accepted, only if they ticked for the terms as they now stand.
    private func agreementToSend() -> ServerAgreement? {
        let f = form
        guard AgreementRules.accepted(f) else { return nil }
        switch AgreementRules.kind(f.arrangementCode) {
        case .fullyPaid: return ServerAgreement(fullyPaid: true)
        case .paymentPlan: return ServerAgreement()
        case .none: return nil
        }
    }

    // MARK: the email address

    public var emailIsVerified: Bool { !emailVerified.isEmpty && emailVerified.lowercased() == form.email.trimmingCharacters(in: .whitespaces).lowercased() }

    /// Asks the server whether this driver has already proved an address (a driver who comes back to the form).
    public func loadEmailStatus() {
        Task { [weak self] in
            guard let self, let proved = (try? await self.api.emailStatus()) ?? nil else { return }
            self.emailVerified = proved
        }
    }

    private func startEmailWait(_ seconds: Int) {
        emailWaitTask?.cancel(); emailProofWait = seconds
        guard seconds > 0 else { return }
        emailWaitTask = Task { [weak self] in
            while let self, self.emailProofWait > 0, !Task.isCancelled { await self.pause(1); self.emailProofWait -= 1 }
        }
    }

    public func sendEmailProof() {
        let address = form.email.trimmingCharacters(in: .whitespaces).lowercased()
        Task { [weak self] in
            guard let self else { return }
            self.emailProofSending = true; self.emailProofMessage = nil
            defer { self.emailProofSending = false }
            do {
                let r = try await self.api.sendEmailCode(address)
                if r.alreadyVerified { self.emailVerified = address; return }
                self.emailProofSentTo = address; self.emailProofCode = ""; self.emailProofLength = r.codeLength
                self.emailProofIsError = false; self.emailProofMessage = "We sent a code to \(address). It works for \(max(1, r.expiresInSeconds / 60)) minutes."
                self.startEmailWait(r.resendAfterSeconds)
            } catch let e as ApiException { self.emailProofIsError = true; self.emailProofMessage = e.isNetwork ? "No connection. Check your network and try again." : e.message }
            catch { self.emailProofIsError = true; self.emailProofMessage = "We could not send the code. Please try again." }
        }
    }

    public func verifyEmailProof() {
        let address = form.email.trimmingCharacters(in: .whitespaces).lowercased()
        Task { [weak self] in
            guard let self else { return }
            self.emailProofBusy = true; self.emailProofMessage = nil
            defer { self.emailProofBusy = false }
            do {
                self.emailVerified = try await self.api.verifyEmailCode(address, code: self.emailProofCode.trimmingCharacters(in: .whitespaces))
                self.emailProofSentTo = ""; self.emailProofCode = ""
            } catch let e as ApiException { self.emailProofIsError = true; self.emailProofMessage = e.isNetwork ? "No connection. Check your network and try again." : e.message }
            catch { self.emailProofIsError = true; self.emailProofMessage = "That code did not work. Please try again." }
        }
    }

    func submitApplication() {
        guard let a = chosen else { return }
        let f = form
        func doc(_ kind: String, number: String? = nil, expires: String? = nil) -> ServerDoc {
            let n = number?.trimmingCharacters(in: .whitespaces)
            return ServerDoc(kind: kind, number: (n?.isEmpty ?? true) ? nil : n, fileId: f.uploads[kind], expiresOn: expires.flatMap { dateOrNull($0) })
        }
        let docs = (["selfie"] + neededDocuments()).map { k -> ServerDoc in
            switch k {
            case "drivers_licence": return doc(k, number: f.licenceNumber, expires: f.licenceExpiry)
            case "insurance": return doc(k, number: f.insuranceNumber, expires: f.insuranceExpiry)
            default: return doc(k)
            }
        }
        func intl(_ p: String) -> String { "+234" + p.filter { $0.isASCII && $0.isNumber }.dropFirst() }
        let form = ApplicationForm(
            arrangement: a.code, category: f.vehicleCategory, plate: a.asksForVehicle ? f.plate.trimmingCharacters(in: .whitespaces).uppercased() : "", make: f.make.trimmingCharacters(in: .whitespaces),
            colour: f.colour.trimmingCharacters(in: .whitespaces), ownerName: a.asksForOwner ? f.ownerName.trimmingCharacters(in: .whitespaces) : "", ownerPhone: intl(f.ownerPhone),
            email: f.email.trimmingCharacters(in: .whitespaces), contactPreference: "email", dateOfBirth: dateOrNull(f.dateOfBirth, future: false) ?? "", nin: f.nin.filter { $0.isASCII && $0.isNumber },
            lassdri: f.lassdri.trimmingCharacters(in: .whitespaces).uppercased(), address: f.address.trimmingCharacters(in: .whitespaces), kinName: f.kinName.trimmingCharacters(in: .whitespaces),
            kinPhone: intl(f.kinPhone), kinRelationship: f.kinRelationship.trimmingCharacters(in: .whitespaces), kinAddress: f.kinAddress.trimmingCharacters(in: .whitespaces), documents: docs,
            deductionBps: (a.asksForOwner || a.asksForPaymentDetails) ? Int(((Double(f.sharePercent) ?? 0) * 100).rounded()) : 0,
            owedKobo: a.asksForPaymentDetails ? owedKobo(f) : 0, agreement: agreementToSend())
        if loading.isBusy || applying { return }
        applying = true; applyError = nil // set now: a second tap before the task starts must find the first one running
        Task { [weak self] in
            guard let self else { return }
            defer { self.applying = false }
            do {
                _ = try await self.loading.run("Please wait while we verify your details and documents...") {
                    try await self.api.submitApplication(form)
                    self.application = try await self.api.application()
                    self.clearDraft()
                    self.reset(.applicationStatus)
                    self.dialog = .verifying
                }
            } catch let e as ApiException {
                // The first send got through but its answer was lost, and this was the second: the application is with us, so show where it stands, not an error.
                if e.code == "application_pending", let existing = (try? await self.api.application()) ?? nil {
                    self.application = existing; self.clearDraft(); self.reset(.applicationStatus); self.dialog = .verifying
                    return
                }
                // a number the server refuses is marked on its own field, on the step that has it; everything else typed is kept
                let step: Int?
                switch e.field { case "nin", "lassdri": step = 1; case "plate": step = 3; case "licenceNumber": step = 4; default: step = nil }
                if let field = e.field, let step {
                    self.fieldErrors[field] = e.message
                    if self.applySteps.contains(step) { self.applyStep = step }
                    self.applyError = "Please correct the number marked in red."
                } else { self.applyError = e.status >= 500 ? "We could not send that. Please try again." : e.message }
            } catch { self.applyError = "We could not send that. Please try again." }
        }
    }

    /// Asks the server where the application stands. Approval shows the congratulations box; it never moves on by itself.
    public func refreshApplication() {
        Task { [weak self] in
            guard let self, let app = (try? await self.api.application()) ?? nil else { return }
            self.application = app
            if app.status == "APPROVED" && self.dialog != .approved { self.dialog = .approved }
        }
    }

    /// The "Check status" button: asks the server and says where the application stands.
    public func checkStatus() {
        Task { [weak self] in
            guard let self else { return }
            let app: ServerApplication?? = try? await self.loading.run("Please wait while we check your application...") { try await self.api.application() }
            guard let outer = app, let found = outer else { if !self.loading.isBusy { self.say("No connection", "We could not check your status. Please try again.") }; return }
            self.application = found
            if found.status == "SUBMITTED" { self.dialog = .verifying } else if found.status == "APPROVED" { self.dialog = .approved }
        }
    }

    // MARK: the vehicle payment and earnings agreement

    /// "Continue" in the congratulations box. A driver with their own vehicle goes straight on; one with someone else's car, or a business's vehicle that has
    /// been assigned, first sees the vehicle payment and earnings agreement.
    public func continueAfterApproval() {
        dialog = nil
        Task { [weak self] in
            guard let self else { return }
            guard let s = try? await self.api.settlement() else { await self.openSettlement(); return }
            if s.done && !s.needsAgreement { self.loadAccount(); self.reset(.locationPermission) }
            else if s.needsAgreement { await self.openSettlement() }
            else { // nothing to agree to (own vehicle, or a business has not given a vehicle yet): finish the step and go on
                _ = try? await self.api.completeSettlement()
                self.loadAccount(); self.reset(.locationPermission)
            }
        }
    }

    /// Opens the agreement for the vehicle the driver has. Used after approval, and later when a business gives them a vehicle.
    public func openAgreement() { Task { [weak self] in await self?.openSettlement() } }

    func openSettlement() async {
        let s = try? await api.settlement()
        agreement = s
        agreementShare = s.map { $0.percent.truncatingRemainder(dividingBy: 1) == 0 ? String(Int($0.percent)) : String($0.percent) } ?? ""
        agreementTicked = false
        settleError = nil
        reset(.settlement)
    }

    /// What the share comes to on a round sum, so the driver can see it in naira before agreeing.
    public func agreementExample(forEarned: Kobo = 1_000_000) -> (cut: Kobo, keep: Kobo) {
        let pct = Double(agreementShare) ?? agreement?.percent ?? 0
        let cut = Kobo((Double(forEarned) * pct / 100.0).rounded(.down))
        return (cut, forEarned - cut)
    }

    public func finishSettlement() {
        let a = agreement
        let pct = Double(agreementShare)
        if let a, a.canChange, pct == nil || pct! < 0.0 || pct! > 90.0 { settleError = "Choose a share between 0% and 50% for a car you are paying for, or 1% and 90% otherwise."; return }
        if !agreementTicked { settleError = "Tick the box to say you agree."; return }
        Task { [weak self] in
            guard let self else { return }
            self.settling = true; self.settleError = nil
            defer { self.settling = false }
            do {
                try await self.api.acceptAgreement(bps: (a?.canChange == true && pct != nil) ? Int((pct! * 100).rounded()) : nil)
                try await self.api.completeSettlement()
                self.good("Agreement accepted", "You are ready to go online.")
                self.loadAccount()
                self.reset(.locationPermission)
            } catch let e as ApiException { self.settleError = e.status >= 500 ? "We could not save that. Please try again." : e.message }
            catch { self.settleError = "We could not save that. Please try again." }
        }
    }
}
