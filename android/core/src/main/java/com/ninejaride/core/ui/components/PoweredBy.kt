package com.ninejaride.core.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import com.ninejaride.core.R
import com.ninejaride.core.ui.theme.C

/**
 * The Rehoboth Technology and Inventions logo with "POWERED BY" above it (one picture, as supplied), centred at the bottom of the sign-in and sign-up forms.
 * It comes in two colourings (light lettering for a dark screen, dark lettering for a light one) and follows the screen's appearance.
 * It steps aside while the keyboard is open.
 */
@Composable
fun PoweredBy(modifier: Modifier = Modifier, onDark: Boolean? = null) {
    if (WindowInsets.ime.getBottom(LocalDensity.current) > 0) return
    val dark = onDark ?: (C.Ink.luminance() > 0.5f)
    Column(modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Image(
            painterResource(if (dark) R.drawable.powered_on_dark else R.drawable.powered_on_light),
            contentDescription = "Powered by Rehoboth Technology and Inventions Ltd", modifier = Modifier.width(80.dp), contentScale = ContentScale.FillWidth,
        )
    }
}
