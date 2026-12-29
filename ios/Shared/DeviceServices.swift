import Foundation
import Security
import CoreLocation
import UserNotifications
import UIKit
import NinejaCore
#if canImport(FirebaseCore)
import FirebaseCore
#endif
#if canImport(FirebaseMessaging)
import FirebaseMessaging
#endif
#if canImport(FirebaseCrashlytics)
import FirebaseCrashlytics
#endif

/// Settings that differ between builds, read from Info.plist (filled from the .xcconfig files, see ios/README.md).
enum BuildConfig {
    static func string(_ key: String) -> String? {
        guard let v = Bundle.main.object(forInfoDictionaryKey: key) as? String, !v.isEmpty, !v.hasPrefix("$(") else { return nil }
        return v
    }
    /// The server the app talks to. A build without a setting uses the production API, so a release build can never point at a developer's laptop by mistake.
    static var apiBase: String { string("ApiBase") ?? "https://api.9jaridepro.com" }
    static var version: String { string("CFBundleShortVersionString") ?? "0.1.0" }
}

/// The sign-in, kept in the Keychain so it survives app updates and is never in a plain file. Not synced to iCloud and not readable while the phone is locked
/// after a restart.
final class KeychainSessionStorage: SessionStorage, @unchecked Sendable {
    private let service: String
    private let lock = NSLock()
    init(service: String) { self.service = service }

    private func query() -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "session"]
    }

    func load() -> Session? {
        lock.lock(); defer { lock.unlock() }
        var q = query(); q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data,
              let o = try? JSONSerialization.jsonObject(with: data) as? [String: String],
              let a = o["a"], let r = o["r"], let role = o["role"] else { return nil }
        return Session(accessToken: a, refreshToken: r, role: role)
    }

    func save(_ session: Session?) {
        lock.lock(); defer { lock.unlock() }
        SecItemDelete(query() as CFDictionary)
        guard let s = session, let data = try? JSONSerialization.data(withJSONObject: ["a": s.accessToken, "r": s.refreshToken, "role": s.role]) else { return }
        var q = query()
        q[kSecValueData as String] = data
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }
}

/// A random id for this install, sent with every request. Kept in the Keychain so a reinstall keeps it.
enum DeviceIdentity {
    static func id(service: String) -> String {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "device_id", kSecReturnData as String: true]
        var out: CFTypeRef?
        if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data, let s = String(data: d, encoding: .utf8) { return s }
        let fresh = UUID().uuidString
        var add: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "device_id", kSecValueData as String: Data(fresh.utf8)]
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(add as CFDictionary, nil)
        return fresh
    }
}

/// The phone's position through CoreLocation, for `DeviceLocation` (the app on screen). The driver's background sharing is separate, see DriverPlatformIOS.
@MainActor
final class CoreLocationSource: NSObject, LocationSource, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var onReading: (@MainActor (Reading) -> Void)?
    private var onAuthChange: (() -> Void)?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = 5
        manager.activityType = .automotiveNavigation
    }

    var hasPermission: Bool { [.authorizedWhenInUse, .authorizedAlways].contains(manager.authorizationStatus) }
    var status: CLAuthorizationStatus { manager.authorizationStatus }

    /// Shows the system question once; calls `done` when the person has answered (or at once if they already did).
    func ask(_ done: @escaping () -> Void) {
        if manager.authorizationStatus != .notDetermined { done(); return }
        onAuthChange = done
        manager.requestWhenInUseAuthorization()
    }

    func start(_ onReading: @escaping @MainActor (Reading) -> Void) {
        self.onReading = onReading
        manager.startUpdatingLocation()
        if let last = manager.location { onReading(Self.reading(last)) }
    }

    func stop() { manager.stopUpdatingLocation(); onReading = nil }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let l = locations.last else { return }
        Task { @MainActor in self.onReading?(Self.reading(l)) }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in
            if manager.authorizationStatus != .notDetermined { self.onAuthChange?(); self.onAuthChange = nil }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}

    private static func reading(_ l: CLLocation) -> Reading {
        Reading(lat: l.coordinate.latitude, lng: l.coordinate.longitude, accuracyM: l.horizontalAccuracy >= 0 ? l.horizontalAccuracy : nil,
                takenAtMs: Int64(l.timestamp.timeIntervalSince1970 * 1000), fromGps: true)
    }
}

/// Push notifications through Firebase Cloud Messaging (which delivers to iPhones through Apple's push service). A build without GoogleService-Info.plist has
/// no Firebase, and then every function here quietly does nothing, the same as on Android.
enum Push {
    static var available: Bool {
        #if canImport(FirebaseCore)
        return FirebaseApp.app() != nil
        #else
        return false
        #endif
    }

    /// Call once at launch.
    static func configure() {
        #if canImport(FirebaseCore)
        if FirebaseApp.app() == nil, Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil { FirebaseApp.configure() }
        #endif
        #if canImport(FirebaseCrashlytics)
        // Crash reports only from App Store and TestFlight builds, never from a debug build. Nothing about the person is attached (no user id, name or number).
        if FirebaseApp.app() != nil {
            #if DEBUG
            Crashlytics.crashlytics().setCrashlyticsCollectionEnabled(false)
            #else
            Crashlytics.crashlytics().setCrashlyticsCollectionEnabled(true)
            #endif
        }
        #endif
    }

    /// Asks permission to show notifications (once) and lets Apple know this app wants a push address.
    @MainActor static func requestPermission() async {
        let center = UNUserNotificationCenter.current()
        let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        if granted { UIApplication.shared.registerForRemoteNotifications() }
    }

    /// Tells the server where to reach this phone. Call after signing in (and at start-up while signed in).
    static func register(_ client: ApiClient) async {
        #if canImport(FirebaseMessaging)
        guard available else { return }
        guard let token = try? await Messaging.messaging().token() else { return }
        _ = try? await client.call("POST", "/me/push-token", body: ["token": .string(token)], auth: true)
        #endif
    }
}

/// Hands Apple's push address to Firebase and shows notifications while the app is open. Both apps use it.
class PushAppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        Push.configure()
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        #if canImport(FirebaseMessaging)
        if Push.available { Messaging.messaging().apnsToken = deviceToken }
        #endif
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        let info = notification.request.content.userInfo
        Self.announce(info)
        // A booking offer with the app open is rung by the app itself (a loop); the notification's own copy of the same ring would be laid over it.
        return (info["type"] as? String) == "offer" ? [.banner] : [.banner, .sound]
    }

    /// A push that arrives while the app is open (or wakes it in the background).
    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any]) async -> UIBackgroundFetchResult {
        Self.announce(userInfo)
        return .newData
    }

    /// Tells the running app about a push it should act on at once. The rider changing the drop-off: the driver's open app looks at the ride this instant.
    private static func announce(_ userInfo: [AnyHashable: Any]) {
        if (userInfo["type"] as? String) == "destination" { NotificationCenter.default.post(name: .rideDestinationChanged, object: nil) }
    }
}

extension Notification.Name {
    static let rideDestinationChanged = Notification.Name("ninejaride.rideDestinationChanged")
}
