import SwiftUI
import PhotosUI
import NinejaCore
import NinejaUI
import RiderKit


/// The rider's Account: laid out as the driver's Profile is: the picture, the name and what they are, three small figures, then the menu.
struct AccountTab: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        let name = (vm.profile?.name).flatMap { $0.isEmpty ? nil : $0 } ?? "Rider"
        let scheduled = vm.schedules.reduce(0) { $0 + $1.rides.filter { $0.status == "SCHEDULED" }.count }
        let privacy = AmountPrivacy.shared
        ScreenPage {
            CollapsingProfile(title: "Account", name: name, helpDot: vm.unreadMessages > 0, onHelp: { vm.push(.help) }, onRefresh: { vm.refreshWallet(); vm.refreshTrips(); vm.refreshInbox() }, header: {
                Avatar(String(name.prefix(1)).uppercased(), size: 72, fontSize: 28, photo: vm.photo)
                Txt(name, 20, 800).padding(.top, 6)
                Txt(vm.profile?.phone ?? "", 13, 500, color: C.muted)
            }, body: {
                HStack(spacing: 10) {
                    stat(String(vm.tripCount), "Trips")
                    stat(vm.wallet.map { privacy.shown(naira($0.availableKobo)) } ?? "-", "Wallet")
                    stat(String(scheduled), "Scheduled")
                }
                VStack(alignment: .leading, spacing: 10) {
                    Txt("MY DETAILS", 12, 600, color: C.muted, spacing: 1)
                    MenuRow(Ic.user, "Personal details", detail: "Photo, name and phone") { vm.push(.personalDetails) }
                    MenuRow(Ic.wallet, "Wallet", detail: vm.wallet.map { privacy.shown(naira($0.availableKobo)) + " available" } ?? "Top up and pay for trips") { vm.refreshWallet(); vm.push(.wallet) }
                    MenuRow(Ic.gift, "Refer a friend", detail: "Share 9jaRide") { vm.push(.refer) }
                    MenuRow(Ic.home, "Appearance", detail: ["light": "Light", "dark": "Dark"][vm.appearance] ?? "Match my phone") { vm.dialog = .appearance }
                    MenuRow(Ic.shieldCheck, "Privacy policy", detail: "How we use your information") { UIApplication.shared.open(Legal.riderPrivacy) }
                    MenuRow(Ic.logout, "Log out", danger: true) { vm.dialog = .logout }.padding(.top, 6)
                    Txt("9jaRide \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")", 11.5, 500, color: C.faint).padding(.top, 8)
                }.padding(.top, 6).frame(maxWidth: .infinity, alignment: .leading)
            })
        }
    }
    private func stat(_ value: String, _ label: String) -> some View {
        VStack(spacing: 2) { Txt(value, 15, 800, maxLines: 1); Txt(label, 11.5, 500, color: C.muted) }
            .padding(12).frame(maxWidth: .infinity).background(C.surface, in: RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.border))
    }
}

struct AppearanceSheet: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(alignment: .leading, spacing: 8) {
                Txt("Appearance", 18, 800)
                ForEach([("system", "Match my phone"), ("light", "Light"), ("dark", "Dark")], id: \.0) { key, label in
                    let on = vm.appearance == key
                    Button { vm.chooseAppearance(key) } label: {
                        HStack { Txt(label, 15, 700); Spacer(); if on { Icon24(Ic.check, C.greenAccent, 20, stroke: 2.4) } }
                            .padding(14).background(on ? C.greenTint : C.raised, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(on ? C.greenAccent : C.border, lineWidth: 1.5))
                    }.buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
                }
            }.padding(20).background(C.surface)
        }
    }
}

struct LogoutSheet: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(spacing: 12) {
                Txt("Log out?", 18, 800)
                Txt("You will need your phone number and a code to sign in again.", 13.5, 500, color: C.muted, align: .center)
                Btn("Log out", kind: .danger) { vm.logout() }
                Btn("Stay signed in", kind: .outline) { vm.dialog = nil }
            }.padding(20).background(C.surface)
        }
    }
}

/// What the rider gave at sign-up, with a photo they can replace.
struct PersonalDetailsScreen: View {
    @Bindable var vm: RiderViewModel
    @State private var item: PhotosPickerItem?
    var body: some View {
        let name = vm.profile?.name ?? ""
        ScreenPage {
            VStack(alignment: .leading, spacing: 12) {
                ScreenHeader("Personal details", onBack: { vm.pop() }).padding(.horizontal, -20)
                VStack(spacing: 8) {
                    PhotosPicker(selection: $item, matching: .images) {
                        ZStack(alignment: .bottomTrailing) {
                            Avatar(String(name.prefix(1)).uppercased(), size: 76, fontSize: 30, photo: vm.photo)
                                .overlay { if vm.photoBusy { Circle().fill(Color.black.opacity(0.35)); Txt("...", 22, 800, color: .white) } }
                            Icon24(Ic.edit, .white, 13).frame(width: 26, height: 26).background(C.orangeIcon, in: Circle()).overlay(Circle().stroke(C.bg, lineWidth: 2))
                        }
                    }.disabled(vm.photoBusy).accessibilityLabel("Change photo")
                    if let e = vm.photoError { Txt(e, 12.5, 600, color: C.redText, align: .center) }
                    Txt(name.isEmpty ? "Rider" : name, 18, 800)
                }.frame(maxWidth: .infinity)
                readOnly("Full name", name)
                readOnly("Mobile number", vm.profile?.phone ?? "")
                Txt("To change your name or number, contact support.", 12.5, 500, color: C.muted)
                Button { vm.push(.deleteAccount) } label: { Txt("Delete account", 12, 500, color: C.faint).frame(maxWidth: .infinity).padding(.top, 18) }.buttonStyle(.plain)
                Spacer()
            }.padding(20)
        }
        .onChange(of: item) { _, i in
            guard let i else { return }
            Task { if let data = try? await i.loadTransferable(type: Data.self) { vm.changePhoto(data) }; item = nil }
        }
    }
    private func readOnly(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Txt(label, 13, 600, color: C.muted)
            Txt(value, 15, 500).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14).padding(.vertical, 13).background(C.raised, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(C.border))
        }
    }
}

/// The wallet as a screen of its own, opened from the Wallet tile on Home or from "Transactions".
struct WalletScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Wallet", onBack: { vm.pop() })
                WalletBody(vm: vm)
            }
        }
    }
}

/// The wallet as a tab: the same balance box and activity, with the tab bar under it.
struct WalletTab: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 2) {
                    Txt("Wallet", 20, 800)
                    Txt("Pay for trips without cash", 12, 500, color: C.muted)
                }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20).padding(.top, 18).padding(.bottom, 4)
                WalletBody(vm: vm)
            }
        }
        .task { vm.refreshWallet() }
    }
}

private struct WalletBody: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        let privacy = AmountPrivacy.shared
        let held = (vm.wallet?.balanceKobo ?? 0) - (vm.wallet?.availableKobo ?? 0)
        let last = vm.walletTx.first
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                OwedCard(vm: vm)
                if vm.wallet == nil { SkeletonBox(height: 168, radius: 24) } else { BalanceCard(
                    label: "Available", amount: naira(vm.wallet?.availableKobo ?? 0, forceDecimals: true), actionLabel: "Add money", onAction: { vm.push(.topUp) },
                    metaLabel: held > 0 ? "Held for rides" : nil, metaValue: held > 0 ? naira(held) : nil,
                    strip: last.map { t in BalanceStrip(title: (t.memo).flatMap { $0.isEmpty ? nil : $0 } ?? t.kind.replacingOccurrences(of: "_", with: " ").capitalized, amount: nairaSigned(t.amountKobo)) { vm.push(.wallet) } }
                ) }
                Txt("ACTIVITY", 11, 500, color: C.muted, spacing: 1)
                if vm.walletTx.isEmpty && !vm.walletLoad.loaded { SkeletonList(rows: 5) }
                else if vm.walletTx.isEmpty { EmptyState(icon: Ic.wallet, title: "No activity yet", sub: "Top-ups and ride payments will show here.") }
                ForEach(vm.walletTx) { t in
                    HStack(spacing: 12) {
                        RoundIconTile(t.amountKobo >= 0 ? Ic.arrowDown : Ic.arrowUp, tint: t.amountKobo >= 0 ? C.greenAccent : C.redText, bg: t.amountKobo >= 0 ? C.greenTint : C.redCard, size: 40, iconSize: 20)
                        VStack(alignment: .leading, spacing: 1) {
                            Txt((t.memo).flatMap { $0.isEmpty ? nil : $0 } ?? t.kind.replacingOccurrences(of: "_", with: " ").capitalized, 14, 700, maxLines: 1)
                            Txt(whenText(t.at), 12, 500, color: C.muted)
                        }
                        Spacer()
                        Txt(privacy.shown(nairaSigned(t.amountKobo)), 14, 800, color: t.amountKobo >= 0 ? C.greenAccent : C.ink)
                    }
                }
            }.padding(.horizontal, 18).padding(.top, 8).padding(.bottom, 24)
        }
        .refreshable { vm.refreshWallet() }
    }
}

struct TopUpScreen: View {
    @Bindable var vm: RiderViewModel
    @State private var text = ""
    var body: some View {
        let typed = nairaTextToKobo(text)
        let problem = text.isEmpty ? nil : topUpProblem(typed)
        let ok = topUpAllowed(typed)
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Top up wallet", onBack: { vm.pop() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        Txt("Amount", 12.5, 600, color: C.muted)
                        Txt(naira(typed ?? 0), 36, 800, color: ok || typed == nil ? C.ink : C.orange)
                        ForEach([[100_000, 200_000, 500_000], [1_000_000, 2_000_000, 5_000_000]], id: \.self) { row in
                            HStack(spacing: 8) {
                                ForEach(row, id: \.self) { a in
                                    let on = typed == Kobo(a)
                                    Button { text = String(a / 100); vm.topUpAmount = Kobo(a) } label: {
                                        Txt(naira(Kobo(a)), 14, 700, align: .center).frame(maxWidth: .infinity).padding(.vertical, 14)
                                            .background(on ? C.greenTint : C.raised, in: RoundedRectangle(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).stroke(on ? C.greenAccent : C.border, lineWidth: 1.5))
                                    }.buttonStyle(.plain)
                                }
                            }
                        }
                        InputField("Or enter any amount (naira)", text: $text, placeholder: "Enter an amount, at least 1,000", keyboard: .numberPad, error: problem, maxLength: 9, money: true)
                            .onChange(of: text) { _, v in let d = String(v.filter(\.isNumber)); if d != v { text = d }; if let k = nairaTextToKobo(d) { vm.topUpAmount = k } }
                        Txt("At least \(naira(minTopUpKobo)).", 12, 500, color: C.muted)
                        Txt("You pay securely with Paystack without leaving the app. Your balance updates as soon as the payment is confirmed.", 12.5, 500, color: C.muted)
                    }.padding(.horizontal, 20).padding(.bottom, 36)
                }.scrollDismissesKeyboard(.interactively)
                Btn(vm.toppingUp ? "Opening..." : (ok ? "Pay \(naira(typed ?? 0))" : "Enter an amount"), enabled: !vm.toppingUp && ok) {
                    guard let amount = typed else { return }
                    vm.confirm(title: "Top up \(naira(amount))?", text: "You will pay securely with Paystack inside the app.", label: "Yes, continue") { vm.startTopUp(amount) }
                }.padding(20)
            }
        }
        .onAppear { if text.isEmpty { text = String(vm.topUpAmount / 100) } }
    }
}

struct ReferScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        ScreenPage {
            VStack(spacing: 14) {
                ScreenHeader("Refer a friend", onBack: { vm.pop() }).padding(.horizontal, -20)
                ScrollView {
                    VStack(spacing: 14) {
                        RoundIconTile(Ic.gift, tint: C.greenAccent, bg: C.greenTint, size: 72, iconSize: 34)
                        Txt("Share 9jaRide", 22, 800)
                        ReferralPanel(client: vm.client) { code in "Ride with 9jaRide - safe, affordable rides. Use my referral code \(code) when you sign up. https://9jaridepro.com" }
                    }
                }
            }.padding(20)
        }
    }
}

struct HelpScreen: View {
    @Bindable var vm: RiderViewModel
    @Environment(\.openURL) private var openURL
    var body: some View {
        ReportForm(tripLabel: nil, sending: vm.reportSending, notice: vm.reportNotice, reports: vm.reports,
                   onSend: { topic, message in vm.sendReport(topic: topic, message: message) }, onBack: { vm.pop() })
            .footer(VStack(alignment: .leading, spacing: 8) {
                MenuRow(Ic.bell, "Messages from 9jaRide", detail: vm.unreadMessages > 0 ? "\(vm.unreadMessages) new" : "Notices and updates") { vm.push(.inbox) }
                MenuRow(Ic.mail, "Email support", detail: supportEmail) { if let u = URL(string: "mailto:\(supportEmail)") { openURL(u) } }
                MenuRow(Ic.warning, "Emergency (112)", detail: "Call the national emergency line", tint: C.redText) { if let u = URL(string: "tel:112") { openURL(u) } }
                Txt("For a problem with a trip, include the trip code from Trips > Trip details.", 12.5, 500, color: C.muted)
            })
            .task { vm.loadReports() }
    }
}

struct DeleteAccountScreen: View {
    @Bindable var vm: RiderViewModel
    @Environment(\.openURL) private var openURL
    @State private var confirming = false
    var body: some View {
        ScreenPage {
            VStack(alignment: .leading, spacing: 14) {
                ScreenHeader("Delete account", onBack: { vm.pop() }).padding(.horizontal, -20)
                Txt("Deleting your account removes your profile and trip history. Money left in your wallet must be withdrawn or used first, and any ride in progress must finish.", 14, 500, color: C.muted)
                Txt("To start, contact support from the number on your account. We will confirm it is you before anything is deleted.", 14, 500, color: C.muted)
                Spacer()
                Btn("Contact support") { confirming = true }
            }.padding(20)
        }
        .alert("Delete your account?", isPresented: $confirming) {
            Button("Yes, contact support", role: .destructive) { if let u = URL(string: "mailto:\(supportEmail)?subject=Delete%20my%20account") { openURL(u) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("This cannot be undone. Your profile is removed. Trip and payment records we must keep are kept without your personal details.") }
    }
}

struct InboxScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        InboxList(messages: vm.inbox, loaded: vm.inboxLoad.loaded, onOpen: { vm.readMessage($0.id) }, onBack: { vm.pop() }).task { vm.refreshInbox() }
    }
}

/// Shown while the rider owes for a trip the driver says was not paid in cash: what is owed, and a way to pay it in the app.
struct OwedCard: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        if !vm.owed.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Txt("You have an unpaid trip", 15, 800)
                Txt("Your driver says they were not paid in cash. You cannot request another trip until it is paid. If you already paid the driver, ask them to confirm it in their app.", 12.5, 500, color: C.muted)
                ForEach(vm.owed) { t in
                    HStack {
                        Txt("Trip \(t.code)", 13.5, 700)
                        Spacer()
                        Txt(naira(t.amountKobo, forceDecimals: true), 14, 800)
                    }.padding(.top, 2)
                    Btn(vm.toppingUp ? "Please wait..." : "Pay \(naira(t.amountKobo, forceDecimals: true)) now", height: 46) { vm.payOwed(t) }.disabled(vm.toppingUp)
                }
            }
            .padding(16).frame(maxWidth: .infinity, alignment: .leading)
            .background(C.orangeTint, in: RoundedRectangle(cornerRadius: 18))
        }
    }
}
