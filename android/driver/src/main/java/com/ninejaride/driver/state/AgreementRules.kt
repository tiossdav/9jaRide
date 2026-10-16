package com.ninejaride.driver.state

/**
 * The vehicle agreement a driver accepts while applying. It is collected and recorded, never assumed: the box is only ever ticked by the driver, and the
 * tick belongs to the exact terms on the screen. Change a figure after ticking and the tick is gone, so nobody accepts terms they did not see.
 * The server checks everything again and keeps the exact terms, the wording and the time.
 */
enum class AgreementKind { None, FullyPaid, PaymentPlan, Business }

/** Everything on the vehicle step that an agreement depends on. */
data class AgreementFields(
    val arrangement: String, val owed: String = "", val share: String = "",
    val bizName: String = "", val bizPlate: String = "", val bizModel: String = "", val bizDaily: String = "", val bizDeadline: String = "", val bizOther: String = "",
    /** "", "yes" or "no". Never preselected. */
    val revApplies: String = "", val revPercent: String = "", val revTerms: String = "",
)

/** 1830 typed becomes 18:30 as the digits come in. */
fun timeInput(typed: String): String {
    val d = typed.filter { it.isDigit() }.take(4)
    return if (d.length > 2) d.substring(0, 2) + ":" + d.substring(2) else d
}

object AgreementRules {
    const val FULLY_PAID_STATEMENT = "No vehicle repayment deduction applies to you. The 9jaRide service charge and your other earnings deductions still apply."
    const val BUSINESS_CONSEQUENCE = "You are responsible for paying the agreed amount every day by the agreed deadline. If you fail to meet the agreed payment obligation, the business may collect the vehicle, in line with your agreement with the business and the law. 9jaRide does not collect vehicles: this is an agreement between you and the business."

    fun kind(arrangement: String) = when (arrangement) {
        "own" -> AgreementKind.FullyPaid
        "own_payment_plan" -> AgreementKind.PaymentPlan
        "business_vehicle" -> AgreementKind.Business
        else -> AgreementKind.None
    }

    /** Naira typed with or without commas, as kobo (0 when it is not a number). */
    fun kobo(text: String): Long = Math.round((text.replace(",", "").toDoubleOrNull() ?: 0.0) * 100)
    fun dailyOk(text: String) = kobo(text) in 100..1_000_000_000
    fun deadlineOk(text: String) = Regex("^([01]\\d|2[0-3]):[0-5]\\d$").matches(text)
    fun shareOk(text: String) = (text.toDoubleOrNull() ?: 0.0) in 1.0..90.0

    /** The terms on the screen, as one string. The tick is valid only while this is unchanged. */
    fun sig(f: AgreementFields): String = when (kind(f.arrangement)) {
        AgreementKind.FullyPaid -> "own"
        AgreementKind.PaymentPlan -> "plan|${f.owed.trim()}|${f.share.trim()}"
        AgreementKind.Business -> listOf("biz", f.bizName.trim(), f.bizPlate.filter { it.isLetterOrDigit() }.uppercase(), f.bizModel.trim(), f.bizDaily.trim(), f.bizDeadline, f.bizOther.trim(), f.revApplies, f.revPercent.trim(), f.revTerms.trim()).joinToString("|")
        AgreementKind.None -> ""
    }

    fun accepted(f: AgreementFields, agreedSig: String) = kind(f.arrangement) != AgreementKind.None && agreedSig.isNotEmpty() && agreedSig == sig(f)

    /** What is wrong with the agreement on the vehicle step, in words, or null. */
    fun problem(f: AgreementFields, agreedSig: String): String? {
        val kind = kind(f.arrangement)
        if (kind == AgreementKind.Business) {
            if (f.bizName.trim().length < 2) return "Enter the name of the business or fleet owner."
            if (!dailyOk(f.bizDaily)) return "Enter the amount the business expects you to pay each day."
            if (!deadlineOk(f.bizDeadline)) return "Choose the time each day by which the payment is due."
            if (f.revApplies.isEmpty()) return "Say whether the business takes a separate revenue share."
            if (f.revApplies == "yes") {
                val pct = f.revPercent.trim()
                if (pct.isNotEmpty() && (pct.toDoubleOrNull() ?: 0.0) !in 0.01..90.0) return "The revenue share must be between 0.01% and 90%."
                if (pct.isEmpty() && f.revTerms.trim().length < 5) return "Say what the business revenue share is: a percentage, or its terms."
            }
        }
        if (kind == AgreementKind.PaymentPlan && (kobo(f.owed) < 100 || !shareOk(f.share))) return "Enter what you still owe and the share of your earnings first."
        if (kind != AgreementKind.None && !accepted(f, agreedSig)) return if (kind == AgreementKind.FullyPaid) "Confirm that your car is fully paid for." else "Read the terms and tick the box to accept them."
        return null
    }
}
