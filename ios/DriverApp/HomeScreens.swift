import SwiftUI
import NinejaCore
import NinejaUI
import DriverKit

private let nigeriaCentre = MapPoint(9.082, 8.6753)

struct HomeScreen: View {
    @Bindable var vm: DriverViewModel

    var body: some View {
        GeometryReader { geo in
            let mapHeight = min(170, max(96, geo.size.height - 530))
            ScrollView {
                VStack(spacing: 12) {
                    HStack(spacing: 12) {
                        Avatar(String(vm.profile.name.prefix(1)), photo: vm.photo)
                        VStack(alignment: .leading, spacing: 0) {
                            Txt("Hello", 12, 500, color: C.muted)
                            Txt(vm.profile.name.split(separator: " ").first.map(String.init) ?? "", 17, 800)
                        }
                        Spacer()
                        ZStack(alignment: .topTrailing) {
                            CircleIconButton(Ic.mail, "Notifications") { vm.push(.inbox) }
                            if vm.unreadMessages > 0 { Circle().fill(C.red).frame(width: 10, height: 10) }
                        }
                    }.padding(.horizontal, 20)
                    earningsCard
                    ZStack {
                        let here = vm.devicePoint
                        MapPanel(center: here ?? nigeriaCentre, zoom: here != nil ? 16 : 5.5, markers: here.map { [MapMarker(.car, $0)] } ?? [], follow: true, interactive: false)
                        Circle().fill(C.green.opacity(0.10)).frame(width: 180, height: 180).allowsHitTesting(false)
                        Circle().fill(C.green.opacity(0.16)).frame(width: 108, height: 108).allowsHitTesting(false)
                    }
                    .frame(height: mapHeight).clipShape(RoundedRectangle(cornerRadius: 20)).padding(.horizontal, 20)
                    statusCard
                    SosCard { vm.askSos() }
                }.padding(.top, 12).padding(.bottom, 36)
            }
        }
        .task { vm.startDeviceLocation() }
    }

    private var earningsCard: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack { Txt("Earnings", 13, 500, color: C.onGreenMuted); Spacer(); Txt("Today ▾", 12.5, 600, color: .white).padding(.horizontal, 11).padding(.vertical, 5).background(Color.white.opacity(0.16), in: Capsule()) }
            Txt(naira(vm.earningsKobo), 26, 800, color: .white)
            if vm.vehicleSharedToday > 0 { Txt("After \(naira(vm.vehicleSharedToday)) for your vehicle", 12, 500, color: C.onGreenMuted) }
            HStack(spacing: 8) {
                stat("\(vm.tripsToday)", "Trips"); stat(String(format: "%.1f", vm.hoursToday), "Hours"); stat(String(format: "%.2f", vm.kmToday), "Km")
            }.padding(.top, 4)
        }
        .padding(.horizontal, 16).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
        .background(C.green, in: RoundedRectangle(cornerRadius: 22)).padding(.horizontal, 20)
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
                        Txt(vm.online ? "Waiting for trip requests near you" : "Go online to start receiving trips", 12.5, 500, color: C.muted)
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
            }
        }.padding(.horizontal, 20)
    }
}

/// A line under the toggle that says whether the position is really being shared, and why not if it is not.
struct LocationLine: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        if vm.online {
            let s = vm.sharingStatus
            Txt(s.problem ?? (s.pending > 0 ? "Sharing your location · \(s.pending) waiting to send" : "Sharing your location"), 12.5, 600, color: s.problem != nil ? C.redText : C.greenAccent)
        }
    }
}

struct SosCard: View {
    let action: () -> Void
    var body: some View {
        HStack(spacing: 12) {
            RoundIconTile(Ic.warning, tint: C.redText, bg: .white, size: 42, round: false, iconSize: 22)
            VStack(alignment: .leading, spacing: 1) { Txt("Emergency SOS", 15, 800, color: C.redText); Txt("In danger? Alert the admin team.", 12, 500, color: C.redText, maxLines: 2) }
            Spacer()
            Btn("SOS", kind: .danger, height: 42, size: 14, fullWidth: false, action: action).frame(width: 70)
        }
        .padding(.horizontal, 14).padding(.vertical, 12).background(C.redCard, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.redBorder)).padding(.horizontal, 20)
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
    var body: some View {
        let checks = vm.goOnlineChecks
        ScreenPage {
            VStack(spacing: 0) {
                ScreenHeader("Before you go online", onBack: { vm.pop() })
                Txt("Complete these to start receiving trips", 13, 500, color: C.muted).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
                ScrollView {
                    VStack(spacing: 10) {
                        ForEach(checks) { c in
                            HStack(spacing: 12) {
                                Icon24(c.ok ? Ic.check : Ic.close, .white, 20, stroke: 2.4).frame(width: 38, height: 38).background(c.ok ? C.greenAccent : C.red, in: Circle())
                                VStack(alignment: .leading, spacing: 1) { Txt(c.title, 14.5, 700); Txt(c.detail, 12.5, 500, color: C.muted) }
                                Spacer(minLength: 0)
                                if let a = c.action { Btn(a, height: 38, size: 13.5, fullWidth: false) { if let f = c.fix { vm.openAlertSetting(f) } else { vm.push(.fundWallet) } }.frame(minWidth: 84) }
                            }
                            .padding(14).background(C.surface, in: RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(C.border))
                        }
                    }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 36)
                }
                VStack(spacing: 10) {
                    Btn("Go online", enabled: checks.filter { !$0.soft }.allSatisfy { $0.ok }) { vm.pop(); vm.dialog = .goOnline }
                    Txt("Your wallet goes below zero when 9jaRide Pro service charges on cash trips are taken.", 12.5, 500, color: C.muted, align: .center)
                }.padding(20)
            }
        }
        // coming back from the phone's settings re-reads what is now allowed
        .onChange(of: phase) { _, p in if p == .active { vm.checksTick += 1 } }
    }
}

struct InboxScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        InboxList(messages: vm.inbox, onOpen: { vm.readMessage($0.id) }, onBack: { vm.pop() }).task { vm.refreshInbox() }
    }
}
