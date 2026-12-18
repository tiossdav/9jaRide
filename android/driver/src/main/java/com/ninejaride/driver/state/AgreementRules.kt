package com.ninejaride.driver.state

/**
 * The vehicle agreement a driver accepts while applying. It is collected and recorded, never assumed: the box is only ever ticked by the driver, and the
 * tick belongs to the exact terms on the screen. Change a figure after ticking and the tick is gone, so nobody accepts terms they did not see.
 * The server checks everything again and keeps the exact terms, the wording and the time.
 * A business vehicle has no agreement here: the driver enters nothing, an administrator assigns the vehicle and the business's default plan applies.
 */
enum class AgreementKind { None, FullyPaid, PaymentPlan }

/** Everything on the vehicle step that an agreement depends on. */
data class AgreementFields(val arrangement: String, val owed: String = "", val share: String = "")

object AgreementRules {
    const val FULLY_PAID_STATEMENT = "No vehicle repayment deduction applies to you. The 9jaRide service charge and your other earnings deductions still apply."

    fun kind(arrangement: String) = when (arrangement) {
        "own" -> AgreementKind.FullyPaid
        "own_payment_plan" -> AgreementKind.PaymentPlan
        else -> AgreementKind.None
    }

    /** Naira typed with or without commas, as kobo (0 when it is not a number). */
    fun kobo(text: String): Long = Math.round((text.replace(",", "").toDoubleOrNull() ?: 0.0) * 100)
    /** A car still being paid for: the driver chooses 0% to 50% of their net earnings. */
    fun shareOk(text: String) = text.isNotBlank() && (text.toDoubleOrNull() ?: -1.0) in 0.0..50.0

    /** The terms on the screen, as one string. The tick is valid only while this is unchanged. */
    fun sig(f: AgreementFields): String = when (kind(f.arrangement)) {
        AgreementKind.FullyPaid -> "own"
        AgreementKind.PaymentPlan -> "plan|${f.owed.trim()}|${f.share.trim()}"
        AgreementKind.None -> ""
    }

    fun accepted(f: AgreementFields, agreedSig: String) = kind(f.arrangement) != AgreementKind.None && agreedSig.isNotEmpty() && agreedSig == sig(f)

    /** What is wrong with the agreement on the vehicle step, in words, or null. */
    fun problem(f: AgreementFields, agreedSig: String): String? {
        val kind = kind(f.arrangement)
        if (kind == AgreementKind.PaymentPlan && (kobo(f.owed) < 100 || !shareOk(f.share))) return "Enter what you still owe and the share of your earnings first."
        if (kind != AgreementKind.None && !accepted(f, agreedSig)) return if (kind == AgreementKind.FullyPaid) "Confirm that your car is fully paid for." else "Read the terms and tick the box to accept them."
        return null
    }
}
