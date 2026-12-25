import SwiftUI
import NinejaCore
import NinejaUI
import DriverKit

final class DriverAppDelegate: PushAppDelegate {}

@main
struct DriverApp: App {
    @UIApplicationDelegateAdaptor(DriverAppDelegate.self) private var delegate
    @State private var env = DriverEnvironment()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            StatusBarHost(window: scheme(env.vm.appearance), look: appScheme(env.vm.appearance)) { // light is the design the app has always had, and the default
                RootView(vm: env.vm, locationSource: env.locationSource)
            }
                .onChange(of: phase) { _, p in env.vm.setVisible(p == .active) }
                // Google Fleet Engine: while the driver is online, the Driver SDK reports the car there too (off unless the build sets FLEET_ENGINE = YES)
                .task(id: env.vm.online) { await FleetEngineReporter.shared.follow(online: env.vm.online, client: env.vm.client) }
        }
    }

    private func scheme(_ a: String) -> ColorScheme? { a == "light" ? .light : a == "dark" ? .dark : nil }
    /// The look the app is really in: its own choice, or the phone's when it follows the phone.
    private func appScheme(_ a: String) -> ColorScheme { scheme(a) ?? (UIScreen.main.traitCollection.userInterfaceStyle == .dark ? .dark : .light) }
}

/// Builds everything the driver app needs once, at launch.
@MainActor
final class DriverEnvironment {
    let locationSource = CoreLocationSource()
    let vm: DriverViewModel

    init() {
        UITextField.appearance().keyboardAppearance = .light // a screen with a green top turns the window dark for its status bar; the keyboard stays light
        let service = "com.naijaridepro.driver"
        let client = ApiClient(baseURL: BuildConfig.apiBase, appVersion: BuildConfig.version, storage: KeychainSessionStorage(service: service),
                               deviceId: DeviceIdentity.id(service: service), lockKey: "driver-session")
        let support = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)) ?? FileManager.default.temporaryDirectory
        try? FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)
        vm = DriverViewModel(client: client, platform: DriverPlatformIOS(supportFolder: support), location: DeviceLocation(source: locationSource), supportFolder: support,
                             registerPush: { await Push.register($0) }, shrinkPhoto: { PhotoShrink.jpeg($0) })
    }
}

struct RootView: View {
    @Bindable var vm: DriverViewModel
    let locationSource: CoreLocationSource

    private let order: [DriverTab] = [.home, .trips, .earnings, .account]
    private var items: [NavBar.Item] { [NavBar.Item("Home", Ic.home), NavBar.Item("Trips", Ic.route2), NavBar.Item("Earnings", Ic.wallet), NavBar.Item("Profile", Ic.user)] }

    var body: some View {
        ZStack {
            C.bg.ignoresSafeArea()
            screen
            if vm.phase != .none, vm.current != .help { RideFlow(vm: vm).background(C.bg.ignoresSafeArea()).transition(.opacity) }
            dialogs
            if let t = vm.toast { VStack { TopToast(title: t.title, text: t.text).padding(.top, 8); Spacer() }.transition(.move(edge: .top).combined(with: .opacity)) }
            if let c = vm.pendingConfirm {
                SheetOverlay(onDismiss: { vm.pendingConfirm = nil }) {
                    ConfirmSheet(title: c.title, text: c.text, label: c.label, danger: c.danger, cancelLabel: c.cancelLabel, onConfirm: { vm.pendingConfirm = nil; c.action() }, onCancel: { vm.pendingConfirm = nil; c.onCancel?() })
                }
            }
            if vm.loading.isBusy { LoadingOverlay(vm.loading.message ?? "Please wait...") }
        }
        .animation(.easeInOut(duration: 0.2), value: vm.dialog)
        .task { vm.boot() }
        .onReceive(NotificationCenter.default.publisher(for: .rideDestinationChanged)) { _ in vm.rideEventArrived() }
        .task(id: vm.toast) { if vm.toast != nil { try? await Task.sleep(nanoseconds: 3_000_000_000); vm.toast = nil } }
        .onChange(of: vm.phase) { _, p in vm.pendingConfirm = nil; if p == .offer, vm.current == .help { vm.pop() } } // a new offer must never wait behind the report form // an offer that times out takes its question with it
        .onChange(of: vm.dialog) { _, d in if d != nil { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) } }
        .task(id: vm.profile.name) { if !vm.profile.name.isEmpty { await Push.requestPermission() } }
    }

    @ViewBuilder private var screen: some View {
        switch vm.current {
        case .splash: SplashScreen()
        case .signIn: SignInScreen(vm: vm)
        case .signUp: SignUpScreen(vm: vm)
        case .apply: ApplyScreen(vm: vm)
        case .applicationStatus: ApplicationStatusScreen(vm: vm)
        case .settlement: SettlementScreen(vm: vm)
        case .otp: OtpScreen(vm: vm)
        case .locationPermission: LocationPermissionScreen(vm: vm, askForLocation: { done in locationSource.ask(done) })
        case .updateRequired: UpdateRequiredScreen(vm: vm)
        case .main:
            ZStack {
                VStack(spacing: 0) {
                    Group {
                        switch vm.tab { case .home: HomeScreen(vm: vm); case .trips: TripsScreen(vm: vm); case .earnings: EarningsScreen(vm: vm); case .account: ProfileScreen(vm: vm) }
                    }.frame(maxWidth: .infinity, maxHeight: .infinity)
                    NavBar(items, selected: Binding(get: { order.firstIndex(of: vm.tab) ?? 0 }, set: { vm.selectTab(order[$0]) }))
                }
                // only when location is off or refused; nothing at all while it is on
                if vm.phase == .none { LocationGuard(source: locationSource, reason: "Turn it on so trips near you can find you.") }
            }
        case .inbox: InboxScreen(vm: vm)
        case .goOnlineChecks: GoOnlineChecksScreen(vm: vm)
        case .dailyEarnings: DailyEarningsScreen(vm: vm)
        case .payout: PayoutScreen(vm: vm)
        case .bankAccountForm: BankAccountScreen(vm: vm)
        case .transactions: TransactionsScreen(vm: vm)
        case .fundWallet: FundWalletScreen(vm: vm)
        case .checkout:
            if let url = vm.checkoutUrl {
                PaystackCheckout(url: url, returnUrl: BuildConfig.apiBase.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/payments/return", onFinished: { vm.finishCheckout() }, onClose: { vm.finishCheckout() })
            }
        case .personalDetails: PersonalDetailsScreen(vm: vm)
        case .vehicleDetails: VehicleScreen(vm: vm)
        case .bonus: BonusScreen(vm: vm)
        case .help: HelpScreen(vm: vm)
        case .deleteAccount: DeleteAccountScreen(vm: vm)
        case .tripDetails(let code): TripDetailsScreen(vm: vm, code: code)
        }
    }

    /// Sheets over the screens. The ride flow draws its own copy of the ones it needs, so those are skipped here while a ride is on.
    @ViewBuilder private var dialogs: some View {
        if vm.phase == .none {
            switch vm.dialog {
            case .otpMethod: OtpMethodSheet(vm: vm)
            case .signedIn: SignedInSheet(vm: vm)
            case .notRegistered: NotRegisteredSheet(vm: vm)
            case .verifying: VerifyingSheet(vm: vm)
            case .approved: ApprovedSheet(vm: vm)
            case .goOnline, .locationDenied, .recordingPolicy, .goOffline, .sos, .appearance: HomeDialogs(vm: vm)
            case .dateFilter: DateFilterSheet(vm: vm)
            case .logout: LogoutSheet(vm: vm)
            case .none: EmptyView()
            }
        }
    }
}
