package com.ninejaride.core.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import com.ninejaride.core.R

/** The small 9 with "Powered by 9jaRidePro" under it, centred at the bottom of the sign-in and sign-up forms. It steps aside while the keyboard is open. */
@Composable
fun PoweredBy(modifier: Modifier = Modifier) {
    if (WindowInsets.ime.getBottom(LocalDensity.current) > 0) return
    Column(modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Image(painterResource(R.drawable.brand_mark_green), contentDescription = null, Modifier.size(width = 22.dp, height = 33.dp))
        Txt("Powered by 9jaRidePro", 12.5f, 500, Color(0xFF8A9388))
    }
}
