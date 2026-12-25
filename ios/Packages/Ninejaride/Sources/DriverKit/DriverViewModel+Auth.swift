import Foundation
import NinejaCore

// Sign-in, sign-up and start-up.
extension DriverViewModel {
    public var phoneValid: Bool { isValidNigerianPhone(phoneDigits) }
    public var maskedPhoneText: String { maskedPhone(phoneDigits) }
    var intlPhone: String { internationalPhone(phoneDigits) }

    public func onPhoneChange(_ v: String) { phoneDigits = onlyDigits(v, max: 11); message = nil }

    public func startSignIn() {
        if !phoneValid { message = "Enter your 11-digit mobile number."; return }
        signingUp = false
        dialog = .otpMethod // text or email
    }

    /// Sign-up asks for a name first; the code and the rest follow the same path as signing in.
    public func startSignUp() {
        if fullName.trimmingCharacters(in: .whitespaces).count < 2 { message = "Enter your full name."; return }
        if !phoneValid { message = "Enter your 11-digit mobile number."; return }
        signingUp = true // a new number is confirmed by text only, so there is nothing to choose
        emailCode = false
        sendCode()
    }

    public func sendCode() {
        if busy { return } // a second tap while one request is in flight must not send a second code
        dialog = nil
        message = nil
        busy = true // set now, not when the task starts
        Task { [weak self] in
            guard let self else { return }
            defer { self.busy = false }
            do {
                let info = try await self.api.requestOtp(phone: self.intlPhone, byEmail: self.emailCode && !self.signingUp, signUp: self.signingUp)
                self.otpLength = info.codeLength; self.otpTestMode = info.testMode
                self.codeSentToEmail = info.sentTo == "email" ? info.maskedEmail : nil
                self.otp = ""
                self.resendSeconds = info.resendAfterSeconds
                self.push(.otp)
                self.resendJob?.cancel()
                self.resendJob = Task { [weak self] in
                    while let me = self, me.resendSeconds > 0 {
                        await me.pause(1)
                        if Task.isCancelled { return }
                        me.resendSeconds -= 1
                    }
                }
            } catch let e as ApiException { self.message = e.message }
            catch { self.message = "Something went wrong. Please try again." }
        }
    }

    public func resend() { if resendSeconds == 0 { sendCode() } }

    public func onOtpChange(_ v: String) {
        otp = onlyDigits(v, max: otpLength); message = nil
        if otp.count == otpLength && !busy { verify() } // no button to press once the code is complete
    }

    public func verify() {
        if otp.count != otpLength || busy { return }
        busy = true
        message = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.busy = false }
            do {
                _ = try await self.api.verifyOtp(phone: self.intlPhone, code: self.otp)
                self.signedIn()
            } catch let e as ApiException {
                if e.code == "registration_required", let t = e.ticket {
                    // right code, new number: make the account, using the name given at sign-up
                    self.ticket = t
                    if self.fullName.trimmingCharacters(in: .whitespaces).count >= 2 { self.completeRegistration() }
                    else { self.message = "Welcome! Tell us your name to finish."; self.reset(.signUp) }
                } else if e.code == "not_a_driver" { self.dialog = .notRegistered }
                else { self.message = e.message }
            } catch { self.message = "Something went wrong. Please try again." }
        }
    }

    public func completeRegistration() {
        guard let t = ticket else { return }
        let name = fullName.trimmingCharacters(in: .whitespaces)
        if name.count < 2 { message = "Enter your full name."; return }
        busy = true
        Task { [weak self] in
            guard let self else { return }
            defer { self.busy = false }
            do {
                _ = try await self.api.register(ticket: t, fullName: name)
                self.ticket = nil
                self.signedIn()
            } catch let e as ApiException { self.message = e.message }
            catch { self.message = "Something went wrong. Please try again." }
        }
    }

    func signedIn() {
        good("Sign in successful", "You have signed in to your account.")
        finishSignIn()
    }

    /// A driver goes on to the app once approved; a new or unfinished one goes to onboarding first.
    public func finishSignIn() {
        dialog = nil
        Task { [weak self] in _ = await self?.routeByApplication(then: .locationPermission) }
    }

    public func locationDone() {
        reset(.main)
        tab = .home
        startMapLocation()
        startRideLoop()
    }

    // MARK: start-up

    public func boot() {
        Task { [client] in _ = await client.wake() } // a hosted server that went to sleep starts now, while the splash screen is showing
        Task { [weak self] in
            guard let self else { return }
            await self.pause(1.2)
            if let cfg = try? await self.api.appConfig(), cfg.forceUpdate { self.updateUrl = cfg.updateUrl; self.reset(.updateRequired); return }
            guard self.api.session != nil else { self.reset(.signIn); return }
            // A restarted app picks up where it was: sharing may still be meant to be on.
            self.online = self.sharing.isOnline
            if self.online && !self.beginSharing() { self.online = false; self.sharing.stop() }
            do {
                let app = try await self.api.application()
                self.application = app
                if app?.status != "APPROVED" { _ = await self.routeByApplication(then: .main); return }
            } catch let e as ApiException {
                if e.status == 401 || e.status == 403 { self.reset(.signIn); return }
                // offline: carry on with the screens as they were
            } catch {}
            self.loadAccount()
            self.reset(.main)
            self.startMapLocation()
            self.startRideLoop() // pick up a ride that was already in progress, and watch for new offers
        }
    }

    /// The app came to the front or went behind another. Nothing here needs the GPS while the screen is not being looked at.
    public func setVisible(_ visible: Bool) {
        if visible && api.session != nil { checkTopUp() }
        if visible { checksTick += 1; if !online && current == .main { startMapLocation() } } else if !online { location.stop() }
    }

    func startMapLocation() { if !online { location.start() } }
    /// The home screen asks for the phone's position for its map (the shared position is used instead while online).
    public func startDeviceLocation() { startMapLocation() }

    public func logout() {
        dialog = nil
        Task { [weak self] in
            guard let self else { return }
            self.stopSharingNow()
            await self.api.logout()
            self.online = false
            self.clearDraft(); self.phoneDigits = ""; self.otp = ""; self.fullName = ""; self.application = nil; self.form = ApplicationFields(); self.photo = nil
            self.profile = .empty; self.trips = []; self.transactions = []; self.walletKobo = 0; self.payoutAvailable = nil; self.earningsKobo = 0; self.tripsToday = 0; self.kmToday = 0; self.inbox = []
            self.pollJob?.cancel(); self.rideJob?.cancel()
            self.reset(.signIn)
        }
    }
}
