import Foundation
import NinejaCore

// Sign-in, sign-up and start-up.
extension RiderViewModel {
    public var phoneValid: Bool { isValidNigerianPhone(phoneDigits) }
    public var maskedPhoneText: String { maskedPhone(phoneDigits) }
    var intlPhone: String { internationalPhone(phoneDigits) }

    public func onPhoneChange(_ v: String) { phoneDigits = onlyDigits(v, max: 11); message = nil }

    public func onOtpChange(_ v: String) {
        let code = onlyDigits(v, max: otpLength)
        if code == otp { return } // the box can hand back the same code when it redraws: that must not send it a second time
        otp = code; message = nil
        if otp.count == otpLength && !busy { verify() } // no button to press once the code is complete
    }

    /// Sign-up asks for a name first; sign-in does not.
    public func sendCode(needName: Bool) {
        if !phoneValid { message = "Enter your 11-digit mobile number."; return }
        if needName && fullName.trimmingCharacters(in: .whitespaces).count < 2 { message = "Enter your full name."; return }
        signingUp = needName
        requestCode()
    }

    /// Signing in can choose a code by email; creating an account cannot (the phone has to be confirmed by text).
    public var canChooseEmailCode: Bool { !signingUp }

    /// Asking again while one request is in flight does nothing, so a double tap cannot send two codes. Email is for signing in only.
    public func requestCode(byEmail: Bool? = nil) {
        if busy { return }
        let wantsEmail = (byEmail ?? emailCode) && !signingUp
        emailCode = wantsEmail
        message = nil
        busy = true // set now, not when the task starts: a second tap in between must find the first one running
        Task { [weak self] in
            guard let self else { return }
            defer { self.busy = false }
            do {
                let info = try await self.api.requestOtp(phone: self.intlPhone, byEmail: wantsEmail, signUp: self.signingUp)
                self.otpLength = info.codeLength; self.otpTestMode = info.testMode
                self.codeSentToEmail = info.sentTo == "email" ? info.maskedEmail : nil
                self.otp = ""
                self.resendSeconds = info.resendAfterSeconds
                if self.current != .otp { self.push(.otp) }
                self.resendJob?.cancel()
                self.resendJob = Task { [weak self] in
                    while let me = self, me.resendSeconds > 0 {
                        await me.pause(1)
                        if Task.isCancelled { return }
                        me.resendSeconds -= 1
                    }
                }
            } catch let e as ApiException { self.message = words(e) }
            catch { self.message = "Something went wrong. Please try again." }
        }
    }

    public func verify() {
        if otp.count != otpLength || busy { return }
        busy = true
        message = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.busy = false }
            do {
                let s = try await self.api.verifyOtp(phone: self.intlPhone, code: self.otp)
                if s.role != "rider" { self.api.dropSession(); self.dialog = .notAllowed; return }
                self.signedIn()
            } catch let e as ApiException {
                if e.code == "registration_required", let t = e.ticket {
                    self.ticket = t
                    if self.fullName.trimmingCharacters(in: .whitespaces).count >= 2 { self.completeRegistration() }
                    else { self.message = "Welcome! Tell us your name to finish."; self.reset(.signUp) }
                } else { self.message = words(e) }
            } catch { self.message = "Something went wrong. Please try again." }
        }
    }

    /// The code was right but the number is new: create the account with the name given at sign-up.
    public func completeRegistration() {
        guard let t = ticket else { return }
        let name = fullName.trimmingCharacters(in: .whitespaces)
        if name.count < 2 { message = "Enter your full name."; return }
        busy = true
        Task { [weak self] in
            guard let self else { return }
            defer { self.busy = false }
            do {
                let mail = self.email.trimmingCharacters(in: .whitespaces).lowercased()
                _ = try await self.api.register(ticket: t, name: name, email: (!mail.isEmpty && self.emailOk) ? mail : nil)
                self.ticket = nil
                self.signedIn()
            } catch let e as ApiException { self.message = words(e) }
            catch { self.message = "Something went wrong. Please try again." }
        }
    }

    public var needsNameToFinish: Bool { ticket != nil }

    func signedIn() {
        toast = Toast(title: "Sign in successful", text: "You have signed in to your account.")
        finishSignIn()
    }

    public func finishSignIn() {
        dialog = nil
        tab = 0 // a new sign-in always starts on Home, whatever tab the last account was on
        reset(location.hasPermission ? .main : .locationPermission)
        afterSignIn()
    }

    public func locationDone() { reset(.main); afterSignIn(); location.start() }

    /// Which kinds of ride to show. Asked of the server so an admin's changes appear without a new app.
    public func loadCategories() {
        Task { [weak self] in
            guard let self, let list = try? await self.api.categories(), !list.isEmpty else { return }
            self.categoryNames = list.map { (code: $0.code, label: $0.label) }
        }
    }

    func afterSignIn() {
        loadCategories()
        Task { [weak self] in if let self { await self.registerPush(self.client) } } // so trip updates reach this phone
        Task { [weak self] in
            guard let self else { return }
            self.profile = try? await self.api.profile()
            if let id = self.profile?.photoId, let bytes = try? await self.api.fileBytes(id) { self.photo = bytes }
        }
        refreshWallet()
        refreshTrips()
        refreshInbox()
        resumeRide()
    }

    /// Start-up: wakes a sleeping server while the splash is showing, then decides where to go.
    public func boot() {
        Task { [client] in _ = await client.wake() }
        Task { [weak self] in
            guard let self else { return }
            await self.pause(1.2)
            if self.api.session == nil { self.reset(.welcome); return }
            do {
                self.profile = try await self.api.profile()
                self.loadCategories()
                self.reset(.main)
                self.location.start()
                self.refreshWallet(); self.refreshTrips(); self.refreshInbox(); self.resumeRide()
            } catch let e as ApiException {
                if e.status == 401 || e.status == 403 { self.reset(.welcome) } else { self.reset(.main); self.location.start() } // offline: keep the session
            } catch { self.reset(.main); self.location.start() }
        }
    }

    public func logout() {
        dialog = nil
        Task { [weak self] in
            guard let self else { return }
            self.pollJob?.cancel(); self.carJob?.cancel(); self.clockJob?.cancel(); self.ride = nil
            await self.api.logout()
            self.profile = nil; self.photo = nil; self.phoneDigits = ""; self.otp = ""; self.fullName = ""
            self.history = []; self.schedules = []; self.wallet = nil; self.walletTx = []; self.inbox = []
            self.tripsLoad.reset(); self.walletLoad.reset(); self.inboxLoad.reset()
            self.tab = 0
            self.reset(.welcome)
        }
    }
}
