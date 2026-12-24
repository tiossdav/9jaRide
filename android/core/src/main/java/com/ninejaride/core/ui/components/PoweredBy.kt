package com.ninejaride.core.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import com.ninejaride.core.R
import com.ninejaride.core.ui.theme.C

/**
 * "POWERED BY" over the Rehoboth Technology and Inventions logo, centred at the bottom of the sign-in and sign-up forms. The words are spread across exactly the
 * width of the logo. The logo comes in two colourings (white name for a dark screen, dark name for a light one) and follows the screen's appearance.
 * It steps aside while the keyboard is open.
 */
@Composable
fun PoweredBy(modifier: Modifier = Modifier) {
    if (WindowInsets.ime.getBottom(LocalDensity.current) > 0) return
    val dark = C.Ink.luminance() > 0.5f
    Column(modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.width(122.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            // the letters are spread so the P starts where the logo's mark starts and the Y ends where the H ends (the picture has about 1dp of clear edge on each side)
            val ink = if (dark) Color(0xFFCFE3CB) else Color(0xFF0D520D)
            Row(Modifier.padding(start = 1.dp).width(118.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                "POWERED BY".forEach { ch -> if (ch == ' ') Spacer(Modifier.width(6.dp)) else Txt(ch.toString(), 12f, 700, ink, maxLines = 1) }
            }
            Image(
                painterResource(if (dark) R.drawable.rehoboth_on_dark else R.drawable.rehoboth_on_light),
                contentDescription = "Rehoboth Technology and Inventions Ltd", modifier = Modifier.width(122.dp).height(36.dp), contentScale = ContentScale.Fit,
            )
        }
    }
}
