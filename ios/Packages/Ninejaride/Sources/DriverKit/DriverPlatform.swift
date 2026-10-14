import Foundation
import Observation
import NinejaCore

/// How much the person has let the app use their location.
public enum LocationAuth: Sendable { case notDetermined, denied, whileUsing, always }

/// What the driver app needs from the phone itself: permissions, location sharing in the background, the booking ring, and the microphone. The app
/// implements this with CoreLocation, UserNotifications, AVFoundation and so on; tests use `NoPlatform`. Keeping it small is what lets all of the driver's
/// decisions run (and be tested) without a phone.
@MainActor
public protocol DriverPlatform: AnyObject {
    // permissions and settings
    var locationAuth: LocationAuth { get }
    /// Asks for location (and, once allowed while using, for "always", which is what keeps trips coming when the app is not in front).
    func requestLocationPermission()
    var notificationsAllowed: Bool { get }
    func requestNotificationPermission()
    var lowPowerMode: Bool { get }
    /// Opens this app's page in the phone's Settings.
    func openSettings()

    // location sharing: readings go to `onFix` until `stopSharing`, even with the screen off or the app behind another
    func startSharing(_ onFix: @escaping @MainActor (Fix) -> Void)
    func stopSharing()
    /// On a trip the position is asked for fast and exactly (the rider watches the car); otherwise slowly and cheaply.
    func setTripPrecision(_ on: Bool)

    // the booking ring
    func startBookingAlert(rideId: String, riderName: String, pickup: String, seconds: Int)
    func stopBookingAlert()

    // trip audio
    var microphoneAllowed: Bool { get }
    func requestMicrophone() async -> Bool
    /// Starts recording a trip in ten-minute pieces into `RecordingStore`. False when the microphone could not be opened.
    func startRecording(rideId: String) -> Bool
    func stopRecording()
}

/// A phone that does nothing: for tests and previews.
@MainActor
public final class NoPlatform: DriverPlatform {
    public var locationAuth: LocationAuth = .always
    public var notificationsAllowed = true
    public var lowPowerMode = false
    public var microphoneAllowed = true
    public private(set) var alertRide: String?
    public private(set) var recordingRide: String?
    public private(set) var sharing = false
    public private(set) var tripPrecision = false
    public var onFix: (@MainActor (Fix) -> Void)?
    public init() {}
    public func requestLocationPermission() {}
    public func requestNotificationPermission() {}
    public func openSettings() {}
    public func startSharing(_ onFix: @escaping @MainActor (Fix) -> Void) { sharing = true; self.onFix = onFix }
    public func stopSharing() { sharing = false }
    public func setTripPrecision(_ on: Bool) { tripPrecision = on }
    public func startBookingAlert(rideId: String, riderName: String, pickup: String, seconds: Int) { alertRide = rideId }
    public func stopBookingAlert() { alertRide = nil }
    public func requestMicrophone() async -> Bool { microphoneAllowed }
    public func startRecording(rideId: String) -> Bool { recordingRide = rideId; return true }
    public func stopRecording() { recordingRide = nil }
}

/// What the driver sees about recording: whether it is on, and if not, why. Read by the ride screens.
@MainActor @Observable
public final class RecordingStatus {
    public var active = false
    public var note: String?
    public init() {}
}

/// The one place the rest of the app starts and stops trip audio. Recording begins only when:
///   1. the server has switched trip audio on and this driver has agreed to the current notice (`setAllowed`, set from the server's answer), and
///   2. the driver has allowed the microphone, and
///   3. the driver has tapped "I've arrived" (the only caller of `startIfAllowed`), never because the phone is merely near the pickup.
/// Each failure of 1 or 2 leaves a plain note on the driver's screen instead of recording quietly or failing silently.
@MainActor
public final class TripRecorder {
    private let defaults: UserDefaults
    private let platform: DriverPlatform
    public let status = RecordingStatus()
    public init(platform: DriverPlatform, defaults: UserDefaults = .standard) { self.platform = platform; self.defaults = defaults }

    public var allowed: Bool { defaults.bool(forKey: "trip_audio_allowed") }

    /// Remembered on the phone so a trip that is restored after the app restarts is handled the same way.
    public func setAllowed(_ on: Bool) { defaults.set(on, forKey: "trip_audio_allowed") }

    /// True when recording will happen on arrival but the microphone has not been allowed yet: the screen asks for it first.
    public var needsMicrophonePermission: Bool { allowed && !platform.microphoneAllowed }

    @discardableResult
    public func startIfAllowed(rideId: String) -> Bool {
        if !allowed { status.note = nil; return false } // switched off, or not agreed yet: there is nothing to record and nothing to claim
        if !platform.microphoneAllowed { status.note = "Not recording: the microphone is not allowed. The trip carries on as normal."; return false }
        if platform.startRecording(rideId: rideId) { status.active = true; status.note = nil; return true }
        status.note = "Not recording: the microphone could not be opened (another app may be using it)."
        return false
    }

    /// The trip has ended or been cancelled: save the last piece, send what is waiting and stop. Safe to call when nothing is recording.
    public func stop() { platform.stopRecording(); status.active = false }
}
