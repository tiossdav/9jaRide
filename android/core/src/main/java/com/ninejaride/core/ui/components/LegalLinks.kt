package com.ninejaride.core.ui.components

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ninejaride.core.ui.theme.C

/** The privacy policy and terms live on the website, one policy for riders and one for drivers. The apps open them in the phone's browser. */
object Legal {
    const val SITE = "https://9jaridepro.com"
    const val TERMS = "$SITE/terms/"
    const val RIDER_PRIVACY = "$SITE/privacy/rider/"
    const val DRIVER_PRIVACY = "$SITE/privacy/driver/"

    fun open(ctx: Context, url: String) {
        runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}

/** "By continuing you agree to the Terms of use and the Privacy policy", both tappable. Shown under Continue on the sign-in and sign-up screens. */
@Composable
fun LegalLine(privacyUrl: String, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Txt("By continuing you agree to our", 12f, 500, C.Muted, align = TextAlign.Center)
        Row(horizontalArrangement = Arrangement.Center) {
            Txt("Terms of use", 12f, 700, C.GreenAccent, Modifier.tap({ Legal.open(ctx, Legal.TERMS) }, "Terms of use"))
            Txt(" and ", 12f, 500, C.Muted)
            Txt("Privacy policy", 12f, 700, C.GreenAccent, Modifier.tap({ Legal.open(ctx, privacyUrl) }, "Privacy policy"))
        }
    }
}
