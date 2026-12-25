import SwiftUI
import NinejaCore
import NinejaUI
import RiderKit

struct SplashScreen: View {
    var body: some View {
        ZStack {
            Color.white.ignoresSafeArea()
            // the whole logo
            Image("brand_logo").resizable().scaledToFit().frame(width: 240).accessibilityLabel("9jaRide Pro")
        }
        .darkStatusBar() // white whatever the app's appearance, so the status bar and the launch screen agree with it
    }
}

struct WelcomeScreen: View {
    @Bindable var vm: RiderViewModel
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Image("brand_mark_white").resizable().scaledToFit().frame(width: 24, height: 36).accessibilityLabel("9jaRide Pro")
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
        .lightStatusBar()
    }
}

struct SignUpScreen: View {
    @Bindable var vm: RiderViewModel
    @State private var agreed = false
    var body: some View {
        AuthFrame("Create account.", "Tell us who you are, then confirm your number.", powered: false) {
            InputField("Full name", text: $vm.fullName, placeholder: "Olaoluwa Taiwo", capitalization: .words)
            PhoneField(digits: Binding(get: { vm.phoneDigits }, set: { vm.onPhoneChange($0) }))
            InputField("Email (optional)", text: $vm.email, placeholder: "you@example.com", keyboard: .emailAddress, capitalization: .never)
            Txt(vm.message ?? (vm.emailOk ? "We will send a one-time code to confirm it is you." : "That email address does not look right."), 12.5, 500, color: (vm.message != nil || !vm.emailOk) ? C.redText : C.muted)
            LegalAgree(agreed: $agreed, privacy: Legal.riderPrivacy)
            Btn("Continue", enabled: agreed && vm.phoneValid && vm.fullName.trimmingCharacters(in: .whitespaces).count >= 2 && vm.emailOk && !vm.busy) { vm.sendCode(needName: true) }
            HStack(spacing: 0) {
                Txt("Already have an account?  ", 13, 500, color: C.muted)
                Button { vm.message = nil; vm.pop(); vm.push(.signIn) } label: { Txt("Sign in", 13, 700, color: C.greenAccent) }
            }.frame(maxWidth: .infinity).padding(.top, 8)
        }
    }
}

struct SignInScreen: View {
    @Bindable var vm: RiderViewModel
    @State private var agreed = false
    var body: some View {
        AuthFrame("Sign in.", "Welcome back. Where to today?") {
            PhoneField(digits: Binding(get: { vm.phoneDigits }, set: { vm.onPhoneChange($0) }))
            Txt(vm.message ?? "We will send a one-time code to confirm it is you.", 12.5, 500, color: vm.message != nil ? C.redText : C.muted)
            LegalAgree(agreed: $agreed, privacy: Legal.riderPrivacy)
            Btn("Continue", enabled: agreed && vm.phoneValid && !vm.busy) { vm.sendCode(needName: false) }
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

/// There is no page of our own for location any more: iOS asks by itself (right after sign-in) and the app goes straight on with the answer. If location is
/// off or refused, a small sheet says so (see LocationGuard), and only then.
struct LocationPermissionScreen: View {
    @Bindable var vm: RiderViewModel
    let askForLocation: (@escaping () -> Void) -> Void
    var body: some View {
        C.bg.ignoresSafeArea().task { askForLocation { vm.locationDone() } }
    }
}
