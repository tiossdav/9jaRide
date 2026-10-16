package com.ninejaride.driver.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ninejaride.core.format.naira
import com.ninejaride.core.ui.components.Btn
import com.ninejaride.core.ui.components.BtnKind
import com.ninejaride.core.ui.components.Card
import com.ninejaride.core.ui.components.Gap
import com.ninejaride.core.ui.components.Ic
import com.ninejaride.core.ui.components.Icon24
import com.ninejaride.core.ui.components.InputField
import com.ninejaride.core.ui.components.PillChoice
import com.ninejaride.core.ui.components.Txt
import com.ninejaride.core.ui.components.tap
import com.ninejaride.core.ui.theme.C
import com.ninejaride.driver.state.AgreementKind
import com.ninejaride.driver.state.AgreementRules
import com.ninejaride.driver.state.DriverViewModel

/** The email address is proved with a code sent to it before the driver can go on. Typing the address, or asking for a code, is not enough. */
@Composable
fun EmailProofBox(vm: DriverViewModel) {
    val address = vm.email.trim()
    if (!vm.emailLooksValid) return
    if (vm.emailIsVerified) {
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(C.GreenTint).padding(horizontal = 14.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon24(Ic.Check, C.GreenAccent, 18.dp, 2.4f)
            Txt("Email verified. You can continue.", 13.5f, 600, C.GreenAccent)
        }
        return
    }
    val sentHere = vm.emailProofSentTo.equals(address, ignoreCase = true)
    Card {
        Txt("Verify this email address to continue. We send a code to it; typing the address is not enough.", 13f, 500, C.Muted)
        if (sentHere) {
            Gap(10.dp)
            InputField("Verification code", vm.emailProofCode, { vm.emailProofCode = it.filter { c -> c.isDigit() }.take(6); vm.emailProofMessage = null }, "0".repeat(vm.emailProofLength), KeyboardType.Number)
            Gap(8.dp)
            Btn(if (vm.emailProofBusy) "Checking..." else "Verify", vm::verifyEmailProof, Modifier.fillMaxWidth(), enabled = !vm.emailProofBusy && vm.emailProofCode.length >= vm.emailProofLength, height = 46.dp, size = 14.5f)
        }
        Gap(8.dp)
        Btn(
            if (vm.emailProofSending) "Sending..." else if (vm.emailProofWait > 0) "Send again in ${vm.emailProofWait}s" else if (sentHere) "Send a new code" else "Send verification code",
            vm::sendEmailProof, Modifier.fillMaxWidth(), kind = if (sentHere) BtnKind.Outline else BtnKind.Primary,
            enabled = !vm.emailProofSending && !vm.emailProofBusy && vm.emailProofWait == 0, height = 46.dp, size = 14.5f,
        )
        vm.emailProofMessage?.let { Gap(6.dp); Txt(it, 12.5f, 600, if (vm.emailProofIsError) C.RedText else C.GreenAccent) }
    }
}

/** The tick box. Only the driver ever ticks it; it is kept with the exact terms on screen, so changing a figure afterwards clears it. */
@Composable
private fun AcceptBox(on: Boolean, label: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Surface).border(1.5.dp, if (on) C.GreenAccent else C.Border, RoundedCornerShape(14.dp)).tap(onClick, label).padding(14.dp),
        verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(24.dp).clip(RoundedCornerShape(7.dp)).background(if (on) C.GreenAccent else Color.Transparent).border(1.5.dp, if (on) C.GreenAccent else C.Border, RoundedCornerShape(7.dp)), contentAlignment = Alignment.Center) {
            if (on) Icon24(Ic.Check, Color.White, 16.dp, 2.6f)
        }
        Txt(label, 13.5f, 500, modifier = Modifier.weight(1f))
    }
}

/** What the driver must read and accept about the vehicle, for the arrangement they chose. Nothing here is pre-ticked. */
@Composable
fun AgreementBox(vm: DriverViewModel) {
    val f = vm.agreementFields()
    val on = AgreementRules.accepted(f, vm.agreedSig)
    val accept = { vm.agreedSig = if (on) "" else AgreementRules.sig(f); vm.applyError = null }
    when (AgreementRules.kind(f.arrangement)) {
        AgreementKind.None -> Unit
        AgreementKind.FullyPaid -> {
            Txt("CONFIRM YOUR CAR", 11f, 500, C.Muted, letterSpacing = 1f)
            Card {
                Txt(AgreementRules.FULLY_PAID_STATEMENT, 13f, 500, C.Muted)
                Gap(10.dp)
                AcceptBox(on, "I confirm that my car is fully paid for.", accept)
            }
        }
        AgreementKind.PaymentPlan -> {
            val ready = AgreementRules.kobo(f.owed) >= 100 && AgreementRules.shareOk(f.share)
            Txt("YOUR REPAYMENT AGREEMENT", 11f, 500, C.Muted, letterSpacing = 1f)
            Card {
                Txt("An agreed percentage of your daily earnings is set aside toward the balance you owe on your car. It is worked out on what you earn after the 9jaRide service charge and tax, is kept in its own balance apart from your spendable wallet, and stops when the balance is paid. Our team confirms the final share before anything starts, and you accept it again in the app.", 13f, 500, C.Muted)
                if (ready) { Gap(10.dp); Txt("${f.share}% of your daily earnings toward the ${naira(AgreementRules.kobo(f.owed))} you still owe.", 14.5f, 700) }
                Gap(10.dp)
                AcceptBox(on, if (ready) "I understand and accept that ${f.share}% of my daily earnings, after the service charge and tax, will be set aside toward the ${naira(AgreementRules.kobo(f.owed))} I still owe." else "I understand and accept the repayment terms above.", accept)
            }
        }
    }
}

/**
 * One way to drive: the title with a small information icon. The description shows only after a tap on the icon, opens inside the card (so it can never be
 * clipped by the screen edge), closes with a second tap on the icon or on "Close", and never changes which option is chosen.
 */
@Composable
fun ArrangementCard(title: String, info: String, selected: Boolean, onClick: () -> Unit) {
    var open by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(if (selected) C.GreenTint else C.Surface)
            .border(1.5.dp, if (selected) C.GreenAccent else C.Border, RoundedCornerShape(16.dp)).padding(start = 16.dp, top = 4.dp, bottom = 12.dp, end = 4.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Txt(title, 15.5f, 700, if (selected) C.GreenAccent else C.Ink, modifier = Modifier.weight(1f).tap(onClick, title).padding(vertical = 14.dp))
            // a 48dp target around a 20dp icon
            Box(Modifier.size(48.dp).tap({ open = !open }, "About $title"), contentAlignment = Alignment.Center) { Icon24(Ic.Help, if (open) C.GreenAccent else C.Muted, 22.dp) }
        }
        if (open) {
            Column(Modifier.padding(end = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Txt(info, 13f, 500, C.Muted)
                Txt("Close", 12.5f, 700, C.GreenAccent, modifier = Modifier.tap({ open = false }, "Close the explanation").padding(vertical = 4.dp))
            }
        }
    }
}
