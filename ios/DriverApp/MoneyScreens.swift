import SwiftUI
import NinejaCore
import NinejaUI
import DriverKit

private func money(_ k: Kobo) -> String { naira(k, forceDecimals: k % 100 != 0) }

private struct StatTile: View {
    let value: String
    let label: String
    var valueColor: Color = C.ink
    var body: some View {
        VStack(alignment: .leading, spacing: 2) { Txt(label, 11, 600, color: C.muted, spacing: 0.8); Txt(value, 18, 800, color: valueColor) }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(C.surface, in: RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.border))
    }
}

/// What the driver owes and how it is being paid back. The cash-trip service charge can take the wallet below zero; wallet earnings, top-ups and bonuses
/// that arrive then pay it first, automatically, before anything is theirs to spend.
private struct DebtCard: View {
    let d: DebtSummary
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Txt(d.outstandingKobo > 0 ? "You owe 9jaRide" : "No debt", 12, 700, color: C.muted, spacing: 0.8)
            Txt(money(d.outstandingKobo), 26, 800, color: d.outstandingKobo > 0 ? C.ink : C.green)
            if d.outstandingKobo > 0 { Txt("Money that reaches your wallet, such as wallet-trip earnings, top-ups and bonuses, pays this off first, automatically.", 12.5, 500, color: C.muted) }
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 0) { Txt("Total owed", 11, 500, color: C.muted); Txt(money(d.incurredKobo), 14, 700) }.frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: 0) { Txt("Paid back", 11, 500, color: C.muted); Txt(money(d.recoveredKobo), 14, 700, color: C.green) }.frame(maxWidth: .infinity, alignment: .leading)
            }
            if !d.history.isEmpty {
                DividerLine()
                ForEach(Array(d.history.prefix(6).enumerated()), id: \.offset) { _, e in
                    HStack(spacing: 8) {
                        VStack(alignment: .leading, spacing: 0) { Txt(e.reason, 13, 600, maxLines: 1); Txt(e.at + " · still owed " + money(e.debtAfterKobo), 11.5, 500, color: C.muted, maxLines: 1) }
                        Spacer()
                        Txt((e.debtChangeKobo < 0 ? "- " : "+ ") + money(abs(e.debtChangeKobo)), 13, 700, color: e.debtChangeKobo < 0 ? C.green : C.ink)
                    }
                }
            }
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(d.outstandingKobo > 0 ? C.orangeTint : C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
    }
}

/// The driver's vehicle payment savings ("My Car, Payment in Progress"): money set aside from trip earnings toward what is still owed on their car.
/// It is shown apart from the wallet on purpose: it cannot be spent or withdrawn. Every figure comes from the server.
private struct VehicleSavingsCard: View {
    @Bindable var vm: DriverViewModel
    let s: VehicleSavings
    private var status: String {
        switch s.status {
        case "active": return "Saving"
        case "awaiting_agreement": return "Needs your acceptance"
        case "suspended": return "Suspended"
        case "completed": return "Completed"
        default: return "Cancelled"
        }
    }
    @State private var editingShare = false
    @State private var tripsOpen = false
    @State private var shareText = ""
    /// The driver changes their own share: a whole percent, held to the approved limits by the server, which says so in plain words when it is outside them.
    @ViewBuilder private var shareEditor: some View {
        if s.status == "active" || s.status == "awaiting_agreement" || s.status == "suspended" {
            if editingShare {
                VStack(alignment: .leading, spacing: 8) {
                    InputField("New share of each trip (%)", text: $shareText, placeholder: "20", keyboard: .numberPad, maxLength: 2)
                    HStack(spacing: 10) {
                        Btn("Cancel", kind: .outline, height: 44, size: 14) { editingShare = false; vm.savingsError = nil }
                        Btn("Save", height: 44, size: 14) {
                            guard let n = Int(shareText) else { return }
                            vm.confirm(title: "Change your share to \(n)%?", text: "From your next trip, \(n)% of your net earnings is set aside toward your vehicle. Trips already done are not changed. By saying yes you agree to this share.", label: "Yes, I agree") {
                                vm.changeVehicleShare(percent: n) { ok in if ok { editingShare = false } }
                            }
                        }
                    }
                    if let e = vm.savingsError { Txt(e, 12.5, 600, color: C.red) }
                }
            } else {
                Btn("Change my share", kind: .outline, height: 40, size: 13.5) { shareText = String(Int(s.percent.rounded())); editingShare = true }
            }
        }
    }
    private func pct(_ p: Double) -> String { p.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(p)) + "%" : String(p) + "%" }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack { Txt("VEHICLE PAYMENT SAVINGS", 12, 700, color: C.muted, spacing: 0.8); Spacer(); Txt(status, 12, 700, color: s.status == "completed" ? C.green : C.muted) }
            Txt(money(s.savedKobo), 26, 800, color: C.green)
            Txt("saved toward your vehicle", 12.5, 500, color: C.muted)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(C.raised)
                    Capsule().fill(C.green).frame(width: g.size.width * min(1.0, max(0.0, Double(s.percentPaid) / 100.0)))
                }
            }.frame(height: 8)
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 0) { Txt("Owed when approved", 11, 500, color: C.muted); Txt(money(s.outstandingKobo), 14, 700) }.frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: 0) { Txt("Remaining", 11, 500, color: C.muted); Txt(money(s.remainingKobo), 14, 700) }.frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 0) { Txt("Share of each trip", 11, 500, color: C.muted); Txt(pct(s.percent), 14, 700) }.frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: 0) { Txt("Paid so far", 11, 500, color: C.muted); Txt("\(s.percentPaid)%", 14, 700) }.frame(maxWidth: .infinity, alignment: .leading)
            }
            shareEditor
            Txt(s.explanation.isEmpty ? "This is money set aside from your trip earnings toward your vehicle. It is kept apart from your wallet: you cannot spend or withdraw it." : s.explanation, 12.5, 500, color: C.muted)
            if s.needsAgreement {
                Txt("The terms of your plan were set or changed. Nothing is set aside from your trips until you accept them.", 12.5, 600)
                Btn("Accept the terms", height: 44, size: 14) { vm.acceptSavingsTerms() }
                if let e = vm.savingsError { Txt(e, 12.5, 600, color: C.red) }
            }
            if !s.contributions.isEmpty {
                DividerLine()
                // the trips that added to the savings sit in a drop-down, closed to begin with, so the card stays short
                Button { withAnimation(.easeInOut(duration: 0.2)) { tripsOpen.toggle() } } label: {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 0) {
                            Txt("Trips that added to your savings", 14, 700)
                            Txt(s.contributions.count == 1 ? "1 trip" : "\(min(s.contributions.count, 10)) trips", 11.5, 500, color: C.muted)
                        }.frame(maxWidth: .infinity, alignment: .leading)
                        Icon24(tripsOpen ? Ic.arrowUpIos : Ic.arrowDownIos, C.muted, 18, stroke: 2.4)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10).background(C.raised, in: RoundedRectangle(cornerRadius: 14))
                }.buttonStyle(.plain).accessibilityLabel(tripsOpen ? "Hide the trips that added to your savings" : "Show the trips that added to your savings")
                if tripsOpen {
                    Txt("Each trip used the share that was set when it was made, so it can differ from the share now.", 11.5, 500, color: C.muted)
                    ForEach(Array(s.contributions.prefix(10).enumerated()), id: \.offset) { _, c in
                        HStack(spacing: 8) {
                            VStack(alignment: .leading, spacing: 0) { Txt("Trip " + c.tripCode, 13, 600, maxLines: 1); Txt(c.at + " · " + pct(c.percent) + " · still to pay " + money(c.remainingAfterKobo), 11.5, 500, color: C.muted, maxLines: 1) }
                            Spacer()
                            Txt("+ " + money(c.amountKobo), 13, 700, color: C.green)
                        }
                    }
                }
            }
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
    }
}

/// Wallet, overview and the way into daily earnings and payouts.
struct EarningsScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        let gross = vm.trips.reduce(Kobo(0)) { $0 + $1.receipt.total }
        let last = vm.transactions.first
        let privacy = AmountPrivacy.shared
        ScreenPage {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    // who, help and the bell
                    HStack(spacing: 10) {
                        Avatar(String(vm.profile.name.prefix(1)), size: 40, fontSize: 16, photo: vm.photo)
                        VStack(alignment: .leading, spacing: 0) {
                            Txt("Hi, " + (vm.profile.name.split(separator: " ").first.map(String.init) ?? ""), 15, 800, maxLines: 1)
                            Txt("Earnings and wallet", 11.5, 500, color: C.muted)
                        }
                        Spacer(minLength: 0)
                        CircleIconButton(Ic.headset, "Help", size: 40) { vm.push(.help) }
                        BellButton(unread: vm.unreadMessages > 0) { vm.push(.inbox) }
                    }

                    // the balance box: Available and the eye on the left, Fund wallet on the right, the amount whole below, then earned today, and the last movement
                    BalanceCard(
                        label: "Available", amount: naira(vm.walletKobo, forceDecimals: true), actionLabel: "Fund wallet", onAction: { vm.push(.fundWallet) },
                        metaLabel: "Earned today", metaValue: naira(vm.earningsKobo), facts: [vm.tripsToday == 1 ? "1 trip" : "\(vm.tripsToday) trips"],
                        strip: last.map { t in BalanceStrip(title: t.title, amount: (t.direction == .in ? "+" : "−") + naira(t.amount, forceDecimals: true)) { vm.push(.transactions) } }
                    )

                    // only what matters now
                    if vm.walletKobo < 0 {
                        SmartNote(Ic.warning, "Wallet owes \(privacy.shown(naira(-vm.walletKobo))). Top up to go online.", "Top up", warn: true) { vm.push(.fundWallet) }
                    }

                    // quick actions
                    HStack(spacing: 0) {
                        QuickTile(Ic.bank, "Payout") { vm.push(.payout) }
                        QuickTile(Ic.wallet, "Fund wallet") { vm.push(.fundWallet) }
                        QuickTile(Ic.calendar, "Daily") { vm.push(.dailyEarnings) }
                        QuickTile(Ic.gift, "Bonus") { vm.push(.bonus) }
                    }
                    .padding(.vertical, 12).padding(.horizontal, 6).background(C.surface, in: RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.border))

                    // the four figures in one box; each one fits its tile whatever the amount
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Txt("Earnings overview", 14, 800); Spacer()
                            Button { vm.dialog = .dateFilter } label: {
                                HStack(spacing: 6) { Txt(vm.filterLabel ?? "Filter", 12, 700, maxLines: 1); Icon24(Ic.arrowDownIos, C.ink, 12, stroke: 2.6) }
                                    .padding(.horizontal, 11).padding(.vertical, 7).background(C.raised, in: Capsule()).overlay(Capsule().stroke(C.border))
                            }.buttonStyle(.plain).accessibilityLabel("Filter by date")
                        }
                        HStack(spacing: 8) { FigureTile("REVENUE", privacy.shown(naira(gross))); FigureTile("TRIPS DONE", String(vm.trips.count)) }
                        HStack(spacing: 8) { FigureTile("BONUS", privacy.shown(naira(vm.bonusKobo))); FigureTile("PENDING", privacy.shown(naira(0))) }
                    }
                    .padding(12).background(C.surface, in: RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.border))

                    if let s = vm.vehicleSavings { VehicleSavingsCard(vm: vm, s: s) }
                    if let d = vm.debt, d.outstandingKobo > 0 || !d.history.isEmpty { DebtCard(d: d) }
                    MenuRow(Ic.calendar, "Daily earnings", detail: "Breakdown of settled trips") { vm.push(.dailyEarnings) }
                    MenuRow(Ic.bank, "Payout history", detail: "Your payouts and the next one") { vm.push(.payout) }
                }.padding(.horizontal, 18).padding(.top, 18).padding(.bottom, 24)
            }
            .refreshable { vm.loadAccount() }
        }
    }
}

/// A short line that matters now, with the one action that answers it.
private struct SmartNote: View {
    let icon: [String], text: String, action: String, warn: Bool, onAction: () -> Void
    init(_ icon: [String], _ text: String, _ action: String, warn: Bool, onAction: @escaping () -> Void) { self.icon = icon; self.text = text; self.action = action; self.warn = warn; self.onAction = onAction }
    var body: some View {
        HStack(spacing: 10) {
            Icon24(icon, warn ? C.orange : C.greenAccent, 15, stroke: 2.2).frame(width: 28, height: 28).background(warn ? C.orangeTint : C.greenTint, in: Circle())
            Txt(text, 12, 600).frame(maxWidth: .infinity, alignment: .leading)
            Button(action: onAction) { Txt(action, 12, 700, color: .white, maxLines: 1).padding(.horizontal, 11).padding(.vertical, 7).background(warn ? C.orange : C.green, in: RoundedRectangle(cornerRadius: 10)) }.buttonStyle(.plain)
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(warn ? C.orangeTint : C.surface, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(warn ? C.orange.opacity(0.4) : C.border))
    }
}

private struct QuickTile: View {
    let icon: [String], label: String, action: () -> Void
    init(_ icon: [String], _ label: String, action: @escaping () -> Void) { self.icon = icon; self.label = label; self.action = action }
    var body: some View {
        Button(action: action) {
            VStack(spacing: 6) {
                Icon24(icon, C.greenAccent, 23).frame(width: 46, height: 46).background(C.greenTint, in: RoundedRectangle(cornerRadius: 14))
                Txt(label, 11.5, 700, align: .center, maxLines: 1)
            }.frame(maxWidth: .infinity).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(label)
    }
}

/// One of the four figures: its label, and the amount at its largest that still fits the tile without being shortened.
private struct FigureTile: View {
    let label: String, value: String
    init(_ label: String, _ value: String) { self.label = label; self.value = value }
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Txt(label, 10, 700, color: C.muted, spacing: 0.6)
            AmountText(value, maxSize: 16, minSize: 10)
        }.padding(10).frame(maxWidth: .infinity, alignment: .leading).background(C.raised, in: RoundedRectangle(cornerRadius: 12))
    }
}

struct DateFilterSheet: View {
    @Bindable var vm: DriverViewModel
    @State private var month = nigeriaCalendar.startOfDay(for: Date())
    @State private var start: Date?
    @State private var end: Date?

    private var cal: Calendar { nigeriaCalendar }
    private func fmt(_ d: Date?) -> String { d.map { lagos($0, "d MMM yyyy") } ?? "Select" }

    var body: some View {
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 2) { Txt("Filter by date", 18, 800); Txt("Pick a start and end date for the overview", 13, 500, color: C.muted) }
                HStack(spacing: 10) { box("START DATE", fmt(start), active: start == nil || end != nil); box("END DATE", fmt(end), active: start != nil && end == nil) }
                HStack {
                    VStack(alignment: .leading, spacing: 0) { Txt(lagos(month, "MMMM"), 16, 800); Txt(lagos(month, "yyyy"), 12.5, 500, color: C.muted) }
                    Spacer()
                    CircleIconButton(Ic.back, "Previous month", size: 38) { month = cal.date(byAdding: .month, value: -1, to: month) ?? month }
                    CircleIconButton(Ic.chevron, "Next month", size: 38) { month = cal.date(byAdding: .month, value: 1, to: month) ?? month }
                }
                HStack(spacing: 0) { ForEach(Array(["S", "M", "T", "W", "T", "F", "S"].enumerated()), id: \.offset) { _, d in Txt(d, 12, 600, color: C.muted, align: .center).frame(maxWidth: .infinity) } }
                grid
                HStack(spacing: 10) {
                    Btn("Reset", kind: .outline) { start = nil; end = nil; vm.setFilter(start: nil, end: nil); vm.dialog = nil }
                    Btn("Apply", enabled: start != nil && end != nil) { vm.setFilter(start: start, end: end); vm.dialog = nil }
                }
            }.padding(20).background(C.surface)
        }
        .onAppear { start = vm.filterStart; end = vm.filterEnd }
    }

    private var grid: some View {
        let first = cal.date(from: cal.dateComponents([.year, .month], from: month)) ?? month
        let offset = cal.component(.weekday, from: first) - 1 // Sunday first
        let days = cal.range(of: .day, in: .month, for: first)?.count ?? 30
        let rows = (offset + days + 6) / 7
        return VStack(spacing: 2) {
            ForEach(0..<rows, id: \.self) { r in
                HStack(spacing: 2) {
                    ForEach(0..<7, id: \.self) { c in
                        let n = r * 7 + c - offset + 1
                        if n >= 1 && n <= days, let d = cal.date(byAdding: .day, value: n - 1, to: first) {
                            let edge = (start.map { cal.isDate($0, inSameDayAs: d) } ?? false) || (end.map { cal.isDate($0, inSameDayAs: d) } ?? false)
                            let inRange = start != nil && end != nil && d >= start! && d <= end!
                            Button { pick(d) } label: { Txt("\(n)", 13.5, 600, color: edge ? .white : C.ink, align: .center).frame(maxWidth: .infinity).frame(height: 36).background(edge ? C.green : (inRange ? C.greenTint : .clear), in: Circle()) }.buttonStyle(.plain).accessibilityLabel("\(n)")
                        } else { Color.clear.frame(maxWidth: .infinity).frame(height: 36) }
                    }
                }
            }
        }
    }

    private func pick(_ d: Date) {
        if start == nil || end != nil { start = d; end = nil }
        else if let s = start, d < s { start = d } else { end = d }
    }

    private func box(_ label: String, _ value: String, active: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) { Txt(label, 10.5, 600, color: C.muted, spacing: 1); Txt(value, 14.5, 700, color: value == "Select" ? C.faint : C.ink) }
            .padding(12).frame(maxWidth: .infinity, alignment: .leading).background(C.surface, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(active ? C.greenAccent : C.border, lineWidth: 1.5))
    }
}

/// One chosen day's money (Nigeria time), worked out by the server. The day is picked on a calendar.
struct DailyEarningsScreen: View {
    @Bindable var vm: DriverViewModel
    @State private var picking = false
    @State private var picked = Date()
    private func line(_ r: DayRow) -> String {
        switch r.kind {
        case "minus": return nairaMinus(r.amountKobo)
        case "plus": return "+" + naira(r.amountKobo, forceDecimals: true)
        default: return naira(r.amountKobo, forceDecimals: true)
        }
    }
    var body: some View {
        let today = nigeriaCalendar.startOfDay(for: Date())
        let day = vm.earningsDay ?? today
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Daily earnings", onBack: { vm.pop() })
                Txt("Nigeria time", 13, 500, color: C.muted).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
                ScrollView {
                    VStack(spacing: 12) {
                        Button { picked = day; picking = true } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Txt("Day", 11.5, 600, color: C.muted)
                                    Txt((day == today ? "Today · " : "") + lagos(day, "EEE d MMM yyyy"), 15, 700)
                                }
                                Spacer()
                                Icon24(Ic.calendar, C.greenAccent, 20)
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12).background(C.surface, in: RoundedRectangle(cornerRadius: 14))
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(C.border, lineWidth: 1))
                        }.buttonStyle(.plain).accessibilityLabel("Choose a day")
                        if vm.dayFailed {
                            VStack(spacing: 10) {
                                Txt("We could not load this day.", 14, 600, color: C.muted)
                                Button("Try again") { vm.showEarningsDay(day) }
                            }.padding(.top, 24)
                        } else if let d = vm.dayEarnings {
                            VStack(alignment: .leading, spacing: 4) {
                                Txt("You earned", 13, 500, color: C.onGreenMuted); Txt(naira(d.earnedKobo), 38, 800, color: .white)
                                Txt("\(d.trips) trip\(d.trips == 1 ? "" : "s") · Cash \(naira(d.cashKobo)) · Wallet \(naira(d.walletKobo))", 12.5, 500, color: C.onGreenMuted)
                            }.padding(18).frame(maxWidth: .infinity, alignment: .leading).background(C.green, in: RoundedRectangle(cornerRadius: 22))
                            if d.trips == 0 {
                                Txt("No trips on this day.", 14, 600, color: C.muted).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 4)
                            } else {
                                CardBox {
                                    VStack(spacing: 18) {
                                        ForEach(d.breakdown) { r in
                                            if r.kind == "total" { DividerLine() }
                                            MoneyLine(r.label, line(r), bold: r.kind == "total")
                                        }
                                    }
                                }
                                if !d.hand.isEmpty { CardBox {
                                    VStack(spacing: 12) {
                                        ForEach(d.hand) { r in MoneyLine(r.label, line(r), color: r.kind == "minus" ? C.redText : C.ink) }
                                    }
                                } }
                            }
                        } else {
                            Txt("Loading...", 14, 600, color: C.muted).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 24)
                        }
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                }
            }
        }
        .onAppear { if vm.earningsDay == nil { vm.showEarningsDay(today) } }
        .sheet(isPresented: $picking) {
            VStack(spacing: 8) {
                Txt("Choose a day", 18, 800).frame(maxWidth: .infinity, alignment: .leading)
                DatePicker("", selection: $picked, in: ...Date(), displayedComponents: .date)
                    .datePickerStyle(.graphical).labelsHidden()
                    .environment(\.calendar, nigeriaCalendar).environment(\.timeZone, nigeriaTime)
                    .onChange(of: picked) { _, new in picking = false; if nigeriaCalendar.startOfDay(for: new) != day { vm.showEarningsDay(new) } }
            }
            .padding(20).presentationDetents([.medium])
        }
    }
}

/// Automatic payouts. Only wallet earnings count; cash stays with the driver.
struct PayoutScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Payout", onBack: { vm.pop() })
                Txt("Paid out automatically to your bank", 13, 500, color: C.muted).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
                ScrollView {
                    VStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 6) {
                            Txt("Next payout balance", 13, 500, color: C.onGreenMuted); Txt(naira(vm.payoutAvailable?.payable ?? 0), 38, 800, color: .white)
                            Txt("Paid out automatically once wallet earnings reach ₦5,000", 12.5, 500, color: C.onGreenMuted)
                            if let a = vm.payoutAvailable, a.keptForFees > 0 { Txt("\(naira(a.keptForFees)) you topped up stays in your wallet for cash-trip fees", 12.5, 500, color: C.onGreenMuted) }
                            if let a = vm.payoutAvailable, a.owed > 0 { Txt("You owe \(naira(a.owed)) in cash-trip fees. Top up to clear it.", 12.5, 600, color: .white) }
                        }.padding(18).frame(maxWidth: .infinity, alignment: .leading).background(C.green, in: RoundedRectangle(cornerRadius: 22))
                        HStack(spacing: 10) { StatTile(value: naira(0), label: "IN PROGRESS"); StatTile(value: naira(vm.payouts.reduce(Kobo(0)) { $0 + $1.amount }), label: "TOTAL PAID") }
                        HStack(spacing: 12) {
                            RoundIconTile(Ic.bank, tint: C.greenAccent, bg: C.greenTint, size: 42, round: false, iconSize: 20)
                            VStack(alignment: .leading, spacing: 1) {
                                Txt("Bank account", 15, 700)
                                Txt(vm.profile.bank.map { "\($0.bank) · " + String(repeating: "*", count: 6) + String($0.number.suffix(4)) } ?? "Not added yet", 12.5, 500, color: C.muted)
                            }
                            Spacer(minLength: 0)
                            Btn(vm.profile.bank == nil ? "Add" : "Change", height: 38, size: 13.5, fullWidth: false) { vm.push(.bankAccountForm) }.frame(width: 78)
                        }.padding(14).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                        HStack(spacing: 10) { Icon24(Ic.wallet, C.muted, 18); Txt("Cash you collect from riders stays with you. Only wallet-trip earnings are paid out.", 12.5, 500, color: C.muted) }
                            .padding(12).background(C.surface.opacity(0.6), in: RoundedRectangle(cornerRadius: 14))
                        if vm.payouts.isEmpty {
                            VStack(spacing: 8) { RoundIconTile(Ic.bank, tint: C.faint, bg: C.surface, size: 72, iconSize: 30); Txt("No payouts yet", 16, 700); Txt("Your payouts will show here.", 13, 500, color: C.muted) }.padding(.top, 28)
                        } else {
                            ForEach(Array(vm.payouts.enumerated()), id: \.offset) { _, p in
                                HStack { VStack(alignment: .leading, spacing: 0) { Txt(naira(p.amount), 15, 700); Txt(p.whenText, 12.5, 500, color: C.muted) }; Spacer(); Chip(p.status) }
                                    .padding(14).background(C.surface, in: RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.border))
                            }
                        }
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                }
            }
        }
    }
}

private let banks = ["Access Bank", "Fidelity Bank", "First Bank", "FCMB", "GTBank", "Kuda", "Moniepoint", "Opay", "PalmPay", "Polaris Bank", "Stanbic IBTC", "Sterling Bank", "UBA", "Union Bank", "Wema Bank", "Zenith Bank"]

/// The account name comes back from the bank and is shown to the driver to confirm; they cannot type it.
struct BankAccountScreen: View {
    @Bindable var vm: DriverViewModel
    @State private var bank = ""
    @State private var number = ""
    @State private var picking = false

    var body: some View {
        let nameShown: String? = number.count == 10 && !bank.isEmpty ? vm.profile.name.uppercased() : nil
        ZStack {
            ScreenPage {
                VStack(spacing: 0) {
                    ScreenHeader("Payout bank account", onBack: { vm.pop() })
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            Txt("Where we send your earnings", 13, 500, color: C.muted)
                            Button { picking = true } label: { labeled("Bank", bank.isEmpty ? "Select your bank" : bank, placeholder: bank.isEmpty) { Icon24(Ic.chevron, C.faint, 18) } }.buttonStyle(.plain).accessibilityLabel("Select bank")
                            InputField("Account number", text: $number, placeholder: "0123456789", keyboard: .numberPad, maxLength: 10)
                                .onChange(of: number) { _, v in let d = String(v.filter(\.isNumber).prefix(10)); if d != v { number = d } }
                            labeled("Account name", nameShown ?? "Shown after we check your account", placeholder: nameShown == nil) { if nameShown != nil { Icon24(Ic.check, C.greenAccent, 20, stroke: 2.4) } }
                            Txt("Wallet earnings of ₦5,000 or more are paid out automatically. Cash you collect stays with you.", 12.5, 500, color: C.muted)
                        }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                    }
                    Btn("Save bank account", enabled: nameShown != nil) {
                        vm.confirm(title: "Save this bank account?", text: "Your payouts will go to this account. Check the name shown is yours.", label: "Yes, save") { vm.saveBank(bank: bank, number: number) }
                    }.padding(20)
                }
            }
            if picking {
                SheetOverlay(onDismiss: { picking = false }) {
                    VStack(alignment: .leading, spacing: 8) {
                        Txt("Select your bank", 18, 800)
                        ScrollView {
                            VStack(spacing: 0) {
                                ForEach(banks, id: \.self) { b in
                                    Button { bank = b; picking = false } label: { HStack { Txt(b, 15, 600); Spacer(); if b == bank { Icon24(Ic.check, C.greenAccent, 20, stroke: 2.4) } }.padding(.vertical, 14).contentShape(Rectangle()) }.buttonStyle(.plain)
                                    DividerLine()
                                }
                            }
                        }.frame(height: 380)
                    }.padding(20).background(C.surface)
                }
            }
        }
        .onAppear { bank = vm.profile.bank?.bank ?? ""; number = vm.profile.bank?.number ?? "" }
    }

    private func labeled<T: View>(_ label: String, _ value: String, placeholder: Bool, @ViewBuilder trailing: () -> T) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Txt(label, 13, 600, color: C.muted)
            HStack { Txt(value, 15, 500, color: placeholder ? C.faint : C.ink); Spacer(); trailing() }
                .padding(.horizontal, 14).padding(.vertical, 13).background(C.raised, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(C.border))
        }
    }
}

struct TransactionsScreen: View {
    @Bindable var vm: DriverViewModel
    @State private var filter = "All"
    var body: some View {
        let inflow = vm.transactions.filter { $0.direction == .in }.reduce(Kobo(0)) { $0 + $1.amount }
        let outflow = vm.transactions.filter { $0.direction == .out }.reduce(Kobo(0)) { $0 + $1.amount }
        let shown = vm.transactions.filter { filter == "All" || (filter == "Inflow") == ($0.direction == .in) }
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Transactions", onBack: { vm.pop() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(spacing: 10) {
                            tile(Ic.arrowDown, C.greenAccent, "INFLOW", naira(inflow)); tile(Ic.arrowUp, C.orange, "OUTFLOW", naira(outflow))
                        }
                        HStack(spacing: 8) { ForEach(["All", "Inflow", "Outflow"], id: \.self) { f in PillChoice(f, selected: f == filter) { filter = f } } }
                        Txt("HISTORY", 12, 600, color: C.muted, spacing: 1)
                        if shown.isEmpty { VStack(spacing: 10) { RoundIconTile(Ic.wallet, tint: C.faint, bg: C.surface, size: 72, iconSize: 30); Txt("No transactions yet", 15, 700, color: C.muted) }.frame(maxWidth: .infinity).padding(.top, 30) }
                        ForEach(shown) { t in
                            HStack(spacing: 12) {
                                RoundIconTile(t.direction == .in ? Ic.arrowDown : Ic.arrowUp, tint: t.direction == .in ? C.greenAccent : C.orange, bg: t.direction == .in ? C.greenTint : C.orangeTint, size: 40, iconSize: 18)
                                VStack(alignment: .leading, spacing: 0) { Txt(t.title, 14, 700); Txt(t.whenText, 12, 500, color: C.muted) }
                                Spacer()
                                Txt((t.direction == .in ? "+" : "−") + naira(t.amount, forceDecimals: true), 14.5, 800, color: t.direction == .in ? C.greenAccent : C.ink)
                            }.padding(14).background(C.surface, in: RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.border))
                        }
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                }
                .refreshable { vm.loadAccount() }
            }
        }
    }
    private func tile(_ icon: [String], _ tint: Color, _ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 4) { HStack(spacing: 6) { Icon24(icon, tint, 16); Txt(label, 11, 600, color: C.muted, spacing: 0.8) }; Txt(value, 18, 800) }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(C.surface, in: RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.border))
    }
}

/// Fund the wallet: Paystack takes the payment inside the app and the server credits the wallet.
struct FundWalletScreen: View {
    @Bindable var vm: DriverViewModel
    @State private var text = ""
    var body: some View {
        let debt: Kobo = vm.walletKobo < 0 ? -vm.walletKobo : 0
        let typed = nairaTextToKobo(text)
        let amount = typed ?? 0
        let problem = text.isEmpty ? nil : topUpProblem(typed)
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Fund wallet", onBack: { vm.pop() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        if debt > 0 { Txt("Your wallet is \(naira(vm.walletKobo)). Top up at least \(naira(debt)) to go online.", 13.5, 600).padding(14).frame(maxWidth: .infinity, alignment: .leading).background(C.orangeTint, in: RoundedRectangle(cornerRadius: 18)) }
                        Txt("Amount", 12.5, 600, color: C.muted)
                        ForEach([[100_000, 200_000, 500_000], [1_000_000, 2_000_000]], id: \.self) { row in
                            HStack(spacing: 10) {
                                ForEach(row, id: \.self) { p in
                                    let on = typed == Kobo(p)
                                    Button { text = String(p / 100) } label: { Txt(naira(Kobo(p)), 15, 700, color: on ? C.green : C.ink, align: .center).frame(maxWidth: .infinity).frame(height: 52).background(on ? C.greenTint : C.surface, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(on ? C.greenAccent : C.border, lineWidth: 1.5)) }.buttonStyle(.plain)
                                }
                                if row.count < 3 { Spacer().frame(maxWidth: .infinity) }
                            }
                        }
                        InputField("Or enter any amount (naira)", text: $text, placeholder: "Enter an amount, at least 1,000", keyboard: .numberPad, error: problem, maxLength: 9, money: true)
                            .onChange(of: text) { _, v in let d = String(v.filter(\.isNumber)); if d != v { text = d } }
                        Txt("At least \(naira(minTopUpKobo)).", 12, 500, color: C.muted)
                        Txt("You pay with your card or bank transfer on a secure Paystack page, inside this app.", 12.5, 500, color: C.muted)
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                }.scrollDismissesKeyboard(.interactively)
                Btn("Pay \(naira(amount))", enabled: topUpAllowed(typed) && amount >= debt) {
                    vm.confirm(title: "Pay \(naira(amount))?", text: "This amount is added to your wallet to cover what you owe.", label: "Yes, pay") { vm.topUp(amount) }
                }.padding(20)
            }
        }
        .onAppear { if text.isEmpty { text = String(max(debt > 0 ? ((debt + 9_999) / 10_000) * 10_000 : 100_000, minTopUpKobo) / 100) } }
    }
}
