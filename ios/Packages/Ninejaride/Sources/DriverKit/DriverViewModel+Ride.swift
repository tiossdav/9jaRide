import Foundation
import NinejaCore

// Going online, offers, and the ride from pickup to the end of the trip.
extension DriverViewModel {
    // MARK: sharing and going online

    /// Starts the phone's position sharing and the booking watcher. False when location is not allowed.
    @discardableResult
    func beginSharing(takeOver: Bool = false) -> Bool {
        guard platform.locationAuth == .always || platform.locationAuth == .whileUsing else { return false }
        sharing.start(takeOver: takeOver)
        platform.startSharing { [weak self] fix in self?.sharing.accept(fix) }
        platform.setTripPrecision(isTripPhase(phase))
        sharing.setTripMode(isTripPhase(phase))
        location.stop() // the sharing readings feed the map while online
        return true
    }

    func stopSharingNow() {
        platform.stopSharing()
        sharing.stop()
        platform.stopBookingAlert()
    }

    func isTripPhase(_ p: Phase) -> Bool { p == .toPickup || p == .waiting || p == .inTrip }

    /// Changes the phase, and keeps the booking ring and the sharing precision in step with it: the ring sounds for as long as an offer is on screen and stops the
    /// moment it is answered or runs out; on a trip the position is asked for fast and exactly, otherwise slowly and cheaply.
    func go(_ p: Phase) {
        phase = p
        if p == .offer { platform.startBookingAlert(rideId: offer.rideId.isEmpty ? offer.code : offer.rideId, riderName: offer.rider.name, pickup: offer.pickup, seconds: offerSeconds) }
        else { platform.stopBookingAlert() }
        platform.setTripPrecision(isTripPhase(p))
        sharing.setTripMode(isTripPhase(p))
    }

    func wentOnline(_ on: Bool) {
        if on {
            // "Online" means this phone is sharing its position. No permission, no online.
            if !beginSharing(takeOver: true) { online = false; dialog = .locationDenied; return }
            Task { [weak self, api] in // this phone takes over from any other with the account
                do { try await api.claimOnline() } catch let e as ApiException where e.code == "wallet_too_low" {
                    // the wallet holds less than the minimum: the server will not send trips, so the app must not look online either
                    await MainActor.run {
                        guard let self, self.online else { return }
                        self.wentOnline(false)
                        self.say("Top up to go online", e.message)
                    }
                    if let w = try? await api.wallet() { await MainActor.run { self?.walletKobo = w.balanceKobo; if let m = w.minimumKobo { self?.walletMinimumKobo = m } } }
                } catch { }
            }
            online = true
            startRideLoop()
        } else {
            stopSharingNow()
            Task { [api] in try? await api.releaseOnline() }
            online = false
            destinationMode.active = nil // the server ends it too when the driver goes offline
            pollJob?.cancel()
            if current == .main { location.start() }
        }
    }

    /// The server says this phone cannot be online (another phone took over, no usable vehicle, an agreement to accept): show offline, with the reason.
    func sharingStopped(_ reason: String) {
        online = false
        destinationMode.active = nil
        platform.stopSharing()
        platform.stopBookingAlert()
        say("You are offline", reason)
        sharingStatus.stoppedReason = nil
    }

    /// The booking watcher heard the server hold an offer for this driver (or none).
    func offerArrived(_ o: ServerOffer?) {
        guard let o else { lastOfferShown = nil; return }
        if online && phase == .none && o.rideId != lastOfferShown && o.secondsLeft > 2 { lastOfferShown = o.rideId; showRealOffer(o) }
        // near the end of a trip the server may offer one more ride, to start after this one
        else if online && phase == .inTrip && nextTrip == nil && nextOffer == nil && o.rideId != realRideId && o.rideId != lastOfferShown && o.secondsLeft > 2 { lastOfferShown = o.rideId; showNextOffer(o) }
    }

    // MARK: the ride loop

    /// While online: pick up a ride already in progress, then keep watching the ride. (Offers arrive from the background watcher.)
    func startRideLoop() {
        pollJob?.cancel()
        pollJob = Task { [weak self] in
            if let self, let r = (try? await self.api.activeRide()) ?? nil { self.restoreRide(r); self.resumePendingEnd(r.rideId) } else { self?.defaults.removeObject(forKey: "pending_end") }
            while !Task.isCancelled {
                guard let self else { return }
                do { try await self.watchRide() } catch let e as ApiException {
                    if e.status == 401 || e.status == 403 { return } // signed out or suspended: stop asking
                } catch {}
                await self.pause(self.phase == .none ? 30 : 4) // only a ride in progress needs watching
            }
        }
    }

    /// One look at the ride in progress. While the driver is on the way, waiting for the rider, or on the trip, it sees whether the ride is still on, and whether the
    /// rider changed the drop-off (the screens, route and fare follow it, and a notice tells the driver).
    func watchRide() async throws {
        switch phase {
        case .toPickup, .waiting:
            if let r = try await api.activeRide() {
                destination.observe(version: r.destinationVersion, changes: r.destinationChange.map { [$0] } ?? []); applyDestination(r)
            } else {
                // The rider cancelled (or the ride ended some other way): nothing left to do here.
                rideJob?.cancel(); clearRide(); realRideId = nil; go(.none)
                say("Ride cancelled", "The rider cancelled this ride.")
            }
        case .inTrip:
            if let r = try await api.activeRide() { destination.observe(version: r.destinationVersion, changes: r.destinationChange.map { [$0] } ?? []); applyDestination(r); nextTrip = r.nextTrip; safetyCheckOpen = r.safetyCheckOpen; stopoverAvailable = r.stopoverAvailable; stopover = r.stopover }
        default: break
        }
    }

    /// A push said the rider changed the drop-off: look at the ride now, instead of at the next turn of the loop above.
    public func rideEventArrived() {
        guard phase != .none else { return }
        Task { [weak self] in try? await self?.watchRide() }
    }

    func kmToMinutes(_ km: Double?) -> Int { km.map { max(1, Int(($0 / 25.0 * 60).rounded())) } ?? 0 }

    public func sendFlag() {
        guard let id = realRideId else { return }
        let reason = flagReason, note = flagNote
        flagOpen = false; flagNote = ""
        server("Could not send the flag") { [weak self] in
            guard let self else { return }
            try await self.api.flagRider(id, reason: reason, note: note)
            await MainActor.run { self.say("Thank you", "The support team has been told. The rider is not told.") }
        }
    }

    public func startStopover() {
        guard let id = realRideId else { return }
        server("Could not start the stopover") { [weak self] in
            guard let self else { return }
            try await self.api.startStopover(id)
            let r = try await self.api.activeRide()
            await MainActor.run { self.stopover = r?.stopover }
        }
    }

    public func resumeTrip() {
        guard let id = realRideId else { return }
        server("Could not resume the trip") { [weak self] in
            guard let self else { return }
            try await self.api.endStopover(id)
            await MainActor.run { self.stopover = nil }
        }
    }

    public func answerSafety(ok: Bool) {
        guard let id = realRideId else { return }
        safetyCheckOpen = false
        Task { [api] in try? await api.answerSafetyCheck(id, ok: ok) }
        if !ok { say("The team has been told", "We have been told you need help. If you are in danger, use the SOS button now.") }
    }

    func showNextOffer(_ o: ServerOffer) {
        nextOffer = o; nextOfferSeconds = o.secondsLeft
        platform.startBookingAlert(rideId: o.rideId, riderName: o.riderName, pickup: o.pickupAddress ?? "Pickup point", seconds: o.secondsLeft)
        nextOfferJob?.cancel()
        nextOfferJob = Task { [weak self] in
            while let me = self, me.nextOfferSeconds > 0, me.nextOffer?.rideId == o.rideId {
                await me.pause(1)
                if Task.isCancelled { return }
                me.nextOfferSeconds -= 1
            }
            if let me = self, me.nextOffer?.rideId == o.rideId { me.closeNextOffer() } // not answered in time: the server moves on to another driver
        }
    }

    func closeNextOffer() { nextOfferJob?.cancel(); nextOffer = nil; platform.stopBookingAlert() }

    public func acceptNextTrip() {
        guard let o = nextOffer else { return }
        closeNextOffer()
        Task { [weak self] in
            guard let self else { return }
            do {
                _ = try await self.loading.run("Please wait while the ride is being accepted...") {
                    if try await self.api.accept(o.rideId) { self.nextTrip = try? await self.api.activeRide()?.nextTrip }
                    else { self.say("Too late", "That ride was taken or timed out.") }
                }
            } catch let e as ApiException { self.say("Could not accept", e.status >= 500 ? "Something went wrong. Please try again." : e.message) }
            catch { self.say("Could not accept", "Something went wrong. Please try again.") }
        }
    }

    public func declineNextTrip() {
        guard let o = nextOffer else { return }
        closeNextOffer()
        server("Could not decline") { [api] in try await api.decline(o.rideId) }
    }

    func showRealOffer(_ o: ServerOffer) {
        realRideId = o.rideId
        offer = RideOffer(code: o.code, category: o.category, payment: o.paymentMethod == "wallet" ? "Wallet" : "Cash", pickupKm: o.pickupKm ?? 0, pickupMin: kmToMinutes(o.pickupKm), fare: o.expectedKobo ?? 0,
                          pickup: o.pickupAddress ?? "Pickup point", dropoff: o.dropoffAddress ?? "Destination", rider: Rider(name: o.riderName), rideId: o.rideId)
        pickupPoint = o.pickup; dropoffPoint = o.dropoff
        carPoint = devicePoint
        offerSeconds = o.secondsLeft
        routeToPickup = []; routeTrip = []
        Task { [weak self] in
            guard let self else { return }
            self.routeTrip = await Routing.route(from: o.pickup, to: o.dropoff)
        }
        if let from = devicePoint { Task { [weak self] in self?.routeToPickup = await Routing.route(from: from, to: o.pickup) } }
        go(.offer)
        rideJob?.cancel()
        rideJob = Task { [weak self] in
            while let me = self, me.offerSeconds > 0, me.phase == .offer {
                await me.pause(1)
                if Task.isCancelled { return }
                me.offerSeconds -= 1
            }
            if let me = self, me.phase == .offer { me.go(.none); me.realRideId = nil } // not answered in time: the server moves to the next driver
        }
    }

    /// The app was closed or restarted mid-ride: show the screen the ride is up to.
    func restoreRide(_ r: ServerRide) {
        realRideId = r.rideId
        offer = RideOffer(code: r.code, category: r.category, payment: r.paymentMethod == "wallet" ? "Wallet" : "Cash", pickupKm: 0, pickupMin: 0, fare: r.expectedKobo ?? 0,
                          pickup: r.pickupAddress ?? "Pickup point", dropoff: r.dropoffAddress ?? "Destination", rider: Rider(name: r.riderName), rideId: r.rideId)
        pickupPoint = r.pickup; dropoffPoint = r.dropoff
        Task { [weak self] in
            guard let self else { return }
            self.routeTrip = await Routing.route(from: r.pickup, to: r.dropoff)
        }
        switch r.status {
        case "DRIVER_ASSIGNED": beginPickupLeg()
        case "DRIVER_ARRIVED": beginWaiting() // nothing is recorded while waiting at the pickup: recording starts when the trip begins
        default: beginTripLeg(); recorder.startIfAllowed(rideId: r.rideId)
        }
    }

    func beginPickupLeg() {
        go(.toPickup)
        startChat()
        if let from = devicePoint { Task { [weak self] in guard let self else { return }; self.routeToPickup = await Routing.route(from: from, to: self.pickupPoint) } }
        rideJob?.cancel()
        etaMin = nil; remainingM = nil; pickupTravelledM = 0; tripTravelledM = 0
        legRoute = []; legSteps = []; nextTurn = nil; offRoad = 0
        rideJob = Task { [weak self] in
            var tick = 0
            while let me = self, me.phase == .toPickup, !Task.isCancelled {
                me.followRoad()
                if tick % 8 == 0 { await me.refreshProgress() }
                tick += 1
                await me.pause(1)
            }
        }
    }

    /// Asks the server how far this phone has driven (it keeps the count from the GPS readings, ignoring wild ones) and works out the time and distance left to
    /// wherever the driver is heading. If the server noticed the arrival at the pickup, the screen follows.
    func refreshProgress() async {
        if let ride = (try? await api.activeRide()) ?? nil {
            pickupTravelledM = ride.pickupTravelledM; tripTravelledM = ride.tripTravelledM
            if phase == .inTrip && ride.tripTravelledM > 0 { tripKm = Double(ride.tripTravelledM) / 1000.0 } // the server's count is the one used
            if phase == .toPickup && ride.status == "DRIVER_ARRIVED" { beginWaiting(); return }
        }
        if legRoute.isEmpty || Date().timeIntervalSince(legRouteAt) > 30 { await reroute() }
    }

    /// Fetches a fresh road from where the driver is now.
    func reroute() async {
        if rerouting { return }
        guard let me = devicePoint else { return }
        rerouting = true
        defer { rerouting = false }
        let target = phase == .toPickup ? pickupPoint : dropoffPoint
        let info = await Routing.routeInfo(from: me, to: target, withSteps: true)
        legRoute = info.points; legSteps = info.steps; legDurationS = info.durationS; legLengthM = RouteProgress.lengthM(info.points); legRouteAt = Date()
        offRoad = 0
        followRoad()
    }

    /// Once a second: puts the car on the road, draws only the road still ahead, and works out the time and distance left from it. A driver who leaves the road
    /// for a few readings in a row gets a new route from where they are.
    func followRoad() {
        guard let me = devicePoint else { return }
        guard let fix = RouteProgress.locate(legRoute, me) else { moveCar(me); return }
        if fix.offRouteM > RouteProgress.offRouteM {
            offRoad += 1
            moveCar(me) // show where the car really is while a new route comes
            if offRoad >= 3 { Task { [weak self] in await self?.reroute() } }
            return
        }
        offRoad = 0
        moveCar(fix.onRoad)
        remainingM = Int(fix.remainingM)
        nextTurn = RouteProgress.nextTurn(route: legRoute, steps: legSteps, car: fix.onRoad)
        etaMin = RouteProgress.minutesLeft(routeDurationS: legDurationS, routeLengthM: legLengthM, remainingM: fix.remainingM)
        if phase == .toPickup { routeToPickup = fix.ahead } else { routeTrip = fix.ahead }
    }

    /// Slides the car to its new place over about a second instead of jumping.
    func moveCar(_ to: MapPoint) {
        let from = carPoint
        glide?.cancel()
        guard let from, Routing.haversineKm(from, to) <= 0.3 else { carPoint = to; return }
        glide = Task { [weak self] in
            for i in 1...4 {
                guard let me = self, !Task.isCancelled else { return }
                me.carPoint = MapPoint(from.lat + (to.lat - from.lat) * Double(i) / 4.0, from.lng + (to.lng - from.lng) * Double(i) / 4.0)
                await me.pause(0.22)
            }
        }
    }

    func beginWaiting() {
        waitingSeconds = 0
        go(.waiting)
        startChat()
        rideJob?.cancel()
        rideJob = Task { [weak self] in
            while let me = self, me.phase == .waiting, !Task.isCancelled { await me.pause(1); if Task.isCancelled { return }; me.waitingSeconds += 1 }
        }
    }

    func beginTripLeg() {
        tripSeconds = 0; tripKm = 0; stopReason = nil; etaMin = nil; remainingM = nil
        legRoute = []; legSteps = []; nextTurn = nil; offRoad = 0
        tripStartedPoint = devicePoint
        go(.inTrip)
        startChat()
        rideJob?.cancel()
        rideJob = Task { [weak self] in
            var last = self?.devicePoint
            var tick = 0
            while let me = self, me.phase == .inTrip, !Task.isCancelled {
                await me.pause(1)
                if Task.isCancelled { return }
                me.tripSeconds += 1
                if let now = me.devicePoint {
                    // distance really driven, from the phone's own readings; tiny moves are GPS noise and a sudden leap is not a car
                    if let l = last { let d = Routing.haversineKm(l, now); if d > 0.008 && d < 0.2 { me.tripKm += d; last = now } else if d >= 0.2 { last = now } } else { last = now }
                }
                me.followRoad()
                if tick % 8 == 0 { await me.refreshProgress() }
                tick += 1
            }
        }
    }

    func clearRide() {
        recorder.stop(); carPoint = nil; routeToPickup = []; routeTrip = []; nextTurn = nil
        stopChat(); destination.clear()
    }

    // MARK: talking to the rider of the trip in progress

    func startChat() {
        guard let id = realRideId else { return }
        chatRideBox.value = id; chat.start(id)
        Task { [weak self] in
            guard let self, let r = (try? await self.api.activeRide()) ?? nil, r.rideId == id else { return }
            self.riderPhone = r.riderPhone
        }
    }

    func stopChat() { chat.stop(); chatOpen = false; chatRideBox.value = nil; riderPhone = nil }

    // MARK: the rider changing the drop-off during the trip

    func destinationChanged() {
        Task { [weak self] in
            guard let self, let r = (try? await self.api.activeRide()) ?? nil else { return }
            self.applyDestination(r)
        }
    }

    /// The server's view of the ride: if the rider changed the destination, the screens, route and fare follow it.
    func applyDestination(_ r: ServerRide) {
        if r.rideId != realRideId { return }
        let moved = Routing.haversineKm(dropoffPoint, r.dropoff) > 0.01
        if let fare = r.expectedKobo, fare != offer.fare { offer.fare = fare }
        if !moved { return }
        dropoffPoint = r.dropoff
        offer.dropoff = r.dropoffAddress ?? offer.dropoff
        legRoute = []; legSteps = []; nextTurn = nil; legRouteAt = .distantPast
        Task { [weak self] in
            guard let self else { return }
            self.routeTrip = await Routing.route(from: self.devicePoint ?? self.pickupPoint, to: r.dropoff)
        }
    }

    // MARK: answering

    /// Runs a call to the server for the driver; a refusal is shown as a short notice instead of silently doing nothing.
    func server(_ failTitle: String, wait: String = "Please wait...", _ block: @escaping () async throws -> Void) {
        Task { [weak self] in
            guard let self else { return }
            do { _ = try await self.loading.run(wait) { try await block() } }
            catch let e as ApiException { self.say(failTitle, e.status >= 500 ? "Something went wrong. Please try again." : e.message) }
            catch { self.say(failTitle, "Something went wrong. Please try again.") }
        }
    }

    public func decline() {
        rideJob?.cancel(); clearRide(); go(.none)
        if let id = realRideId { realRideId = nil; server("Could not decline") { [api] in try await api.decline(id) } }
    }

    public func accept() {
        guard let id = realRideId else { return }
        Task { [weak self] in
            guard let self else { return }
            do {
                _ = try await self.loading.run("Please wait while the ride is being accepted...") {
                    if try await self.api.accept(id) { self.beginPickupLeg() }
                    else { self.rideJob?.cancel(); self.clearRide(); self.realRideId = nil; self.go(.none); self.say("Too late", "That ride was taken or timed out.") }
                }
            } catch let e as ApiException { self.say("Could not accept", e.status >= 500 ? "Something went wrong. Please try again." : e.message) }
            catch { self.say("Could not accept", "Something went wrong. Please try again.") }
        }
    }

    public func arrived() {
        guard let id = realRideId else { return }
        server("Could not update") { [weak self] in
            guard let self else { return }
            try await self.api.arrive(id)
            await MainActor.run { self.beginWaiting() }
        }
    }

    public func noShow() { giveUp("Rider did not show up") }
    public func cancelTrip() { giveUp(nil) }

    private func giveUp(_ reason: String?) {
        guard let id = realRideId else { return }
        server("Could not cancel") { [weak self] in
            guard let self else { return }
            try await self.api.cancelRide(id, reason: reason)
            await MainActor.run { self.rideJob?.cancel(); self.clearRide(); self.realRideId = nil; self.go(.none) }
        }
    }

    public func startTrip() {
        guard let id = realRideId else { return }
        server("Could not start", wait: "Please wait while the trip is being started...") { [weak self] in
            guard let self else { return }
            try await self.api.startTrip(id)
            await MainActor.run { self.beginTripLeg(); self.recorder.startIfAllowed(rideId: id) }
        }
    }

    public func endTrip() {
        guard let id = realRideId, !endPending else { return }
        endTappedAt = Int64(Date().timeIntervalSince1970 * 1000); endAttempts = []
        let distance = Int((tripKm * 1000).rounded()), secs = tripSeconds, waiting = waitingSeconds
        Task { [weak self] in
            guard let self else { return }
            do { _ = try await self.loading.run("Please wait while the trip is being completed...") { try await self.sendEnd(id, distance, secs, waiting) } }
            catch let e as ApiException {
                if e.isNetwork { self.endAttempts.append(Int64(Date().timeIntervalSince1970 * 1000)); self.keepTryingToEnd(id, distance, secs, waiting) }
                else { self.say("Could not end the trip", e.status >= 500 ? "Something went wrong. Please try again." : e.message) }
            } catch { self.say("Could not end the trip", "Something went wrong. Please try again.") }
        }
    }

    /// The tap is kept (and written down, in case the app is closed) and sent again every few seconds until it gets through.
    func keepTryingToEnd(_ id: String, _ distance: Int, _ secs: Int, _ waiting: Int) {
        endPending = true
        defaults.set("\(id)|\(distance)|\(secs)|\(waiting)|\(endTappedAt)|\(endAttempts.map(String.init).joined(separator: ","))", forKey: "pending_end")
        endRetryJob?.cancel()
        endRetryJob = Task { [weak self] in
            while let me = self, me.endPending, !Task.isCancelled {
                await me.pause(8)
                if Task.isCancelled { return }
                do { try await me.sendEnd(id, distance, secs, waiting) }
                catch let e as ApiException {
                    if e.isNetwork { me.endAttempts.append(Int64(Date().timeIntervalSince1970 * 1000)) }
                    else { me.endPending = false; me.defaults.removeObject(forKey: "pending_end"); me.say("Could not end the trip", e.message) }
                } catch {}
            }
        }
    }

    /// The app was closed with an End trip still waiting to be sent: carry on sending it for the trip that is still open.
    func resumePendingEnd(_ rideId: String) {
        guard let parts = defaults.string(forKey: "pending_end")?.components(separatedBy: "|"), parts.count >= 5, parts[0] == rideId else { defaults.removeObject(forKey: "pending_end"); return }
        endTappedAt = Int64(parts[4]) ?? Int64(Date().timeIntervalSince1970 * 1000)
        endAttempts = parts.count > 5 ? parts[5].split(separator: ",").compactMap { Int64($0) } : []
        keepTryingToEnd(rideId, Int(parts[1]) ?? 0, Int(parts[2]) ?? 0, Int(parts[3]) ?? 0)
    }

    private func sendEnd(_ id: String, _ distance: Int, _ secs: Int, _ waiting: Int) async throws {
            await self.sharing.sendSavedReadings() // the whole route first, then the end of the trip
            let fare = try await self.api.completeTrip(id, distanceM: distance, durationS: secs, waitingS: waiting, endedAt: endTappedAt, attempts: endAttempts)
            await MainActor.run {
                if let w = fare.walletKobo { self.walletKobo = w }; if let m = fare.minimumWalletKobo { self.walletMinimumKobo = m } // a cash trip's commission can take it below the minimum
                self.endPending = false; self.endRetryJob?.cancel(); self.defaults.removeObject(forKey: "pending_end")
                self.rideJob?.cancel()
                self.recorder.stop() // the trip is over: the audio stops here
                let rate = fare.serviceRatePercent ?? (fare.totalKobo > 0 ? Int((Double(fare.commissionKobo) * 100.0 / Double(max(1, fare.totalKobo - fare.taxKobo))).rounded()) : 0)
                self.receipt = FareReceipt(lines: fare.lines.map { FareLine(label: $0.label, amount: $0.amount) }, total: fare.totalKobo, serviceCharge: fare.commissionKobo, earn: fare.driverEarnKobo,
                                           serviceRatePercent: rate, vehicleDeduction: fare.vehicleDeductionKobo, vehicleSharePercent: Int(self.vehicleTerms?.percent ?? 0), vehicle: fare.vehicle)
                self.paidByWallet = fare.paymentMethod == "wallet"
                self.paymentConfirmed = fare.paymentStatus == "PAID"
                self.go(.collect)
                self.loadAccount() // today's earnings, the trip list and the wallet now include this trip
                self.destinationMode.active = nil; self.loadDestinationMode() // a finished trip ends Preferred Route: another use is needed for the next one
            }
    }

    /// The server settled the trip when it ended, so this just moves on to the trip-complete page. (Riders rate drivers; drivers do not rate riders.)
    public func cashCollected() { go(.complete) }

    public func finishRide() {
        clearRide()
        realRideId = nil
        go(.none)
        tab = .home
        closeNextOffer()
        // A ride was waiting behind this trip: the server made it the current one when this ended, so go straight to it
        if nextTrip != nil {
            nextTrip = nil
            Task { [weak self] in if let r = (try? await self?.api.activeRide()) ?? nil { self?.restoreRide(r) } }
        }
    }

    // MARK: SOS

    public func askSos() { dialog = .sos }

    public func sendSos() {
        dialog = nil
        phaseBeforeSos = phase
        sosSteps = 1
        sosAdmin = nil
        go(.sosSent)
        sosJob?.cancel()
        sosJob = Task { [weak self] in
            guard let self else { return }
            // Each step is ticked only when it has really happened. "Admin has acknowledged" is not ticked here, because nothing tells this phone when staff
            // acknowledge; it stays as a plain note instead of pretending.
            do {
                try await self.api.sos(key: newIdempotencyKey(), at: self.devicePoint ?? (self.realRideId != nil ? self.pickupPoint : nil))
                self.sosSteps = 2
            } catch { self.say("The alert could not be sent", "Call 112 now.") }
        }
    }

    public func cancelSos() {
        sosJob?.cancel()
        go(phaseBeforeSos == .sosSent ? .none : phaseBeforeSos)
    }
}
