import Foundation
import NinejaCore

// Choosing the pickup and drop-off, the fare, and asking for the ride.
extension RiderViewModel {
    /// The location button on the map: centre on the rider and use that spot as the pickup.
    public func locateMe() {
        if !location.hasPermission { push(.locationPermission); return }
        location.start()
        focusTick += 1
        guard let here = location.point else { say("We are still finding you. Try again in a moment."); return }
        useAsPickup(here)
    }

    private func useAsPickup(_ here: MapPoint) {
        pickup = Place(address: "Current location", point: here)
        pickupText = "Current location"
        Task { [weak self] in
            if let address = await Geocoding.reverse(here) { self?.pickup = Place(address: address, point: here); self?.pickupText = address }
        }
    }

    /// The pickup defaults to where the phone is. Called when the Where-to screen opens.
    public func prepareBooking() {
        if pickup == nil, let here = location.point { useAsPickup(here) }
        activeField = 1
    }

    /// The rider tapped into a box: that is the one the results, "current location" and "set on map" now apply to.
    public func focusField(_ field: Int) {
        if activeField == field { return }
        activeField = field
        searchJob?.cancel(); suggestions = []; searching = false
        let text = field == 0 ? pickupText : dropoffText
        if text.trimmingCharacters(in: .whitespaces).count >= 3 && (field == 0 ? pickup : dropoff) == nil { onFieldText(field, text) }
    }

    /// What was typed into `before` to make `after`, wherever the cursor was: the common start and end are not part of it.
    func insertedText(before: String, after: String) -> String {
        let b = Array(before), a = Array(after)
        var start = 0
        while start < b.count && start < a.count && b[start] == a[start] { start += 1 }
        var end = 0
        while end < b.count - start && end < a.count - start && b[b.count - 1 - end] == a[a.count - 1 - end] { end += 1 }
        return String(a[start..<(a.count - end)])
    }

    public func onFieldText(_ field: Int, _ typed: String) {
        // A box that already holds a chosen place and gets letters added to the end of it means the rider started a new search:
        // the old address is dropped and only what was typed counts.
        let chosen = field == 0 ? pickup : dropoff
        let before = field == 0 ? pickupText : dropoffText
        let text = (chosen != nil && typed.count > before.count) ? insertedText(before: before, after: typed) : typed
        activeField = field
        if field == 0 { pickupText = text; pickup = nil } else { dropoffText = text; dropoff = nil }
        searchJob?.cancel()
        let query = text.trimmingCharacters(in: .whitespaces)
        if query.count < 3 { suggestions = []; searching = false; return }
        searching = true
        searchJob = Task { [weak self] in
            guard let self else { return }
            await self.pause(0.45) // a short pause after typing
            if Task.isCancelled { return }
            self.searchProblem = nil
            do {
                let found = try await Geocoding.search(query, near: self.location.point)
                if Task.isCancelled { return }
                self.suggestions = found
            } catch let e as ApiException {
                if Task.isCancelled { return }
                self.suggestions = []; self.searchProblem = e.message
            } catch {
                if Task.isCancelled { return }
                self.suggestions = []; self.searchProblem = "Search is not available right now."
            }
            self.searching = false
        }
    }

    public func choosePlace(_ p: Place) {
        suggestions = []
        if activeField == 0 { pickup = p; pickupText = p.address; activeField = 1 } else { dropoff = p; dropoffText = p.address }
        if pickup != nil && dropoff != nil { goToRideSelection() }
    }

    // MARK: set on map

    public func onMapMoved(_ p: MapPoint) {
        // the map settling on a place that was just searched for is not the rider moving the pin: keep its own name
        if previewStart != nil, let shown = mapPinPoint, mapPinAddress != nil, Routing.haversineKm(shown, p) < 0.02 { return }
        previewStart = nil
        mapPinPoint = p
        searchJob?.cancel()
        searchJob = Task { [weak self] in
            guard let self else { return }
            await self.pause(0.9)
            if Task.isCancelled { return }
            let address = await Geocoding.reverse(p)
            if Task.isCancelled { return }
            self.mapPinAddress = address ?? "Pinned location"
        }
    }

    public func confirmMapPin() {
        guard let p = mapPinPoint else { return }
        previewStart = nil; suggestions = []
        let place = Place(address: mapPinAddress ?? "Pinned location", point: p)
        if activeField == 0 { pickup = place; pickupText = place.address } else { dropoff = place; dropoffText = place.address }
        pop() // back to Where to
        if activeField == 0 && dropoff == nil { activeField = 1 } // the pickup is set: the destination is next
        if pickup != nil && dropoff != nil { goToRideSelection() }
    }

    // MARK: promo code

    public func applyPromo() {
        guard let r = route else { return }
        let code = promoText.trimmingCharacters(in: .whitespaces)
        if code.count < 3 { promoMessage = "Enter a promo code."; return }
        let category = selectedCategory
        Task { [weak self] in
            guard let self else { return }
            self.promoChecking = true; self.promoMessage = nil
            defer { self.promoChecking = false }
            do {
                let p = try await self.api.checkPromo(code: code, category: category, distanceM: r.distanceM, durationS: r.durationS)
                self.promo = p; self.promoText = p.code
            } catch let e as ApiException { self.promo = nil; self.promoMessage = words(e, fallback: "We could not check that code. Please try again.") }
            catch { self.promo = nil; self.promoMessage = "We could not check that code. Please try again." }
        }
    }

    public func clearPromo() { promo = nil; promoMessage = nil; promoText = "" }

    /// A code is checked against one category; choosing another one asks again.
    public func chooseCategory(_ c: String) {
        selectedCategory = c
        if promo != nil { let keep = promoText; promo = nil; promoText = keep; applyPromo() }
    }

    // MARK: fares

    public func goToRideSelection() {
        guard let a = pickup, let b = dropoff else { return }
        route = nil; quotes = [:]; quotesError = nil
        if current != .selectRide { push(.selectRide) }
        loadQuotes(a, b)
    }

    func loadQuotes(_ a: Place, _ b: Place) {
        Task { [weak self] in
            guard let self else { return }
            self.quotesLoading = true
            let r = await Routing.routeInfo(from: a.point, to: b.point)
            self.route = r
            let api = self.api
            // No fare came back because of the connection or a busy server: ask again by itself (skeleton rows stay on screen) while the
            // rider is still choosing a ride for these two places. A real "no" from the server is shown at once.
            var results: [String: Quote] = [:]
            var wait: Double = 1.5
            while true {
                var offline = false
                results = [:]
                await withTaskGroup(of: (String, Quote?, Bool).self) { group in
                    for c in self.categories {
                        group.addTask {
                            do { return (c, try await api.quote(category: c, distanceM: r.distanceM, durationS: r.durationS, from: a.point, to: b.point), false) }
                            catch let e as ApiException { return (c, nil, e.status == 0 || e.status >= 500) }
                            catch { return (c, nil, true) }
                        }
                    }
                    for await (c, q, off) in group { if let q { results[c] = q }; if off { offline = true } }
                }
                let stillHere = self.current == .selectRide && self.pickup?.point == a.point && self.dropoff?.point == b.point
                if !results.isEmpty || !offline || !stillHere || !self.visible || Task.isCancelled { break }
                try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000)); wait = min(wait * 2, 15)
            }
            self.quotes = results
            self.quotesError = results.isEmpty ? "Fares are not available for this trip right now." : nil
            if self.quotes[self.selectedCategory] == nil { self.selectedCategory = self.categories.first { self.quotes[$0] != nil } ?? "regular" }
            self.quotesLoading = false
        }
        refreshWallet()
    }

    /// Wallet rides hold the top of the fare range, so the rider must have at least that much free.
    public func requestRide() {
        guard let a = pickup, let b = dropoff, let q = quotes[selectedCategory] else { return }
        if payMethod == "wallet" && (wallet == nil || wallet!.availableKobo < q.highKobo) { push(.walletHold); return }
        if requesting { return }
        requesting = true // set now: a second tap before the task starts must find the first one running
        Task { [weak self] in
            guard let self else { return }
            defer { self.requesting = false }
            let key = self.rideKey ?? { let k = newIdempotencyKey(); self.rideKey = k; return k }()
            do {
                _ = try await self.loading.run("Please wait while we find you a driver...") {
                    let id: String
                    do {
                        id = try await self.api.requestRide(key: key, quoteId: q.id, category: self.selectedCategory, method: self.payMethod, from: a.point, fromAddress: a.address, to: b.point, toAddress: b.address, promoCode: self.promo?.code)
                    } catch let e as ApiException {
                        if e.code != "quote_invalid" { throw e }
                        // The quote only lasts five minutes: take a fresh one and try again once.
                        let r: RouteInfo
                        if let known = self.route { r = known } else { r = await Routing.routeInfo(from: a.point, to: b.point) }
                        let fresh = try await self.api.quote(category: self.selectedCategory, distanceM: r.distanceM, durationS: r.durationS, from: a.point, to: b.point)
                        let newKey = newIdempotencyKey()
                        self.rideKey = newKey
                        id = try await self.api.requestRide(key: newKey, quoteId: fresh.id, category: self.selectedCategory, method: self.payMethod, from: a.point, fromAddress: a.address, to: b.point, toAddress: b.address, promoCode: self.promo?.code)
                    }
                    self.rideKey = nil
                    self.startWatching(id)
                    // leave the booking screens behind: the ride screens take over
                    self.reset(.main)
                    self.tab = 0
                }
            } catch let e as ApiException {
                if e.status == 402 { self.push(.walletHold) } else { self.say(words(e, fallback: "We could not request a ride. Please try again.")) }
            } catch { self.say("We could not request a ride. Please try again.") }
        }
    }

    public func clearBooking() {
        promo = nil; promoText = ""; promoMessage = nil; pickup = nil; dropoff = nil; pickupText = ""; dropoffText = ""
        suggestions = []; route = nil; quotes = [:]; rideKey = nil
    }

    /// Books to a place picked on the home screen: straight to the ride options when the pickup is known, else to "Plan your ride".
    public func bookTo(_ place: Place) {
        prepareBooking()
        activeField = 1
        dropoff = place; dropoffText = place.address
        if pickup != nil { goToRideSelection() } else { activeField = 0; push(.whereTo) }
    }

    /// A quick action: start booking with this kind of ride already chosen.
    public func bookCategory(_ code: String) {
        selectedCategory = code
        prepareBooking(); push(.whereTo)
    }
}
