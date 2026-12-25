package com.ninejaride.core.ui.components

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ninejaride.core.ui.theme.C

/** The privacy policies live on the website, one policy for riders and one for drivers. The apps open them in the phone's browser. */
object Legal {
    const val SITE = "https://9jaridepro.com"
    const val RIDER_PRIVACY = "$SITE/privacy/rider/"
    const val DRIVER_PRIVACY = "$SITE/privacy/driver/"

    fun open(ctx: Context, url: String) {
        runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}

/**
 * The agreement box shown above Continue on the sign-up screens only: "I agree to the Privacy Policy", with the policy tappable. Signing in asks for nothing.
 * Continue stays off until the box is ticked (the screen passes `agreed` to the button's `enabled`).
 */
@Composable
fun LegalAgree(agreed: Boolean, onChange: (Boolean) -> Unit, privacyUrl: String, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    Row(modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(20.dp).clip(RoundedCornerShape(6.dp)).background(if (agreed) C.GreenAccent else Color.Transparent).border(2.dp, C.GreenAccent, RoundedCornerShape(6.dp))
                .tap({ onChange(!agreed) }, if (agreed) "Untick the agreement" else "Tick to agree to the Privacy Policy", role = Role.Checkbox),
            contentAlignment = Alignment.Center,
        ) { if (agreed) Icon24(Ic.Check, Color.White, 14.dp, 3f) }
        // one flowing line; if the room runs out, "Privacy Policy" moves down as a whole phrase
        @OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
        androidx.compose.foundation.layout.FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.Center) {
            Txt("I agree to the", 13f, 500, C.Muted)
            Txt("Privacy Policy", 13f, 700, C.GreenAccent, Modifier.tap({ Legal.open(ctx, privacyUrl) }, "Privacy Policy"))
        }
    }
}
