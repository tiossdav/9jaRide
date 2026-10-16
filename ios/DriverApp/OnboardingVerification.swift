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
        }
    }
}

/// One way to drive: the title with a small information icon. The description shows only after a tap on the icon, opens inside the card (so it can never be
/// clipped by the screen edge), closes with a second tap on the icon or on "Close", and never changes which option is chosen.
struct ArrangementCard: View {
    let title: String
    let info: String
    let selected: Bool
    let choose: () -> Void
    @State private var open = false
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 0) {
                Button(action: choose) {
                    Txt(title, 15.5, 700, color: selected ? C.greenAccent : C.ink).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 14).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityLabel(title).accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
                Button { open.toggle() } label: { Icon24(Ic.help, open ? C.greenAccent : C.muted, 22).frame(width: 48, height: 48).contentShape(Rectangle()) }
                    .buttonStyle(.plain).accessibilityLabel("About \(title)").accessibilityValue(open ? "shown" : "hidden")
            }
            if open {
                VStack(alignment: .leading, spacing: 6) {
                    Txt(info, 13, 500, color: C.muted)
                    Button { open = false } label: { Txt("Close", 12.5, 700, color: C.greenAccent).padding(.vertical, 4) }.buttonStyle(.plain).accessibilityLabel("Close the explanation")
                }.padding(.trailing, 12).padding(.bottom, 12)
            }
        }
        .padding(.leading, 16).padding(.trailing, 4)
        .background(selected ? C.greenTint : C.surface, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(selected ? C.greenAccent : C.border, lineWidth: 1.5))
    }
}
