import Foundation
import NinejaCore

// Profile, earnings, wallet, inbox, reports, trip-audio consent, and the checks before going online.
extension DriverViewModel {
    public var filterLabel: String? {
        guard let s = filterStart, let e = filterEnd else { return nil }
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "d MMM"; f.timeZone = nigeriaTime
        return f.string(from: s) + " – " + f.string(from: e)
    }

    public func setFilter(start: Date?, end: Date?) { filterStart = start; filterEnd = end }
    public func selectTab(_ t: DriverTab) { tab = t }

    /// Pulls everything the screens show from the server: profile, photo, trips, today's earnings and the wallet.
    public func loadAccount() {
        Task { [weak self] in if let self { await self.registerPush(self.client) } } // so bookings reach this phone when the app is closed
        Task { [weak self] in
            guard let self else { return }
            if let p = await loadUntilDone(wanted: { [weak self] in self?.shown ?? false }, { try await self.api.profile() }) {
                self.profile = p
                if let id = p.photoId { await self.loadPhoto(id) }
            }
        }
        // The trips and the wallet are what the screens wait for: they load side by side, and each one that fails is asked again by
        // itself while the app is on screen (the screens show skeletons meanwhile).
        tripsLoad.load { [weak self] in
            guard let self else { return }
            let (list, today) = try await self.api.trips()
            self.trips = list
            self.tripsToday = today.trips
            self.earningsKobo = today.vehicleKobo > 0 ? today.keptKobo : today.earnedKobo
            self.vehicleSharedToday = today.vehicleKobo
            self.kmToday = Double(today.distanceM) / 1000.0
            self.hoursToday = Double(today.durationS) / 3600.0
        }
        moneyLoad.load { [weak self] in
            guard let self else { return }
            let w = try await self.api.wallet(); self.walletKobo = w.balanceKobo; if let m = w.minimumKobo { self.walletMinimumKobo = m }
            self.transactions = try await self.api.walletTransactions()
            self.payoutAvailable = try? await self.api.payoutAvailable()
        }
        Task { [weak self] in
            guard let self else { return }
            self.vehicleTerms = try? await self.api.vehicleTerms()
            if self.vehicleTerms?.accepted == false && self.current == .main && self.phase == .none { await self.openSettlement() }
            self.debt = try? await self.api.debt()
            self.vehicleSavings = (try? await self.api.vehicleSavings()) ?? nil
            self.refreshInbox()
            self.loadRecordingPolicy()
            // audio from an earlier trip that could not be sent (no network) goes now
            self.recordingStore.cleanOrphans()
            _ = await self.recordings.drain()
        }
    }

    private func loadPhoto(_ id: String) async {
        if let bytes = try? await api.fileBytes(id) { photo = bytes }
    }

    /// Uploads a new profile photo and shows it. The old one stays on file but is no longer used.
    public func changePhoto(_ data: Data) {
        Task { [weak self] in
            guard let self else { return }
            self.photoBusy = true; self.photoError = nil
            defer { self.photoBusy = false }
            do {
                guard let bytes = self.shrinkPhoto(data) else { throw ApiException(0, nil, "That photo could not be read. Try another.") }
                let id = try await self.api.uploadFile(bytes, filename: "profile.jpg", mime: "image/jpeg")
                try await self.api.setPhoto(id)
                self.profile.photoId = id
                self.photo = bytes
            } catch let e as ApiException { self.photoError = e.status >= 500 ? "The upload did not work. Please try again." : e.message }
            catch { self.photoError = "That photo could not be used. Try another." }
        }
    }

    /// Saves a new share. Only possible when the driver chose it themselves; the server refuses otherwise.
    public func saveShare(percent: Double) {
        Task { [weak self] in
            guard let self else { return }
            self.termsBusy = true; self.termsError = nil
            defer { self.termsBusy = false }
            do {
                try await self.api.setVehicleShare(bps: Int((percent * 100).rounded()))
                self.vehicleTerms = try await self.api.vehicleTerms()
                self.good("Saved", "The new share applies from your next trip.")
            } catch let e as ApiException { self.termsError = e.message } catch { self.termsError = "Something went wrong. Please try again." }
        }
    }

    // MARK: inbox

    public func refreshInbox() {
        inboxLoad.load { [weak self] in
            guard let self else { return }
            self.inbox = try await Inbox.load(self.client)
        }
    }

    public func readMessage(_ id: String) {
        if let i = inbox.firstIndex(where: { $0.id == id }) { inbox[i].read = true }
        Task { [client] in try? await Inbox.markRead(client, id: id) }
    }

    // MARK: report a problem

    public func loadReports() {
        Task { [weak self] in
            guard let self, let list = try? await self.api.myReports() else { return }
            self.reports = list
        }
    }

    /// "No" on "Have you received payment?": the report form opens for this trip. Sending it takes the trip's money back and goes home.
    public func reportCashNotPaid() {
        reportNotice = nil; reportKey = nil
        reportCashRideId = realRideId
        push(.help)
    }

    /// "Yes, payment received" on a trip that was reported as unpaid.
    public func confirmCashReceived(_ trip: TripRecord) {
        confirm(title: "Payment received?", text: "Tap Yes only when you have been paid \(naira(trip.receipt.total)) in cash for this trip. The trip counts in your earnings again.", label: "Yes, payment received") { [weak self] in
            guard let self, !trip.rideId.isEmpty else { return }
            Task { [weak self] in
                guard let self else { return }
                do { try await self.api.cashReceived(rideId: trip.rideId); self.good("Thank you", "The trip now counts in your earnings."); self.loadAccount() }
                catch let e as ApiException { self.say("Not changed", e.status >= 500 ? "We could not do that. Please try again." : e.message); self.loadAccount() }
                catch { self.say("Not changed", "We could not do that. Please try again.") }
            }
        }
    }

    public func sendReport(topic: String, message: String) {
        if let rideId = reportCashRideId { sendCashReport(rideId: rideId, message: message); return }
        let key = reportKey ?? { let k = newIdempotencyKey(); reportKey = k; return k }()
        Task { [weak self] in
            guard let self else { return }
            self.reportSending = true; self.reportNotice = nil
            defer { self.reportSending = false }
            do {
                try await self.api.reportProblem(key: key, topic: topic, message: message)
                self.reportKey = nil; self.reportNotice = "Thank you. We have your report and will look into it."; self.loadReports()
            } catch let e as ApiException { self.reportNotice = e.status >= 500 ? "We could not send that. Please try again." : e.message }
            catch { self.reportNotice = "We could not send that. Please try again." }
        }
    }

    private func sendCashReport(rideId: String, message: String) {
        let key = reportKey ?? { let k = newIdempotencyKey(); reportKey = k; return k }()
        Task { [weak self] in
            guard let self else { return }
            self.reportSending = true; self.reportNotice = nil
            defer { self.reportSending = false }
            do {
                try await self.api.reportCashNotReceived(rideId: rideId, key: key, message: message)
                self.reportKey = nil; self.reportCashRideId = nil
                if self.current == .help { self.pop() }
                self.finishRide() // home: the trip stays in Trips as "Payment not received" until support settles it
                self.good("Report sent", "Find this trip under Trips. Tap it and choose \"Yes, payment received\" once you are paid.")
                self.loadAccount()
            } catch let e as ApiException { self.reportNotice = e.status >= 500 ? "We could not send that. Please try again." : e.message }
            catch { self.reportNotice = "We could not send that. Please try again." }
        }
    }

    // MARK: trip audio

    public func loadRecordingPolicy() {
        Task { [weak self] in
            guard let self, let p = try? await self.api.recordingPolicy() else { return }
            self.recordingPolicy = p
            self.recorder.setAllowed(RecordingRules.allowed(enabled: p.enabled, accepted: p.accepted))
        }
    }

    public func acceptRecordingPolicy() {
        guard let p = recordingPolicy else { return }
        Task { [weak self] in
            guard let self else { return }
            do {
                _ = try await self.loading.run("Please wait...") { try await self.api.acceptRecordingPolicy(version: p.version) }
                var accepted = p; accepted.accepted = true
                self.recordingPolicy = accepted
                self.recorder.setAllowed(RecordingRules.allowed(enabled: p.enabled, accepted: true))
                self.dialog = nil
            } catch let e as ApiException { self.say("Could not save your answer", e.status >= 500 ? "Something went wrong. Please try again." : e.message) }
            catch { self.say("Could not save your answer", "Something went wrong. Please try again.") }
        }
    }

    /// True when tapping "I've arrived" should first ask for the microphone.
    public var needsMicrophoneAtArrival: Bool { recorder.needsMicrophonePermission }

    // MARK: wallet and top-ups

    /// Shows Paystack's page inside the app; the wallet is credited by the server once Paystack confirms, and `checkTopUp` reports back.
    public func topUp(_ amount: Kobo) {
        Task { [weak self] in
            guard let self else { return }
            let started: TopUpStart? = try? await self.loading.run("Please wait while we open the payment page...") { try await TopUps.start(self.client, amountKobo: amount) }
            guard let start = started else { if !self.loading.isBusy { self.say("Top-up not available", "We could not start the payment. Please try again.") }; return }
            self.pendingTopUp.reference = start.reference // asked about again when the driver comes back, even if the app was closed
            self.checkoutUrl = start.url
            self.push(.checkout)
        }
    }

    /// The payment page has finished (or was closed): leave it and ask the server how the payment went.
    public func finishCheckout() {
        checkoutUrl = nil
        if current == .checkout { pop() }
        checkTopUp()
    }

    /// When the driver returns to the app after paying: ask how the payment went and say so.
    public func checkTopUp() {
        guard let reference = pendingTopUp.reference else { return }
        Task { [weak self] in
            guard let self else { return }
            var outcome: TopUpOutcome?
            for attempt in 1...4 {
                do { outcome = try await TopUps.status(self.client, reference: reference) }
                catch let e as ApiException { if e.status == 404 { self.pendingTopUp.reference = nil }; return } // no connection now: asked again next time
                catch { return }
                if let o = outcome, TopUps.isFinal(o) { break }
                if attempt < 4 { await self.pause(2.5) }
            }
            guard let o = outcome else { return }
            if TopUps.isFinal(o) { self.pendingTopUp.reference = nil }
            let m = TopUps.message(o)
            if o.state == .success {
                if let w = try? await self.api.walletBalance() { self.walletKobo = w }
                self.payoutAvailable = try? await self.api.payoutAvailable()
                if let tx = try? await self.api.walletTransactions() { self.transactions = tx }
                self.good(m.title, m.text)
                if self.current == .fundWallet { self.pop() } // paid: leave the fund-wallet screen too
            } else { self.say(m.title, m.text) }
        }
    }

    public func saveBank(bank: String, number: String) {
        profile.bank = BankAccount(bank: bank, number: number, holder: profile.name.uppercased())
        pop()
    }

    public var deleteBlockers: [Check] {
        [
            walletKobo < 0 ? Check(false, "Wallet owes \(naira(-walletKobo, forceDecimals: true))", "Top up to clear it", action: "Top up") : Check(true, "Wallet is clear", "Nothing owed"),
            Check(true, "No payout in progress", "Nothing is waiting to be paid"),
            phase != .none ? Check(false, "Ride in progress", "Finish the ride first") : Check(true, "No ride in progress", "You are not on a trip"),
        ]
    }

    // MARK: going online

    /// The checks before going online. Account, vehicle and wallet stop the driver; advice about alerts and location does not.
    public var goOnlineChecks: [Check] {
        _ = checksTick
        var out: [Check] = []
        out.append(profile.active ? Check(true, "Account active", "Approved by 9jaRide Pro") : Check(false, "Account not active", "Contact support"))
        if let v = profile.vehicle { out.append(Check(true, "Vehicle added", "\(v.model) · \(v.colour) · \(v.plate)")) }
        else if profile.arrangement == "business_vehicle" { out.append(Check(false, "Waiting for a vehicle", "Your business has not given you a vehicle yet")) }
        else { out.append(Check(false, "No vehicle on your account", "Contact support")) }
        if walletKobo >= 0 && walletShortKobo == 0 {
            out.append(Check(true, walletMinimumKobo > 0 ? "Wallet has at least \(naira(walletMinimumKobo))" : "Wallet is clear", "Balance \(naira(walletKobo))"))
        } else if walletMinimumKobo > 0 {
            out.append(Check(false, "Wallet balance is \(naira(walletKobo))", "You need at least \(naira(walletMinimumKobo)) to go online. Top up \(naira(walletShortKobo)).", action: "Top up"))
        } else {
            out.append(Check(false, "Wallet balance is \(naira(walletKobo))", "Top up at least \(naira(-walletKobo)) to continue", action: "Top up"))
        }
        if let p = recordingPolicy, p.enabled, !p.accepted {
            out.append(Check(false, "Agree to the trip audio notice", "Trip audio is recorded for safety from when the trip begins. Read it and agree to go online.", action: "Review", fix: "recording"))
        }
        if vehicleTerms?.accepted == false { out.append(Check(false, "Agree to your vehicle arrangement", "You pay a share of your earnings toward this vehicle", action: "Review", fix: "agreement")) }
        // Advice. These do not stop you going online, but without them a booking can be missed.
        switch platform.locationAuth {
        case .always: break
        case .whileUsing: out.append(Check(false, "Keep receiving trips with the app closed", "Set Location to \"Always\" in Settings so bookings still reach you when you switch apps", action: "Open Settings", soft: true, fix: "location"))
        case .denied: out.append(Check(false, "Location is off", "Allow location in Settings to go online", action: "Open Settings", soft: true, fix: "location"))
        case .notDetermined: out.append(Check(false, "Location is not allowed yet", "Allow location so we can find you trips", action: "Allow", soft: true, fix: "location"))
        }
        if !platform.notificationsAllowed { out.append(Check(false, "Booking alerts are off", "Allow notifications so new bookings can ring", action: "Allow", soft: true, fix: "notifications")) }
        if platform.lowPowerMode { out.append(Check(false, "Low Power Mode is on", "It can pause your location in the background. Turn it off while you are online", action: "Open Settings", soft: true, fix: "lowpower")) }
        return out
    }

    /// True when something about booking alerts or location is not set up. Shown as advice when going online.
    public var alertAdvice: Bool { goOnlineChecks.contains { $0.soft && !$0.ok } }

    /// Opens the phone setting that fixes a check.
    public func openAlertSetting(_ kind: String) {
        switch kind {
        case "agreement": openAgreement()
        case "recording": dialog = .recordingPolicy
        case "notifications": platform.requestNotificationPermission(); platform.openSettings()
        case "location": if platform.locationAuth == .notDetermined { platform.requestLocationPermission() } else { platform.openSettings() }
        default: platform.openSettings()
        }
        checksTick += 1
    }

    public func askGoOnline() {
        // Only real problems (account, vehicle, wallet) stop the driver. Advice about alerts is shown in the confirmation, not in the way.
        if goOnlineChecks.filter({ !$0.soft }).allSatisfy({ $0.ok }) { dialog = .goOnline } else { push(.goOnlineChecks) }
    }

    public func confirmGoOnline() { dialog = nil; wentOnline(true) }
    public func confirmGoOffline() { dialog = nil; wentOnline(false) }

    /// Called when the system permission prompt closes.
    public func onPermissionResult() {
        if platform.locationAuth == .always || platform.locationAuth == .whileUsing { confirmGoOnline() } else { dialog = .locationDenied }
    }
}
