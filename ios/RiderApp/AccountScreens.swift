import SwiftUI
import NinejaCore
import NinejaUI
import RiderKit


struct AccountTab: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        ScreenPage {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 14) {
                        Avatar(String((vm.profile?.name ?? "R").prefix(1)).uppercased(), size: 60, fontSize: 24)
                        VStack(alignment: .leading, spacing: 1) {
                            Txt((vm.profile?.name).flatMap { $0.isEmpty ? nil : $0 } ?? "Rider", 20, 800)
                            Txt(vm.profile?.phone ?? "", 13.5, 500, color: C.muted)
                        }
                    }.padding(.bottom, 10)
                    MenuRow(Ic.user, "Personal details") { vm.push(.personalDetails) }
                    MenuRow(Ic.wallet, "Wallet", detail: vm.wallet.map { naira($0.availableKobo) + " available" }) { vm.refreshWallet(); vm.push(.wallet) }
                    MenuRow(Ic.bell, "Inbox", detail: vm.unreadMessages > 0 ? "\(vm.unreadMessages) new" : nil) { vm.push(.inbox) }
                    MenuRow(Ic.gift, "Refer a friend") { vm.push(.refer) }
                    MenuRow(Ic.home, "Appearance", detail: ["light": "Light", "dark": "Dark"][vm.appearance] ?? "Match my phone") { vm.dialog = .appearance }
                    MenuRow(Ic.help, "Help and support") { vm.push(.help) }
                    MenuRow(Ic.logout, "Log out", danger: true) { vm.dialog = .logout }
                    MenuRow(Ic.trash, "Delete account", danger: true) { vm.push(.deleteAccount) }
                    Txt("9jaRide \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")", 11.5, 500, color: C.faint).padding(.top, 8)
                }.padding(20)
            }
        }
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

struct PersonalDetailsScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        ScreenPage {
            VStack(alignment: .leading, spacing: 12) {
                ScreenHeader("Personal details", onBack: { vm.pop() }).padding(.horizontal, -20)
                readOnly("Full name", vm.profile?.name ?? "")
                readOnly("Mobile number", vm.profile?.phone ?? "")
                Txt("To change your name or number, contact support.", 12.5, 500, color: C.muted)
                Spacer()
            }.padding(20)
        }
    }
    private func readOnly(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Txt(label, 13, 600, color: C.muted)
            Txt(value, 15, 500).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14).padding(.vertical, 13).background(C.raised, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(C.border))
        }
    }
}

struct WalletScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Wallet", onBack: { vm.pop() })
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        VStack(alignment: .leading, spacing: 2) {
                            Txt("Available balance", 12.5, 600, color: C.onGreenMuted)
                            Txt(naira(vm.wallet?.availableKobo ?? 0), 32, 800, color: .white)
                            let held = (vm.wallet?.balanceKobo ?? 0) - (vm.wallet?.availableKobo ?? 0)
                            if held > 0 { Txt("\(naira(held)) held for rides in progress", 12, 500, color: C.onGreenMuted) }
                        }.frame(maxWidth: .infinity, alignment: .leading).padding(20).background(C.green, in: RoundedRectangle(cornerRadius: 22))
                        Btn("Top up") { vm.push(.topUp) }
                        Txt("ACTIVITY", 11, 500, color: C.muted, spacing: 1)
                        if vm.walletTx.isEmpty { EmptyState(icon: Ic.wallet, title: "No activity yet", sub: "Top-ups and ride payments will show here.") }
                        ForEach(vm.walletTx) { t in
                            HStack(spacing: 12) {
                                RoundIconTile(t.amountKobo >= 0 ? Ic.arrowDown : Ic.arrowUp, tint: t.amountKobo >= 0 ? C.greenAccent : C.redText, bg: t.amountKobo >= 0 ? C.greenTint : C.redCard, size: 40, iconSize: 20)
                                VStack(alignment: .leading, spacing: 1) {
                                    Txt((t.memo).flatMap { $0.isEmpty ? nil : $0 } ?? t.kind.replacingOccurrences(of: "_", with: " ").capitalized, 14, 700, maxLines: 1)
                                    Txt(whenText(t.at), 12, 500, color: C.muted)
                                }
                                Spacer()
                                Txt(nairaSigned(t.amountKobo), 14, 800, color: t.amountKobo >= 0 ? C.greenAccent : C.ink)
                            }
                        }
                    }.padding(.horizontal, 20).padding(.bottom, 36)
                }
                .refreshable { vm.refreshWallet() }
            }
        }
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
                Spacer().frame(height: 20)
                RoundIconTile(Ic.gift, tint: C.greenAccent, bg: C.greenTint, size: 88, iconSize: 40)
                Txt("Share 9jaRide", 22, 800)
                Txt("Tell a friend about safe, affordable rides. Referral rewards are coming soon.", 14, 500, color: C.muted, align: .center)
                Spacer()
                ShareLink(item: "Ride with 9jaRide - safe, affordable rides. https://9jaridepro.com") {
                    Txt("Share", 16, 700, color: .white, align: .center).frame(maxWidth: .infinity).frame(height: 52).background(C.green, in: RoundedRectangle(cornerRadius: 16))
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
    var body: some View {
        ScreenPage {
            VStack(alignment: .leading, spacing: 14) {
                ScreenHeader("Delete account", onBack: { vm.pop() }).padding(.horizontal, -20)
                Txt("Deleting your account removes your profile and trip history. Money left in your wallet must be withdrawn or used first, and any ride in progress must finish.", 14, 500, color: C.muted)
                Txt("To start, contact support from the number on your account. We will confirm it is you before anything is deleted.", 14, 500, color: C.muted)
                Spacer()
                Btn("Contact support") { if let u = URL(string: "mailto:\(supportEmail)?subject=Delete%20my%20account") { openURL(u) } }
            }.padding(20)
        }
    }
}

struct InboxScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        InboxList(messages: vm.inbox, onOpen: { vm.readMessage($0.id) }, onBack: { vm.pop() }).task { vm.refreshInbox() }
    }
}
