import Foundation
import UIKit
import CoreLocation
import AVFoundation
import UserNotifications
import NinejaCore
import DriverKit

/// What the driver app needs from the iPhone itself, written with CoreLocation, AVFoundation and UserNotifications. The driver's decisions live in
/// `DriverViewModel` and are tested without a phone; this is the thin layer that touches the phone, so it is the part that needs a real device to check.
@MainActor
final class DriverPlatformIOS: NSObject, DriverPlatform, CLLocationManagerDelegate, AVAudioRecorderDelegate {
    private let manager = CLLocationManager()
    private var onFix: (@MainActor (Fix) -> Void)?
    private var recorderStore: RecordingStore
    private let defaults: UserDefaults

    init(supportFolder: URL, defaults: UserDefaults = .standard) {
        self.defaults = defaults
        self.recorderStore = RecordingStore(folder: supportFolder.appendingPathComponent("trip-audio", isDirectory: true), defaults: defaults)
        super.init()
        manager.delegate = self
        manager.activityType = .automotiveNavigation
        manager.pausesLocationUpdatesAutomatically = false // iOS must not decide the driver has stopped moving and go quiet
        notificationState()
    }

    // MARK: permissions and settings

    var locationAuth: LocationAuth {
        switch manager.authorizationStatus {
        case .authorizedAlways: return .always
        case .authorizedWhenInUse: return .whileUsing
        case .denied, .restricted: return .denied
        default: return .notDetermined
        }
    }

    /// iPhone asks for "while using" first; "always" can only be asked for afterwards, and it is what keeps trips arriving with the app behind another.
    func requestLocationPermission() {
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse: manager.requestAlwaysAuthorization()
        default: break
        }
    }

    private(set) var notificationsAllowed = true
    private func notificationState() {
        UNUserNotificationCenter.current().getNotificationSettings { s in
            let ok = [.authorized, .provisional, .ephemeral].contains(s.authorizationStatus)
            Task { @MainActor [weak self] in self?.notificationsAllowed = ok }
        }
    }

    func requestNotificationPermission() {
        Task {
            let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge, .timeSensitive])) ?? false
            notificationsAllowed = granted
            if granted { UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    var lowPowerMode: Bool { ProcessInfo.processInfo.isLowPowerModeEnabled }

    func openSettings() {
        if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
    }

    // MARK: location sharing

    func startSharing(_ onFix: @escaping @MainActor (Fix) -> Void) {
        self.onFix = onFix
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        manager.distanceFilter = 10
        manager.allowsBackgroundLocationUpdates = true
        manager.showsBackgroundLocationIndicator = true // the blue bar: the driver can always see their position is being shared
        manager.startUpdatingLocation()
        manager.startMonitoringSignificantLocationChanges() // wakes the app again if iOS ever ended it
    }

    func stopSharing() {
        manager.stopUpdatingLocation()
        manager.stopMonitoringSignificantLocationChanges()
        manager.allowsBackgroundLocationUpdates = false
        manager.showsBackgroundLocationIndicator = false
        onFix = nil
    }

    /// On a trip the position is asked for fast and exactly (the rider watches the car); otherwise slowly and cheaply.
    func setTripPrecision(_ on: Bool) {
        manager.desiredAccuracy = on ? kCLLocationAccuracyBestForNavigation : kCLLocationAccuracyNearestTenMeters
        manager.distanceFilter = on ? 5 : 10
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let fixes = locations.map { l in
            Fix(lat: l.coordinate.latitude, lng: l.coordinate.longitude, accuracyM: l.horizontalAccuracy >= 0 ? l.horizontalAccuracy : nil,
                speedKmh: l.speed >= 0 ? l.speed * 3.6 : nil, mock: l.sourceInformation?.isSimulatedBySoftware == true,
                recordedAtMs: Int64(l.timestamp.timeIntervalSince1970 * 1000))
        }
        Task { @MainActor in for f in fixes { self.onFix?(f) } }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}

    // MARK: the booking ring

    private var ringer: AVAudioPlayer?
    private var ringTimer: Timer?

    /// The ring plays on a loop (it plays even with the ring switch on silent, like an alarm) and a notification without a sound is shown with it, so there is one ring.
    func startBookingAlert(rideId: String, riderName: String, pickup: String, seconds: Int) {
        stopBookingAlert()
        // The ring comes from ONE place: the app's own loop (it keeps going with the app behind another or the phone locked, the app has the audio background mode).
        // The notification then carries no sound, so the same ring is never laid over itself; it has one only when the loop could not be started.
        var looping = false
        if let url = Bundle.main.url(forResource: "booking_ring", withExtension: "wav") {
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.duckOthers])
            try? AVAudioSession.sharedInstance().setActive(true)
            ringer = try? AVAudioPlayer(contentsOf: url)
            ringer?.numberOfLoops = -1
            looping = ringer?.play() ?? false
            if !looping { ringer = nil }
        }
        let content = UNMutableNotificationContent()
        content.title = "New ride request"
        content.body = "\(riderName) · \(pickup.components(separatedBy: ",").first ?? pickup)"
        content.sound = looping ? nil : UNNotificationSound(named: UNNotificationSoundName("booking_ring.wav"))
        content.interruptionLevel = .timeSensitive
        content.userInfo = ["type": "offer", "rideId": rideId]
        let req = UNNotificationRequest(identifier: "offer-\(rideId)", content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 0.5, repeats: false))
        UNUserNotificationCenter.current().add(req)

        UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
        ringTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { _ in UINotificationFeedbackGenerator().notificationOccurred(.warning) }
        // never rings longer than the offer lasts
        DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(seconds + 1)) { [weak self] in if self?.ringer != nil { self?.stopBookingAlert() } }
    }

    func stopBookingAlert() {
        ringer?.stop(); ringer = nil
        ringTimer?.invalidate(); ringTimer = nil
        UNUserNotificationCenter.current().getDeliveredNotifications { list in
            let ids = list.map(\.request.identifier).filter { $0.hasPrefix("offer-") }
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ids)
            UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ids)
        }
        if recorder == nil { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
    }

    // MARK: trip audio

    var microphoneAllowed: Bool { AVAudioApplication.shared.recordPermission == .granted }

    func requestMicrophone() async -> Bool { await AVAudioApplication.requestRecordPermission() }

    private var recorder: AVAudioRecorder?
    private var recordingRide: String?
    private var segmentNo = 0
    private var segmentStartedAt: Int64 = 0
    private var segmentTimer: Timer?
    private static let segmentSeconds: TimeInterval = 600 // ten-minute pieces, so a lost piece is only ten minutes and each upload is small

    /// Starts recording a trip in ten-minute pieces into `RecordingStore`. False when the microphone could not be opened.
    func startRecording(rideId: String) -> Bool {
        stopRecording()
        guard microphoneAllowed else { return false }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .allowBluetooth, .defaultToSpeaker])
            try session.setActive(true)
        } catch { return false }
        recordingRide = rideId
        segmentNo = recorderStore.nextSegmentNo(rideId: rideId)
        guard beginSegment() else { recordingRide = nil; return false }
        segmentTimer = Timer.scheduledTimer(withTimeInterval: Self.segmentSeconds, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.rollOver() }
        }
        return true
    }

    private func beginSegment() -> Bool {
        guard let ride = recordingRide else { return false }
        let part = recorderStore.partFile(rideId: ride, segmentNo: segmentNo)
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 16_000, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 24_000,
            AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
        ]
        guard let r = try? AVAudioRecorder(url: part, settings: settings), r.record() else { return false }
        r.delegate = self
        recorder = r
        segmentStartedAt = Int64(Date().timeIntervalSince1970 * 1000)
        return true
    }

    /// The piece is done: save it where the uploader will find it, and start the next.
    private func closeSegment() {
        guard let r = recorder, let ride = recordingRide else { return }
        r.stop()
        let ended = Int64(Date().timeIntervalSince1970 * 1000)
        _ = recorderStore.finish(part: r.url, rideId: ride, segmentNo: segmentNo, startedAtMs: segmentStartedAt, endedAtMs: ended)
        recorder = nil
    }

    private func rollOver() {
        closeSegment()
        segmentNo += 1
        if !beginSegment() { stopRecording() }
    }

    func stopRecording() {
        segmentTimer?.invalidate(); segmentTimer = nil
        closeSegment()
        recordingRide = nil
        if ringer == nil { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
    }

    /// The system took the microphone (a phone call, for instance): what was recorded so far is kept, and recording starts again when it is free.
    nonisolated func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
        Task { @MainActor in if self.recordingRide != nil { self.rollOver() } }
    }
}
