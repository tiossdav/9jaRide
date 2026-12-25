import SwiftUI
import NinejaCore
import NinejaUI
import RiderKit


private func statusLabel(_ s: String) -> String {
    switch s {
    case "TRIP_COMPLETED": return "Completed"
    case "CANCELLED_BY_RIDER", "CANCELLED_BY_DRIVER", "CANCELLED_BY_SYSTEM": return "Cancelled"
    case "NO_DRIVER_FOUND": return "No driver found"
    case "SCHEDULED": return "Scheduled"
    default: return "In progress"
    }
}

struct StatusChip: View {
    let status: String
    var body: some View {
        switch status {
        case "TRIP_COMPLETED", "SCHEDULED": Chip(statusLabel(status))
        default: Chip(statusLabel(status), fg: C.redText, bg: C.redCard)
        }
    }
}


struct TripsTab: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Trips", trailing: AnyView(Txt("\(vm.tripCount) completed", 12.5, 600, color: C.muted)))
                HStack(spacing: 0) {
                    ForEach(0..<2, id: \.self) { i in
                        let on = vm.tripsTab == i
                        let upcoming = vm.schedules.reduce(0) { $0 + $1.rides.filter { $0.status == "SCHEDULED" }.count }
                        let label = ["History", "Scheduled"][i] + (i == 1 && !vm.schedules.isEmpty ? " (\(upcoming))" : "")
                        Button { vm.tripsTab = i } label: { Txt(label, 13.5, 700, color: on ? .white : C.muted, align: .center).frame(maxWidth: .infinity).padding(.vertical, 10).background(on ? C.green : .clear, in: Capsule()) }.buttonStyle(.plain)
                    }
                }.padding(4).background(C.raised, in: Capsule()).padding(.horizontal, 20)
                ScrollView {
                    VStack(spacing: 10) {
                        if vm.tripsTab == 0 {
                            if vm.history.isEmpty && !vm.tripsLoad.loaded { ForEach(0..<4, id: \.self) { _ in SkeletonCard(lines: 2) } }
                            else if vm.history.isEmpty { EmptyState(icon: Ic.car, title: "No trips yet", sub: "Your completed rides will show up here.") }
                            ForEach(vm.history) { t in TripRow(t: t) { vm.openTrip(t.id) } }
                        } else {
                            if vm.schedules.isEmpty && !vm.tripsLoad.loaded { ForEach(0..<2, id: \.self) { _ in SkeletonCard(lines: 3) } }
                            else if vm.schedules.isEmpty { EmptyState(icon: Ic.calendar, title: "Nothing scheduled", sub: "Book a ride for later from the Home tab.") }
                            ForEach(vm.schedules) { s in ScheduleCard(vm: vm, s: s) }
                        }
                    }.padding(.horizontal, 20).padding(.top, 20).padding(.bottom, 40)
                }
                .refreshable { vm.refreshTrips() }
            }
        }
    }
}

struct TripRow: View {
    let t: RideListItem
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            CardBox(padding: 14) {
                HStack {
                    VStack(alignment: .leading, spacing: 1) { Txt(whenText(t.createdAt), 12.5, 600, color: C.muted); Txt(t.dropoffAddress ?? "Destination", 15, 800, maxLines: 1) }
                    Spacer()
                    Txt(t.fareKobo.map { naira($0) } ?? "", 15.5, 800)
                }
                HStack(spacing: 8) {
                    StatusChip(status: t.status)
                    Txt(t.paymentMethod == "wallet" ? "Wallet" : "Cash", 12, 500, color: C.muted)
                }.padding(.top, 8)
            }
        }.buttonStyle(.plain).accessibilityLabel("Trip \(t.shortCode)")
    }
}

struct ScheduleCard: View {
    @Bindable var vm: RiderViewModel
    let s: ScheduleView
    var body: some View {
        let upcoming = s.rides.filter { $0.status == "SCHEDULED" }
        CardBox(padding: 14) {
            HStack(spacing: 8) {
                Chip(s.repeatKind == "weekly" ? "Weekly" : "One time")
                Txt(vm.categoryLabel(s.category), 12, 600, color: C.muted); Spacer()
                Txt("\(upcoming.count) upcoming", 12, 600, color: C.muted)
            }
            RouteBlock(from: s.pickupAddress ?? "Pickup", to: s.dropoffAddress ?? "Destination").padding(.top, 10)
            VStack(alignment: .leading, spacing: 2) {
                ForEach(Array(upcoming.prefix(3).enumerated()), id: \.offset) { _, r in Txt(whenText(r.scheduledFor), 13.5, 700) }
                if upcoming.count > 3 { Txt("+ \(upcoming.count - 3) more", 12.5, 500, color: C.muted) }
            }.padding(.top, 10)
            Btn("Cancel", kind: .outline, height: 44, size: 14) { vm.askCancelSchedule(s) }.padding(.top, 10)
        }
    }
}

struct CancelScheduledSheet: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        let many = (vm.cancelTarget?.rides.filter { $0.status == "SCHEDULED" }.count ?? 0) > 1
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(spacing: 12) {
                Txt("Cancel scheduled ride", 18, 800)
                Txt(many ? "Cancel only the next ride, or the whole series?" : "This ride will be cancelled. You will not be charged.", 13.5, 500, color: C.muted, align: .center)
                if many { Btn("Only the next ride", kind: .outline) { vm.cancelScheduled(onlyNext: true) } }
                Btn(many ? "Cancel the whole series" : "Cancel ride", kind: .danger) { vm.cancelScheduled(onlyNext: false) }
                Btn("Keep it", kind: .outline) { vm.dialog = nil }
            }.padding(20).background(C.surface)
        }
    }
}

struct TripDetailsScreen: View {
    @Bindable var vm: RiderViewModel
    let id: String
    var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Trip details", onBack: { vm.pop() }, trailing: vm.detailRide.map { AnyView(Txt($0.shortCode, 12.5, 600, color: C.muted)) })
                if let r = vm.detailRide {
                    ScrollView {
                        VStack(spacing: 14) {
                            CardBox {
                                HStack { Txt(whenText(r.createdAt), 13, 600, color: C.muted); Spacer(); StatusChip(status: r.status) }
                                RouteBlock(from: r.pickupAddress ?? "Pickup", to: r.dropoffAddress ?? "Destination").padding(.top, 10)
                            }
                            CardBox {
                                VStack(spacing: 10) {
                                    if vm.categories.count > 1 { MoneyLine("Category", vm.categoryLabel(r.category)) }
                                    MoneyLine("Paid with", r.paymentMethod == "wallet" ? "Wallet" : "Cash")
                                    if let d = r.distanceM { MoneyLine("Distance", String(format: "%.1f km", Double(d) / 1000)) }
                                    if let fare = r.fareKobo {
                                        DividerLine(); MoneyLine("Fare", naira(fare), bold: r.discountKobo == 0)
                                        if r.discountKobo > 0 { MoneyLine("Promo \(r.promoCode ?? "")", "-" + naira(r.discountKobo)); DividerLine(); MoneyLine("You paid", naira(r.payableKobo ?? fare), bold: true) }
                                    } else if let e = r.estimate { DividerLine(); MoneyLine("Estimate", fareRange(e.low, e.high)) }
                                }
                            }
                            if let d = r.driver {
                                CardBox {
                                    HStack(spacing: 12) {
                                        Avatar(String(d.name.prefix(1)).uppercased(), size: 44, fontSize: 17)
                                        VStack(alignment: .leading, spacing: 1) { Txt(d.name, 15, 800); Txt([d.colour, d.make, d.plate].filter { !$0.isEmpty }.joined(separator: "  -  "), 12.5, 500, color: C.muted) }
                                        Spacer()
                                        if let s = r.myRating { HStack(spacing: 4) { StarFilled(C.orangeIcon, 14); Txt("\(s)", 13, 700) } }
                                    }
                                }
                            }
                        }.padding(.horizontal, 20).padding(.bottom, 36)
                    }
                    VStack(spacing: 8) {
                        if r.status == "TRIP_COMPLETED" { Btn("View receipt") { vm.push(.receipt(id)) } }
                        Btn("Report a problem", kind: .outline) { vm.push(.help) }
                    }.padding(20)
                } else {
                    VStack(spacing: 14) { SkeletonCard(lines: 2); SkeletonCard(lines: 4); SkeletonList(rows: 1, trailing: false) }.padding(.horizontal, 20).padding(.top, 6)
                    Spacer()
                }
            }
        }
    }
}

struct ReceiptScreen: View {
    @Bindable var vm: RiderViewModel
    let id: String
    @State private var choosing = false
    @State private var pdfURL: URL?
    @State private var pngURL: URL?
    @State private var shown: UIImage?
    @State private var shownRef: String?
    // loaded once for the whole screen: if each branch loaded it, showing the receipt would clear it and start again, for ever
    var body: some View { ZStack { content; if choosing { shareSheet } }.task(id: id) { vm.loadReceipt(id) } }

    /// The receipt as a file for the share sheet: never with the driver's details.
    private func fileData() -> ReceiptFileData? {
        guard let rc = vm.receipt, let r = vm.receiptRide else { return nil }
        let wallet = r.paymentMethod == "wallet"
        let status = ["PAID": "Paid", "REFUNDED": "Refunded", "HELD": "Payment held"][r.paymentStatus] ?? (wallet ? "Unpaid" : "Pay your driver in cash")
        let lines = rc.lines.map { ReceiptFileData.Line($0.label.isEmpty ? $0.kind : $0.label, $0.amountKobo) } + (rc.discountKobo > 0 ? [ReceiptFileData.Line("Promo \(rc.promoCode ?? "")".trimmingCharacters(in: .whitespaces), rc.discountKobo, negative: true)] : [])
        return ReceiptFileData(reference: r.shortCode, dateText: whenText(r.statusChangedAt ?? r.createdAt), timeText: "", pickup: r.pickupAddress ?? "Pickup", dropoff: r.dropoffAddress ?? "Destination",
                               distance: distanceText(r.distanceM ?? 0), duration: "\(max(1, (r.durationS ?? 0) / 60)) min", rideType: vm.categoryLabel(r.category),
                               lines: lines, totalKobo: rc.payableKobo, paymentMethod: wallet ? "Wallet" : "Cash", paymentStatus: status, paid: r.paymentStatus == "PAID")
    }

    /// The receipt on screen is the same picture that gets shared, so what the rider sees is what they send.
    private func makeShown() {
        guard let data = fileData(), shownRef != data.reference, let url = ReceiptFile.picture(data, logo: Image("brand_logo")), let ui = UIImage(contentsOfFile: url.path) else { return }
        pngURL = url; shown = ui; shownRef = data.reference
    }

    private func prepare() {
        guard let data = fileData() else { return }
        makeShown()
        pdfURL = ReceiptFile.pdf(data, logo: Image("brand_logo"))
        choosing = true
    }

    /// Share Receipt: the receipt as it will be sent, with "Share as image" and "Share as PDF" under it. Both are made on the phone, with no driver details.
    @ViewBuilder private var shareSheet: some View {
        VStack(spacing: 0) {
            ScreenHeader("Share Receipt", onBack: { choosing = false })
            ScrollView {
                if let url = pngURL, let ui = UIImage(contentsOfFile: url.path) {
                    Image(uiImage: ui).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 20)).padding(.horizontal, 20).padding(.vertical, 8)
                } else { Txt("Could not make the receipt. Please try again.", 14, 500, color: C.redText).padding(20) }
            }
            HStack(spacing: 0) {
                if let url = pngURL {
                    ShareLink(item: url, subject: Text("9jaRide receipt")) { Txt("Share as image", 15, 700, color: C.greenAccent, align: .center).frame(maxWidth: .infinity).padding(.vertical, 14) }
                }
                Rectangle().fill(C.border).frame(width: 1, height: 28)
                if let url = pdfURL {
                    ShareLink(item: url, subject: Text("9jaRide receipt")) { Txt("Share as PDF", 15, 700, color: C.greenAccent, align: .center).frame(maxWidth: .infinity).padding(.vertical, 14) }
                }
            }.padding(.vertical, 10).background(C.surface)
        }.background(C.bg)
    }

    @ViewBuilder private var content: some View {
        if vm.receipt != nil, let r = vm.receiptRide {
            VStack(spacing: 0) {
                ScreenHeader("Receipt", onBack: { vm.pop() })
                ScrollView {
                    if let ui = shown, shownRef == r.shortCode {
                        Image(uiImage: ui).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 20)).padding(.horizontal, 20).padding(.vertical, 8)
                    } else { SkeletonPage(cards: 2).padding(.horizontal, 20).padding(.vertical, 8) }
                }
                HStack(spacing: 10) {
                    Button { prepare() } label: {
                        Txt("Share receipt", 16, 700, align: .center).frame(maxWidth: .infinity).frame(height: 52).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.border, lineWidth: 1.5))
                    }.buttonStyle(.plain)
                    Btn("Done") { vm.pop() }
                }.padding(20).background(C.bg)
            }
            .onAppear { makeShown() }
            .onChange(of: vm.receiptRide?.shortCode) { _, _ in makeShown() }
            .onChange(of: vm.receipt?.payableKobo) { _, _ in makeShown() }
        } else {
            ScreenPage { VStack(spacing: 14) {
                ScreenHeader("Receipt", onBack: { vm.pop() })
                SkeletonPage(cards: 2).padding(.horizontal, 20).padding(.top, 6) // asked again by itself until it arrives
                Spacer() } }
        }
    }
}
