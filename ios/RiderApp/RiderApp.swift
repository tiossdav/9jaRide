import SwiftUI
import NinejaCore
import NinejaUI
import RiderKit

final class RiderAppDelegate: PushAppDelegate {}

@main
struct RiderApp: App {
    @UIApplicationDelegateAdaptor(RiderAppDelegate.self) private var delegate
    @State private var env = RiderEnvironment()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            StatusBarHost(window: scheme(env.vm.appearance), look: appScheme(env.vm.appearance)) {
                RootView(vm: env.vm, locationSource: env.locationSource)
            }
                .onChange(of: phase) { _, p in env.vm.onVisible(p == .active) }
        }
    }

    private func scheme(_ a: String) -> ColorScheme? { a == "light" ? .light : a == "dark" ? .dark : nil }
    /// The look the app is really in: its own choice, or the phone's when it follows the phone.
    private func appScheme(_ a: String) -> ColorScheme { scheme(a) ?? (UIScreen.main.traitCollection.userInterfaceStyle == .dark ? .dark : .light) }
}

/// Builds everything the rider app needs once, at launch.
@MainActor
final class RiderEnvironment {
    let locationSource = CoreLocationSource()
    let vm: RiderViewModel

    init() {
        let client = ApiClient(baseURL: BuildConfig.apiBase, appVersion: BuildConfig.version, storage: KeychainSessionStorage(service: "com.naijaridepro.rider"),
                               deviceId: DeviceIdentity.id(service: "com.naijaridepro.rider"), lockKey: "rider-session")
        vm = RiderViewModel(client: client, location: DeviceLocation(source: locationSource), registerPush: { await Push.register($0) }, shrinkPhoto: { PhotoShrink.jpeg($0) })
    }
}

struct RootView: View {
    @Bindable var vm: RiderViewModel
    let locationSource: CoreLocationSource

    /// The ride that has a driver on the way, if any.
    private var followedRide: String? {
        guard let r = vm.ride, r.driver != nil, ["DRIVER_ASSIGNED", "DRIVER_ARRIVED", "IN_TRANSIT"].contains(r.status) else { return nil }
        return r.id
    }

    private let nav = [NavBar.Item("Home", Ic.home), NavBar.Item("Trips", Ic.route2), NavBar.Item("Wallet", Ic.wallet), NavBar.Item("Account", Ic.user)]

    var body: some View {
        ZStack {
            C.bg.ignoresSafeArea()
            screen
            if rideIsLive(vm) { RideOverlay(vm: vm).background(C.bg.ignoresSafeArea()).transition(.opacity) }
            dialogs
            if let t = vm.toast { VStack { TopToast(title: t.title, text: t.text).padding(.top, 8); Spacer() }.transition(.move(edge: .top).combined(with: .opacity)) }
            if let c = vm.pendingConfirm {
                SheetOverlay(onDismiss: { vm.pendingConfirm = nil }) {
                    ConfirmSheet(title: c.title, text: c.text, label: c.label, danger: c.danger, onConfirm: { vm.pendingConfirm = nil; c.action() }, onCancel: { vm.pendingConfirm = nil })
                }
            }
            if vm.loading.isBusy { LoadingOverlay(vm.loading.message ?? "Please wait...") }
        }
        .animation(.easeInOut(duration: 0.2), value: vm.dialog)
        .animation(.easeInOut(duration: 0.25), value: vm.toast)
        .task { vm.boot() }
        .task(id: vm.toast) { if vm.toast != nil { try? await Task.sleep(nanoseconds: 3_000_000_000); vm.toast = nil } }
        .onChange(of: vm.dialog) { _, d in if d != nil { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) } }
        .task(id: vm.profile?.id) { if vm.profile != nil { await Push.requestPermission() } }
        // Google Fleet Engine: once a driver is on the way, the trip is followed there too and the car is moved by whichever answer arrives (off unless the build sets FLEET_ENGINE = YES)
        .task(id: followedRide) { await FleetEngineTracker.shared.follow(ride: followedRide, client: vm.client) { vm.carSeen(at: $0) } }
    }

    @ViewBuilder private var screen: some View {
        switch vm.current {
        case .splash: SplashScreen()
        case .welcome: WelcomeScreen(vm: vm)
        case .signUp: SignUpScreen(vm: vm)
        case .signIn: SignInScreen(vm: vm)
        case .otp: OtpScreen(vm: vm)
        case .locationPermission: LocationPermissionScreen(vm: vm, askForLocation: { done in locationSource.ask(done) })
        case .main:
            ZStack {
                VStack(spacing: 0) {
                    Group {
                        switch vm.tab { case 0: HomeTab(vm: vm); case 1: TripsTab(vm: vm); case 2: WalletTab(vm: vm); default: AccountTab(vm: vm) }
                    }.frame(maxWidth: .infinity, maxHeight: .infinity)
                    NavBar(nav, selected: $vm.tab, badge: [3: vm.unreadMessages])
                }
                // only when location is off or refused; nothing at all while it is on
                if !rideIsLive(vm) { LocationGuard(source: locationSource, reason: "Turn it on so we can set your pickup point and show drivers near you.") }
            }
        case .whereTo: WhereToScreen(vm: vm)
        case .setOnMap: SetOnMapScreen(vm: vm)
        case .selectRide: SelectRideScreen(vm: vm)
        case .walletHold: WalletHoldScreen(vm: vm)
        case .scheduleForm: ScheduleFormScreen(vm: vm)
        case .scheduleConfirm: ScheduleConfirmScreen(vm: vm)
        case .tripDetails(let id): TripDetailsScreen(vm: vm, id: id)
        case .receipt(let id): ReceiptScreen(vm: vm, id: id)
        case .reportProblem: HelpScreen(vm: vm)
        case .wallet: WalletScreen(vm: vm)
        case .topUp: TopUpScreen(vm: vm)
        case .checkout:
            if let url = vm.checkoutUrl {
                PaystackCheckout(url: url, returnUrl: BuildConfig.apiBase.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/payments/return", onFinished: { vm.finishCheckout() }, onClose: { vm.finishCheckout() })
            }
        case .personalDetails: PersonalDetailsScreen(vm: vm)
        case .refer: ReferScreen(vm: vm)
        case .help: HelpScreen(vm: vm)
        case .deleteAccount: DeleteAccountScreen(vm: vm)
        case .inbox: InboxScreen(vm: vm)
        }
    }

    @ViewBuilder private var dialogs: some View {
        if vm.safetyCheckOpen { SafetyCheckSheet(onFine: { vm.answerSafety(ok: true) }, onNeedHelp: { vm.answerSafety(ok: false) }) }
        switch vm.dialog {
        case .otpDone:
            SheetOverlay {
                VStack(spacing: 12) {
                    HStack(spacing: 12) {
                        Icon24(Ic.check, .white, 22, stroke: 2.6).frame(width: 44, height: 44).background(C.greenAccent, in: Circle())
                        VStack(alignment: .leading, spacing: 2) { Txt("You are in", 17, 800); Txt("Your number is confirmed.", 13, 500, color: C.muted) }
                        Spacer(minLength: 0)
                    }
                    Btn("Continue") { vm.finishSignIn() }
                }.padding(20).background(C.surface)
            }
        case .notAllowed:
            SheetOverlay(onDismiss: { vm.dialog = nil }) {
                VStack(spacing: 12) {
                    Txt("This number is a driver account", 17, 800, align: .center)
                    Txt("Please use the 9jaRide Pro driver app to sign in with this number, or sign in here with a different number.", 13.5, 500, color: C.muted, align: .center)
                    Btn("OK") { vm.dialog = nil; vm.pop() }
                }.padding(20).background(C.surface)
            }
        case .notice:
            SheetOverlay(onDismiss: { vm.dialog = nil }) {
                VStack(spacing: 12) {
                    HStack(spacing: 12) { RoundIconTile(Ic.warning, tint: C.orangeIcon, bg: C.orangeTint, size: 46); Txt(vm.notice ?? "", 15, 700); Spacer(minLength: 0) }
                    Btn("OK") { vm.dialog = nil }
                }.padding(20).background(C.surface)
            }
        case .cancelRide: CancelSheet(vm: vm)
        case .noDriver: NoDriverSheet(vm: vm)
        case .logout: LogoutSheet(vm: vm)
        case .appearance: AppearanceSheet(vm: vm)
        case .schedDate: DatePickerSheet(selected: vm.schedDate) { vm.schedDate = $0; vm.dialog = nil }
        case .schedFirstDate: DatePickerSheet(selected: vm.schedFirstDate) { vm.schedFirstDate = $0; vm.dialog = nil }
        case .schedTime: TimePickerSheet(vm: vm)
        case .scheduleDone:
            SheetOverlay {
                VStack(spacing: 12) {
                    HStack(spacing: 12) {
                        Icon24(Ic.check, .white, 22, stroke: 2.6).frame(width: 44, height: 44).background(C.greenAccent, in: Circle())
                        VStack(alignment: .leading, spacing: 2) { Txt("Ride scheduled", 17, 800); Txt("We will find your driver before pickup.", 13, 500, color: C.muted) }
                        Spacer(minLength: 0)
                    }
                    Btn("View scheduled rides") { vm.finishSchedule() }
                }.padding(20).background(C.surface)
            }
        case .cancelScheduled: CancelScheduledSheet(vm: vm)
        case .tripsFilter, .none: EmptyView()
        }
    }
}
