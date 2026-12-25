import SwiftUI
import NinejaCore
import NinejaUI
import DriverKit

@MainActor private func carMarkers(_ vm: DriverViewModel) -> [MapMarker] { vm.carPoint.map { [MapMarker(.car, $0)] } ?? [] }

/// The measured height of what is in the sheet.
private struct SheetContentHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

/// White sheet pinned to the bottom of a map screen, as in the design.
/// Exactly as tall as what is in it: the content is measured and the sheet is given that height (no empty band above or below), and it scrolls only when the content passes 520.
private struct BottomSheetCard<Content: View>: View {
    let content: Content
    @State private var contentHeight: CGFloat = 0
    init(@ViewBuilder _ content: () -> Content) { self.content = content() }
    var body: some View {
        VStack(spacing: 0) {
            Spacer(minLength: 0)
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Capsule().fill(C.border).frame(width: 40, height: 4).frame(maxWidth: .infinity)
                    content
                }
                .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 12)
                .background(GeometryReader { Color.clear.preference(key: SheetContentHeightKey.self, value: $0.size.height) })
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(height: contentHeight > 0 ? min(contentHeight, 520) : nil)
            .opacity(contentHeight > 0 ? 1 : 0) // not drawn until measured, so it never flashes tall
            .onPreferenceChange(SheetContentHeightKey.self) { contentHeight = $0 }
            .frame(maxWidth: .infinity)
            .background(alignment: .bottom) {
                UnevenRoundedRectangle(topLeadingRadius: 26, topTrailingRadius: 26)
                    .fill(C.surface)
                    .overlay(UnevenRoundedRectangle(topLeadingRadius: 26, topTrailingRadius: 26).stroke(C.border))
                    .ignoresSafeArea(edges: .bottom)
            }
        }
    }
}

/// Banner on top with the SOS button directly under it, so a long street name can never push them into each other.
private struct TopOverlay<Banner: View>: View {
    @Bindable var vm: DriverViewModel
    let banner: Banner?
    let onNavigate: (() -> Void)?
    init(vm: DriverViewModel, onNavigate: (() -> Void)? = nil, @ViewBuilder banner: () -> Banner) { self.vm = vm; self.onNavigate = onNavigate; self.banner = banner() }
    var body: some View {
        VStack(spacing: 10) {
            if let banner {
                // the banner is the way into full navigation (when there is somewhere to go): tapping anywhere on it opens it
                if let onNavigate {
                    Button(action: onNavigate) { banner.overlay(alignment: .trailing) { Image(systemName: "chevron.right").font(.system(size: 14, weight: .bold)).foregroundStyle(.white.opacity(0.85)).padding(.trailing, 16) } }
                        .buttonStyle(.plain).accessibilityLabel("Open navigation")
                } else { banner }
            }
            HStack(spacing: 10) {
                // said openly: the driver can always see whether this trip's audio is being recorded, and why not when it is not
                let rec = vm.recorder.status
                if rec.active {
                    HStack(spacing: 7) { Circle().fill(C.redText).frame(width: 8, height: 8); Txt("Trip is being recorded", 12.5, 700, color: C.redText) }
                        .padding(.horizontal, 12).padding(.vertical, 8).background(C.redCard, in: Capsule())
                } else if let n = rec.note { Txt(n, 12, 500, color: C.muted, maxLines: 2) }
                Spacer()
                // SOS stays on its own; navigation opens from the banner above
                Button { vm.askSos() } label: { Txt("SOS", 13, 800, color: .white).frame(width: 48, height: 48).background(C.red, in: Circle()).shadow(radius: 3, y: 2) }
                    .accessibilityLabel("SOS")
            }
        }.padding(16).frame(maxHeight: .infinity, alignment: .top)
    }
}

private struct DirectionBanner: View {
    let title: String
    let detail: String
    var body: some View {
        HStack(spacing: 12) {
            Icon24(Ic.navigate, .white, 24).frame(width: 46, height: 46).background(Color.white.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
            VStack(alignment: .leading, spacing: 1) { Txt(title, 16, 700, color: .white); Txt(detail, 12.5, 500, color: C.onGreenMuted) }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 14).background(C.green, in: RoundedRectangle(cornerRadius: 18))
        .accessibilityElement(children: .combine)
    }
}

/// The next turn, read from the road the driver is on, inside the app. With no turn-by-turn from the map provider it names where the driver is heading.
private struct NavBanner: View {
    @Bindable var vm: DriverViewModel
    let heading: String
    var body: some View {
        let left = vm.remainingM.map { distanceText($0) + " to go" }
        if let t = vm.nextTurn { DirectionBanner(title: t.instruction, detail: [t.distanceM >= 10 ? "In " + distanceText(t.distanceM) : "Now", left].compactMap { $0 }.joined(separator: " · ")) }
        else { DirectionBanner(title: heading, detail: left ?? "") }
    }
}

private func firstPart(_ s: String) -> String { s.components(separatedBy: ",").first ?? s }

/// A new request with a 15 second countdown.
struct OfferScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        let o = vm.offer
        ZStack(alignment: .top) {
            C.bg.ignoresSafeArea()
            GeometryReader { geo in
                MapPanel(markers: [MapMarker(.pickup, vm.pickupPoint), MapMarker(.dropoff, vm.dropoffPoint)], lines: vm.routeTrip.isEmpty ? [] : [MapLine(vm.routeTrip)], fit: vm.routeTrip.isEmpty ? [vm.pickupPoint, vm.dropoffPoint] : vm.routeTrip, bottomInset: geo.size.height * 0.58, interactive: false)
                    .frame(height: geo.size.height)
            }.ignoresSafeArea()
            BottomSheetCard {
                HStack {
                    VStack(alignment: .leading, spacing: 8) {
                        Txt("New ride request", 20, 800)
                        HStack(spacing: 8) { Chip(o.category); Chip(o.payment, fg: C.darkChipText, bg: C.darkChip) }
                    }
                    Spacer()
                    VStack(spacing: 0) { Txt("\(vm.offerSeconds)", 30, 800, color: C.green); Txt("sec", 11, 500, color: C.muted) }
                        .frame(width: 84, height: 84).background(C.surface, in: Circle()).overlay(Circle().stroke(C.green, lineWidth: 6))
                        .accessibilityElement(children: .ignore).accessibilityLabel("\(vm.offerSeconds) seconds left")
                }
                HStack {
                    VStack(alignment: .leading, spacing: 1) { Txt("Pickup", 12, 500, color: C.muted); Txt("\(String(format: "%.1f", o.pickupKm)) km · \(o.pickupMin) min away", 15, 700) }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 1) { Txt("Estimated fare", 12, 500, color: C.muted); Txt(naira(o.fare), 20, 800) }
                }
                RouteBlock(from: o.pickup, to: o.dropoff)
                HStack(spacing: 10) {
                    Avatar(String(o.rider.name.prefix(1)), size: 34, fontSize: 14)
                    Txt(o.rider.name, 14.5, 700)
                    Spacer()
                    Txt("Trip \(o.code)", 12, 500, color: C.muted)
                }
                HStack(spacing: 10) { Btn("Decline", kind: .outline) { vm.decline() }; Btn("Accept") { vm.accept() } }
                Txt("Declining or ignoring many requests can affect how often you receive them.", 12, 500, color: C.muted, align: .center).frame(maxWidth: .infinity)
            }
        }
    }
}

/// Heading to the pickup.
struct ToPickupScreen: View {
    @Bindable var vm: DriverViewModel
    @State private var guiding = false
    var body: some View {
        let o = vm.offer
        ZStack {
            C.bg.ignoresSafeArea().fullScreenCover(isPresented: $guiding) { GuidanceScreen(destination: vm.pickupPoint, title: firstPart(o.pickup)) { guiding = false } }
            GeometryReader { geo in
                // the car known: the map follows it; not yet: the road to the pickup is shown whole
                MapPanel(center: vm.carPoint, zoom: 15, markers: [MapMarker(.pickup, vm.pickupPoint)] + carMarkers(vm), lines: vm.routeToPickup.isEmpty ? [] : [MapLine(vm.routeToPickup)],
                         follow: true, fit: vm.carPoint == nil ? (vm.routeToPickup.isEmpty ? [vm.pickupPoint] : vm.routeToPickup) : [], bottomInset: geo.size.height * 0.48, interactive: false)
                    .frame(height: geo.size.height)
            }.ignoresSafeArea()
            TopOverlay(vm: vm, onNavigate: { guiding = true }, banner: { NavBanner(vm: vm, heading: "Go to \(firstPart(o.pickup))") })
            BottomSheetCard {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Txt("Pickup in \(vm.etaMin ?? o.pickupMin) min", 20, 800)
                        Txt(vm.remainingM.map { "\(distanceText($0)) away  ·  \(distanceText(vm.pickupTravelledM)) driven" } ?? "\(String(format: "%.1f", o.pickupKm)) km away", 13, 500, color: C.muted)
                    }
                    Spacer()
                    Txt("Trip \(o.code)", 14, 700, spacing: 0.5).padding(.horizontal, 12).padding(.vertical, 7).background(C.bg, in: RoundedRectangle(cornerRadius: 10)).overlay(RoundedRectangle(cornerRadius: 10).stroke(C.border, lineWidth: 1.5))
                }
                HStack(spacing: 12) {
                    Avatar(String(o.rider.name.prefix(1)), size: 46, fontSize: 19)
                    Txt(o.rider.name, 16, 700)
                }
                ContactRow(vm: vm, noShow: false)
                RouteBlock(from: o.pickup, to: o.dropoff)
                Btn("I've arrived") {
                    // The first time, iPhone asks for the microphone; whatever the answer, arrival is confirmed and the trip carries on.
                    if vm.needsMicrophoneAtArrival { Task { _ = await vm.platform.requestMicrophone(); vm.arrived() } } else { vm.arrived() }
                }
                Btn("Cancel trip", kind: .outline, height: 46) { vm.confirm(title: "Cancel this trip?", text: "Cancelling often lowers how many rides you are offered.", label: "Yes, cancel trip", danger: true) { vm.cancelTrip() } }
            }
        }
    }
}

/// At the pickup point, waiting.
struct WaitingScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        let o = vm.offer
        ZStack {
            C.bg.ignoresSafeArea()
            GeometryReader { geo in
                MapPanel(center: vm.pickupPoint, zoom: 17, markers: [MapMarker(.pickup, vm.pickupPoint)] + carMarkers(vm), bottomInset: geo.size.height * 0.44, interactive: false).frame(height: geo.size.height)
            }.ignoresSafeArea()
            TopOverlay(vm: vm, banner: { EmptyView() })
            BottomSheetCard {
                VStack(alignment: .leading, spacing: 3) {
                    Txt("Waiting for \(o.rider.name)", 22, 800)
                    let parts = o.pickup.components(separatedBy: ",")
                    Txt("Pickup point · \(parts.first ?? ""), \(parts.count > 1 ? parts[1].trimmingCharacters(in: .whitespaces) : "")", 13, 500, color: C.muted)
                }
                // where the rider is going, here too, so a change made while the driver waits is seen without starting the trip
                HStack(spacing: 10) {
                    Icon24(Ic.pin, C.orange, 20)
                    VStack(alignment: .leading, spacing: 0) { Txt("Destination", 11, 600, color: C.muted); Txt(o.dropoff, 13.5, 700, maxLines: 2) }.frame(maxWidth: .infinity, alignment: .leading)
                }.padding(.horizontal, 12).padding(.vertical, 10).background(C.bg, in: RoundedRectangle(cornerRadius: 14))
                RiderRow(vm: vm, name: o.rider.name, detail: "Waiting \(clock(vm.waitingSeconds)) · charged after the free window")
                Button { vm.confirm(title: "Rider did not show up?", text: "The trip ends and you go back to waiting for rides.", label: "Yes, no-show", danger: true) { vm.noShow() } } label: {
                    HStack(spacing: 10) { Icon24(Ic.clock, C.muted, 18); Txt("Rider not here? No-show", 13.5, 700).frame(maxWidth: .infinity, alignment: .leading); Icon24(Ic.chevron, C.faint, 18) }
                        .padding(.horizontal, 14).padding(.vertical, 13).background(C.bg, in: RoundedRectangle(cornerRadius: 14))
                }.buttonStyle(.plain)
                Btn("Start trip") { vm.confirm(title: "Start the trip?", text: "Only start once the rider is in the car.", label: "Yes, start trip") { vm.startTrip() } }
            }
            if let c = vm.destination.notice { SheetOverlay(onDismiss: { vm.destination.dismiss() }) { DestinationNotice(change: c, audience: "driver") { vm.destination.dismiss() } } }
        }
    }
}

/// The trip is running. Stop reasons are saved with the trip to protect the driver.
struct InTripScreen: View {
    @Bindable var vm: DriverViewModel
    @State private var stopSheet = false
    @State private var guiding = false
    var body: some View {
        let o = vm.offer
        ZStack {
            C.bg.ignoresSafeArea().fullScreenCover(isPresented: $guiding) { GuidanceScreen(destination: vm.dropoffPoint, title: firstPart(o.dropoff)) { guiding = false } }
            GeometryReader { geo in
                MapPanel(center: vm.carPoint, zoom: 15, markers: [MapMarker(.dropoff, vm.dropoffPoint)] + carMarkers(vm), lines: vm.routeTrip.isEmpty ? [] : [MapLine(vm.routeTrip)], follow: true,
                         fit: vm.carPoint == nil ? (vm.routeTrip.isEmpty ? [vm.dropoffPoint] : vm.routeTrip) : [], bottomInset: geo.size.height * 0.44, interactive: false).frame(height: geo.size.height)
            }.ignoresSafeArea()
            TopOverlay(vm: vm, onNavigate: vm.atDestination ? nil : { guiding = true }, banner: { NavBanner(vm: vm, heading: "Continue to \(firstPart(o.dropoff))") })
            BottomSheetCard {
                if vm.atDestination {
                    VStack(alignment: .leading, spacing: 2) {
                        Txt("You have arrived", 24, 800, color: C.greenAccent)
                        Txt("Tap End trip when the rider is out of the car", 13.5, 500, color: C.muted)
                    }
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Txt("\(vm.etaMin ?? max(1, 9 - vm.tripSeconds / 60)) min", 26, 800)
                        if let r = vm.remainingM { Txt("· \(distanceText(r)) left", 13.5, 600, color: C.muted) }
                    }
                    HStack(spacing: 10) {
                        Rectangle().fill(C.orange).frame(width: 10, height: 10).clipShape(RoundedRectangle(cornerRadius: 2))
                        Txt(firstPart(o.dropoff), 14, 700, maxLines: 1).frame(maxWidth: .infinity, alignment: .leading)
                        Txt(String(format: "%.1f km travelled", vm.tripKm), 12, 500, color: C.muted)
                    }
                    DividerLine()
                }
                RiderRow(vm: vm, name: o.rider.name, detail: "\(o.payment) · \(naira(o.fare)) estimate")
                if vm.stopover != nil || vm.stopoverAvailable { StopoverRow(vm: vm) }
                if let n = vm.nextTrip {
                    VStack(alignment: .leading, spacing: 2) {
                        Txt("NEXT TRIP  -  STARTS AFTER THIS ONE", 10.5, 700, color: C.greenAccent, spacing: 0.8)
                        Txt("\(n.riderName)  -  pickup at \(n.pickupAddress?.components(separatedBy: ",").first ?? "the pickup point")", 13.5, 700, maxLines: 1)
                    }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(C.greenTint, in: RoundedRectangle(cornerRadius: 14))
                }
                if !vm.atDestination {
                    // the four reasons are only needed when the car has stopped, so they sit behind one row
                    Button { stopSheet = true } label: {
                        HStack(spacing: 10) {
                            Icon24(Ic.clock, C.muted, 18)
                            Txt(vm.stopReason.map { "Stopped: \($0)" } ?? "Stopped? Tell us why", 13.5, 700).frame(maxWidth: .infinity, alignment: .leading)
                            Icon24(Ic.chevron, C.faint, 18)
                        }.padding(.horizontal, 14).padding(.vertical, 13).background(C.bg, in: RoundedRectangle(cornerRadius: 14))
                    }.buttonStyle(.plain)
                }
                if vm.endPending {
                    VStack(alignment: .leading, spacing: 2) {
                        Txt("Trip ended. Saving it...", 14, 800)
                        Txt("There is no network right now. Your end time is kept, and the trip is saved as soon as the network is back. You do not need to do anything.", 12.5, 500, color: C.muted)
                    }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(C.orangeTint, in: RoundedRectangle(cornerRadius: 14))
                } else { Btn("End trip") { vm.confirm(title: "End the trip?", text: "Do this at your destination. The fare is worked out when you end the trip.", label: "Yes, end trip") { vm.endTrip() } } }
            }
            if let c = vm.destination.notice { SheetOverlay(onDismiss: { vm.destination.dismiss() }) { DestinationNotice(change: c, audience: "driver") { vm.destination.dismiss() } } }
            if stopSheet { SheetOverlay(onDismiss: { stopSheet = false }) { stopReasonSheet } }
            if vm.safetyCheckOpen { SafetyCheckSheet(onFine: { vm.answerSafety(ok: true) }, onNeedHelp: { vm.answerSafety(ok: false) }) }
            if let n = vm.nextOffer {
                SheetOverlay(onDismiss: {}) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack { Txt("NEW TRIP REQUEST", 11, 700, color: C.greenAccent, spacing: 1); Spacer(); Txt("\(vm.nextOfferSeconds)s", 13, 700, color: C.muted) }
                        Txt("\(n.riderName)  -  \(naira(n.expectedKobo ?? 0)) estimate", 17, 800)
                        Txt("Pickup: \(n.pickupAddress?.components(separatedBy: ",").first ?? "Pickup point")", 13.5, 600)
                        Txt("To: \(n.dropoffAddress?.components(separatedBy: ",").first ?? "Destination")", 13.5, 600)
                        Txt("It starts after you finish this trip. This trip's price does not change.", 12.5, 500, color: C.muted)
                        HStack(spacing: 10) {
                            Btn("Decline", kind: .outline) { vm.declineNextTrip() }
                            Btn("Accept") { vm.acceptNextTrip() }
                        }.padding(.top, 4)
                    }
                }
            }
        }
        .animation(.easeInOut(duration: 0.2), value: stopSheet)
    }

    /// Why the car stopped. Saved with the trip, so it can protect the driver if a stop is questioned.
    private var stopReasonSheet: some View {
        VStack(alignment: .leading, spacing: 10) {
            Txt("Why did you stop?", 18, 800)
            Txt("Saved with the trip. It helps protect you if a stop is questioned.", 13, 500, color: C.muted)
            ForEach(stopReasons, id: \.self) { r in
                let danger = r == stopReasons[3]
                Button { vm.stopReason = r; stopSheet = false } label: {
                    HStack { Txt(r, 14.5, 700, color: danger ? C.redText : C.ink).frame(maxWidth: .infinity, alignment: .leading); if vm.stopReason == r { Icon24(Ic.check, C.greenAccent, 18, stroke: 2.4) } }
                        .padding(.horizontal, 14).padding(.vertical, 14).background(danger ? C.redCard : C.bg, in: RoundedRectangle(cornerRadius: 14))
                }.buttonStyle(.plain).accessibilityAddTraits(vm.stopReason == r ? .isSelected : [])
            }
            Btn("Close", kind: .outline) { stopSheet = false }
        }.padding(20).background(C.surface)
    }
}

/// The rider, with Call and Chat as round buttons beside the name. Call opens the phone's own dialler (the number is never shown); Chat shows a count when
/// messages are waiting.
private struct RiderRow: View {
    @Bindable var vm: DriverViewModel
    let name: String
    let detail: String
    @Environment(\.openURL) private var openURL
    var body: some View {
        HStack(spacing: 12) {
            Avatar(String(name.prefix(1)), size: 44, fontSize: 16)
            VStack(alignment: .leading, spacing: 1) { Txt(name, 15, 800); Txt(detail, 12, 500, color: C.muted, maxLines: 2) }.frame(maxWidth: .infinity, alignment: .leading)
            if let phone = vm.riderPhone, let url = URL(string: "tel:\(phone.filter { $0.isNumber || $0 == "+" })") {
                Button { openURL(url) } label: { RoundIconTile(Ic.phone, tint: C.greenAccent, bg: C.greenTint, size: 46, iconSize: 22) }.buttonStyle(.plain).accessibilityLabel("Call")
            }
            Button { vm.chatOpen = true } label: { RoundIconTile(Ic.chat, tint: C.greenAccent, bg: C.greenTint, size: 46, iconSize: 22) }.buttonStyle(.plain)
                .overlay(alignment: .topTrailing) { ChatBadge(vm.chat.unread) }.accessibilityLabel("Chat")
        }
    }
}

/// How the driver reaches the rider: Call (the phone's own dialler, the number is never shown), Chat (with a count when messages are waiting) and, at the
/// pickup, No-show, which is a separate action and not part of calling.
private struct ContactRow: View {
    @Bindable var vm: DriverViewModel
    let noShow: Bool
    @Environment(\.openURL) private var openURL
    var body: some View {
        HStack(spacing: 8) {
            if let phone = vm.riderPhone, let url = URL(string: "tel:\(phone.filter { $0.isNumber || $0 == "+" })") { Btn("Call", kind: .outline, height: 46) { openURL(url) } }
            Btn("Chat", kind: .outline, height: 46) { vm.chatOpen = true }.overlay(alignment: .topTrailing) { ChatBadge(vm.chat.unread).padding(.trailing, 6) }
            if noShow { Btn("No-show", kind: .outline, height: 46) { vm.confirm(title: "Rider did not show up?", text: "The trip ends and you go back to waiting for rides.", label: "Yes, no-show", danger: true) { vm.noShow() } } }
        }
    }
}

/// One line of the receipt: the words in the regular weight, the price in the heaviest stroke so it is the first thing read.
func receiptLine(_ label: String, _ amount: String, strong: Bool = false, muted: Bool = false) -> some View {
    HStack(alignment: .top) {
        Txt(label, strong ? 14.5 : 13, strong ? 700 : 500, color: muted || !strong ? C.muted : C.ink)
        Spacer(minLength: 12)
        Txt(amount, strong ? 15.5 : 13.5, 800, color: C.ink)
    }.padding(.vertical, 6)
}

func receiptHeading(_ s: String) -> some View { Txt(s, 10.5, 700, color: C.greenAccent, spacing: 1).padding(.vertical, 4) }

/// The fare as the rider was charged it, then what the driver earned from it: the same clean layout as the rider's receipt.
struct ReceiptCard: View {
    let r: FareReceipt
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            receiptHeading("FARE DETAILS")
            ForEach(Array(r.lines.enumerated()), id: \.offset) { _, l in receiptLine(l.label, l.signed ? nairaSigned(l.amount) : naira(l.amount, forceDecimals: true)) }
            DividerLine()
            receiptLine("Fare", naira(r.total), strong: true)
            receiptHeading("YOUR EARNINGS").padding(.top, 10)
            EarningsBreakdown(r: r)
            Image("brand_logo").resizable().scaledToFit().frame(height: 24).frame(maxWidth: .infinity).padding(.top, 16)
            Txt("Thank you for driving with 9jaRide Pro.", 10.5, 500, color: C.muted, align: .center).frame(maxWidth: .infinity).padding(.top, 10)
        }
        .padding(.horizontal, 18).padding(.vertical, 16).background(C.surface, in: RoundedRectangle(cornerRadius: 20)).overlay(RoundedRectangle(cornerRadius: 20).stroke(C.border))
    }
}

/// What came off the fare, in the order it came off: the service charge and the tax first (the tax is in the fare lines above), then what the driver earned,
/// then, if they have one, the vehicle line (a share of the earnings, never of the fare), then what they keep. The vehicle line is always shown on its own:
/// it is not a service charge, not tax and not a business revenue share.
struct EarningsBreakdown: View {
    let r: FareReceipt
    var body: some View {
        let hasVehicle = r.vehicleDeduction > 0
        VStack(spacing: 0) {
            receiptLine("9jaRide service charge · \(r.serviceRatePercent)%", naira(r.serviceCharge, forceDecimals: true))
            receiptLine(hasVehicle ? "You earn (before the vehicle payment)" : "You earn", naira(r.earn, forceDecimals: true), strong: !hasVehicle)
            if hasVehicle {
                let pct: String? = r.vehicle.map { $0.percent.truncatingRemainder(dividingBy: 1) == 0 ? String(Int($0.percent)) : String($0.percent) } ?? (r.vehicleSharePercent > 0 ? String(r.vehicleSharePercent) : nil)
                receiptLine((r.vehicle?.label ?? "Vehicle payment") + (pct.map { " · \($0)%" } ?? ""), naira(r.vehicleDeduction, forceDecimals: true))
                if let v = r.vehicle {
                    receiptLine(v.kind == "savings" ? "Saved so far" : "Repaid so far", naira(v.cumulativeKobo, forceDecimals: true), muted: true)
                    if let left = v.outstandingKobo { receiptLine(v.kind == "savings" ? "Still owed on your vehicle" : "Still to repay", naira(left, forceDecimals: true), muted: true) }
                }
                DividerLine()
                receiptLine("You keep", naira(r.earn - r.vehicleDeduction, forceDecimals: true), strong: true)
            }
        }
    }
}

/// End of trip. A cash trip: the driver collects the fare in hand. A wallet trip: it is already paid, there is nothing to collect.
struct CollectFareScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        let r = vm.receipt
        let wallet = vm.paidByWallet
        ScreenPage {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) { Txt(wallet ? "Trip fare" : "Collect cash from rider", 13, 500, color: C.muted); Txt(naira(r.total), 46, 800) }.padding(.top, 24).padding(.bottom, 4)
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) { Txt("Payment method", 11.5, 500, color: C.muted); Txt(wallet ? "Wallet" : "Cash", 15, 700) }
                        Spacer()
                        // "Paid" for a wallet trip only once the server has confirmed the money moved; a cash trip is paid when the driver is handed the cash
                        if wallet { if vm.paymentConfirmed { Chip("Paid") } else { Chip("Confirming payment", fg: C.orange, bg: C.orangeTint) } }
                    }.padding(14).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                    ReceiptCard(r: r)
                    HStack(spacing: 10) {
                        Icon24(Ic.wallet, C.muted, 20)
                        Txt(wallet ? (vm.paymentConfirmed ? "The rider paid from their wallet. Your earnings are in your wallet; you have nothing to collect." : "The rider chose to pay from their wallet. The payment is being confirmed; you do not collect anything.")
                                   : r.cashWalletNote, 12.5, 500, color: C.muted)
                    }.padding(14).background(C.bg, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                    Btn(wallet ? "Continue" : "Cash collected") {
                        if wallet { vm.cashCollected() } else {
                            // the driver says in so many words that the cash is in their hand: Yes carries on, No opens the cash report; sending it takes the trip's money back and goes home
                            vm.confirm(title: "Have you received payment?", text: "Tap Yes only when the rider has handed you \(naira(r.total)) in cash.", label: "Yes", cancelLabel: "No", onCancel: { vm.reportCashNotPaid() }) { vm.cashCollected() }
                        }
                    }
                    Btn("Report a problem", kind: .outline, height: 46) { vm.push(.help) }
                }.padding(.horizontal, 20).padding(.vertical, 12)
            }
        }
    }
}

/// The trip is over: what the driver earned, and the way home. (Riders rate drivers; drivers do not rate riders.)
struct TripCompleteScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        ZStack {
        ScreenPage {
            ScrollView {
                VStack(spacing: 14) {
                    Icon24(Ic.check, .white, 30, stroke: 2.6).frame(width: 60, height: 60).background(C.greenAccent, in: Circle()).padding(.top, 6)
                    Txt("Trip complete", 22, 800)
                    Txt("You earned \(naira(vm.receipt.earn - vm.receipt.vehicleDeduction, forceDecimals: true))", 14, 500, color: C.muted)
                    Button { vm.push(.help) } label: { Txt("Report a problem", 14.5, 700, color: C.green) }.buttonStyle(.plain).padding(4)
                    Button { vm.flagOpen = true } label: { Txt("Flag the rider", 14.5, 700, color: C.redText) }.buttonStyle(.plain).padding(4)
                    Btn("Back to home", height: 46) { vm.finishRide() }
                }.padding(.horizontal, 20).padding(.vertical, 40)
            }
        }
        if vm.flagOpen { FlagRiderSheet(vm: vm) }
        }
    }
}

/// The driver tells the support team about a rider: an insult, harassment, or confrontation. The rider is not told.
private struct FlagRiderSheet: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        SheetOverlay(onDismiss: { vm.flagOpen = false }) {
            VStack(alignment: .leading, spacing: 8) {
                Txt("Flag this rider", 20, 800)
                Txt("Tell us what happened. Our team will look into it. The rider is not told.", 13.5, 500, color: C.muted)
                ForEach([("insult", "Insult"), ("harassment", "Harassment"), ("confrontation", "Confrontation"), ("other", "Something else")], id: \.0) { key, label in
                    let on = vm.flagReason == key
                    Button { vm.flagReason = key } label: {
                        Txt(label, 14, on ? 700 : 500).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14).padding(.vertical, 11)
                            .background(on ? C.greenTint : C.bg, in: RoundedRectangle(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).stroke(on ? C.greenAccent : C.border))
                    }.buttonStyle(.plain)
                }
                InputField("What happened (optional)", text: $vm.flagNote, placeholder: "A few words help the team", maxLength: 500)
                Btn("Send to the support team") { vm.sendFlag() }.padding(.top, 6)
            }.padding(20).frame(maxWidth: .infinity, alignment: .leading).background(C.surface)
        }
    }
}

/// The alert is saved first, then the staff are told, then someone acknowledges.
struct SosSentScreen: View {
    @Bindable var vm: DriverViewModel
    @Environment(\.openURL) private var openURL
    var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                HStack(spacing: 10) { Icon24(Ic.warning, C.redText, 26); Txt("Emergency alert sent", 20, 800, color: C.redText); Spacer() }
                    .padding(.horizontal, 20).padding(.vertical, 22).background(C.redCard.ignoresSafeArea(edges: .top))
                ScrollView {
                    VStack(spacing: 14) {
                        VStack(alignment: .leading, spacing: 16) {
                            step(true, "Alert saved", "Your location and trip are attached")
                            step(vm.sosSteps >= 2, "Admin team notified", "Phone alert sent to staff on duty")
                            step(vm.sosSteps >= 3, vm.sosAdmin != nil ? "Admin has acknowledged" : "Waiting for the admin team", vm.sosAdmin ?? "Keep your phone with you. Staff will call you")
                        }.padding(18).frame(maxWidth: .infinity, alignment: .leading).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                        VStack(alignment: .leading, spacing: 6) {
                            Txt("SHARED WITH ADMIN", 12, 500, color: C.muted, spacing: 1)
                            Txt("Trip \(vm.offer.code) · \(vm.profile.vehicle?.plate ?? "")", 14, 600)
                            Txt("Live location, updated every few seconds", 13.5, 500, color: C.muted)
                        }.padding(16).frame(maxWidth: .infinity, alignment: .leading).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                    }.padding(20)
                }
                VStack(spacing: 10) {
                    Btn("Call emergency services (112)", kind: .danger) { if let u = URL(string: "tel:112") { openURL(u) } }
                    Btn("I am safe, cancel the alert", kind: .outline) { vm.cancelSos() }
                }.padding(20)
            }
        }
    }
    private func step(_ done: Bool, _ title: String, _ detail: String) -> some View {
        HStack(spacing: 12) {
            if done { Icon24(Ic.check, .white, 14, stroke: 2.6).frame(width: 26, height: 26).background(C.green, in: Circle()) }
            else { Circle().stroke(C.orange, lineWidth: 2).frame(width: 26, height: 26).overlay(Circle().fill(C.orange).frame(width: 9, height: 9)) }
            VStack(alignment: .leading, spacing: 1) { Txt(title, 14.5, 600); Txt(detail, 12.5, 500, color: C.muted) }
        }
    }
}

/// Chooses the full-screen ride screen for the current phase.
struct RideFlow: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        ZStack {
            if vm.chatOpen && [Phase.toPickup, .waiting, .inTrip].contains(vm.phase) {
                ChatScreen(chat: vm.chat, title: "Chat with \(vm.offer.rider.name)", quick: []) { vm.chatOpen = false }
            } else if vm.destination.picking {
                DestinationPicker(current: vm.offer.dropoff, near: vm.devicePoint, error: vm.destination.error, onPick: { p in Task { await vm.destination.change(p) } }, onClose: { vm.destination.picking = false })
            } else {
                switch vm.phase {
                case .offer: OfferScreen(vm: vm)
                case .toPickup: ToPickupScreen(vm: vm)
                case .waiting: WaitingScreen(vm: vm)
                case .inTrip: InTripScreen(vm: vm)
                case .collect: CollectFareScreen(vm: vm)
                case .complete: TripCompleteScreen(vm: vm)
                case .sosSent: SosSentScreen(vm: vm)
                case .none: EmptyView()
                }
            }
            HomeDialogs(vm: vm)
        }
    }
}

/// The Stopover button, and while one is running: how long it has been, that the first 90 seconds are free, and what the rider said.
private struct StopoverRow: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        if let s = vm.stopover {
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                let secs = max(0, Int(ctx.date.timeIntervalSince1970 - Double(s.startedAtMs) / 1000))
                VStack(alignment: .leading, spacing: 4) {
                    HStack { Txt("STOPOVER", 10.5, 700, color: C.orange, spacing: 0.8); Spacer(); Txt(String(format: "%d:%02d", secs / 60, secs % 60), 15, 800) }
                    Txt(s.riderSaidNo ? "The rider says this is not a stopover. Waiting is no longer charged." : secs < 90 ? "The first 90 seconds are free. Waiting is charged after that." : "Waiting is being charged.", 12.5, 500, color: C.muted)
                    Btn("Resume trip", kind: .outline, height: 44, size: 14) { vm.resumeTrip() }
                }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(C.orangeTint, in: RoundedRectangle(cornerRadius: 14))
            }
        } else {
            Button {
                vm.confirm(title: "Start a stopover?", text: "Use this when the rider stops to get something. The first 90 seconds are free, then your waiting is paid by the minute. The rider is told.", label: "Yes, start") { vm.startStopover() }
            } label: {
                HStack(spacing: 10) {
                    Icon24(Ic.pin, C.muted, 18)
                    VStack(alignment: .leading, spacing: 0) { Txt("Stopover", 13.5, 700); Txt("The rider is stopping to get something", 11.5, 500, color: C.muted) }.frame(maxWidth: .infinity, alignment: .leading)
                    Icon24(Ic.chevron, C.faint, 18)
                }.padding(.horizontal, 14).padding(.vertical, 12).background(C.bg, in: RoundedRectangle(cornerRadius: 14))
            }.buttonStyle(.plain)
        }
    }
}
