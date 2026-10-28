package com.ninejaride.driver.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.ninejaride.core.ui.components.Btn
import com.ninejaride.core.ui.components.BtnKind
import com.ninejaride.core.ui.components.Card
import com.ninejaride.core.ui.components.Ic
import com.ninejaride.core.ui.components.Icon24
import com.ninejaride.core.ui.components.PlaceSearchScreen
import com.ninejaride.core.ui.components.RoundIconTile
import com.ninejaride.core.ui.components.ScreenHeader
import com.ninejaride.core.ui.components.Txt
import com.ninejaride.core.ui.theme.C
import com.ninejaride.driver.state.DriverViewModel

/** Settings. For now: Destination Mode, where a driver picks a place and is offered only the rides going there ("Preferred Route"), twice a day. */
@Composable
fun SettingsScreen(vm: DriverViewModel) {
    LaunchedEffect(Unit) { vm.loadDestinationMode() }
    val mode = vm.destinationMode
    val on = mode.active != null
    val spent = mode.usesLeft <= 0 && !on
    Box(Modifier.fillMaxSize().background(C.Bg)) {
        Column(Modifier.fillMaxSize()) {
            ScreenHeader("Settings", onBack = vm::pop)
            Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Card {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        RoundIconTile(Ic.Route, if (on) Color.White else C.GreenAccent, if (on) C.GreenAccent else C.GreenTint, 44.dp, iconSize = 22.dp)
                        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                            Txt("Destination Mode", 16f, 800)
                            Txt(if (on) "On" else "Off", 12.5f, 600, if (on) C.GreenAccent else C.Muted)
                        }
                    }
                    Txt("Going somewhere? Choose a place and you will be offered only orders whose drop-off is there. Pickups stay near you.", 13f, 500, C.Muted)
                    mode.active?.let {
                        Row(
                            Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Bg).padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Icon24(Ic.Pin, C.Orange, 20.dp)
                            Txt(it.label, 14f, 700, maxLines = 2)
                        }
                    }
                    Btn(if (on) "Turn off Preferred Route" else "Preferred Route", vm::preferredRouteTapped, Modifier.fillMaxWidth(), kind = if (on) BtnKind.Outline else BtnKind.Primary, enabled = on || !spent)
                    Txt(
                        if (spent) "Preferred Route used ${mode.limit} of ${mode.limit} today. Back tomorrow." else if (on) "It ends when you go offline." else "${mode.usesLeft} of ${mode.limit} uses left today.",
                        12.5f, 500, if (spent) C.RedText else C.Muted,
                    )
                }
            }
        }
        // choosing the place takes the whole screen
        if (vm.routePicking) {
            Box(Modifier.fillMaxSize().background(C.Bg)) {
                PlaceSearchScreen(
                    title = "Preferred Route", prompt = "Search for a place", current = null, near = vm.deviceLocation, error = vm.routeError,
                    onPick = vm::choosePreferredRoute, onBack = { vm.routePicking = false },
                )
            }
        }
    }
}
