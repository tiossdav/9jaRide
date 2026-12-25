import SwiftUI
import NinejaCore
import NinejaUI
import RiderKit

/// True while a ride covers the whole screen: finding a driver, on the way, in the car, or just finished.
@MainActor func rideIsLive(_ vm: RiderViewModel) -> Bool {
    if vm.tripDone != nil { return true }
    guard let s = vm.ride?.status else { return false }
    return ["REQUESTED", "SEARCHING_DRIVER", "DRIVER_ASSIGNED", "DRIVER_ARRIVED", "IN_TRANSIT"].contains(s)
}

/// The panel under the map while a ride is live: edge to edge, top corners rounded, its colour running down behind the home bar.
private struct TripSheet<Content: View>: View {
    let content: Content
    init(@ViewBuilder _ content: () -> Content) { self.content = content() }
    var body: some View {
        VStack(alignment: .leading, spacing: 0) { content }
            .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(alignment: .bottom) {
                UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24)
                    .fill(C.surface)
                    .shadow(color: .black.opacity(0.10), radius: 8, y: -2)
                    .ignoresSafeArea(edges: .bottom)
            }
    }
}

/// The height of the ride card's content, so the card is exactly as tall as what is in it (and scrolls only when that is more than the screen allows).
private struct CardContentHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

struct RideOverlay: View {
    @Bindable var vm: RiderViewModel
    @State private var audioInfo = false
    @State private var tripDetails = false
    @State private var cardContentHeight: CGFloat = 0

    var body: some View {
        if let done = vm.tripDone { TripCompleteScreen(vm: vm, ride: done) }
        else if let r = vm.ride {
            if vm.chatOpen {
                ChatScreen(chat: vm.chat, title: "Chat with \(r.driver?.name.split(separator: " ").first.map(String.init) ?? "your driver")", quick: QuickChat.forRider) { vm.chatOpen = false }
            } else if vm.destination.picking {
                DestinationPicker(current: r.dropoffAddress ?? "your destination", near: vm.location.point ?? vm.driverPoint, error: vm.destination.error,
                                  onPick: { p in Task { await vm.destination.change(p) } }, onClose: { vm.destination.picking = false })
            } else { live(r) }
        }
    }

    private func live(_ r: RideView) -> some View {
        let searching = r.status == "REQUESTED" || r.status == "SEARCHING_DRIVER"
        var markers = [MapMarker(.pickup, r.pickup), MapMarker(.dropoff, r.dropoff)]
        if let d = vm.driverPoint { markers.append(MapMarker(.car, d)) }
        let route: [MapPoint] = r.status == "IN_TRANSIT" ? vm.tripRoute : (r.status == "DRIVER_ASSIGNED" ? vm.pickupRoute : [])
        return ZStack(alignment: .bottom) {
            C.bg.ignoresSafeArea()
            // the map keeps clear of the card below so the pins and the car are never hidden behind it
            MapPanel(center: r.pickup, zoom: 15, markers: markers, lines: route.isEmpty ? [] : [MapLine(route)], fit: searching ? [] : (route.isEmpty ? [r.pickup, r.dropoff] + (vm.driverPoint.map { [$0] } ?? []) : route + [r.pickup, r.dropoff]),
                     bottomInset: searching ? 300 : 380, interactive: false)
                .ignoresSafeArea()
            VStack {
                HStack(alignment: .top) {
                    if r.audioRecordingNotice != nil { audioChip }
                    Spacer(minLength: 8)
                    if ["IN_TRANSIT", "DRIVER_ASSIGNED", "DRIVER_ARRIVED"].contains(r.status) { sosButton }
                }.padding(16)
                Spacer()
            }
            VStack {
                switch r.status {
                case "REQUESTED", "SEARCHING_DRIVER": searchingCard(r)
                case "DRIVER_ASSIGNED": driverCard(r, "Your driver is on the way", vm.driverEtaMin.map { "Arriving in about \($0) min" } ?? "Arriving shortly", canCancel: true, progress: pickupProgress)
                case "DRIVER_ARRIVED": driverCard(r, "Your driver has arrived", "Meet them at the pickup point", canCancel: true, progress: nil)
                default: driverCard(r, "In transit", vm.tripEtaMin.map { "About \($0) min to go" } ?? "Enjoy the ride", canCancel: false, progress: tripProgress)
                }
            }  // the panel sits flush: edge to edge, straight under the map, down to the bottom of the screen
            .overlay(alignment: .top) {
                if vm.rideStale {
                    Txt("Your trip may be out of date. Pull down to refresh.", 12.5, 600, color: C.muted)
                        .padding(.horizontal, 14).padding(.vertical, 7).background(C.surface, in: Capsule()).overlay(Capsule().stroke(C.border))
                        .offset(y: -40).transition(.opacity)
                }
            }
            .animation(.easeInOut(duration: 0.2), value: vm.rideStale)
            .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { if $0.translation.height > 60 { vm.refreshRide() } })
            if vm.sosOpen { sosOverlay }
            if audioInfo, let notice = r.audioRecordingNotice { SheetOverlay(onDismiss: { audioInfo = false }) { audioInfoSheet(notice) } }
            if let c = vm.destination.notice { SheetOverlay(onDismiss: { vm.destination.dismiss() }) { DestinationNotice(change: c, audience: "rider") { vm.destination.dismiss() } } }
        }
    }

    // MARK: trip audio

    /// The rider is told, in the open, that the trip's audio is recorded for safety: a small chip says so, and the words are behind its (i).
    private var audioChip: some View {
        Button { audioInfo = true } label: {
            HStack(spacing: 8) {
                Circle().fill(C.red).frame(width: 8, height: 8)
                Txt("Trip recorded", 12, 700)
                Icon24(Ic.info, C.muted, 18)
            }
            .padding(.leading, 12).padding(.trailing, 10).padding(.vertical, 8)
            .background(C.surface, in: Capsule()).overlay(Capsule().stroke(C.border))
        }.buttonStyle(.plain).accessibilityLabel("About trip recording")
    }

    /// What "Trip recorded" means, said once and briefly. The first paragraph is the server's notice, so its wording lives in one place.
    private func audioInfoSheet(_ notice: String) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) { RoundIconTile(Ic.info, tint: C.greenAccent, bg: C.greenTint, size: 46); Txt("Trip recording", 17, 800); Spacer(minLength: 0) }
            Txt(notice, 13.5, 500, color: C.muted)
            VStack(alignment: .leading, spacing: 10) {
                ForEach(["Only authorised staff can listen, and every listen is logged", "Deleted automatically unless it is tied to a report"], id: \.self) { line in
                    HStack(alignment: .top, spacing: 10) { Icon24(Ic.check, C.greenAccent, 18, stroke: 2.4); Txt(line, 13, 600) }
                }
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(C.raised, in: RoundedRectangle(cornerRadius: 14))
            Btn("Got it") { audioInfo = false }
        }.padding(20).background(C.surface)
    }

    // MARK: SOS

    private var sosButton: some View {
        Button { vm.confirm(title: "Send an SOS alert?", text: "Our safety team gets your location and trip details straight away.", label: "Yes, send SOS", danger: true) { vm.sendSos() } } label: {
            HStack(spacing: 8) { Icon24(Ic.warning, C.redText, 18); Txt("SOS", 13.5, 800, color: C.redText) }
                .padding(.horizontal, 16).padding(.vertical, 10).background(C.redCard, in: Capsule()).overlay(Capsule().stroke(C.redBorder))
        }.buttonStyle(.plain).accessibilityLabel("SOS")
    }

    private var sosOverlay: some View {
        SheetOverlay {
            VStack(spacing: 12) {
                HStack(spacing: 12) {
                    RoundIconTile(Ic.warning, tint: C.redText, bg: C.redCard, size: 46)
                    VStack(alignment: .leading, spacing: 2) {
                        Txt(vm.sosSteps >= 2 ? "Alert sent" : "Sending alert...", 17, 800)
                        Txt(vm.sosSteps >= 2 ? "Our safety team has your location and is acting on it." : "Sharing your location with our safety team.", 13, 500, color: C.muted)
                    }
                    Spacer(minLength: 0)
                }
                Btn("Call emergency services (112)", kind: .danger) { if let u = URL(string: "tel:112") { UIApplication.shared.open(u) } }
                Btn("I am safe, close", kind: .outline) { vm.cancelSos() }
            }.padding(20).background(C.surface)
        }
    }

    // MARK: cards

    private func searchingCard(_ r: RideView) -> some View {
        TripSheet {
            HStack(spacing: 12) {
                RoundIconTile(Ic.car, tint: C.greenAccent, bg: C.greenTint, size: 44)
                VStack(alignment: .leading, spacing: 1) { Txt("Finding your driver", 17, 800); Txt("\(vm.categoryLabel(r.category))  -  \(clock(vm.searchSeconds))", 13, 500, color: C.muted) }
                Spacer()
                if let e = r.estimate { Txt(fareRange(e.low, e.high), 13, 700) }
            }
            RouteBlock(from: r.pickupAddress ?? "Pickup", to: r.dropoffAddress ?? "Destination").padding(.top, 10)
            Btn("Cancel ride", kind: .outline) { vm.askCancel() }.padding(.top, 12)
        }
    }

    private func driverCard(_ r: RideView, _ title: String, _ subtitle: String, canCancel: Bool, progress: [(String, String)]?) -> some View {
        let d = r.driver
        let inTransit = r.status == "IN_TRANSIT"
        let place = r.dropoffAddress ?? "Destination"
        let parts = place.components(separatedBy: ", ")
        let left = vm.toDropM
        let done = vm.tripTravelledM
        let content = VStack(alignment: .leading, spacing: 0) {
                    // what a rider wants at a glance sits on top; the route and the figures open under "Trip details"
                    if inTransit {
                        HStack(alignment: .lastTextBaseline, spacing: 0) {
                            Txt(vm.tripEtaMin.map { "\($0) min" } ?? "In transit", 24, 800)
                            if let left { Txt("  \u{00B7}  \(distanceText(left)) left", 13, 600, color: C.muted) }
                            Spacer(minLength: 8)
                            Chip("In transit")
                        }
                        if let fare = vm.runningFareKobo ?? r.runningFareKobo { Txt("\(naira(fare)) so far", 15, 700, color: C.greenAccent).padding(.top, 4) }
                        if let s = vm.stopover {
                            VStack(alignment: .leading, spacing: 4) {
                                Txt("STOPOVER", 10.5, 700, color: C.orange, spacing: 0.8)
                                if s.riderSaidNo { Txt("You told us this is not a stopover. Waiting is no longer charged, and your driver has been told.", 12.5, 500, color: C.muted) }
                                else {
                                    Txt("Your driver says you are stopping to get something. The first 90 seconds are free, then waiting is \(naira(s.ratePerMinuteKobo)) a minute.", 12.5, 500, color: C.muted)
                                    Btn("No, this is not a stopover", kind: .outline, height: 42, size: 14) { vm.stopoverNo() }
                                }
                            }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(C.orangeTint, in: RoundedRectangle(cornerRadius: 14)).padding(.top, 8)
                        }
                        if let left, done + left > 0 {
                            GeometryReader { g in
                                ZStack(alignment: .leading) {
                                    Capsule().fill(C.greenTint)
                                    Capsule().fill(C.green).frame(width: g.size.width * min(1, max(0.02, Double(done) / Double(done + left))))
                                }
                            }.frame(height: 6).padding(.top, 10)
                        }
                    } else {
                        Txt(title, 17, 800)
                        Txt(subtitle, 13, 500, color: C.muted)
                    }
                    // a car that has gone quiet is worth saying at once; when it is live the badge waits under "Trip details"
                    if progress != nil && !vm.carLive { liveBadge.padding(.top, 6) }
                    HStack(spacing: 10) {
                        RoundedRectangle(cornerRadius: 2).fill(C.orange).frame(width: 10, height: 10)
                        VStack(alignment: .leading, spacing: 0) {
                            Txt(parts.first ?? place, 14, 700, maxLines: 1)
                            if parts.count > 1 { Txt(parts.dropFirst().joined(separator: ", "), 11.5, 500, color: C.muted, maxLines: 1) }
                        }
                        Spacer(minLength: 0)
                        if r.canEditDestination {
                            Button { vm.destination.picking = true } label: {
                                HStack(spacing: 4) { Icon24(Ic.edit, C.greenAccent, 16); Txt("Edit", 12.5, 700, color: C.greenAccent) }.padding(.horizontal, 8).padding(.vertical, 6)
                            }.buttonStyle(.plain).accessibilityLabel("Edit destination")
                        }
                    }.padding(.top, 12)
                    DividerLine().padding(.top, 12)
                    HStack(spacing: 12) {
                        Avatar(String((d?.name ?? "D").prefix(1)).uppercased(), size: 44, fontSize: 16)
                        VStack(alignment: .leading, spacing: 2) {
                            Txt(d?.name ?? "Your driver", 15, 800, maxLines: 1)
                            HStack(spacing: 4) {
                                StarFilled(C.orangeIcon, 13)
                                Txt(String(format: "%.1f", d?.rating ?? 5) + "  \u{00B7}  " + ([d?.colour, d?.make].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ").nilIfEmpty ?? "Vehicle"), 12, 600, color: C.muted, maxLines: 1)
                            }
                        }
                        Spacer(minLength: 8)
                        Txt(d?.plate ?? "", 13, 800, spacing: 1).padding(.horizontal, 10).padding(.vertical, 5).overlay(RoundedRectangle(cornerRadius: 8).stroke(C.ink, lineWidth: 1.5))
                    }.padding(.top, 12)
                    HStack(spacing: 10) {
                        if let phone = d?.phone, let url = URL(string: "tel:\(phone.filter { $0.isNumber || $0 == "+" })") {
                            commButton("Call", Ic.phone, 0) { UIApplication.shared.open(url) }
                        }
                        commButton("Chat", Ic.chat, vm.chat.unread) { vm.chatOpen = true }
                    }.padding(.top, 10)
                    Button { tripDetails.toggle() } label: {
                        HStack(spacing: 4) {
                            Txt(tripDetails ? "Hide trip details" : "Trip details", 12.5, 700, color: C.muted)
                            Icon24(tripDetails ? Ic.arrowUpIos : Ic.arrowDownIos, C.muted, 16, stroke: 2.6)
                        }.frame(maxWidth: .infinity).padding(.vertical, 6)
                    }.buttonStyle(.plain).padding(.top, 8).accessibilityLabel(tripDetails ? "Hide trip details" : "Show trip details")
                    if tripDetails {
                        RouteBlock(from: r.pickupAddress ?? "Pickup", to: r.dropoffAddress ?? "Destination").padding(.top, 6)
                        if let progress {
                            HStack(spacing: 12) { ForEach(progress.indices, id: \.self) { i in VStack(alignment: .leading, spacing: 0) { Txt(progress[i].1, 14.5, 800, color: C.greenAccent); Txt(progress[i].0, 11, 500, color: C.muted) }.frame(maxWidth: .infinity, alignment: .leading) } }
                                .padding(.horizontal, 12).padding(.vertical, 10).background(C.greenTint, in: RoundedRectangle(cornerRadius: 12)).padding(.top, 10)
                            if vm.carLive { liveBadge.padding(.top, 6) }
                        }
                        Txt(vm.categoryLabel(r.category), 12, 500, color: C.muted).padding(.top, 10)
                    }
                    if canCancel { Btn("Cancel ride", kind: .outline) { vm.askCancel() }.padding(.top, 12) }
        }
        // as tall as the content when it fits, and a scroll only when it does not
        return TripSheet {
            ScrollView {
                content.background(GeometryReader { g in Color.clear.preference(key: CardContentHeightKey.self, value: g.size.height) })
            }
            .onPreferenceChange(CardContentHeightKey.self) { cardContentHeight = $0 }
            .scrollBounceBehavior(.basedOnSize)
            .frame(height: cardContentHeight > 0 ? min(cardContentHeight, 470) : 470)
        }
        .animation(.easeInOut(duration: 0.2), value: tripDetails)
    }

    private func commButton(_ label: String, _ icon: [String], _ badge: Int, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) { Icon24(icon, C.greenAccent, 20); Txt(label, 14.5, 800, color: C.greenAccent) }
                .frame(maxWidth: .infinity).padding(.vertical, 12).background(C.greenTint, in: RoundedRectangle(cornerRadius: 14))
                .overlay(alignment: .topTrailing) { ChatBadge(badge).padding(.top, 2).padding(.trailing, 10) }
        }.buttonStyle(.plain).accessibilityLabel(label)
    }

    /// Whether the car on the map is where the driver is now, or where it was a while ago (no signal).
    private var liveBadge: some View {
        let live = vm.carLive
        let text = live ? "Live location" : (vm.carAtMs > 0 ? "Last seen \(ageText(Int((vm.nowMs - vm.carAtMs) / 1000))). Waiting for the driver's signal" : "Waiting for the driver's location")
        return HStack(spacing: 6) { Circle().fill(live ? C.greenAccent : C.orangeIcon).frame(width: 8, height: 8); Txt(text, 11.5, 600, color: live ? C.greenAccent : C.orangeIcon) }
    }

    private var pickupProgress: [(String, String)] {
        [vm.toPickupM.map { ("Distance to you", distanceText($0)) }, ("Driven so far", distanceText(vm.pickupTravelledM))].compactMap { $0 }
    }
    private var tripProgress: [(String, String)] {
        [("Travelled", distanceText(vm.tripTravelledM)), vm.toDropM.map { ("Remaining", distanceText($0)) }].compactMap { $0 }
    }
}

extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }

/// The Android chat has no one-tap replies, so neither does this one.
enum QuickChat { static let forRider: [String] = [] }

struct CancelSheet: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(alignment: .leading, spacing: 10) {
                Txt("Cancel this ride?", 18, 800)
                Txt("Tell us why. This helps us improve.", 13, 500, color: C.muted)
                ForEach(cancelReasons, id: \.self) { reason in
                    let on = vm.cancelReason == reason
                    Button { vm.cancelReason = reason } label: {
                        HStack { Txt(reason, 14, 600); Spacer(); if on { Icon24(Ic.check, C.greenAccent, 18, stroke: 2.4) } }
                            .padding(14).background(on ? C.greenTint : C.raised, in: RoundedRectangle(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).stroke(on ? C.greenAccent : C.border))
                    }.buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
                }
                Btn("Cancel ride", kind: .danger) { vm.confirmCancel() }
                Btn("Keep my ride", kind: .outline) { vm.dialog = nil }
            }.padding(20).background(C.surface)
        }
    }
}

struct NoDriverSheet: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        SheetOverlay {
            VStack(spacing: 12) {
                HStack(spacing: 12) {
                    RoundIconTile(Ic.car, tint: C.orangeIcon, bg: C.orangeTint, size: 46)
                    VStack(alignment: .leading, spacing: 2) { Txt("No driver available", 17, 800); Txt("We could not find a driver nearby. You were not charged.", 13, 500, color: C.muted) }
                    Spacer(minLength: 0)
                }
                Btn("Try again") { vm.retryAfterNoDriver() }
                Btn("Close", kind: .outline) { vm.dialog = nil; vm.endRide() }
            }.padding(20).background(C.surface)
        }
    }
}

struct TripCompleteScreen: View {
    @Bindable var vm: RiderViewModel
    let ride: RideView

    var body: some View {
        let r = ride
        ScreenPage {
            VStack(spacing: 0) {
                ScrollView {
                    VStack(spacing: 14) {
                        Spacer().frame(height: 16)
                        Icon24(Ic.check, .white, 36, stroke: 2.8).frame(width: 72, height: 72).background(C.greenAccent, in: Circle())
                        Txt("You have arrived", 24, 800, align: .center)
                        Txt((r.payableKobo ?? r.fareKobo).map { naira($0) } ?? "", 34, 800, color: C.greenAccent)
                        if r.discountKobo > 0 { Txt("\(r.promoCode ?? "Promo") saved you \(naira(r.discountKobo))", 13.5, 700, color: C.greenAccent) }
                        Txt(r.paymentMethod == "wallet" ? "Paid from your wallet" : "Pay your driver in cash", 13.5, 600, color: C.muted)
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 0) { Txt(distanceText(r.tripTravelledM > 0 ? r.tripTravelledM : (r.distanceM ?? 0)), 16, 800); Txt("Trip distance", 11.5, 500, color: C.muted) }.frame(maxWidth: .infinity, alignment: .leading)
                            if let s = r.durationS { VStack(alignment: .leading, spacing: 0) { Txt("\(max(1, s / 60)) min", 16, 800); Txt("Trip duration", 11.5, 500, color: C.muted) }.frame(maxWidth: .infinity, alignment: .leading) }
                        }.padding(14).background(C.raised, in: RoundedRectangle(cornerRadius: 14))
                        if vm.feedbackThanks { Txt(QuickComments.thanks, 14, 600, color: C.greenAccent, align: .center) }
                        else if r.myRating == nil {
                            Txt("How was \(r.driver?.name.split(separator: " ").first.map(String.init) ?? "your driver")?", 16, 800)
                            FeedbackForm(title: "Rate your trip", tags: QuickComments.forStars(vm.rating), rating: Binding(get: { vm.rating }, set: { vm.setStars($0) }),
                                         picked: $vm.ratingTags, comment: $vm.ratingComment, sent: vm.ratingSent, onSend: { vm.submitRating() })
                        }
                    }.padding(.horizontal, 20).padding(.top, 20).padding(.bottom, 40)
                }
                VStack(spacing: 8) {
                    if r.myRating != nil || vm.feedbackThanks { Btn("View receipt") { vm.finishTrip(showReceipt: true) } }
                    Btn(r.myRating == nil && !vm.feedbackThanks ? "Skip" : "Done", kind: .outline) { vm.finishTrip(showReceipt: false) }
                }.padding(20)
            }
        }
    }
}
