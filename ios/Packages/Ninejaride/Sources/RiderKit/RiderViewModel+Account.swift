import Foundation
import NinejaCore

// Inbox, wallet and top-ups, trip history, and scheduled rides.
extension RiderViewModel {
    // MARK: inbox

    public func refreshInbox() {
        inboxLoad.load { [weak self] in
            guard let self else { return }
            self.inbox = try await Inbox.load(self.client)
        }
    }

    public func readMessage(_ id: String) {
        if let i = inbox.firstIndex(where: { $0.id == id }) { inbox[i].read = true } // shown as read at once; the server is told in the background
        Task { [client] in try? await Inbox.markRead(client, id: id) }
    }

    // MARK: wallet

    public func refreshWallet() {
        walletLoad.load { [weak self] in
            guard let self else { return }
            self.wallet = try await self.api.wallet()
            self.walletTx = try await self.api.walletTransactions()
        }
        refreshOwed()
    }

    public func refreshOwed() {
        guard api.session != nil else { return }
        Task { [weak self] in
            guard let self, let list = try? await self.api.owed() else { return }
            self.owed = list
        }
    }

    /// "Pay now" on an unpaid trip: opens the same payment page as a top-up. The server settles the trip when Paystack confirms the payment.
    public func payOwed(_ trip: OwedTrip) {
        Task { [weak self] in
            guard let self else { return }
            self.toppingUp = true
            defer { self.toppingUp = false }
            do {
                let start = try await self.api.payOwed(rideId: trip.rideId)
                self.pendingTopUp.reference = start.reference
                self.payingOwed = true
                self.checkoutUrl = start.url
                self.push(.checkout)
            } catch let e as ApiException {
                self.say(e.status >= 500 ? "Payment is not available yet. Please try again later." : words(e)); self.refreshOwed()
            } catch { self.say("Payment is not available yet. Please try again later.") }
        }
    }

    public func startTopUp(_ amountKobo: Kobo) {
        Task { [weak self] in
            guard let self else { return }
            self.toppingUp = true
            defer { self.toppingUp = false }
            do {
                let start = try await self.api.topUp(amountKobo: amountKobo)
                self.pendingTopUp.reference = start.reference // so the result is asked for when the rider comes back, even if the app was closed
                self.checkoutUrl = start.url
                self.push(.checkout)
            } catch let e as ApiException {
                self.say(e.status >= 500 ? "Top-up is not available yet. Please try again later." : words(e))
            } catch { self.say("Top-up is not available yet. Please try again later.") }
        }
    }

    /// The payment page has finished (or was closed): leave it and ask the server how the payment went.
    public func finishCheckout() {
        checkoutUrl = nil
        if current == .checkout { pop() }
        checkTopUp()
    }

    /// Called when the rider returns to the app: if a payment was started, ask how it went and tell them. The wallet is credited by the server only after
    /// Paystack confirms it; a payment still being confirmed is asked about a few more times before giving up quietly.
    public func checkTopUp() {
        guard let reference = pendingTopUp.reference else { return }
        Task { [weak self] in
            guard let self else { return }
            var outcome: TopUpOutcome?
            for attempt in 1...4 {
                do { outcome = try await self.api.topUpStatus(reference) }
                catch let e as ApiException {
                    if e.status == 404 { self.pendingTopUp.reference = nil } // not ours or already gone: stop asking
                    return // no connection now: the reference is kept and asked again next time
                } catch { return }
                if let o = outcome, TopUps.isFinal(o) { break }
                if attempt < 4 { await self.pause(2.5) }
            }
            guard let o = outcome else { return }
            if TopUps.isFinal(o) { self.pendingTopUp.reference = nil }
            if o.state == .success { self.refreshWallet() }
            if self.current == .topUp && o.state == .success { self.pop() }
            if o.state == .success && self.payingOwed { self.payingOwed = false; self.say("Payment received. Thank you, your trip is paid and you can book again."); return }
            if o.state != .pending { self.payingOwed = false }
            let m = TopUps.message(o)
            self.say("\(m.title). \(m.text)")
        }
    }

    // MARK: trips

    /// The last few different places the rider went, newest first, for one-tap booking from the home screen.
    public var recentPlaces: [Place] {
        var seen = Set<String>()
        var out: [Place] = []
        for h in history where h.status == "TRIP_COMPLETED" {
            guard let drop = h.dropoff, let address = h.dropoffAddress, !address.trimmingCharacters(in: .whitespaces).isEmpty else { continue }
            let key = (address.split(separator: ",").first.map(String.init) ?? address).trimmingCharacters(in: .whitespaces).lowercased()
            if seen.insert(key).inserted { out.append(Place(address: address, point: drop)) }
            if out.count == 3 { break }
        }
        return out
    }

    /// Uploads a new profile photo and shows it. The old one stays on file but is no longer used.
    public func changePhoto(_ data: Data) {
        Task { [weak self] in
            guard let self else { return }
            self.photoBusy = true; self.photoError = nil
            defer { self.photoBusy = false }
            do {
                guard let bytes = self.shrinkPhoto(data) else { throw ApiException(0, nil, "That photo could not be read. Try another.") }
                let id = try await self.api.uploadPhoto(bytes)
                self.profile?.photoId = id
                self.photo = bytes
            } catch let e as ApiException { self.photoError = e.status >= 500 ? "The upload did not work. Please try again." : e.message }
            catch { self.photoError = "That photo could not be used. Try another." }
        }
    }

    public var tripCount: Int { history.filter { $0.status == "TRIP_COMPLETED" }.count }

    public func refreshTrips() {
        tripsLoad.load { [weak self] in
            guard let self else { return }
            self.history = try await self.api.rides(scope: "history")
            self.schedules = try await self.api.schedules().filter { $0.status == "ACTIVE" }
        }
    }

    /// True while the rider is looking at this trip's details or its receipt: loading for it stops once they leave.
    func onTrip(_ id: String) -> Bool { visible && (current == .tripDetails(id) || current == .receipt(id)) }

    public func openTrip(_ id: String) {
        detailRide = nil
        push(.tripDetails(id))
        Task { [weak self] in
            guard let self, let trip = await loadUntilDone(wanted: { [weak self] in self?.onTrip(id) ?? false }, { try await self.api.ride(id) }) else { return }
            self.detailRide = trip
            if trip.status == "TRIP_COMPLETED" { self.loadReceipt(id, known: trip) } // fetched now, so "View receipt" opens it at once
        }
    }

    /// The receipt is saved together with the finished trip, so it is there at once: only the receipt is asked for, the trip itself is
    /// the one already on screen when there is one. A failed request is asked again by itself while the receipt is wanted.
    public func loadReceipt(_ id: String, known: RideView? = nil) {
        if receiptFor != id { receiptTask?.cancel(); receiptTask = nil; receipt = nil; receiptRide = nil; receiptFor = id }
        if let known { receiptRide = known }
        if (receipt != nil && receiptRide != nil) || receiptTask != nil { return } // already here, or already on its way
        let trip = receiptRide ?? (detailRide?.id == id ? detailRide : nil)
        receiptTask = Task { [weak self] in
            guard let self else { return }
            let wanted: @MainActor () -> Bool = { [weak self] in self?.onTrip(id) ?? false }
            async let ride: RideView? = trip == nil ? loadUntilDone(wanted: wanted, { try await self.api.ride(id) }) : trip
            let got = self.receipt == nil ? await loadUntilDone(wanted: wanted, { try await self.api.receipt(id) }) : self.receipt
            let t = await ride
            if self.receiptFor == id && !Task.isCancelled { if let got { self.receipt = got }; if let t { self.receiptRide = t } }
            if self.receiptFor == id { self.receiptTask = nil }
        }
    }

    // MARK: scheduled rides

    private var lagosToday: Date { nigeriaCalendar.startOfDay(for: Date()) }

    public func openSchedule() {
        let tomorrow = nigeriaCalendar.date(byAdding: .day, value: 1, to: lagosToday)
        if schedDate == nil { schedDate = tomorrow }
        if schedFirstDate == nil { schedFirstDate = tomorrow }
        prepareBooking()
        push(.scheduleForm)
    }

    public func toggleDay(_ d: Weekday) { if schedDays.contains(d) { schedDays.remove(d) } else { schedDays.insert(d) } }

    public var scheduleReady: Bool {
        pickup != nil && dropoff != nil && (schedWeekly ? (!schedDays.isEmpty && schedFirstDate != nil) : schedDate != nil)
    }

    /// How many weeks each weekday is booked for: the server allows 12 weeks and 30 waiting rides in all.
    public var scheduleWeeks: Int { schedDays.isEmpty ? 12 : min(12, 30 / schedDays.count) }

    public func reviewSchedule() {
        guard let a = pickup, let b = dropoff else { return }
        route = nil; quotes = [:]
        push(.scheduleConfirm)
        loadQuotes(a, b)
    }

    /// The moment a ride starts: the chosen day at the chosen time, on Nigeria's clock.
    func firstRideAt(_ day: Date) -> Date {
        var c = nigeriaCalendar.dateComponents([.year, .month, .day], from: day)
        c.hour = schedHour; c.minute = schedMinute; c.second = 0
        return nigeriaCalendar.date(from: c) ?? day
    }

    /// The first date on or after `start` that falls on `weekday`.
    func nextOrSame(_ weekday: Weekday, from start: Date) -> Date {
        let cal = nigeriaCalendar
        let gregorian = cal.component(.weekday, from: start) // Sunday = 1 ... Saturday = 7
        let mondayBased = gregorian == 1 ? 7 : gregorian - 1
        let ahead = (weekday.rawValue - mondayBased + 7) % 7
        return cal.date(byAdding: .day, value: ahead, to: cal.startOfDay(for: start)) ?? start
    }

    public func saveSchedule() {
        guard let a = pickup, let b = dropoff, let r = route else { return }
        if schedSaving { return }
        let plan: [(day: Date, weeks: Int?)]
        if !schedWeekly {
            guard let d = schedDate else { return }
            plan = [(d, nil)]
        } else {
            guard let start = schedFirstDate else { return }
            // each chosen weekday starts on its first occurrence on or after the first ride date
            plan = schedDays.sorted { $0.rawValue < $1.rawValue }.map { (nextOrSame($0, from: start), scheduleWeeks) }
        }
        if schedKeys.count != plan.count { schedKeys = plan.map { _ in newIdempotencyKey() } }
        let keys = schedKeys
        schedSaving = true
        Task { [weak self] in
            guard let self else { return }
            defer { self.schedSaving = false }
            do {
                for (i, p) in plan.enumerated() {
                    _ = try await self.api.schedule(key: keys[i], category: self.selectedCategory, method: self.payMethod, from: a.point, fromAddress: a.address, to: b.point, toAddress: b.address,
                                                    distanceM: r.distanceM, durationS: r.durationS, firstPickupIso: isoString(self.firstRideAt(p.day)), weeks: p.weeks)
                }
                self.schedKeys = []
                self.refreshTrips()
                self.dialog = .scheduleDone
            } catch let e as ApiException {
                self.say(e.code == "too_soon" ? "Pick a time at least 30 minutes from now." : words(e, fallback: "We could not save the schedule. Please try again."))
            } catch { self.say("We could not save the schedule. Please try again.") }
        }
    }

    public func finishSchedule() {
        dialog = nil
        clearBooking()
        schedKeys = []
        reset(.main)
        tab = 1
        tripsTab = 1
    }

    public func askCancelSchedule(_ s: ScheduleView) { cancelTarget = s; dialog = .cancelScheduled }

    /// `onlyNext`: cancel just the next ride, or the whole schedule.
    public func cancelScheduled(onlyNext: Bool) {
        guard let s = cancelTarget else { return }
        dialog = nil
        Task { [weak self] in
            guard let self else { return }
            do {
                if onlyNext && s.rides.count > 1 {
                    if let next = s.rides.first(where: { $0.status == "SCHEDULED" }) { try await self.api.cancel(next.rideId, reason: "Cancelled one scheduled ride") }
                } else { try await self.api.cancelSchedule(s.id) }
                self.refreshTrips()
            } catch let e as ApiException { self.say(words(e)) }
            catch { self.say("Something went wrong. Please try again.") }
        }
    }
}
