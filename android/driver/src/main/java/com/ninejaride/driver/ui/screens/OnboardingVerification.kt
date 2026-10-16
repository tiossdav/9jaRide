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
        AgreementKind.Business -> {
            Txt("THE BUSINESS AND THE VEHICLE", 11f, 500, C.Muted, letterSpacing = 1f)
            InputField("Business or fleet owner name", vm.bizName, { vm.bizName = it; vm.applyError = null }, "Name of the business")
            InputField("Vehicle plate number (optional)", vm.bizPlate, { vm.bizPlate = it }, "ABC-123XY", plate = true, helper = "If you already know it.")
            InputField("Vehicle model (optional)", vm.bizModel, { vm.bizModel = it }, "Toyota Sienna")
            Txt("THE DAILY PAYMENT", 11f, 500, C.Muted, letterSpacing = 1f)
            Txt("The business sets what you must pay for the vehicle each day. Currency: Nigerian naira (₦). Frequency: every day.", 13f, 500, C.Muted)
            InputField("Amount to pay each day (₦)", vm.bizDaily, { vm.bizDaily = it.filter { c -> c.isDigit() || c == '.' }.take(12); vm.applyError = null }, "e.g. 15000", KeyboardType.Decimal)
            InputField("Pay by (time each day, like 18:00)", vm.bizDeadline, { vm.bizDeadline = com.ninejaride.driver.state.timeInput(it); vm.applyError = null }, "18:00", KeyboardType.Number)
            if (AgreementRules.dailyOk(vm.bizDaily)) Card { Txt("You pay ${naira(AgreementRules.kobo(vm.bizDaily))} every day" + (if (AgreementRules.deadlineOk(vm.bizDeadline)) " by ${vm.bizDeadline}." else "."), 15f, 800) }
            InputField("Any other payment obligation (optional)", vm.bizOther, { vm.bizOther = it.take(500) }, "Anything else the business expects, written down")
            Txt("BUSINESS REVENUE SHARE (SEPARATE FROM THE DAILY PAYMENT)", 11f, 500, C.Muted, letterSpacing = 1f)
            Txt("Some businesses also take a share of what you earn. That is a separate arrangement from the daily vehicle payment above.", 13f, 500, C.Muted)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PillChoice("No separate share", vm.revApplies == "no", { vm.revApplies = "no"; vm.applyError = null }, Modifier.weight(1f))
                PillChoice("Yes, a separate share", vm.revApplies == "yes", { vm.revApplies = "yes"; vm.applyError = null }, Modifier.weight(1f))
            }
            if (vm.revApplies == "yes") {
                InputField("Share of your earnings (%) (optional)", vm.revPercent, { vm.revPercent = it.filter { c -> c.isDigit() || c == '.' }.take(5) }, "e.g. 10", KeyboardType.Decimal)
                InputField("Its terms (optional)", vm.revTerms, { vm.revTerms = it.take(500) }, "How and when it is taken")
            }
            Txt("WHAT HAPPENS IF YOU DO NOT PAY", 11f, 500, C.Muted, letterSpacing = 1f)
            Card {
                Txt(AgreementRules.BUSINESS_CONSEQUENCE, 13.5f, 500)
                Gap(10.dp)
                AcceptBox(on, "I have read the terms above, and I understand and accept them.", accept)
            }
        }
    }
}
