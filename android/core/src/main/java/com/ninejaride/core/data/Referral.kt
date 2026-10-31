package com.ninejaride.core.data

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/** A person's own referral code and how it has done. [canApplyCode] is true while they could still enter the code of whoever brought them. */
data class ReferralInfo(val code: String, val broughtIn: Int, val finishedFirstTrip: Int, val rewardKobo: Long, val canApplyCode: Boolean)

private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.longOrNull

suspend fun ApiClient.referralInfo(): ReferralInfo {
    val o = call("GET", "/referral", auth = true)
    return ReferralInfo(
        code = (o["code"] as? JsonPrimitive)?.contentOrNull ?: "", broughtIn = (o.num("broughtIn") ?: 0).toInt(), finishedFirstTrip = (o.num("finishedFirstTrip") ?: 0).toInt(),
        rewardKobo = o.num("rewardKobo") ?: 0, canApplyCode = (o["canApplyCode"] as? JsonPrimitive)?.contentOrNull == "true",
    )
}

/** Saves whose code brought this person. The server refuses a wrong code, their own, a second one, and one after their first finished trip, each with its own words. */
suspend fun ApiClient.applyReferral(code: String) {
    call("POST", "/referral/apply", buildJsonObject { put("code", code.trim()) }.toString(), auth = true)
}
