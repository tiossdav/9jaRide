import SwiftUI
import NinejaCore
import NinejaUI
import DriverKit

private let nigeriaCentre = MapPoint(9.082, 8.6753)

struct HomeScreen: View {
    @Bindable var vm: DriverViewModel

    var body: some View {
        GeometryReader { geo in
            let mapHeight = min(175, max(101, geo.size.height - 530 + 5))
            ScrollView {
                VStack(spacing: 12) {
                    HStack(spacing: 12) {
                        // the picture opens Profile, where the settings are
                        Button { vm.selectTab(.account) } label: { Avatar(String(vm.profile.name.prefix(1)), photo: vm.photo) }.buttonStyle(.plain).accessibilityLabel("Open my profile and settings")
                        VStack(alignment: .leading, spacing: 0) {
                            Txt("Hello", 12, 500, color: C.muted)
                            Txt(vm.profile.name.split(separator: " ").first.map(String.init) ?? "", 17, 800)
                        }
                        Spacer()
                        BellButton(unread: vm.unreadMessages > 0) { vm.push(.inbox) }
                    }.padding(.horizontal, 20)
                    earningsCard
                    ZStack {
                        let here = vm.devicePoint
                        MapPanel(center: here ?? nigeriaCentre, zoom: here != nil ? 17 : 5.5, markers: here.map { [MapMarker(.car, $0)] } ?? [], follow: true, interactive: false)
                        // one small ring that breathes around the car while online ("looking for trips near you"); offline the car stands alone
                        if vm.online, here != nil { OnlinePulse() }
                    }
                    .frame(height: mapHeight).clipShape(RoundedRectangle(cornerRadius: 20))
                    .padding(.horizontal, 20)
                    statusCard
                    walletGlance
                    SosCard { vm.askSos() }
                    preferredRouteCard
                }.padding(.top, 12).padding(.bottom, 36)
            }
            .refreshable { vm.loadAccount(); vm.loadDestinationMode() }
        }
        .task { vm.startDeviceLocation(); vm.loadDestinationMode() }
        .fullScreenCover(isPresented: $vm.routePicking) {
            DestinationPicker(current: nil, near: vm.devicePoint, error: vm.routeError, title: "Preferred Route", currentPrefix: "", placeholder: "Search for a place",
                              onPick: { p in vm.choosePreferredRoute(p) }, onClose: { vm.routePicking = false })
        }
    }

    /// Destination Mode: one row, "Preferred Route". Set chooses the place and then the driver is offered only the rides going there, twice a day. It ends when the
    /// driver finishes a trip or goes offline, and Set greys out once both uses are spent.
    private var preferredRouteCard: some View {
        let mode = vm.destinationMode
        let on = mode.active != nil
        let spent = mode.usesLeft == 0 && !on
        return CardBox {
            VStack(alignment: .leading, spacing: 10) {
                Txt("Destination Mode", 15, 800)
                HStack(spacing: 12) {
                    RoundIconTile(Ic.route, tint: on ? .white : C.greenAccent, bg: on ? C.greenAccent : C.greenTint, size: 40, iconSize: 20)
                    VStack(alignment: .leading, spacing: 1) {
                        Txt("Preferred Route", 14.5, 700)
                        Txt(mode.active?.label ?? "Choose a place", 12, 500, color: C.muted, maxLines: 1)
                    }.frame(maxWidth: .infinity, alignment: .leading)
                    Button { vm.preferredRouteTapped() } label: {
                        if on { Txt("Turn off", 12.5, 700).padding(.horizontal, 14).padding(.vertical, 8).overlay(Capsule().stroke(C.border, lineWidth: 1.5)) }
                        else { Txt("Set", 12.5, 700, color: spent ? C.faint : C.greenAccent).padding(.horizontal, 18).padding(.vertical, 8).background(spent ? C.raised : C.greenTint, in: Capsule()) }
                    }.buttonStyle(.plain).disabled(spent).accessibilityLabel(on ? "Turn off Preferred Route" : "Set Preferred Route")
                }
                Txt(spent ? "Used \(mode.limit) of \(mode.limit) today. Back tomorrow." : on ? "\(mode.usesLeft) of \(mode.limit) uses left today. It ends when you finish a trip or go offline." : "\(mode.usesLeft) of \(mode.limit) uses left today.", 12.5, spent ? 600 : 500, color: spent ? C.redText : C.muted)
            }
        }.padding(.horizontal, 20)
    }

    private var earningsCard: some View {
        let privacy = AmountPrivacy.shared
        return VStack(alignment: .leading, spacing: 2) {
            HStack {
                Txt("Earnings", 13, 500, color: C.onGreenMuted)
                EyeButton(C.onGreenMuted)
                Spacer()
                // the arrow is the Ionicons down arrow, on one line with the word
                HStack(spacing: 5) { Txt("Today", 12, 700, color: .white); Icon24(Ic.arrowDownIos, .white, 11, stroke: 2.6) }
                    .padding(.horizontal, 10).padding(.vertical, 5).background(Color.white.opacity(0.16), in: Capsule())
            }
            AmountText(privacy.shown(naira(vm.earningsKobo)), maxSize: 26, minSize: 14, color: .white)
            if vm.vehicleSharedToday > 0 { Txt("After \(privacy.shown(naira(vm.vehicleSharedToday))) for your vehicle", 12, 500, color: C.onGreenMuted) }
            HStack(spacing: 8) {
                stat("\(vm.tripsToday)", "Trips"); stat(String(format: "%.1f", vm.hoursToday), "Hours"); stat(String(format: "%.2f", vm.kmToday), "Km")
            }.padding(.top, 4)
        }
        .padding(.horizontal, 16).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
        .background(C.green, in: RoundedRectangle(cornerRadius: 22)).padding(.horizontal, 20)
    }

    /// The wallet at a glance, with the way to fund it. The amount is whole and fits; it hides with the eye like every other.
    private var walletGlance: some View {
        HStack(spacing: 10) {
            Icon24(Ic.wallet, C.greenAccent, 17, stroke: 1.9).frame(width: 30, height: 30).background(C.greenTint, in: RoundedRectangle(cornerRadius: 10))
            VStack(alignment: .leading, spacing: 0) {
                Txt("Wallet", 11.5, 600, color: C.muted)
                AmountText(AmountPrivacy.shared.shown(naira(vm.walletKobo, forceDecimals: true)), maxSize: 16, minSize: 12)
            }
            Button { vm.push(.fundWallet) } label: {
                HStack(spacing: 6) { Icon24(Ic.plus, C.green, 14, stroke: 2.7); Txt("Fund wallet", 12.5, 700, color: C.green, maxLines: 1) }
                    .padding(.horizontal, 12).padding(.vertical, 8).overlay(Capsule().stroke(C.green, lineWidth: 1.5))
            }.buttonStyle(.plain).accessibilityLabel("Fund wallet")
        }
        .padding(.horizontal, 14).padding(.vertical, 12).background(C.surface, in: RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.border))
        .padding(.horizontal, 20)
    }

    private func stat(_ value: String, _ label: String) -> some View {
        VStack(alignment: .leading, spacing: 0) { Txt(value, 17, 800, color: .white); Txt(label, 11.5, 500, color: C.onGreenMuted) }
            .padding(.horizontal, 12).padding(.vertical, 7).frame(maxWidth: .infinity, alignment: .leading).background(Color.white.opacity(0.12), in: RoundedRectangle(cornerRadius: 14))
    }

    private var statusCard: some View {
        CardBox {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) {
                    RoundIconTile(Ic.wifi, tint: vm.online ? .white : C.greenAccent, bg: vm.online ? C.greenAccent : C.greenTint, size: 46, round: false)
                    VStack(alignment: .leading, spacing: 1) {
                        Txt(vm.online ? "You're online" : "You're offline", 16, 800)
                        Txt(vm.online ? (vm.destinationMode.active.map { "Preferred Route: \($0.label.components(separatedBy: ",").first ?? $0.label)" } ?? "Waiting for trip requests near you") : "Go online to start receiving trips", 12.5, 500, color: C.muted)
                    }
                }
                if let v = vm.profile.vehicle {
                    HStack(spacing: 10) {
                        Icon24(Ic.car, C.muted, 20)
                        VStack(alignment: .leading, spacing: 0) { Txt(v.model, 14, 700); Txt(v.colour, 12, 500, color: C.muted) }
                        Spacer()
                        Txt(v.plate, 14, 700, spacing: 0.5).padding(.horizontal, 12).padding(.vertical, 7).background(C.surface, in: RoundedRectangle(cornerRadius: 10)).overlay(RoundedRectangle(cornerRadius: 10).stroke(C.border, lineWidth: 1.5))
                    }.padding(.horizontal, 12).padding(.vertical, 10).background(C.bg, in: RoundedRectangle(cornerRadius: 14))
                }
                HStack {
                    Txt(vm.online ? "Toggle to go offline" : "Toggle to go online", 13, 500, color: C.muted)
                    Spacer()
                    ToggleSwitch(on: vm.online, label: vm.online ? "Go offline" : "Go online") { if vm.online { vm.dialog = .goOffline } else { vm.askGoOnline() } }
                }
                LocationLine(vm: vm)
                WalletLine(vm: vm)
            }
        }.padding(.horizontal, 20)
    }
}

/// A line under the toggle only when the position is NOT being shared, saying why. When all is well nothing shows.
struct LocationLine: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        if vm.online, let problem = vm.sharingStatus.problem {
            Txt(problem, 12.5, 600, color: C.redText)
        }
    }
}

/// The dialogs drawn over Home (and over the ride screens for SOS).
struct HomeDialogs: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        switch vm.dialog {
        case .goOnline: GoOnlineSheet(vm: vm)
        case .locationDenied: LocationDeniedSheet(vm: vm)
        case .recordingPolicy: RecordingPolicySheet(vm: vm)
        case .goOffline:
            SheetOverlay(onDismiss: { vm.dialog = nil }) {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 12) { RoundIconTile(Ic.help, tint: C.orangeIcon, bg: C.orangeTint, size: 46); Txt("Go offline?", 18, 800) }
                    Txt("You'll stop receiving trip requests.", 13.5, 500, color: C.muted)
                    HStack(spacing: 10) { Btn("Cancel", kind: .outline) { vm.dialog = nil }; Btn("Yes, go offline") { vm.confirmGoOffline() } }
                }.padding(20).background(C.surface)
            }
        case .appearance:
            SheetOverlay(onDismiss: { vm.dialog = nil }) {
                VStack(alignment: .leading, spacing: 8) {
                    Txt("Appearance", 18, 800)
                    ForEach([("light", "Light"), ("dark", "Dark"), ("system", "Match my phone")], id: \.0) { key, label in
                        let on = vm.appearance == key
                        Button { vm.chooseAppearance(key) } label: {
                            HStack { Txt(label, 15, 700); Spacer(); if on { Icon24(Ic.check, C.greenAccent, 20, stroke: 2.4) } }
                                .padding(14).background(on ? C.greenTint : C.raised, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(on ? C.greenAccent : C.border, lineWidth: 1.5))
                        }.buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
                    }
                }.padding(20).background(C.surface)
            }
        case .sos:
            SheetOverlay(onDismiss: { vm.dialog = nil }) {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 12) { RoundIconTile(Ic.warning, tint: C.red, bg: Color(hex: 0xFDECEC), size: 46); Txt("Send SOS alert?", 18, 800) }
                    Txt("This sends an emergency alert, with your live location and trip, to the admin team.", 13.5, 500, color: C.muted)
                    HStack(spacing: 10) { Btn("Cancel", kind: .outline) { vm.dialog = nil }; Btn("Send SOS", kind: .danger) { vm.sendSos() } }
                }.padding(20).background(C.surface)
            }
        default: EmptyView()
        }
    }
}

struct GoOnlineSheet: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) { RoundIconTile(Ic.help, tint: C.orangeIcon, bg: C.orangeTint, size: 46); Txt("Go online?", 18, 800) }
                Txt("Your wallet, email and vehicle are checked first. You will start receiving trip requests.", 13.5, 500, color: C.muted)
                if vm.alertAdvice {
                    Button { vm.dialog = nil; vm.push(.goOnlineChecks) } label: { Txt("New bookings may be quiet on this phone. See how to fix it", 13, 700, color: C.green) }.buttonStyle(.plain)
                }
                HStack(spacing: 10) {
                    Btn("Cancel", kind: .outline) { vm.dialog = nil }
                    Btn("Yes, go online") {
                        switch vm.platform.locationAuth {
                        case .whileUsing, .always: vm.confirmGoOnline()
                        case .notDetermined: vm.platform.requestLocationPermission(); vm.platform.requestNotificationPermission()
                        case .denied: vm.dialog = .locationDenied
                        }
                    }
                }
            }.padding(20).background(C.surface)
        }
    }
}

/// The trip audio notice, in plain words, with a clear Agree and a Not now.
struct RecordingPolicySheet: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) { RoundIconTile(Ic.help, tint: C.greenAccent, bg: C.greenTint, size: 46); Txt("Trip audio recording", 18, 800) }
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach((vm.recordingPolicy?.text ?? "").components(separatedBy: "\n\n").filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }, id: \.self) { Txt($0, 13.5, 500, color: C.muted) }
                    }
                }.frame(maxHeight: 320)
                HStack(spacing: 10) { Btn("Not now", kind: .outline) { vm.dialog = nil }; Btn("I agree") { vm.acceptRecordingPolicy() } }
            }.padding(20).background(C.surface)
        }
    }
}

struct GoOnlineChecksScreen: View {
    @Bindable var vm: DriverViewModel
    @Environment(\.scenePhase) private var phase
    @State private var showPassed = false
    var body: some View {
        // location is read, never asked about here: it is one more check, passed when it is on
        let auth = vm.platform.locationAuth
        let locationOn = auth == .always || auth == .whileUsing
        let base = vm.goOnlineChecks.filter { $0.fix != "location" }
        let advice = auth == .whileUsing ? vm.goOnlineChecks.filter { $0.fix == "location" } : []
        let locationCheck = locationOn ? Check(true, "Location is on", "Checked for you")
            : Check(false, auth == .notDetermined ? "Location is not allowed yet" : "Location is off", "Turn it on so trips near you can find you.", action: auth == .notDetermined ? "Allow" : "Turn on", fix: "location")
        let checks = base + [locationCheck] + advice
        let required = checks.filter { !$0.soft }
        let todo = required.filter { !$0.ok }
        let passed = required.filter { $0.ok }
        let extras = checks.filter { $0.soft && !$0.ok }
        let ready = todo.isEmpty
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Before you go online", onBack: { vm.pop() })
                Txt("Quick checks so trips reach you", 13, 500, color: C.muted).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        // how far along: a ring, and in words what is left
                        HStack(spacing: 16) {
                            ZStack {
                                Circle().stroke(Color.white.opacity(0.25), lineWidth: 6)
                                if !required.isEmpty { Circle().trim(from: 0, to: CGFloat(passed.count) / CGFloat(required.count)).stroke(Color.white, style: StrokeStyle(lineWidth: 6, lineCap: .round)).rotationEffect(.degrees(-90)) }
                                Txt("\(passed.count)/\(required.count)", 15, 800, color: .white)
                            }.frame(width: 58, height: 58).padding(3)
                            VStack(alignment: .leading, spacing: 2) {
                                Txt(ready ? "You are ready to go online" : todo.count == 1 ? "One step left" : "\(todo.count) steps left", 16, 800, color: .white)
                                Txt(ready ? "All set. Trips can find you." : (todo.first?.title ?? ""), 12.5, 500, color: C.onGreenMuted, maxLines: 2)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 18).padding(.vertical, 16).frame(maxWidth: .infinity, alignment: .leading)
                        .background(LinearGradient(colors: [Color(hex: 0x0B4A0B), Color(hex: 0x137A1C)], startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: 20))

                        // what is done, folded into one line; tap to see it
                        if !passed.isEmpty {
                            VStack(spacing: 0) {
                                Button { showPassed.toggle() } label: {
                                    HStack(spacing: 12) {
                                        Icon24(Ic.check, .white, 18, stroke: 2.6).frame(width: 34, height: 34).background(C.greenAccent, in: Circle())
                                        VStack(alignment: .leading, spacing: 0) {
                                            Txt(passed.count == 1 ? "1 check passed" : "\(passed.count) checks passed", 14, 700)
                                            Txt(passed.map { shortTitle($0.title) }.joined(separator: " · "), 12, 500, color: C.muted, maxLines: 1)
                                        }.frame(maxWidth: .infinity, alignment: .leading)
                                        Icon24(showPassed ? Ic.arrowUpIos : Ic.arrowDownIos, C.muted, 16, stroke: 2.6)
                                    }.padding(.horizontal, 14).padding(.vertical, 12).contentShape(Rectangle())
                                }.buttonStyle(.plain).accessibilityLabel(showPassed ? "Hide passed checks" : "Show passed checks")
                                if showPassed {
                                    ForEach(passed) { c in
                                        HStack(spacing: 10) {
                                            Icon24(Ic.check, C.greenAccent, 16, stroke: 2.6)
                                            Txt(c.title, 13, 700, maxLines: 1)
                                            Spacer(minLength: 0)
                                            Txt(c.detail, 12, 500, color: C.muted, maxLines: 1)
                                        }.padding(.horizontal, 14).padding(.vertical, 9)
                                    }
                                }
                            }
                            .background(C.surface, in: RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(C.border))
                        }

                        if !todo.isEmpty {
                            Txt("TO DO BEFORE YOU GO ONLINE", 11, 700, color: C.muted, spacing: 1)
                            ForEach(todo) { c in CheckRow(c: c, soft: false) { fix(c) } }
                        }
                        if !extras.isEmpty {
                            Txt("WORTH DOING (DOES NOT BLOCK YOU)", 11, 700, color: C.muted, spacing: 1)
                            ForEach(extras) { c in CheckRow(c: c, soft: true) { fix(c) } }
                        }
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 24)
                }
                VStack(spacing: 8) {
                    Btn(ready ? "Go online" : todo.count == 1 ? "Finish 1 step to go online" : "Finish \(todo.count) steps to go online", enabled: ready) { vm.pop(); vm.dialog = .goOnline }
                    Txt("Cash-trip service charges can take your wallet below zero.", 12, 500, color: C.muted, align: .center)
                }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 16)
            }
        }
        // coming back from the phone's settings re-reads what is now allowed
        .onChange(of: phase) { _, p in if p == .active { vm.checksTick += 1 } }
    }

    private func shortTitle(_ t: String) -> String {
        var t = t
        for suffix in [" is clear", " is on", " added", " active"] where t.hasSuffix(suffix) { t = String(t.dropLast(suffix.count)); break }
        return t
    }

    private func fix(_ c: Check) {
        if let f = c.fix { vm.openAlertSetting(f) } else { vm.push(.fundWallet) }
    }
}

/// One thing still to do: its words, and the one button that does it.
private struct CheckRow: View {
    let c: Check, soft: Bool, onAction: () -> Void
    var body: some View {
        HStack(spacing: 12) {
            Group {
                if soft { Icon24(Ic.bell, C.orange, 19) } else { Icon24(Ic.warning, .white, 18, stroke: 2.4) }
            }.frame(width: 38, height: 38).background(soft ? C.orangeTint : C.red, in: Circle())
            VStack(alignment: .leading, spacing: 1) { Txt(c.title, 14.5, 700); Txt(c.detail, 12.5, 500, color: C.muted) }.frame(maxWidth: .infinity, alignment: .leading)
            if let a = c.action { Btn(a, kind: soft ? .outline : .primary, height: 38, size: 13.5, fullWidth: false, action: onAction).frame(minWidth: 84) }
        }
        .padding(14).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
    }
}

/// While online with less than the minimum in the wallet: no trips are offered until a top-up, so say so with the way to fix it.
struct WalletLine: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        if vm.online, vm.walletShortKobo > 0 {
            Button { vm.push(.fundWallet) } label: {
                Txt("Your wallet is below \(naira(vm.walletMinimumKobo)), so no new trips are sent. Tap to top up \(naira(vm.walletShortKobo)).", 12.5, 600, color: C.redText)
                    .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
            }.buttonStyle(.plain).accessibilityLabel("Top up your wallet")
        }
    }
}

struct InboxScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        InboxList(messages: vm.inbox, loaded: vm.inboxLoad.loaded, onOpen: { vm.readMessage($0.id) }, onBack: { vm.pop() }).task { vm.refreshInbox() }
    }
}

struct SosCard: View {
    let action: () -> Void
    var body: some View {
        HStack(spacing: 12) {
            RoundIconTile(Ic.warning, tint: C.redText, bg: .white, size: 42, round: false, iconSize: 22)
            VStack(alignment: .leading, spacing: 1) { Txt("Emergency SOS", 15, 800, color: C.redText); Txt("In danger? Alert the admin team.", 12, 500, color: C.redText, maxLines: 2) }
            Spacer()
            Btn("SOS", kind: .danger, height: 42, size: 14, fullWidth: false, action: action).fixedSize()
        }
        .padding(.horizontal, 14).padding(.vertical, 12).background(C.redCard, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.redBorder)).padding(.horizontal, 20)
    }
}

/// A soft ring around the car on the home map, growing and fading every two seconds while the driver is online.
private struct OnlinePulse: View {
    @State private var grow = false
    var body: some View {
        ZStack {
            Circle().fill(C.green.opacity(0.14)).frame(width: 48, height: 48)
            Circle().fill(C.green.opacity(grow ? 0 : 0.22)).frame(width: grow ? 68 : 40, height: grow ? 68 : 40)
        }
        .allowsHitTesting(false)
        .onAppear { withAnimation(.easeOut(duration: 2).repeatForever(autoreverses: false)) { grow = true } }
    }
}
