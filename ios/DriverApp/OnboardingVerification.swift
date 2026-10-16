import SwiftUI
import NinejaCore
import NinejaUI
import DriverKit

/// The email address is proved with a code sent to it before the driver can go on. Typing the address, or asking for a code, is not enough.
struct EmailProofBox: View {
    @Bindable var vm: DriverViewModel
    var body: some View {
        let address = vm.form.email.trimmingCharacters(in: .whitespaces)
        if looksLikeEmail(address) {
            if vm.emailIsVerified {
                HStack(spacing: 8) {
                    Icon24(Ic.check, C.greenAccent, 18)
                    Txt("Email verified. You can continue.", 13.5, 600, color: C.greenAccent)
                }
                .padding(.horizontal, 14).padding(.vertical, 11).frame(maxWidth: .infinity, alignment: .leading)
                .background(C.greenTint, in: RoundedRectangle(cornerRadius: 12))
            } else {
                let sentHere = vm.emailProofSentTo.lowercased() == address.lowercased()
                CardBox {
                    Txt("Verify this email address to continue. We send a code to it; typing the address is not enough.", 13, 500, color: C.muted)
                    if sentHere {
                        InputField("Verification code", text: Binding(get: { vm.emailProofCode }, set: { vm.emailProofCode = String($0.filter { $0.isASCII && $0.isNumber }.prefix(6)); vm.emailProofMessage = nil }),
                                   placeholder: String(repeating: "0", count: vm.emailProofLength), keyboard: .numberPad).padding(.top, 10)
                        Btn(vm.emailProofBusy ? "Checking..." : "Verify", enabled: !vm.emailProofBusy && vm.emailProofCode.count >= vm.emailProofLength, height: 46, size: 14.5) { vm.verifyEmailProof() }.padding(.top, 8)
                    }
                    Btn(vm.emailProofSending ? "Sending..." : (vm.emailProofWait > 0 ? "Send again in \(vm.emailProofWait)s" : (sentHere ? "Send a new code" : "Send verification code")),
                        kind: sentHere ? .outline : .primary, enabled: !vm.emailProofSending && !vm.emailProofBusy && vm.emailProofWait == 0, height: 46, size: 14.5) { vm.sendEmailProof() }.padding(.top, 8)
                    if let m = vm.emailProofMessage { Txt(m, 12.5, 600, color: vm.emailProofIsError ? C.redText : C.greenAccent).padding(.top, 6) }
                }
            }
        }
    }
}

/// The tick box. Only the driver ever ticks it; it is kept with the exact terms on screen, so changing a figure afterwards clears it.
private struct AcceptBox: View {
    let on: Bool
    let label: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 7).fill(on ? C.greenAccent : Color.clear)
                    RoundedRectangle(cornerRadius: 7).stroke(on ? C.greenAccent : C.border, lineWidth: 1.5)
                    if on { Icon24(Ic.check, .white, 16) }
                }.frame(width: 24, height: 24)
                Txt(label, 13.5, 500).frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(14).background(C.surface, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(on ? C.greenAccent : C.border, lineWidth: 1.5))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label).accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }
}

/// What the driver must read and accept about the vehicle, for the arrangement they chose. Nothing here is pre-ticked.
struct AgreementBox: View {
    @Bindable var vm: DriverViewModel
    private func edit(_ field: Binding<String>) -> Binding<String> { Binding(get: { field.wrappedValue }, set: { field.wrappedValue = $0; vm.applyError = nil; vm.saveDraft() }) }

    var body: some View {
        let f = vm.form
        let on = AgreementRules.accepted(f)
        let accept = { vm.form.agreedSig = on ? "" : AgreementRules.sig(vm.form); vm.applyError = nil; vm.saveDraft() }
        switch AgreementRules.kind(f.arrangementCode) {
        case .none: EmptyView()
        case .fullyPaid:
            Txt("CONFIRM YOUR CAR", 11, 500, color: C.muted, spacing: 1)
            CardBox {
                Txt(AgreementRules.fullyPaidStatement, 13, 500, color: C.muted)
                AcceptBox(on: on, label: "I confirm that my car is fully paid for.", action: accept).padding(.top, 10)
            }
        case .paymentPlan:
            let ready = AgreementRules.kobo(f.owedText) >= 100 && AgreementRules.shareOk(f.sharePercent)
            Txt("YOUR REPAYMENT AGREEMENT", 11, 500, color: C.muted, spacing: 1)
            CardBox {
                Txt("An agreed percentage of your daily earnings is set aside toward the balance you owe on your car. It is worked out on what you earn after the 9jaRide service charge and tax, is kept in its own balance apart from your spendable wallet, and stops when the balance is paid. Our team confirms the final share before anything starts, and you accept it again in the app.", 13, 500, color: C.muted)
                if ready { Txt("\(f.sharePercent)% of your daily earnings toward the \(naira(AgreementRules.kobo(f.owedText))) you still owe.", 14.5, 700).padding(.top, 10) }
                AcceptBox(on: on, label: ready ? "I understand and accept that \(f.sharePercent)% of my daily earnings, after the service charge and tax, will be set aside toward the \(naira(AgreementRules.kobo(f.owedText))) I still owe." : "I understand and accept the repayment terms above.", action: accept).padding(.top, 10)
            }
        case .business:
            Txt("THE BUSINESS AND THE VEHICLE", 11, 500, color: C.muted, spacing: 1)
            InputField("Business or fleet owner name", text: edit($vm.form.bizName), placeholder: "Name of the business", capitalization: .words)
            InputField("Vehicle plate number (optional)", text: edit($vm.form.bizPlate), placeholder: "ABC-123XY", capitalization: .characters)
            InputField("Vehicle model (optional)", text: edit($vm.form.bizModel), placeholder: "Toyota Sienna", capitalization: .words)
            Txt("THE DAILY PAYMENT", 11, 500, color: C.muted, spacing: 1)
            Txt("The business sets what you must pay for the vehicle each day. Currency: Nigerian naira (₦). Frequency: every day.", 13, 500, color: C.muted)
            InputField("Amount to pay each day (₦)", text: Binding(get: { vm.form.bizDaily }, set: { vm.form.bizDaily = String($0.filter { $0.isNumber || $0 == "." }.prefix(12)); vm.applyError = nil; vm.saveDraft() }), placeholder: "e.g. 15000", keyboard: .decimalPad)
            InputField("Pay by (time each day, like 18:00)", text: Binding(get: { vm.form.bizDeadline }, set: { vm.form.bizDeadline = AgreementRules.timeInput($0); vm.applyError = nil; vm.saveDraft() }), placeholder: "18:00", keyboard: .numberPad)
            if AgreementRules.dailyOk(f.bizDaily) {
                CardBox { Txt("You pay \(naira(AgreementRules.kobo(f.bizDaily))) every day" + (AgreementRules.deadlineOk(f.bizDeadline) ? " by \(f.bizDeadline)." : "."), 15, 800) }
            }
            InputField("Any other payment obligation (optional)", text: edit($vm.form.bizOther), placeholder: "Anything else the business expects, written down")
            Txt("BUSINESS REVENUE SHARE (SEPARATE FROM THE DAILY PAYMENT)", 11, 500, color: C.muted, spacing: 1)
            Txt("Some businesses also take a share of what you earn. That is a separate arrangement from the daily vehicle payment above.", 13, 500, color: C.muted)
            HStack(spacing: 8) {
                PillChoice("No separate share", selected: f.revApplies == "no") { vm.form.revApplies = "no"; vm.applyError = nil; vm.saveDraft() }
                PillChoice("Yes, a separate share", selected: f.revApplies == "yes") { vm.form.revApplies = "yes"; vm.applyError = nil; vm.saveDraft() }
            }
            if f.revApplies == "yes" {
                InputField("Share of your earnings (%) (optional)", text: Binding(get: { vm.form.revPercent }, set: { vm.form.revPercent = String($0.filter { $0.isNumber || $0 == "." }.prefix(5)); vm.saveDraft() }), placeholder: "e.g. 10", keyboard: .decimalPad)
                InputField("Its terms (optional)", text: edit($vm.form.revTerms), placeholder: "How and when it is taken")
            }
            Txt("WHAT HAPPENS IF YOU DO NOT PAY", 11, 500, color: C.muted, spacing: 1)
            CardBox {
                Txt(AgreementRules.businessConsequence, 13.5, 500)
                AcceptBox(on: on, label: "I have read the terms above, and I understand and accept them.", action: accept).padding(.top, 10)
            }
        }
    }
}
