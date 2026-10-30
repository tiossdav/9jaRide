package com.ninejaride.core.ui.components

import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.ninejaride.core.data.ApiClient
import com.ninejaride.core.data.ApiException
import com.ninejaride.core.data.ReferralInfo
import com.ninejaride.core.data.applyReferral
import com.ninejaride.core.data.referralInfo
import com.ninejaride.core.format.naira
import com.ninejaride.core.ui.theme.C
import kotlinx.coroutines.launch

/**
 * The person's referral code with a Share button, how many people they have brought in, and, until their first trip, a box to enter the code of whoever brought them.
 * Both the rider and the driver app show it; the rules (500 naira each after the new person's first finished trip) are set by admin and arrive from the server.
 */
@Composable
fun ReferralPanel(client: ApiClient, shareText: (code: String) -> String) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var info by remember { mutableStateOf<ReferralInfo?>(null) }
    var failed by remember { mutableStateOf(false) }
    var entered by remember { mutableStateOf("") }
    var problem by remember { mutableStateOf<String?>(null) }
    var saved by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { try { info = client.referralInfo() } catch (e: ApiException) { failed = true } }

    val i = info
    if (i == null) {
        Txt(if (failed) "Your referral code is not available right now." else "Getting your referral code...", 13.5f, 500, C.Muted)
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Card {
            Txt("YOUR REFERRAL CODE", 11f, 500, C.Muted, letterSpacing = 1f)
            Txt(i.code, 30f, 800, C.GreenAccent, letterSpacing = 3f)
            Txt(
                if (i.rewardKobo > 0) "You and the person you bring each get ${naira(i.rewardKobo)} after their first finished trip." else "Share your code with a friend.",
                13.5f, 500, C.Muted,
            )
            if (i.broughtIn > 0) Txt("${i.broughtIn} brought in  -  ${i.finishedFirstTrip} finished a first trip", 12.5f, 600, C.Ink)
            Gap(8.dp)
            Btn("Share my code", {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, shareText(i.code))
                ctx.startActivity(Intent.createChooser(send, "Share 9jaRide"))
            }, Modifier.fillMaxWidth())
        }
        if (i.canApplyCode && !saved) {
            Card {
                Txt("Did someone refer you?", 15f, 800)
                Txt("Enter their code before your first trip, so you both get the reward.", 12.5f, 500, C.Muted)
                Gap(6.dp)
                InputField("Their referral code", entered, { entered = it.uppercase().filter { c -> c.isLetterOrDigit() }.take(12); problem = null }, "For example K7M2QX", error = problem)
                Gap(6.dp)
                Btn(if (busy) "Saving..." else "Save code", {
                    busy = true
                    scope.launch {
                        try { client.applyReferral(entered); saved = true } catch (e: ApiException) { problem = e.message } finally { busy = false }
                    }
                }, Modifier.fillMaxWidth(), enabled = entered.length >= 4 && !busy)
            }
        }
        if (saved) Txt("Thanks. Your code is saved. You both get the reward after your first finished trip.", 13.5f, 600, C.GreenAccent)
    }
}
