import SwiftUI
import PhotosUI
import NinejaCore
import NinejaUI
import DriverKit

/// A read-only box with a small label above it.
struct LabeledBox<Trailing: View>: View {
    let label: String
    let value: String
    var valueColor: Color = C.ink
    @ViewBuilder var trailing: () -> Trailing
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Txt(label, 13, 600, color: C.muted)
            HStack { Txt(value, 15, 500, color: valueColor); Spacer(minLength: 8); trailing() }
                .padding(.horizontal, 14).padding(.vertical, 13).background(C.raised, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(C.border))
        }
    }
}
extension LabeledBox where Trailing == EmptyView {
    init(_ label: String, _ value: String, valueColor: Color = C.ink) { self.label = label; self.value = value; self.valueColor = valueColor; self.trailing = { EmptyView() } }
}

// MARK: - trips

struct TripsScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        ScreenPage {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) { Txt("Trips", 24, 800); Txt("Your completed trips", 13, 500, color: C.muted) }.padding(.top, 22).padding(.bottom, 2)
                    if vm.trips.isEmpty && !vm.tripsLoad.loaded { ForEach(0..<4, id: \.self) { _ in SkeletonCard(lines: 2) } }
                    else if vm.trips.isEmpty { EmptyState(icon: Ic.box, title: "No trips yet", sub: "Completed trips will show here.") }
                    ForEach(vm.trips) { t in
                        Button { vm.push(.tripDetails(t.code)) } label: {
                            VStack(alignment: .leading, spacing: 10) {
                                HStack { VStack(alignment: .leading, spacing: 1) { Txt("Trip \(t.code)", 14.5, 700); Txt(t.whenText, 12.5, 500, color: C.muted) }; Spacer(); Txt(naira(t.receipt.total), 18, 800) }
                                RouteBlock(from: t.pickup, to: t.dropoff)
                                HStack(spacing: 8) { if t.paymentNotReceived { Chip("Payment not received", fg: C.orange, bg: C.orangeTint) } else { Chip("Completed") }; Chip(t.payment, fg: C.darkChipText, bg: C.darkChip) }
                            }
                            .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                        }.buttonStyle(.plain).accessibilityLabel("Trip \(t.code)")
                    }
                }.padding(.horizontal, 20).padding(.bottom, 36)
            }
            .refreshable { vm.loadAccount() }
        }
    }
}

struct TripDetailsScreen: View {
    @Bindable var vm: DriverViewModel
    let code: String
    var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Trip details", onBack: { vm.pop() }, trailing: AnyView(Txt("Trip \(code)", 12.5, 600, color: C.muted)))
                if let t = vm.trips.first(where: { $0.code == code }) {
                    ScrollView {
                        VStack(spacing: 12) {
                            CardBox {
                                HStack { VStack(alignment: .leading, spacing: 6) { if t.paymentNotReceived { Chip("Payment not received", fg: C.orange, bg: C.orangeTint) } else { Chip("Completed") }; Txt(t.whenText, 12.5, 500, color: C.muted) }; Spacer(); Txt(naira(t.receipt.total), 30, 800) }
                                RouteBlock(from: t.pickup, to: t.dropoff).padding(.top, 14)
                            }
                            if t.paymentNotReceived {
                                CardBox {
                                    Txt("Waiting for the cash", 15, 800)
                                    Txt(t.cashIssue == "BILL_PENDING" ? "Support is settling this with the rider. You will be paid your share once it is approved." : "You said the rider did not hand over the cash. This trip is not in your earnings and nothing is charged for it while support looks into it. If you are paid, tap the button below.", 13, 500, color: C.muted).padding(.top, 4)
                                    if t.cashIssue == "OPEN" { Btn("Yes, payment received", height: 46) { vm.confirmCashReceived(t) }.padding(.top, 10) }
                                }
                            }
                            HStack(spacing: 10) { fact("DISTANCE", String(format: "%.2f km", t.distanceKm)); fact("DURATION", minutesSeconds(t.durationSeconds)); fact("PAYMENT", t.payment) }
                            if t.pickupKm > 0 || t.stopoverSeconds > 0 || t.waitingSeconds > 0 {
                                HStack(spacing: 10) {
                                    if t.pickupKm > 0 { fact("TO PICKUP", String(format: "%.2f km", t.pickupKm)) }
                                    if t.stopoverSeconds > 0 { fact("STOPOVER", minutesSeconds(t.stopoverSeconds)) }
                                    if t.waitingSeconds > 0 { fact("WAITING", minutesSeconds(t.waitingSeconds)) }
                                }
                            }
                            ReceiptCard(r: t.receipt)
                            HStack(spacing: 12) {
                                Avatar(String(t.rider.name.prefix(1)), size: 40)
                                Txt(t.rider.name, 15, 700); Spacer()
                            }.padding(14).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                            Btn("Report a problem", kind: .outline) { vm.push(.help) }
                        }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                    }
                } else { Txt("This trip could not be found.", 14, 500, color: C.muted).padding(20); Spacer() }
            }
        }
    }
    private func fact(_ l: String, _ v: String) -> some View {
        VStack(alignment: .leading, spacing: 2) { Txt(l, 10.5, 600, color: C.muted, spacing: 0.8); Txt(v, 14, 700) }
            .padding(12).frame(maxWidth: .infinity, alignment: .leading).background(C.surface, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(C.border))
    }
}

// MARK: - profile

struct ProfileScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        let p = vm.profile
        ScreenPage {
            CollapsingProfile(title: "Profile", name: p.name, helpDot: vm.unreadMessages > 0, onHelp: { vm.push(.help) }, onRefresh: { vm.loadAccount() }, header: {
                Avatar(String(p.name.prefix(1)), size: 72, fontSize: 28, photo: vm.photo)
                Txt(p.name, 20, 800).padding(.top, 6)
                Txt((p.vehicle?.category).flatMap { $0.isEmpty || $0 == "general" ? nil : "\($0) driver" } ?? p.gender, 13, 500, color: C.muted)
            }, body: {
                HStack(spacing: 10) {
                    stat(p.ratingText, "Rating", star: true); stat(p.vehicle?.plate ?? "None", "Vehicle"); stat(p.active ? "Active" : "Inactive", "Status", color: p.active ? C.greenAccent : C.red)
                }
                VStack(alignment: .leading, spacing: 10) {
                    Txt("MY DETAILS", 12, 600, color: C.muted, spacing: 1)
                    MenuRow(Ic.user, "Personal details", detail: "Photo, contact, identity and next of kin") { vm.push(.personalDetails) }
                    MenuRow(Ic.car, "Vehicle", detail: "Everything about your vehicle") { vm.push(.vehicleDetails) }
                    MenuRow(Ic.gift, "Bonus eligibility", detail: "Daily bonus targets") { vm.push(.bonus) }
                    MenuRow(Ic.home, "Appearance", detail: ["light": "Light", "dark": "Dark"][vm.appearance] ?? "Match my phone") { vm.dialog = .appearance }
                    MenuRow(Ic.shieldCheck, "Privacy policy", detail: "How we use your information") { UIApplication.shared.open(Legal.driverPrivacy) }
                    MenuRow(Ic.logout, "Log out", danger: true) { vm.dialog = .logout }.padding(.top, 6)
                }.padding(.top, 6).frame(maxWidth: .infinity, alignment: .leading)
            })
        }
    }
    private func stat(_ value: String, _ label: String, star: Bool = false, color: Color = C.ink) -> some View {
        VStack(spacing: 2) {
            HStack(spacing: 4) { if star { StarFilled(C.orangeIcon, 14) }; Txt(value, 15, 800, color: color, maxLines: 1) }
            Txt(label, 11.5, 500, color: C.muted)
        }.padding(12).frame(maxWidth: .infinity).background(C.surface, in: RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.border))
    }
}

struct LogoutSheet: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) { RoundIconTile(Ic.logout, tint: C.red, bg: Color(hex: 0xFDECEC), size: 46); Txt("Log out of the app?", 18, 800) }
                Txt("You will need to sign in again to use the app.", 13.5, 500, color: C.muted)
                HStack(spacing: 10) { Btn("Cancel", kind: .outline) { vm.dialog = nil }; Btn("Log out", kind: .danger) { vm.logout() } }
            }.padding(20).background(C.surface)
        }
    }
}

/// What the driver gave at sign-up and onboarding, with a photo they can replace.
struct PersonalDetailsScreen: View {
    @Bindable var vm: DriverViewModel
    @State private var item: PhotosPickerItem?
    var body: some View {
        let p = vm.profile
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Personal details", onBack: { vm.pop() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Txt("What you gave us when you signed up", 13, 500, color: C.muted)
                        VStack(spacing: 8) {
                            PhotosPicker(selection: $item, matching: .images) {
                                ZStack(alignment: .bottomTrailing) {
                                    Avatar(String(p.name.prefix(1)), size: 76, fontSize: 30, photo: vm.photo)
                                        .overlay { if vm.photoBusy { Circle().fill(Color.black.opacity(0.35)); Txt("...", 22, 800, color: .white) } }
                                    Icon24(Ic.edit, .white, 13).frame(width: 26, height: 26).background(C.orangeIcon, in: Circle()).overlay(Circle().stroke(C.bg, lineWidth: 2))
                                }
                            }.disabled(vm.photoBusy).accessibilityLabel("Change photo")
                            if let e = vm.photoError { Txt(e, 12.5, 600, color: C.red, align: .center) }
                            Txt(p.name, 18, 800)
                        }.frame(maxWidth: .infinity)
                        Txt("CONTACT", 12, 600, color: C.muted, spacing: 1)
                        LabeledBox(label: "Phone number", value: p.phone) { Chip("Verified") }
                        LabeledBox("Email address", p.email.isEmpty ? "Not added" : p.email)
                        if !p.contactPreference.isEmpty { LabeledBox("We contact you by", p.contactPreference == "email" ? "Email" : "WhatsApp") }
                        Txt("IDENTITY", 12, 600, color: C.muted, spacing: 1)
                        if !p.dateOfBirth.isEmpty { LabeledBox("Date of birth", p.dateOfBirth) }
                        LabeledBox(label: "NIN", value: p.nin.map { "*******" + $0.suffix(4) } ?? "Not added") { if p.nin != nil { Chip("Added") } }
                        if !p.lassdri.isEmpty { LabeledBox("LASDRI number", p.lassdri) }
                        if !p.address.isEmpty { Txt("ADDRESS", 12, 600, color: C.muted, spacing: 1); LabeledBox("Home address", p.address) }
                        if !p.kinName.isEmpty {
                            Txt("NEXT OF KIN", 12, 600, color: C.muted, spacing: 1)
                            LabeledBox("Name", p.kinName + (p.kinRelationship.isEmpty ? "" : " (\(p.kinRelationship))"))
                            LabeledBox("Phone number", p.kinPhone); LabeledBox("Address", p.kinAddress)
                        }
                        Txt("Your phone number cannot be changed. To change anything else, contact support.", 12.5, 500, color: C.muted)
                        Button { vm.push(.deleteAccount) } label: { Txt("Delete account", 12, 500, color: C.faint).frame(maxWidth: .infinity).padding(.top, 18) }.buttonStyle(.plain)
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                }
            }
        }
        .onChange(of: item) { _, i in
            guard let i else { return }
            Task { if let data = try? await i.loadTransferable(type: Data.self) { vm.changePhoto(data) }; item = nil }
        }
    }
}

/// The driver's vehicle, as onboarding recorded it and staff confirmed it.
struct VehicleScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        let v = vm.profile.vehicle
        let plan = vm.profile.plan
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Vehicle", onBack: { vm.pop() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Txt("Your vehicle details", 13, 500, color: C.muted)
                        if let v {
                            let model = [v.make, v.model].filter { !$0.isEmpty }.joined(separator: " ")
                            HStack(spacing: 14) {
                                RoundIconTile(Ic.car, tint: C.greenAccent, bg: C.greenTint, size: 52, round: false, iconSize: 26)
                                VStack(alignment: .leading, spacing: 2) { Txt(model.isEmpty ? "Vehicle" : model, 16, 800); Txt(v.colour, 13, 500, color: C.muted) }
                                Spacer()
                                Txt(v.plate, 14, 700, spacing: 0.5).padding(.horizontal, 12).padding(.vertical, 7).background(C.bg, in: RoundedRectangle(cornerRadius: 10)).overlay(RoundedRectangle(cornerRadius: 10).stroke(C.border, lineWidth: 1.5))
                            }.padding(16).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                            LabeledBox("Plate number", v.plate); LabeledBox("Model", model); LabeledBox("Colour", v.colour)
                            if !v.category.isEmpty && v.category != "general" { LabeledBox(label: "Category", value: v.category) { Chip("Confirmed by our team") } }
                            if !v.arrangement.isEmpty { LabeledBox("How you drive", ["platform_plan": "Platform vehicle (payment plan)", "own_payment_plan": "My Car — Payment in Progress", "third_party": "Someone else's car (older arrangement)", "business_vehicle": "Business Vehicle"][v.arrangement] ?? "My Car — Fully Paid") }
                            if let s = vm.vehicleSavings { LabeledBox("Vehicle payment", "\(naira(s.savedKobo)) of \(naira(s.outstandingKobo)) set aside" + (s.status == "completed" ? " · Completed" : "")) }
                            LabeledBox("Owner", v.ownerName.isEmpty ? (vm.profile.name.isEmpty ? "You" : vm.profile.name) : "\(v.ownerName) · \(v.ownerPhone)")
                            if let plan {
                                Txt("VEHICLE PAYMENT PLAN", 12, 600, color: C.muted, spacing: 1)
                                LabeledBox("Paid so far", naira(plan.paidKobo) + " of " + naira(plan.totalKobo)); LabeledBox("Still owed", naira(plan.outstandingKobo))
                                if plan.overdueKobo > 0 && plan.status != "cancelled" { LabeledBox("Behind by", naira(plan.overdueKobo), valueColor: C.red) }
                                if let d = plan.nextDueOn { LabeledBox("Next payment due", d) }
                            }
                            if let t = vm.vehicleTerms { ShareSection(vm: vm, t: t) }
                            Txt("To change vehicle details, contact support.", 12.5, 700)
                        } else { Txt("No vehicle is linked to your account yet. Contact support.", 14, 500, color: C.muted) }
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                }.scrollDismissesKeyboard(.interactively)
            }
        }
    }
}

/// How much of each trip goes toward the vehicle. A share the driver chose can be changed here; one a business set cannot.
private struct ShareSection: View {
    @Bindable var vm: DriverViewModel
    let t: VehicleTerms
    @State private var text = ""
    var body: some View {
        Txt("PAYING TOWARD THIS VEHICLE", 12, 600, color: C.muted, spacing: 1)
        LabeledBox(label: "Share of your earnings", value: "\(text.isEmpty ? "0" : text)%") { if !t.canChange { Chip(t.setByOwner ? "Set by \(t.ownerName.isEmpty ? "the owner" : t.ownerName)" : "Fixed", fg: C.muted, bg: C.raised) } }
            .onAppear { text = t.percent.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(t.percent)) : String(t.percent) }
        if !t.ownerName.isEmpty { LabeledBox("Paid to", t.ownerName) }
        LabeledBox("Paid so far", t.targetKobo.map { naira(t.paidKobo) + " of " + naira($0) } ?? naira(t.paidKobo))
        if t.canChange {
            InputField("Change the share (%)", text: $text, placeholder: "1 to 90", keyboard: .decimalPad)
                .onChange(of: text) { _, v in let c = String(v.filter { $0.isNumber || $0 == "." }.prefix(5)); if c != v { text = c }; vm.termsError = nil }
            Txt("The new share applies from your next trip. Past trips stay as they were.", 12, 500, color: C.muted)
            if let e = vm.termsError { Txt(e, 12.5, 600, color: C.red) }
            Btn(vm.termsBusy ? "Saving..." : "Save share", enabled: !vm.termsBusy && Double(text) != t.percent) {
                if let p = Double(text), p >= 0, p <= 90 { vm.saveShare(percent: p) } else { vm.termsError = "Choose a share between 0% and 50% for a car you are paying for, or 1% and 90% otherwise." }
            }
        } else { Txt("This share is set by \(t.ownerName.isEmpty ? "the owner" : t.ownerName). You cannot change it. Ask them if it needs to change.", 12.5, 500, color: C.muted) }
    }
}

struct BonusScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Bonus eligibility", onBack: { vm.pop() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Txt("Today's bonus targets", 13, 500, color: C.muted)
                        HStack(spacing: 10) { fact("TRIPS TODAY", "\(vm.tripsToday)"); fact("DISTANCE TODAY", String(format: "%.2f km", vm.kmToday)); fact("EARNED TODAY", naira(vm.earningsKobo)) }
                        Txt("TODAY'S BONUS", 12, 600, color: C.muted, spacing: 1)
                        Txt("No bonus is running today. Check back tomorrow.", 14.5, 600).padding(18).frame(maxWidth: .infinity, alignment: .leading).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                        Txt("Bonuses are paid into your wallet automatically after 12:00 am. Each day starts again at 12:00 am Nigeria time. If you qualify for more than one bonus, you get the one that pays the most.", 12.5, 500, color: C.muted)
                        VStack(alignment: .leading, spacing: 4) {
                            Txt("Stay available for requests", 14.5, 800)
                            Txt("Declining or ignoring trip requests, or cancelling trips after accepting them, could affect how often you receive requests.", 12.5, 500, color: C.muted)
                        }.padding(16).frame(maxWidth: .infinity, alignment: .leading).background(C.orangeTint, in: RoundedRectangle(cornerRadius: 18))
                        Txt("REFER A DRIVER OR RIDER", 12, 600, color: C.muted, spacing: 1).padding(.top, 6)
                        ReferralPanel(client: vm.client) { code in "Join 9jaRide Pro. Use my referral code \(code) when you sign up. https://9jaridepro.com" }
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                }
            }
        }
    }
    private func fact(_ l: String, _ v: String) -> some View {
        VStack(alignment: .leading, spacing: 2) { Txt(l, 10.5, 600, color: C.muted, spacing: 0.8); Txt(v, 14, 700) }
            .padding(12).frame(maxWidth: .infinity, alignment: .leading).background(C.surface, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(C.border))
    }
}

/// Reports go to the support desk in the admin portal; the reply shows here once staff resolve them.
struct HelpScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        let cash = vm.reportCashRideId != nil
        ReportForm(tripLabel: cash ? "Cash not received" : nil, sending: vm.reportSending, notice: vm.reportNotice, reports: cash ? [] : vm.reports,
                   fixedTopic: cash ? "payment" : nil, initialMessage: cash ? "The rider did not give me the cash for this trip." : "",
                   onSend: { topic, message in vm.sendReport(topic: topic, message: message) }, onBack: { vm.pop() })
            .footer(Txt("In danger? Use the SOS button on the home screen, or call 112.", 12.5, 600, color: C.redText))
            .task { vm.loadReports() }
            .onDisappear { vm.reportCashRideId = nil } // backing out without sending leaves the trip as it was
    }
}

/// What stops an account being deleted.
struct DeleteAccountScreen: View {
    @Bindable var vm: DriverViewModel
    @Environment(\.openURL) private var openURL
    @State private var understood = false
    @State private var confirming = false
    var body: some View {
        let checks = vm.deleteBlockers
        let blocked = checks.contains { !$0.ok }
        let saved = vm.vehicleSavings?.savedKobo ?? 0
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Delete account", onBack: { vm.pop() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Txt("Review before you continue", 13, 500, color: C.muted)
                        if blocked {
                            HStack(spacing: 12) {
                                Icon24(Ic.warning, C.redText, 26)
                                VStack(alignment: .leading, spacing: 1) { Txt("You cannot delete yet", 16, 800, color: C.redText); Txt("Fix these first", 12.5, 500, color: C.redText) }
                                Spacer(minLength: 0)
                            }.padding(16).background(C.redCard, in: RoundedRectangle(cornerRadius: 18))
                        }
                        ForEach(checks) { c in
                            HStack(spacing: 12) {
                                Icon24(c.ok ? Ic.check : Ic.close, .white, 18, stroke: 2.4).frame(width: 36, height: 36).background(c.ok ? C.greenAccent : C.red, in: Circle())
                                VStack(alignment: .leading, spacing: 1) { Txt(c.title, 14.5, 700); Txt(c.detail, 12.5, 500, color: C.muted) }
                                Spacer(minLength: 0)
                                if let a = c.action { Btn(a, height: 38, size: 13.5, fullWidth: false) { vm.push(.fundWallet) }.frame(minWidth: 84) }
                            }.padding(14).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                        }
                        if saved > 0 {
                            VStack(alignment: .leading, spacing: 6) {
                                Txt("You still have vehicle savings", 15, 800)
                                Txt("You have \(naira(saved, forceDecimals: true)) saved toward your vehicle. Deleting your account does not pay it out by itself. Contact support from the number on your account and we will refund it within 30 days.", 13.5, 500, color: C.muted)
                            }.padding(16).frame(maxWidth: .infinity, alignment: .leading).background(C.raised, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                            HStack(alignment: .top, spacing: 12) {
                                Button { understood.toggle() } label: {
                                    ZStack {
                                        RoundedRectangle(cornerRadius: 6).fill(understood ? C.greenAccent : Color.clear)
                                        RoundedRectangle(cornerRadius: 6).stroke(C.greenAccent, lineWidth: 2)
                                        if understood { Icon24(Ic.check, .white, 14, stroke: 3) }
                                    }.frame(width: 22, height: 22)
                                }.buttonStyle(.plain).accessibilityLabel("I understand my savings are not paid out automatically")
                                Txt("I understand my savings are not paid out automatically and I will contact support to get them refunded.", 13.5, 500, color: C.muted)
                            }
                        }
                        Txt("Our support team deletes your account once you ask, after confirming it is you. We then remove your name, phone, email and NIN. Trip and payment records are kept without your personal details.", 12.5, 500, color: C.muted)
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                }
                VStack(spacing: 10) {
                    // Nothing is removed by a button in the app: it writes to support, who confirm and delete (the same way the rider app does).
                    Btn("Ask support to delete my account", kind: .danger, enabled: !blocked && (saved <= 0 || understood)) { confirming = true }
                    Btn("Back to profile", kind: .outline) { vm.pop() }
                }.padding(20)
            }
        }
        .alert("Delete your account?", isPresented: $confirming) {
            Button("Yes, ask support to delete it", role: .destructive) { if let u = URL(string: "mailto:\(supportEmail)?subject=Delete%20my%20account") { openURL(u) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("This cannot be undone. Your profile and documents are removed. Trip and payment records we must keep are kept without your personal details.") }
    }
}

