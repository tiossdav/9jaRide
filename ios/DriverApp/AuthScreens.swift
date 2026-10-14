import SwiftUI
import NinejaCore
import NinejaUI
import DriverKit

struct SplashScreen: View {
    var body: some View {
        ZStack {
            Color(hex: 0x0B7A0A).ignoresSafeArea()
            // the complete official logo on the logo green, never cropped
            Image("brand_logo").resizable().scaledToFit().frame(maxWidth: 280).accessibilityLabel("9jaRide Pro Driver")
        }
    }
}

struct SignInScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        AuthFrame("Sign in.", "Start earning on your next trip.") {
            PhoneField(digits: Binding(get: { vm.phoneDigits }, set: { vm.onPhoneChange($0) }))
            Txt(vm.message ?? "We'll send a one-time code to confirm it's you.", 12.5, 500, color: vm.message != nil ? C.red : C.muted)
            Btn("Continue", enabled: vm.phoneValid && !vm.busy) { vm.startSignIn() }
            HStack(spacing: 0) {
                Txt("New to 9jaRide Pro?  ", 13, 500, color: C.muted)
                Button { vm.message = nil; vm.push(.signUp) } label: { Txt("Create account", 13, 700, color: C.greenAccent) }
            }.frame(maxWidth: .infinity).padding(.top, 18)
        }
    }
}

struct OtpMethodSheet: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(alignment: .leading, spacing: 12) {
                HStack { Txt("Receive code via", 18, 800); Spacer(); CircleIconButton(Ic.close, "Close", size: 38) { vm.dialog = nil } }
                method(Ic.phone, "Text message (SMS)", selected: !vm.emailCode) { vm.emailCode = false }
                method(Ic.mail, "Email (the address on your account)", selected: vm.emailCode) { vm.emailCode = true }
                Btn("Send code") { vm.sendCode() }
            }.padding(20).background(C.surface)
        }
    }
    private func method(_ icon: [String], _ label: String, selected: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Icon24(icon, C.greenAccent); Txt(label, 15, 700); Spacer()
                Circle().stroke(selected ? C.greenAccent : C.border, lineWidth: 2).frame(width: 22, height: 22).overlay { if selected { Circle().fill(C.greenAccent).frame(width: 10, height: 10) } }
            }
            .padding(14).background(selected ? C.greenTint.opacity(0.5) : C.surface, in: RoundedRectangle(cornerRadius: 14)).overlay(RoundedRectangle(cornerRadius: 14).stroke(selected ? C.greenAccent : C.border, lineWidth: 1.5))
        }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
    }
}

struct OtpScreen: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        ScreenPage {
            VStack(spacing: 14) {
                HStack { CircleIconButton(Ic.back, "Back") { vm.pop() }; Spacer() }.padding(.top, 8)
                RoundIconTile(vm.codeSentToEmail != nil ? Ic.mail : Ic.phone, tint: C.greenAccent, bg: C.greenTint, size: 72, iconSize: 30)
                Txt("Verify your number", 24, 800, align: .center)
                VStack(spacing: 2) {
                    Txt("Enter the \(vm.otpLength)-digit code we sent to", 14, 500, color: C.muted, align: .center)
                    HStack(spacing: 10) { Txt(vm.codeSentToEmail ?? vm.maskedPhoneText, 14, 700); Button { vm.pop() } label: { Txt("Change", 14, 700, color: C.green) } }
                }
                OtpBoxes(code: Binding(get: { vm.otp }, set: { vm.onOtpChange($0) }), length: vm.otpLength, error: vm.message != nil).padding(.vertical, 10)
                if vm.resendSeconds > 0 { Txt("Resend code in \(clock(vm.resendSeconds))", 13, 500, color: C.muted) }
                else { Button { vm.resend() } label: { Txt("Resend code", 13, 700, color: C.green) } }
                if vm.otpTestMode { Txt("Testing mode: enter 0000", 13, 700, color: C.greenAccent, align: .center) }
                if let m = vm.message { Txt(m, 13, 600, color: C.red, align: .center) }
                Btn("Verify", enabled: vm.otp.count == vm.otpLength && !vm.busy) { vm.verify() }
                Txt("Never share this code with anyone, including our staff.", 12.5, 500, color: C.muted, align: .center)
                Spacer()
            }.padding(.horizontal, 20)
        }
    }
}

struct SignedInSheet: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        SheetOverlay {
            VStack(spacing: 12) {
                HStack(spacing: 12) {
                    Icon24(Ic.check, .white, 22, stroke: 2.6).frame(width: 44, height: 44).background(C.greenAccent, in: Circle())
                    VStack(alignment: .leading, spacing: 2) { Txt("Sign in successful", 17, 800); Txt("You have signed in to your account.", 13, 500, color: C.muted) }
                    Spacer(minLength: 0)
                }
                Btn("Continue") { vm.finishSignIn() }
            }.padding(20).background(C.surface)
        }
    }
}

/// Shown when the number has no driver account.
struct NotRegisteredSheet: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(spacing: 12) {
                HStack(spacing: 12) { RoundIconTile(Ic.warning, tint: C.orangeIcon, bg: C.orangeTint, size: 46); Txt("This number is a rider account", 17, 800); Spacer(minLength: 0) }
                Txt("Use the 9jaRide rider app with this number, or create a driver account here with a different number.", 13.5, 500, color: C.muted)
                Btn("OK") { vm.dialog = nil; vm.pop() }
            }.padding(20).background(C.surface)
        }
    }
}

/// The driver is shown this when location is switched off for the app and they try to go online.
struct LocationDeniedSheet: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        SheetOverlay(onDismiss: { vm.dialog = nil }) {
            VStack(spacing: 12) {
                HStack(spacing: 12) { RoundIconTile(Ic.pin, tint: C.orangeIcon, bg: C.orangeTint, size: 46); Txt("Location is off", 17, 800); Spacer(minLength: 0) }
                Txt("Turn location on for 9jaRide Pro, set to Always, so riders can be matched with you and your trips keep working with the screen off.", 13.5, 500, color: C.muted)
                Btn("Open settings") { vm.dialog = nil; vm.platform.openSettings() }
                Btn("Not now", kind: .outline) { vm.dialog = nil }
            }.padding(20).background(C.surface)
        }
    }
}

struct LocationPermissionScreen: View {
    @Bindable var vm: DriverViewModel
    let askForLocation: (@escaping () -> Void) -> Void
    var body: some View {
        ScreenPage {
            VStack(spacing: 16) {
                Spacer().frame(height: 40)
                RoundIconTile(Ic.pin, tint: C.greenAccent, bg: C.greenTint, size: 88, iconSize: 40)
                Txt("Allow location", 24, 800, align: .center)
                Txt("We use your location to match you with riders near you. While you are online it is shared with the rider on your trip and our safety team.", 14, 500, color: C.muted, align: .center)
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(["Receive trips near you", "Set your pickup point automatically", "Share live trip progress"], id: \.self) { t in
                        HStack(spacing: 12) { RoundIconTile(Ic.check, tint: C.greenAccent, bg: C.greenTint, size: 28, iconSize: 16); Txt(t, 14.5, 600) }
                    }
                }.padding(.top, 8)
                Spacer()
                Btn("Allow while using the app") { askForLocation { vm.locationDone() } }
                Btn("Not now", kind: .outline) { vm.locationDone() }
            }.padding(24)
        }
    }
}

struct UpdateRequiredScreen: View {
    @Bindable var vm: DriverViewModel
    @Environment(\.openURL) private var openURL
    var body: some View {
        ScreenPage {
            VStack(spacing: 12) {
                Spacer()
                Txt("Please update 9jaRide Pro", 22, 800, align: .center)
                Txt("This version is no longer supported. Update the app to keep driving.", 14, 500, color: C.muted, align: .center)
                if let u = vm.updateUrl, let url = URL(string: u) { Btn("Update now") { openURL(url) }.padding(.top, 12) }
                Spacer()
            }.padding(32)
        }
    }
}
