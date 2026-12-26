import Foundation
import NinejaCore

// The ride in progress: following it, the live route, cancelling, rating, SOS.
extension RiderViewModel {
    func resumeRide() {
        Task { [weak self] in
            guard let self, let id = (try? await self.api.activeRideId()) ?? nil else { return }
            self.startWatching(id)
        }
    }

    /// Whether the app is on screen. The phone's GPS and the live position of the car are only used while it is.
    public func onVisible(_ v: Bool) {
        visible = v
        visibleBox.value = v
        if v { loadHomeCards() }
        if v && api.session != nil { checkTopUp(); refreshOwed() }
        if v && api.session != nil { // a list that stopped trying while the app was away starts again
            if !walletLoad.loaded { refreshWallet() }; if !tripsLoad.loaded { refreshTrips() }; if !inboxLoad.loaded { refreshInbox() }
        }
        if v { if api.session != nil && location.hasPermission { location.start() } } else { location.stop() }
        if v { rewatchRide() }
    }

    private static let finishedStatuses: Set<String> = ["TRIP_COMPLETED", "NO_DRIVER_FOUND", "CANCELLED_BY_RIDER", "CANCELLED_BY_DRIVER", "CANCELLED_BY_SYSTEM"]

    /// The phone may have been asleep with the held request dead on the line: when the app comes back, the ride is asked for afresh at once.
    /// A pull down on the trip screen: ask for the ride afresh now.
    public func refreshRide() { rewatchRide() }

    func rewatchRide() {
        guard api.session != nil, let r = ride, !Self.finishedStatuses.contains(r.status) else { return }
        startWatching(r.id)
    }

    /// The "For you" cards. Starts with a built-in set so the home screen is never bare, and is replaced by what staff have set up.
    func loadHomeCards() {
        if api.session == nil || Date().timeIntervalSince(homeCardsAt) < 120 { return }
        homeCardsAt = Date()
        Task { [weak self] in
            guard let self, let cards = try? await self.api.homeCards(), !cards.isEmpty else { return }
            self.homeCards = cards
        }
    }

    func stopHelpers() { carJob?.cancel(); clockJob?.cancel() }

    /// Follows a ride until it ends. Three light jobs instead of one busy one:
    ///  - the ride's status is asked for with the server holding the answer until it changes (about three requests a minute, and a change such as
    ///    "driver arrived" is heard at once);
    ///  - the car's position is fetched every 5 s, only while the app is on screen and the car is on its way;
    ///  - the search clock counts in memory, with no network at all.
    /// It survives the screen changing and stops on a terminal state.
    public func startWatching(_ id: String) {
        pollJob?.cancel(); carJob?.cancel(); clockJob?.cancel()
        searchSeconds = 0
        lastAnswerAt = Date(); rideStale = false
        pollJob = Task { [weak self] in
            var seen: String?
            var seenDest: String?
            while !Task.isCancelled {
                guard let self else { return }
                do {
                    let r = try await self.api.ride(id, waitFor: seen, waitSeconds: 20, dest: seenDest)
                    if Task.isCancelled { return }
                    self.ride = r
                    self.lastAnswerAt = Date(); self.rideStale = false
                    seenDest = r.destinationVersion
                    self.destination.observe(version: r.destinationVersion, changes: r.destinationChanges)
                    // chat is open from the moment a driver is on the way until the trip ends
                    if self.watchedStatuses.contains(r.status) && r.driver != nil { self.chatRideBox.value = r.id; self.chat.start(r.id) } else { self.chat.stop(); self.chatOpen = false }
                    seen = r.status
                    switch r.status {
                    case "TRIP_COMPLETED":
                        self.destination.clear(); self.stopHelpers(); self.tripDone = r; self.ratingSent = r.myRating != nil
                        self.refreshWallet(); self.refreshTrips(); return
                    case "NO_DRIVER_FOUND":
                        self.stopHelpers(); self.dialog = .noDriver; self.refreshTrips(); return
                    case "CANCELLED_BY_RIDER", "CANCELLED_BY_DRIVER", "CANCELLED_BY_SYSTEM":
                        self.stopHelpers()
                        if r.status != "CANCELLED_BY_RIDER" { self.say(r.status == "CANCELLED_BY_DRIVER" ? "Your driver cancelled this ride." : "This ride was cancelled.") }
                        self.endRide(); self.refreshTrips(); return
                    default: break
                    }
                } catch {
                    if Task.isCancelled { return }
                    if let e = error as? ApiException, e.status == 404 { self.stopHelpers(); self.endRide(); return }
                    await self.pause(5) // a dropped connection is not the end of the ride: try again shortly
                }
            }
        }
        carJob = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                let r = self.ride
                if self.visible, let r, self.watchedStatuses.contains(r.status) {
                    if let ans = try? await self.api.driverLocation(id) {
                        self.pickupTravelledM = ans.pickupTravelledM; self.tripTravelledM = ans.tripTravelledM; self.runningFareKobo = ans.runningFareKobo ?? self.runningFareKobo
                        if let fix = ans.fix { self.carAtMs = fix.atMs; await self.followRoad(r, fix.point) }
                        // The driver's phone has stopped reporting: the rider's phone reports its own position every 45 seconds, until the driver's is back
                        if ans.shareYourLocation { await self.shareMyLocation(id) }
                        self.safetyCheckOpen = ans.safetyCheckOpen
                        self.stopover = ans.stopover
                    }
                    self.nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                    await self.updateEtas(r)
                }
                await self.pause(r == nil ? 1 : (r?.status == "DRIVER_ARRIVED" ? 10 : 5))
            }
        }
        clockJob = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                let r = self.ride
                if self.visible, let r, r.status == "SEARCHING_DRIVER" || r.status == "REQUESTED" {
                    let started = parseIso(r.createdAt) ?? Date()
                    self.searchSeconds = max(0, Int(Date().timeIntervalSince(started)))
                }
                self.rideStale = self.visible && self.ride.map { !Self.finishedStatuses.contains($0.status) } == true && Date().timeIntervalSince(self.lastAnswerAt) > 25
                // A held request is answered at least every 20 s: no answer for 40 s means the line died (asleep, lost signal). Ask again.
                if self.visible, let r, !Self.finishedStatuses.contains(r.status), Date().timeIntervalSince(self.lastAnswerAt) > 40 { self.rewatchRide(); return }
                await self.pause(1)
            }
        }
    }

    // MARK: the live route: the road the driver is following, as last fetched, for the part of the ride in progress

    /// A leg is the road for one part of one ride to one destination: a changed drop-off is a new leg.
    func legKey(_ r: RideView) -> String { "\(r.id):\(r.status):\(r.dropoff.lat),\(r.dropoff.lng)" }

    /// Fetches the road from the car to where it is heading: when the leg starts, after the driver leaves it, and every 30 s for traffic.
    public func stopoverNo() {
        guard let id = ride?.id, let s = stopover else { return }
        stopover = StopoverView(startedAtMs: s.startedAtMs, ratePerMinuteKobo: s.ratePerMinuteKobo, riderSaidNo: true)
        Task { [api] in try? await api.stopoverNo(id) }
    }

    public func answerSafety(ok: Bool) {
        guard let id = ride?.id else { return }
        safetyCheckOpen = false
        Task { [api] in try? await api.answerSafetyCheck(id, ok: ok) }
        if !ok { say("We have told the team you need help. If you are in danger, use the SOS button now.") }
    }

    /// At most one reading every 45 seconds, and only because the server asked for it.
    func shareMyLocation(_ rideId: String) async {
        guard Date().timeIntervalSince(lastSharedAt) >= 45, let here = location.point else { return }
        lastSharedAt = Date()
        try? await api.sendMyLocation(rideId, here)
    }

    func updateEtas(_ r: RideView, force: Bool = false) async {
        let now = Date()
        let leg = legKey(r)
        if !force && legFor == leg && now.timeIntervalSince(etaAt) < 30 { return }
        etaAt = now
        if r.status == "DRIVER_ARRIVED" { driverEtaMin = nil; toPickupM = nil; pickupRoute = []; legRoute = []; legFor = leg; return }
        guard let d = carTarget ?? driverPoint ?? (r.status == "IN_TRANSIT" ? r.pickup : nil) else { return }
        let to = r.status == "IN_TRANSIT" ? r.dropoff : r.pickup
        let info = await Routing.routeInfo(from: d, to: to)
        legRoute = info.points; legDurationS = info.durationS; legLengthM = RouteProgress.lengthM(info.points); legFor = leg; offRoad = 0
        if r.status == "IN_TRANSIT" {
            tripRoute = info.points; tripRouteFor = r.id; pickupRoute = []; tripEtaMin = max(1, info.durationS / 60); toDropM = info.distanceM
        } else {
            pickupRoute = info.points; driverEtaMin = max(1, info.durationS / 60); toPickupM = info.distanceM
        }
    }

    /// A new position from the driver: the car is put on the road and slides there, the road behind it is no longer drawn, and the time and distance left
    /// shrink with it. A driver who has left the road twice in a row gets a new route.
    func followRoad(_ r: RideView, _ p: MapPoint) async {
        let fix = legFor == legKey(r) ? RouteProgress.locate(legRoute, p) : nil
        guard let fix, fix.offRouteM <= RouteProgress.offRouteM else {
            moveCarTo(p)
            if legFor == legKey(r), RouteProgress.locate(legRoute, p) != nil { offRoad += 1; if offRoad >= 2 { await updateEtas(r, force: true) } }
            return
        }
        offRoad = 0
        moveCarTo(fix.onRoad)
        let mins = RouteProgress.minutesLeft(routeDurationS: legDurationS, routeLengthM: legLengthM, remainingM: fix.remainingM)
        if r.status == "IN_TRANSIT" { tripRoute = fix.ahead; toDropM = Int(fix.remainingM); tripEtaMin = mins }
        else if r.status == "DRIVER_ASSIGNED" { pickupRoute = fix.ahead; toPickupM = Int(fix.remainingM); driverEtaMin = mins }
    }

    /// A position for the car from another source (Google Fleet Engine). It moves the car exactly as the server's own answer does, so whichever arrives first wins and
    /// a slow or missing one changes nothing.
    public func carSeen(at p: MapPoint) {
        guard let r = ride, watchedStatuses.contains(r.status) else { return }
        carAtMs = Int64(Date().timeIntervalSince1970 * 1000)
        Task { await followRoad(r, p) }
    }

    /// Slides the car to its new place over a few seconds instead of jumping, unless it is far away or has not been shown yet.
    func moveCarTo(_ to: MapPoint) {
        carTarget = to
        let from = driverPoint
        carAnim?.cancel()
        guard let from, Routing.haversineKm(from, to) <= 0.5 else { driverPoint = to; return }
        carAnim = Task { [weak self] in
            let steps = 16
            for i in 1...steps {
                guard let self, !Task.isCancelled else { return }
                let t = Double(i) / Double(steps)
                self.driverPoint = MapPoint(from.lat + (to.lat - from.lat) * t, from.lng + (to.lng - from.lng) * t)
                await self.pause(0.28)
            }
        }
    }

    /// The destination changed (by this rider, or seen from the server): redraw the route and the fare at once.
    func destinationChanged() {
        etaAt = .distantPast
        refreshRideNow()
    }

    /// Reads the ride again at once (after an answer), so the new destination and fare show without waiting for the next held request.
    func refreshRideNow() {
        guard let id = ride?.id else { return }
        Task { [weak self] in
            guard let self, let r = try? await self.api.ride(id) else { return }
            self.ride = r
        }
    }

    // MARK: cancelling, rating, leaving the trip

    public func askCancel() { cancelReason = nil; dialog = .cancelRide }

    public func confirmCancel() {
        guard let r = ride else { return }
        let reason = cancelReason
        dialog = nil
        Task { [weak self] in
            guard let self else { return }
            do {
                _ = try await self.loading.run("Please wait while the ride is being cancelled...") {
                    try await self.api.cancel(r.id, reason: reason); self.endRide(); self.refreshTrips()
                }
            } catch let e as ApiException { self.say(words(e, fallback: "We could not cancel the ride. Please try again.")) }
            catch { self.say("We could not cancel the ride. Please try again.") }
        }
    }

    public func submitRating() {
        guard let r = tripDone else { return }
        Task { [weak self] in
            guard let self else { return }
            do {
                if r.myRating == nil {
                    try await self.api.rate(r.id, stars: self.rating, tags: Array(self.ratingTags), comment: self.ratingComment)
                    self.feedbackThanks = true
                }
                self.ratingSent = true
            } catch let e as ApiException { self.say(words(e)); self.finishTrip(showReceipt: true) }
            catch { self.say("Something went wrong. Please try again."); self.finishTrip(showReceipt: true) }
        }
    }

    /// Leave the "trip complete" screen.
    public func finishTrip(showReceipt: Bool) {
        let done = tripDone
        let id = done?.id
        endRide()
        if showReceipt, let id { tab = 0; push(.receipt(id)); loadReceipt(id, known: done) } // the trip is already here: only the receipt is fetched
    }

    public func endRide() {
        pollJob?.cancel(); carJob?.cancel(); clockJob?.cancel(); carAnim?.cancel()
        ride = nil; tripDone = nil; driverPoint = nil; driverEtaMin = nil; tripEtaMin = nil; tripRoute = []; tripRouteFor = nil
        pickupRoute = []; toPickupM = nil; toDropM = nil; pickupTravelledM = 0; tripTravelledM = 0; runningFareKobo = nil; carAtMs = 0; carTarget = nil
        chat.stop(); chatOpen = false; chatRideBox.value = nil; destination.clear()
        legRoute = []; legFor = nil; offRoad = 0
        rating = 5; ratingTags = []; ratingComment = ""; feedbackThanks = false; ratingSent = false; sosOpen = false; sosSteps = 0; cancelReason = nil
        clearBooking()
        if dialog == .cancelRide || dialog == .noDriver { dialog = nil }
        etaAt = .distantPast
    }

    public func setStars(_ n: Int) { rating = n; ratingTags = QuickComments.keep(stars: n, selected: ratingTags) }

    public func toggleTag(_ t: String) { if ratingTags.contains(t) { ratingTags.remove(t) } else { ratingTags.insert(t) } }

    public func retryAfterNoDriver() {
        dialog = nil
        let a = ride.map { Place(address: $0.pickupAddress ?? "Pickup", point: $0.pickup) }
        let b = ride.map { Place(address: $0.dropoffAddress ?? "Destination", point: $0.dropoff) }
        endRide()
        if let a, let b { pickup = a; dropoff = b; pickupText = a.address; dropoffText = b.address; push(.whereTo); goToRideSelection() }
    }

    // MARK: report a problem

    public func loadReports() {
        Task { [weak self] in
            guard let self, let list = try? await self.api.myReports() else { return }
            self.reports = list
        }
    }

    public func sendReport(topic: String, message: String) {
        let key = reportKey ?? { let k = newIdempotencyKey(); reportKey = k; return k }()
        Task { [weak self] in
            guard let self else { return }
            self.reportSending = true; self.reportNotice = nil
            defer { self.reportSending = false }
            do {
                try await self.api.reportProblem(key: key, topic: topic, message: message)
                self.reportKey = nil; self.reportNotice = "Thank you. We have your report and will look into it."; self.loadReports()
            } catch let e as ApiException { self.reportNotice = words(e, fallback: "We could not send that. Please try again.") }
            catch { self.reportNotice = "We could not send that. Please try again." }
        }
    }

    // MARK: SOS

    public func sendSos() {
        sosOpen = true
        sosSteps = 0
        let key = sosKey ?? { let k = newIdempotencyKey(); sosKey = k; return k }()
        Task { [weak self] in
            guard let self else { return }
            do {
                if try await self.api.sos(key: key, at: self.location.point ?? self.ride?.pickup) { self.sosSteps = 2; self.sosKey = nil }
            } catch { self.sosOpen = false; self.say("The alert could not be sent. Call 112 now.") }
        }
    }

    public func cancelSos() { sosOpen = false; sosSteps = 0 }
}
