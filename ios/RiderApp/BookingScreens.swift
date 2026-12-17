import SwiftUI
import NinejaCore
import NinejaUI
import RiderKit

/// Where the map looks until the phone has a position: the middle of Nigeria, zoomed out to the whole country. Never a particular city.
let nigeriaCentre = MapPoint(9.0820, 8.6753)
let nigeriaZoom = 5.6


func fareRange(_ low: Kobo, _ high: Kobo) -> String { low == high ? naira(low) : "\(naira(low)) - \(naira(high))" }

func categoryBlurb(_ c: String) -> String {
    switch c { case "regular": return "Affordable everyday rides"; case "comfort": return "Newer cars, more space"; case "package": return "Send a parcel across town"; default: return "Everyday rides" }
}
func categoryIcon(_ c: String) -> [String] { c == "package" ? Ic.box : Ic.car }

// MARK: - Home tab

struct HomeTab: View {
    @Bindable var vm: RiderViewModel

    var body: some View {
        let here = vm.location.point
        GeometryReader { geo in
            let mapH = geo.size.height * 0.55
            ZStack(alignment: .top) {
                MapPanel(center: here ?? nigeriaCentre, zoom: here != nil ? 15.5 : nigeriaZoom,
                         markers: here.map { [MapMarker(.pickup, $0)] } ?? [], focusTick: vm.focusTick, follow: false)
                    .frame(height: mapH + 22).frame(maxHeight: .infinity, alignment: .top)
                HStack {
                    // the picture and greeting open Account, where the settings are
                    Button { vm.tab = 3 } label: {
                        HStack(spacing: 8) {
                            Avatar(String((vm.profile?.name ?? "Rider").prefix(1)).uppercased(), size: 30, fontSize: 13, photo: vm.photo)
                            Txt("Hi, " + firstName, 13.5, 700)
                        }.padding(.leading, 5).padding(.trailing, 14).padding(.vertical, 5)
                            .background(C.surface, in: Capsule()).overlay(Capsule().stroke(C.border))
                    }.buttonStyle(.plain).accessibilityLabel("Open my account and settings")
                    Spacer()
                    Button { vm.locateMe() } label: {
                        Icon24(Ic.locate, C.greenAccent, 24).frame(width: 46, height: 46).background(C.surface, in: Circle()).overlay(Circle().stroke(C.border))
                    }.buttonStyle(.plain).accessibilityLabel("Use my location")
                }
                .padding(16)
                VStack(spacing: 0) {
                    Spacer()
                    VStack(spacing: 10) {
                        Capsule().fill(C.border).frame(width: 40, height: 4).padding(.top, 8)
                        bookingBlock(located: here != nil)
                        quickActions
                        Spacer(minLength: 0)
                    }
                    .frame(height: geo.size.height - mapH + 22)
                    .frame(maxWidth: .infinity)
                    .background(C.surface, in: UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24))
                }
            }
        }
    }

    private var firstName: String {
        let n = vm.profile?.name.split(separator: " ").first.map(String.init) ?? ""
        return n.isEmpty ? "there" : n.prefix(1).uppercased() + n.dropFirst()
    }

    private func bookingBlock(located: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Txt("Where are you going?", 20, 800)
            Button { vm.prepareBooking(); vm.push(.whereTo) } label: {
                HStack(spacing: 12) {
                    Icon24(Ic.pin, C.orange, 22)
                    Txt("Search destination", 16, 700, color: C.muted)
                    Spacer()
                    Txt("Now", 12.5, 800, color: .white).padding(.horizontal, 12).padding(.vertical, 5).background(C.greenAccent, in: Capsule())
                }
                .padding(.horizontal, 16).padding(.vertical, 13)
                .background(C.raised, in: RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.greenAccent, lineWidth: 1.5))
            }.buttonStyle(.plain).accessibilityLabel("Where to")
            HStack(spacing: 8) {
                Button { vm.prepareBooking(); vm.activeField = 0; vm.push(.whereTo) } label: {
                    HStack(spacing: 10) {
                        Circle().fill(C.green).frame(width: 9, height: 9)
                        VStack(alignment: .leading, spacing: 0) {
                            Txt("Pickup", 10.5, 600, color: C.muted)
                            Txt(vm.pickupText.isEmpty ? (located ? "Current location" : "Finding you...") : vm.pickupText, 13.5, 700, maxLines: 1)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 12).padding(.vertical, 9).overlay(RoundedRectangle(cornerRadius: 14).stroke(C.border))
                }.buttonStyle(.plain).accessibilityLabel("Pickup location")
                Button { vm.openSchedule() } label: {
                    HStack(spacing: 8) {
                        Icon24(Ic.calendar, C.greenAccent, 20)
                        VStack(alignment: .leading, spacing: 0) { Txt("Schedule", 13.5, 800, color: C.greenAccent); Txt("a ride", 10.5, 600, color: C.greenAccent) }
                    }
                    .padding(.horizontal, 12).padding(.vertical, 9).background(C.greenTint, in: RoundedRectangle(cornerRadius: 14))
                }.buttonStyle(.plain).accessibilityLabel("Schedule a ride")
            }
        }.padding(.horizontal, 16)
    }

    private var quickActions: some View {
        let actions: [(String, [String], () -> Void)] = (vm.categories.map { c in (vm.categoryLabel(c), categoryIcon(c), { vm.bookCategory(c) }) }
            + [("Wallet", Ic.wallet, { vm.push(.wallet) })]).prefix(4).map { $0 }
        return VStack(alignment: .leading, spacing: 6) {
            Txt("Ride options", 14, 800)
            HStack(spacing: 8) {
                ForEach(actions.indices, id: \.self) { i in
                    Button(action: actions[i].2) {
                        VStack(spacing: 5) {
                            Icon24(actions[i].1, C.greenAccent, 19).frame(width: 34, height: 34).background(C.surface, in: Circle())
                            Txt(actions[i].0, 12, 700, maxLines: 1)
                        }
                        .frame(maxWidth: .infinity).padding(.vertical, 9).padding(.horizontal, 4).background(C.raised, in: RoundedRectangle(cornerRadius: 14))
                    }.buttonStyle(.plain).accessibilityLabel(actions[i].0)
                }
            }
        }.padding(.horizontal, 16)
    }
}

// MARK: - Where to

struct PlaceRow: View {
    let title: String
    let sub: String?
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                RoundIconTile(Ic.pin, tint: C.greenAccent, bg: C.greenTint, size: 38, iconSize: 20)
                VStack(alignment: .leading, spacing: 1) { Txt(title, 14, 600, maxLines: 2); if let sub { Txt(sub, 12, 500, color: C.muted) } }
                Spacer(minLength: 0)
            }.padding(.vertical, 12).contentShape(Rectangle())
        }.buttonStyle(.plain)
    }
}

/// One address box. It keeps its own text so typing is never overwritten by the answer coming back from the view model.
struct AddressInput: View {
    let label: String
    let value: String
    let active: Bool
    let hint: String
    let dot: Color
    let onChange: (String) -> Void
    var onFocused: () -> Void = {}
    var focus: FocusState<Int?>.Binding?
    var tag: Int = 0
    @State private var text = ""
    @State private var echoes: [String] = []

    var body: some View {
        HStack(spacing: 12) {
            Circle().fill(dot).frame(width: 10, height: 10)
            field
            if !value.isEmpty { Button { text = ""; onChange("") } label: { Icon24(Ic.close, C.faint, 16) }.buttonStyle(.plain).accessibilityLabel("Clear \(label)") }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .background(C.surface, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(active ? C.greenAccent : C.border, lineWidth: 1.5))
        .onAppear { text = value }
        .onChange(of: value) { _, v in if v != text && !echoes.contains(v) { text = v; echoes.removeAll() } }
        .onChange(of: text) { _, t in
            if t != value { echoes.append(t); if echoes.count > 12 { echoes.removeFirst() }; onChange(t) }
        }
    }

    @ViewBuilder private var field: some View {
        let tf = TextField(hint, text: $text).font(appFont(14.5, 600)).foregroundStyle(C.ink).submitLabel(.search).autocorrectionDisabled().textInputAutocapitalization(.words)
        if let focus { tf.focused(focus, equals: tag).onChange(of: focus.wrappedValue) { _, f in if f == tag { onFocused() } } }
        else { tf }
    }
}

struct WhereToScreen: View {
    @Bindable var vm: RiderViewModel
    @FocusState private var focus: Int?

    var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                VStack(spacing: 12) {
                    HStack(spacing: 12) { CircleIconButton(Ic.back, "Back") { vm.pop() }; Txt("Plan your ride", 20, 800); Spacer() }
                    AddressInput(label: "Pickup", value: vm.pickupText, active: vm.activeField == 0, hint: "Pickup address", dot: C.green, onChange: { vm.onFieldText(0, $0) }, onFocused: { vm.focusField(0) }, focus: $focus, tag: 0)
                    AddressInput(label: "Destination", value: vm.dropoffText, active: vm.activeField == 1, hint: "Where to?", dot: C.orange, onChange: { vm.onFieldText(1, $0) }, onFocused: { vm.focusField(1) }, focus: $focus, tag: 1)
                }.padding(.horizontal, 20).padding(.vertical, 16)
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if let p = vm.location.point { PlaceRow(title: "Use my current location", sub: "Where you are right now") { vm.choosePlace(Place(address: "Current location", point: p)) } }
                        PlaceRow(title: "Set \(vm.activeField == 0 ? "pickup" : "destination") on map", sub: "Move the map to place the pin") { vm.mapPinAddress = nil; vm.previewStart = nil; vm.push(.setOnMap) }
                        if vm.searching { Txt("Searching...", 13, 500, color: C.muted).padding(.vertical, 12) }
                        if let problem = vm.searchProblem { Txt(problem, 13, 600, color: C.redText).padding(.vertical, 12) }
                        if !vm.suggestions.isEmpty { Txt(vm.location.point != nil ? "NEARBY RESULTS" : "RESULTS", 11, 700, color: C.muted, spacing: 1.2).padding(.top, 14).padding(.bottom, 2) }
                        ForEach(Array(vm.suggestions.enumerated()), id: \.offset) { _, p in
                            let parts = p.address.components(separatedBy: ", ")
                            let away: String? = p.distanceKm.map { $0 < 1 ? "\(max(50, Int($0 * 1000)) / 10 * 10) m away" : String(format: "%.1f km away", $0) }
                            let sub = ([parts.dropFirst().joined(separator: ", ")] + [away].compactMap { $0 }).filter { !$0.isEmpty }.joined(separator: "  ·  ")
                            PlaceRow(title: parts.first ?? p.address, sub: sub.isEmpty ? nil : sub) { vm.choosePlace(p) }
                        }
                        let typed = vm.activeField == 0 ? vm.pickupText : vm.dropoffText
                        if !vm.searching, vm.searchProblem == nil, vm.suggestions.isEmpty, typed.count >= 3, (vm.activeField == 0 ? vm.pickup : vm.dropoff) == nil {
                            Txt("No places found. Try adding the area or town, like \"KFC Bodija, Ibadan\", or set it on the map.", 13, 500, color: C.muted).padding(.vertical, 12)
                        }
                    }.padding(.horizontal, 20).padding(.bottom, 36)
                }
                .scrollDismissesKeyboard(.interactively)
            }
        }
        .onAppear { focus = vm.activeField }
    }
}

struct SetOnMapScreen: View {
    @Bindable var vm: RiderViewModel
    /// Fixed when the screen opens. Moving the map clears previewStart, and a start worked out again after that would fall back to the
    /// rider's own location and pull the map away from the spot they were dragging to.
    @State private var start: MapPoint?
    init(vm: RiderViewModel) {
        self.vm = vm
        _start = State(initialValue: vm.previewStart ?? (vm.activeField == 0 ? vm.pickup?.point : vm.dropoff?.point) ?? vm.location.point)
    }
    var body: some View {
        ZStack {
            MapPanel(center: start ?? nigeriaCentre, zoom: start != nil ? 15.5 : nigeriaZoom, onCenterChange: { vm.onMapMoved($0) }).ignoresSafeArea()
            CenterPin()
            VStack {
                HStack { CircleIconButton(Ic.back, "Back") { vm.previewStart = nil; vm.pop() }; Spacer() }.padding(16)
                Spacer()
                CardBox {
                    Txt(vm.activeField == 0 ? "PICKUP" : "DESTINATION", 11, 500, color: C.muted, spacing: 1)
                    Txt(vm.mapPinAddress?.components(separatedBy: ", ").first ?? "Move the map to choose a spot", 16, 800, maxLines: 2)
                    if let shown = vm.mapPinAddress, let rest = shown.range(of: ", ").map({ String(shown[$0.upperBound...]) }), !rest.isEmpty { Txt(rest, 12.5, 500, color: C.muted, maxLines: 2) }
                    Txt("Move the map to adjust the pin.", 11.5, 500, color: C.faint)
                    Btn("Confirm location", enabled: vm.mapPinAddress != nil) { vm.confirmMapPin() }.padding(.top, 8)
                }.padding(16)
            }
        }
    }
}

// MARK: - Choosing the ride

struct SelectRideScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 0) {
                ZStack(alignment: .topLeading) {
                    MapPanel(markers: [vm.pickup.map { MapMarker(.pickup, $0.point) }, vm.dropoff.map { MapMarker(.dropoff, $0.point) }].compactMap { $0 },
                             lines: vm.route.map { [MapLine($0.points)] } ?? [], fit: (vm.route?.points ?? []), interactive: false)
                    CircleIconButton(Ic.back, "Back") { vm.pop() }.padding(16)
                }.frame(height: geo.size.height * 0.42)
                VStack(spacing: 10) {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 10) {
                            HStack {
                                Txt(vm.categories.count > 1 ? "Choose a ride" : "Your ride", 18, 800); Spacer()
                                if let r = vm.route { Txt(String(format: "%.1f km  -  %d min", Double(r.distanceM) / 1000, max(1, r.durationS / 60)), 12.5, 600, color: C.muted) }
                            }
                            if vm.quotesLoading { Txt("Getting fares...", 14, 500, color: C.muted).padding(.vertical, 14) }
                            if let e = vm.quotesError { Txt(e, 13.5, 600, color: C.redText) }
                            ForEach(vm.categories, id: \.self) { c in
                                if let q = vm.quotes[c] {
                                    let sel = vm.selectedCategory == c
                                    Button { vm.chooseCategory(c) } label: {
                                        HStack(spacing: 12) {
                                            RoundIconTile(categoryIcon(c), tint: C.greenAccent, bg: C.surface, size: 44)
                                            VStack(alignment: .leading, spacing: 1) {
                                                if vm.categories.count > 1 { Txt(vm.categoryLabel(c), 15, 800); Txt(categoryBlurb(c), 12, 500, color: C.muted) }
                                                else { Txt("Estimated fare", 15, 800); Txt("Worked out from your trip, the time and demand", 12, 500, color: C.muted) }
                                            }
                                            Spacer()
                                            VStack(alignment: .trailing, spacing: 1) { Txt(naira(q.expectedKobo), 15.5, 800); Txt(fareRange(q.lowKobo, q.highKobo), 11, 500, color: C.muted) }
                                        }
                                        .padding(14).background(sel ? C.greenTint : C.raised, in: RoundedRectangle(cornerRadius: 16))
                                        .overlay(RoundedRectangle(cornerRadius: 16).stroke(sel ? C.greenAccent : C.border, lineWidth: 1.5))
                                    }.buttonStyle(.plain).accessibilityLabel(vm.categoryLabel(c)).accessibilityAddTraits(sel ? .isSelected : [])
                                }
                            }
                            Txt("The final fare is worked out from the actual trip and may differ a little from the estimate.", 11.5, 500, color: C.muted)
                            PromoBox(vm: vm)
                            Txt("PAY WITH", 11, 500, color: C.muted, spacing: 1).padding(.top, 2)
                            HStack(spacing: 10) {
                                PayChoice(label: "Cash", icon: Ic.bank, selected: vm.payMethod == "cash") { vm.payMethod = "cash" }
                                PayChoice(label: "Wallet" + (vm.wallet.map { "  " + naira($0.availableKobo) } ?? ""), icon: Ic.wallet, selected: vm.payMethod == "wallet") { vm.payMethod = "wallet" }
                            }
                        }.padding(.bottom, 24)
                    }
                    Btn(vm.requesting ? "Requesting..." : (vm.categories.count > 1 ? "Request \(vm.categoryLabel(vm.selectedCategory))" : "Request ride"), enabled: vm.quotes[vm.selectedCategory] != nil && !vm.requesting) {
                        vm.requestRide()
                    }
                }
                .padding(20).background(C.surface, in: UnevenRoundedRectangle(topLeadingRadius: 26, topTrailingRadius: 26))
            }
        }
        .background(C.bg.ignoresSafeArea())
    }
}

struct PromoBox: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        if let applied = vm.promo {
            HStack(spacing: 10) {
                Icon24(Ic.gift, C.greenAccent, 20)
                VStack(alignment: .leading, spacing: 1) { Txt("\(applied.code) applied", 14, 800, color: C.greenAccent); Txt("You save about \(naira(applied.discountKobo)). You pay about \(naira(applied.payKobo)).", 12, 500, color: C.muted) }
                Spacer()
                Button { vm.clearPromo() } label: { Txt("Remove", 13, 700, color: C.greenAccent) }.buttonStyle(.plain)
            }.padding(12).background(C.greenTint, in: RoundedRectangle(cornerRadius: 14))
        } else {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    TextField("Promo code", text: $vm.promoText).font(appFont(14.5, 700)).foregroundStyle(C.ink).textInputAutocapitalization(.characters).autocorrectionDisabled()
                        .padding(.horizontal, 14).padding(.vertical, 12).background(C.raised, in: RoundedRectangle(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).stroke(C.border))
                        .onChange(of: vm.promoText) { _, v in let c = String(v.filter { $0.isLetter || $0.isNumber }.prefix(20)).uppercased(); if c != v { vm.promoText = c }; vm.promoMessage = nil }
                    Btn(vm.promoChecking ? "..." : "Apply", kind: .outline, enabled: vm.promoText.count >= 3 && !vm.promoChecking, height: 46, size: 14, fullWidth: false) { vm.applyPromo() }.frame(width: 88)
                }
                if let m = vm.promoMessage { Txt(m, 12.5, 600, color: C.redText) }
            }
        }
    }
}

struct PayChoice: View {
    let label: String
    let icon: [String]
    let selected: Bool
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) { Icon24(icon, C.greenAccent, 20); Txt(label, 13, 700, maxLines: 1); Spacer(minLength: 0) }
                .padding(12).background(selected ? C.greenTint : C.raised, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(selected ? C.greenAccent : C.border, lineWidth: 1.5))
        }.buttonStyle(.plain).accessibilityLabel(label).accessibilityAddTraits(selected ? .isSelected : [])
    }
}

struct WalletHoldScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        let need = vm.quotes[vm.selectedCategory]?.highKobo ?? 0
        let have = vm.wallet?.availableKobo ?? 0
        ScreenPage {
            VStack(spacing: 14) {
                HStack { CircleIconButton(Ic.back, "Back") { vm.pop() }; Spacer() }
                Spacer().frame(height: 20)
                RoundIconTile(Ic.wallet, tint: C.orangeIcon, bg: C.orangeTint, size: 88, iconSize: 40)
                Txt("Not enough in your wallet", 22, 800, align: .center)
                Txt("To pay from your wallet we hold the top of the fare range until the trip ends, then return what is not used.", 14, 500, color: C.muted, align: .center)
                CardBox {
                    VStack(spacing: 10) {
                        MoneyLine("Amount held", naira(need))
                        MoneyLine("Available now", naira(have))
                        DividerLine()
                        MoneyLine("Top up at least", naira(max(0, need - have)), bold: true)
                    }
                }
                Spacer()
                Btn("Top up wallet") { vm.topUpAmount = ((max(need - have, minTopUpKobo) + 49_999) / 50_000) * 50_000; vm.push(.topUp) }
                Btn("Pay with cash instead", kind: .outline) { vm.payMethod = "cash"; vm.pop() }
            }.padding(20)
        }
    }
}

// MARK: - Scheduling

struct ScheduleFormScreen: View {
    @Bindable var vm: RiderViewModel
    @FocusState private var focus: Int?
    var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Schedule a ride", onBack: { vm.pop() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        Txt("Book ahead, once or every week", 13, 500, color: C.muted)
                        HStack(spacing: 0) {
                            ForEach([("One time", false), ("Weekly", true)], id: \.0) { item in
                                let on = vm.schedWeekly == item.1
                                Button { vm.schedWeekly = item.1 } label: { Txt(item.0, 13.5, 700, color: on ? .white : C.muted, align: .center).frame(maxWidth: .infinity).padding(.vertical, 10).background(on ? C.green : .clear, in: Capsule()) }.buttonStyle(.plain)
                            }
                        }.padding(4).background(C.raised, in: Capsule())
                        AddressInput(label: "Pickup", value: vm.pickupText, active: vm.activeField == 0, hint: "Pickup address", dot: C.green, onChange: { vm.onFieldText(0, $0) }, onFocused: { vm.focusField(0) }, focus: $focus, tag: 0)
                        AddressInput(label: "Destination", value: vm.dropoffText, active: vm.activeField == 1, hint: "Destination address", dot: C.orange, onChange: { vm.onFieldText(1, $0) }, onFocused: { vm.focusField(1) }, focus: $focus, tag: 1)
                        ForEach(Array(vm.suggestions.enumerated()), id: \.offset) { _, p in
                            let parts = p.address.components(separatedBy: ", ")
                            PlaceRow(title: parts.first ?? p.address, sub: parts.dropFirst().joined(separator: ", ").isEmpty ? nil : parts.dropFirst().joined(separator: ", ")) {
                                vm.suggestions = []
                                if vm.activeField == 0 { vm.pickup = p; vm.pickupText = p.address } else { vm.dropoff = p; vm.dropoffText = p.address }
                            }
                        }
                        if vm.schedWeekly {
                            Txt("REPEATS ON", 11, 500, color: C.muted, spacing: 1)
                            HStack(spacing: 6) {
                                ForEach(Weekday.allCases, id: \.self) { d in
                                    let on = vm.schedDays.contains(d)
                                    Button { vm.toggleDay(d) } label: { Txt(d.short, 12, 700, color: on ? .white : C.ink, align: .center).frame(maxWidth: .infinity).frame(height: 42).background(on ? C.green : C.raised, in: RoundedRectangle(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).stroke(on ? C.green : C.border)) }.buttonStyle(.plain).accessibilityLabel(d.short).accessibilityAddTraits(on ? .isSelected : [])
                                }
                            }
                            LabeledPicker(label: "First ride", value: vm.schedFirstDate.map { lagos($0, "EEE d MMM") } ?? "Pick a date") { vm.dialog = .schedFirstDate }
                            if !vm.schedDays.isEmpty { Txt("Each chosen day is booked for \(vm.scheduleWeeks) weeks. You can cancel one ride or the whole series any time.", 12, 500, color: C.muted) }
                        } else {
                            LabeledPicker(label: "Date", value: vm.schedDate.map { lagos($0, "EEE d MMM") } ?? "Pick a date") { vm.dialog = .schedDate }
                        }
                        LabeledPicker(label: "Pickup time", value: timeText) { vm.dialog = .schedTime }
                        Txt("We start looking for a driver about 30 minutes before pickup. Pick a time at least 30 minutes from now.", 12, 500, color: C.muted)
                    }.padding(.horizontal, 20).padding(.bottom, 36)
                }.scrollDismissesKeyboard(.interactively)
                Btn("Review", enabled: vm.scheduleReady) { vm.reviewSchedule() }.padding(20)
            }
        }
    }
    private var timeText: String { let h = vm.schedHour % 12 == 0 ? 12 : vm.schedHour % 12; return String(format: "%d:%02d %@", h, vm.schedMinute, vm.schedHour < 12 ? "AM" : "PM") }
}

struct LabeledPicker: View {
    let label: String
    let value: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack { VStack(alignment: .leading, spacing: 1) { Txt(label, 11.5, 600, color: C.muted); Txt(value, 15, 700) }; Spacer(); Icon24(Ic.calendar, C.greenAccent, 20) }
                .padding(.horizontal, 16).padding(.vertical, 14).background(C.surface, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(C.border))
        }.buttonStyle(.plain).accessibilityLabel("\(label), \(value)")
    }
}

struct DatePickerSheet: View {
    let selected: Date?
    let onPick: (Date) -> Void
    var body: some View {
        let today = nigeriaCalendar.startOfDay(for: Date())
        SheetOverlay(onDismiss: { onPick(selected ?? today) }) {
            VStack(alignment: .leading, spacing: 10) {
                Txt("Pick a date", 18, 800)
                ScrollView {
                    VStack(spacing: 8) {
                        ForEach(0...60, id: \.self) { n in
                            let d = nigeriaCalendar.date(byAdding: .day, value: n, to: today) ?? today
                            let on = selected.map { nigeriaCalendar.isDate($0, inSameDayAs: d) } ?? false
                            Button { onPick(d) } label: {
                                HStack { Txt(n == 0 ? "Today" : n == 1 ? "Tomorrow" : lagos(d, "EEE d MMM"), 14.5, 700); Spacer(); if on { Icon24(Ic.check, C.greenAccent, 18, stroke: 2.4) } }
                                    .padding(14).background(on ? C.greenTint : C.raised, in: RoundedRectangle(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).stroke(on ? C.greenAccent : C.border))
                            }.buttonStyle(.plain)
                        }
                    }
                }.frame(height: 320)
            }.padding(20).background(C.surface)
        }
    }
}

struct TimePickerSheet: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(spacing: 14) {
                Txt("Pickup time", 18, 800)
                HStack(alignment: .center, spacing: 6) {
                    stepper(String(format: "%02d", vm.schedHour % 12 == 0 ? 12 : vm.schedHour % 12), up: { vm.schedHour = (vm.schedHour + 1) % 24 }, down: { vm.schedHour = (vm.schedHour + 23) % 24 })
                    Txt(":", 28, 800)
                    stepper(String(format: "%02d", vm.schedMinute), up: { vm.schedMinute = (vm.schedMinute + 5) % 60 }, down: { vm.schedMinute = (vm.schedMinute + 55) % 60 })
                    Button { vm.schedHour = (vm.schedHour + 12) % 24 } label: { Txt(vm.schedHour < 12 ? "AM" : "PM", 16, 800, color: C.greenAccent).padding(.horizontal, 16).padding(.vertical, 12).background(C.greenTint, in: RoundedRectangle(cornerRadius: 12)) }.buttonStyle(.plain).padding(.leading, 14).accessibilityLabel("AM or PM")
                }
                Btn("Done") { vm.dialog = nil }
            }.padding(20).background(C.surface)
        }
    }
    private func stepper(_ text: String, up: @escaping () -> Void, down: @escaping () -> Void) -> some View {
        VStack(spacing: 6) { CircleIconButton(Ic.arrowUp, "Increase", size: 38, action: up); Txt(text, 34, 800); CircleIconButton(Ic.arrowDown, "Decrease", size: 38, action: down) }
    }
}

struct ScheduleConfirmScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        let q = vm.quotes[vm.selectedCategory]
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Confirm schedule", onBack: { vm.pop() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        CardBox { RouteBlock(from: vm.pickupText, to: vm.dropoffText) }
                        CardBox {
                            VStack(spacing: 10) {
                                MoneyLine("When", vm.schedWeekly ? "Every " + vm.schedDays.sorted { $0.rawValue < $1.rawValue }.map(\.short).joined(separator: ", ") : (vm.schedDate.map { lagos($0, "EEE d MMM") } ?? ""))
                                MoneyLine("Time", String(format: "%d:%02d %@", vm.schedHour % 12 == 0 ? 12 : vm.schedHour % 12, vm.schedMinute, vm.schedHour < 12 ? "AM" : "PM"))
                                if vm.schedWeekly { MoneyLine("Length", "\(vm.scheduleWeeks) weeks") }
                                MoneyLine("Estimated fare", q.map { fareRange($0.lowKobo, $0.highKobo) } ?? (vm.quotesLoading ? "..." : "Not available"))
                            }
                        }
                        if vm.categories.count > 1 { // one ride on offer: nothing to choose
                        Txt("CATEGORY", 11, 500, color: C.muted, spacing: 1)
                        HStack(spacing: 8) {
                            ForEach(vm.categories, id: \.self) { c in
                                let on = vm.selectedCategory == c
                                Button { vm.selectedCategory = c } label: { Txt(vm.categoryLabel(c), 12.5, 700, align: .center, maxLines: 1).frame(maxWidth: .infinity).padding(.vertical, 12).background(on ? C.greenTint : C.raised, in: RoundedRectangle(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).stroke(on ? C.greenAccent : C.border, lineWidth: 1.5)) }.buttonStyle(.plain)
                            }
                        }
                        }
                        Txt("PAY WITH", 11, 500, color: C.muted, spacing: 1)
                        HStack(spacing: 10) {
                            PayChoice(label: "Cash", icon: Ic.bank, selected: vm.payMethod == "cash") { vm.payMethod = "cash" }
                            PayChoice(label: "Wallet", icon: Ic.wallet, selected: vm.payMethod == "wallet") { vm.payMethod = "wallet" }
                        }
                        Txt("You will not be charged now. Wallet rides hold the top of the fare range when the driver search starts.", 12, 500, color: C.muted)
                    }.padding(.horizontal, 20).padding(.bottom, 36)
                }
                Btn(vm.schedSaving ? "Saving..." : "Schedule", enabled: vm.route != nil && !vm.schedSaving) {
                    vm.confirm(title: "Schedule this ride?", text: "We will find your driver before pickup. You can cancel it any time.", label: "Yes, schedule") { vm.saveSchedule() }
                }.padding(20)
            }
        }
    }
}
