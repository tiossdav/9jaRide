import SwiftUI
import NinejaCore
import NinejaUI
import RiderKit

struct SplashScreen: View {
    var body: some View {
        ZStack {
            Color.white.ignoresSafeArea()
            // the complete official logo, never cropped: it keeps its own proportions
            Image("brand_logo").resizable().scaledToFit().frame(maxWidth: 280).accessibilityLabel("9jaRide Pro")
        }
    }
}

struct WelcomeScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            LogoTile()
            Spacer()
            Txt("Get there,\nsafely and on time.", 34, 800, color: .white)
            Txt("Book a ride in a few taps, pay with cash or your wallet, and share your trip with people you trust.", 14.5, 500, color: C.onGreenMuted).padding(.top, 10)
            Spacer().frame(height: 28)
            Btn("Create account", kind: .light) { vm.message = nil; vm.push(.signUp) }
            Spacer().frame(height: 10)
            Btn("Sign in", kind: .dark) { vm.message = nil; vm.push(.signIn) }
        }
        .padding(24).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(C.green.ignoresSafeArea())
    }
}

struct SignUpScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        AuthFrame("Create account.", "Tell us who you are, then confirm your number.") {
            InputField("Full name", text: $vm.fullName, placeholder: "Olaoluwa Taiwo", capitalization: .words)
            PhoneField(digits: Binding(get: { vm.phoneDigits }, set: { vm.onPhoneChange($0) }))
            InputField("Email (optional)", text: $vm.email, placeholder: "you@example.com", keyboard: .emailAddress, capitalization: .never)
            Txt(vm.message ?? (vm.emailOk ? "We will send a one-time code to confirm it is you." : "That email address does not look right."), 12.5, 500, color: (vm.message != nil || !vm.emailOk) ? C.redText : C.muted)
            Btn("Continue", enabled: vm.phoneValid && vm.fullName.trimmingCharacters(in: .whitespaces).count >= 2 && vm.emailOk && !vm.busy) { vm.sendCode(needName: true) }
            HStack(spacing: 0) {
                Txt("Already have an account?  ", 13, 500, color: C.muted)
                Button { vm.message = nil; vm.pop(); vm.push(.signIn) } label: { Txt("Sign in", 13, 700, color: C.greenAccent) }
            }.frame(maxWidth: .infinity).padding(.top, 8)
        }
    }
}

struct SignInScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        AuthFrame("Sign in.", "Welcome back. Where to today?") {
            PhoneField(digits: Binding(get: { vm.phoneDigits }, set: { vm.onPhoneChange($0) }))
            Txt(vm.message ?? "We will send a one-time code to confirm it is you.", 12.5, 500, color: vm.message != nil ? C.redText : C.muted)
            Btn("Continue", enabled: vm.phoneValid && !vm.busy) { vm.sendCode(needName: false) }
            HStack(spacing: 0) {
                Txt("New to 9jaRide?  ", 13, 500, color: C.muted)
                Button { vm.message = nil; vm.pop(); vm.push(.signUp) } label: { Txt("Create account", 13, 700, color: C.greenAccent) }
            }.frame(maxWidth: .infinity).padding(.top, 8)
        }
    }
}

struct OtpScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        ScreenPage {
            VStack(spacing: 14) {
                HStack { CircleIconButton(Ic.back, "Back") { vm.pop() }; Spacer() }.padding(.horizontal, 20).padding(.top, 8)
                RoundIconTile(vm.codeSentToEmail != nil ? Ic.mail : Ic.phone, tint: C.greenAccent, bg: C.greenTint, size: 72, iconSize: 30)
                Txt("Verify your number", 24, 800, align: .center)
                VStack(spacing: 2) {
                    Txt("Enter the \(vm.otpLength)-digit code we sent to", 14, 500, color: C.muted, align: .center)
                    HStack(spacing: 10) {
                        Txt(vm.codeSentToEmail ?? vm.maskedPhoneText, 14, 700)
                        Button { vm.pop() } label: { Txt("Change", 14, 700, color: C.greenAccent) }
                    }
                }
                OtpBoxes(code: Binding(get: { vm.otp }, set: { vm.onOtpChange($0) }), length: vm.otpLength, error: vm.message != nil).padding(.vertical, 10)
                if vm.resendSeconds > 0 { Txt("Resend code in \(clock(vm.resendSeconds))", 13, 500, color: C.muted) }
                else {
                    HStack(spacing: 18) {
                        Button { vm.requestCode(byEmail: vm.emailCode) } label: { Txt("Resend code", 13, 700, color: C.greenAccent) }
                        if vm.canChooseEmailCode {
                            if vm.emailCode { Button { vm.requestCode(byEmail: false) } label: { Txt("Text me the code", 13, 700, color: C.greenAccent) } }
                            else { Button { vm.requestCode(byEmail: true) } label: { Txt("Email me the code", 13, 700, color: C.greenAccent) } }
                        }
                    }
                }
                if vm.otpTestMode { Txt("Testing mode: enter 0000", 13, 700, color: C.greenAccent, align: .center) }
                if let m = vm.message { Txt(m, 13, 600, color: C.redText, align: .center) }
                Btn("Verify", enabled: vm.otp.count == vm.otpLength && !vm.busy) { vm.verify() }.padding(.horizontal, 20)
                Txt("Never share this code with anyone, including our staff.", 12.5, 500, color: C.muted, align: .center)
                Spacer()
            }
            .padding(.horizontal, 20)
        }
    }
}

struct LocationPermissionScreen: View {
    @Bindable var vm: RiderViewModel
    let askForLocation: (@escaping () -> Void) -> Void
    var body: some View {
        ScreenPage {
            VStack(spacing: 16) {
                Spacer().frame(height: 40)
                RoundIconTile(Ic.pin, tint: C.greenAccent, bg: C.greenTint, size: 88, iconSize: 40)
                Txt("Allow location", 24, 800, align: .center)
                Txt("We use your location to set your pickup point and show nearby drivers. You can also type or pin any address instead.", 14, 500, color: C.muted, align: .center)
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(["Set your pickup point automatically", "See your driver arrive in real time", "Share your trip with people you trust"], id: \.self) { t in
                        HStack(spacing: 12) { RoundIconTile(Ic.check, tint: C.greenAccent, bg: C.greenTint, size: 28, iconSize: 16); Txt(t, 14.5, 600) }
                    }
                }.padding(.top, 8)
                Spacer()
                Btn("Allow while using the app") { askForLocation { vm.locationDone() } }
                Btn("Not now", kind: .outline) { vm.locationDone() }
            }
            .padding(24)
        }
    }
}
