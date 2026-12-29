package com.ninejaride.driver.ui.screens

import com.ninejaride.core.ui.components.softScroll
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.draw.shadow
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ninejaride.driver.state.DEMO_RECEIPT
import com.ninejaride.driver.state.Dialog
import com.ninejaride.driver.state.DriverViewModel
import com.ninejaride.driver.state.FareReceipt
import com.ninejaride.driver.state.Phase
import com.ninejaride.driver.state.STOP_REASONS
import com.ninejaride.core.format.clock
import com.ninejaride.core.format.naira
import com.ninejaride.core.format.nairaMinus
import com.ninejaride.core.format.nairaSigned
import com.ninejaride.core.ui.components.Avatar
import com.ninejaride.core.ui.components.Btn
import com.ninejaride.core.ui.components.SheetOverlay
import com.ninejaride.core.ui.components.BtnKind
import com.ninejaride.core.ui.components.FeedbackThanks
import com.ninejaride.core.ui.components.CarDot
import com.ninejaride.core.ui.components.CircleIconButton
import com.ninejaride.core.ui.components.Divider
import com.ninejaride.core.ui.components.Gap
import com.ninejaride.core.ui.components.MapMarker
import com.ninejaride.core.ui.components.MapPanel
import com.ninejaride.core.ui.components.MarkerKind
import com.ninejaride.core.ui.components.Ic
import com.ninejaride.core.ui.components.Icon24
import com.ninejaride.core.ui.components.RouteBlock
import com.ninejaride.core.ui.components.StarFilled
import com.ninejaride.core.ui.components.StreetMap
import com.ninejaride.core.ui.components.Txt
import com.ninejaride.core.ui.components.tap
import com.ninejaride.core.ui.theme.C

private fun carMarkers(vm: DriverViewModel) = vm.carPoint?.let { listOf(MapMarker(it, MarkerKind.Car)) } ?: emptyList()

/** White sheet pinned to the bottom of a map screen, as in the design. */
@Composable
private fun androidx.compose.foundation.layout.BoxScope.BottomSheetCard(onHeight: (Int) -> Unit = {}, content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit) {
    Column(
        Modifier.align(Alignment.BottomCenter).fillMaxWidth().onSizeChanged { onHeight(it.height) }
            .clip(RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp)).background(C.Surface)
            .border(1.dp, C.Border, RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp))
            .navigationBarsPadding().padding(start = 20.dp, end = 20.dp, top = 10.dp, bottom = 22.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(Modifier.align(Alignment.CenterHorizontally).padding(bottom = 4.dp).width(40.dp).height(4.dp).clip(RoundedCornerShape(4.dp)).background(C.Border))
        content()
    }
}

/** Banner on top with the SOS button directly under it, so a long street name can never push them into each other. */
@Composable
private fun TopOverlay(vm: DriverViewModel, banner: (@Composable () -> Unit)?, onBannerClick: (() -> Unit)? = null, onNavigate: (() -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().statusBarsPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        // the banner is the way into full navigation (when there is somewhere to go): tapping anywhere on it opens it
        val open = onNavigate ?: onBannerClick
        if (banner != null) Box(Modifier.let { if (open != null) it.tap(open, "Open navigation") else it }) {
            banner()
            if (open != null) Box(Modifier.matchParentSize().padding(end = 16.dp), contentAlignment = Alignment.CenterEnd) { Icon24(Ic.Chevron, Color.White.copy(alpha = 0.85f), 18.dp) }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            // said openly: the driver can always see whether this trip's audio is being recorded, and why not when it is not
            val note = com.ninejaride.driver.recording.RecordingStatus.note
            if (com.ninejaride.driver.recording.RecordingStatus.active) {
                Row(Modifier.clip(RoundedCornerShape(999.dp)).background(C.RedCard).padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(C.RedText)); Txt("Trip is being recorded", 12.5f, 700, C.RedText)
                }
            } else if (note != null) Txt(note, 12f, 500, C.Muted, modifier = Modifier.weight(1f), maxLines = 2)
            Box(Modifier.weight(1f))
            // SOS stays on its own; navigation opens from the banner above
            Box(Modifier.size(48.dp).shadow(4.dp, CircleShape).clip(CircleShape).background(C.Red).tap(vm::askSos, "SOS"), contentAlignment = Alignment.Center) {
                Txt("SOS", 13f, 800, Color.White)
            }
        }
    }
}

@Composable
private fun DirectionBanner(title: String, detail: String) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Green).padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(46.dp).clip(RoundedCornerShape(12.dp)).background(Color.White.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
            Icon24(Ic.Navigate, Color.White, 24.dp)
        }
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Txt(title, 16f, 700, Color.White)
            Txt(detail, 12.5f, 500, C.OnGreenMuted)
        }
    }
}

/** The next turn, read from the road the driver is on, inside the app. With no turn-by-turn from the map provider it names where the driver is heading. */
@Composable
private fun NavBanner(vm: DriverViewModel, heading: String) {
    val turn = vm.nextTurn
    val left = vm.remainingM?.let { com.ninejaride.core.format.distanceText(it) + " to go" }
    if (turn != null) DirectionBanner(turn.instruction, listOfNotNull(if (turn.distanceM >= 10) "In " + com.ninejaride.core.format.distanceText(turn.distanceM) else "Now", left).joinToString(" · "))
    else DirectionBanner(heading, left.orEmpty())
}

/** D01: a new request with a 15 second countdown. */
@Composable
fun OfferScreen(vm: DriverViewModel) {
    val o = vm.offer
    var sheetPx by remember { mutableStateOf(0) } // the sheet's measured height: the map runs behind it and frames what matters above it
    val density = androidx.compose.ui.platform.LocalDensity.current
    Box(Modifier.fillMaxSize().background(C.Bg)) {
        MapPanel(
            Modifier.fillMaxSize(), bottomInset = with(density) { sheetPx.toDp() },
            markers = listOf(MapMarker(vm.demoPickup, MarkerKind.Pickup), MapMarker(vm.demoDropoff, MarkerKind.Dropoff)),
            route = vm.routeTrip, fit = true, fitBorderDp = 48,
        )
        BottomSheetCard(onHeight = { sheetPx = it }) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Txt("New ride request", 20f, 800)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        com.ninejaride.core.ui.components.Chip(o.category)
                        com.ninejaride.core.ui.components.Chip(o.payment, C.DarkChipText, C.DarkChip)
                    }
                }
                Column(
                    Modifier.size(84.dp).clip(CircleShape).background(C.Surface).border(6.dp, C.Green, CircleShape),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Txt("${vm.offerSeconds}", 30f, 800, C.Green)
                    Txt("sec", 11f, 500, C.Muted)
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Txt("Pickup", 12f, 500, C.Muted)
                    Txt("${o.pickupKm} km · ${o.pickupMin} min away", 15f, 700)
                }
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Txt("Estimated fare", 12f, 500, C.Muted)
                    Txt(naira(o.fare), 20f, 800)
                }
            }
            RouteBlock(o.pickup, o.dropoff)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                com.ninejaride.core.ui.components.Avatar(o.rider.name.take(1), 34.dp, 14f)
                Txt(o.rider.name, 14.5f, 700)
                Box(Modifier.weight(1f))
                Txt("Trip ${o.code}", 12f, 500, C.Muted)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Btn("Decline", vm::decline, Modifier.weight(1f), kind = BtnKind.Outline)
                Btn("Accept", vm::accept, Modifier.weight(1f))
            }
            Txt("Declining or ignoring many requests can affect how often you receive them.", 12f, 500, C.Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        }
    }
}

/** D02: heading to the pickup. */
@Composable
fun ToPickupScreen(vm: DriverViewModel) {
    val o = vm.offer
    val ctx = LocalContext.current
    var guiding by remember { mutableStateOf(false) }
    var sheetPx by remember { mutableStateOf(0) } // the sheet's measured height: the map runs behind it and frames what matters above it
    val density = androidx.compose.ui.platform.LocalDensity.current
    Box(Modifier.fillMaxSize().background(C.Bg)) {
        MapPanel(
            Modifier.fillMaxSize(), bottomInset = with(density) { sheetPx.toDp() },
            markers = listOf(MapMarker(vm.demoPickup, MarkerKind.Pickup)) + carMarkers(vm),
            route = vm.routeToPickup, fit = true, fitBorderDp = 120, follow = if (vm.demo) null else vm.carPoint,
        )
        TopOverlay(vm, { if (vm.demo) DirectionBanner("Head north on Moboluwaduro Street", "400 m") else NavBanner(vm, "Go to ${o.pickup.substringBefore(',')}") }, onNavigate = if (vm.demo) null else ({ guiding = true }))
        BottomSheetCard(onHeight = { sheetPx = it }) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Txt("Pickup in ${vm.etaMin ?: o.pickupMin} min", 20f, 800)
                    Txt(vm.remainingM?.let { "${com.ninejaride.core.format.distanceText(it)} away  ·  ${com.ninejaride.core.format.distanceText(vm.pickupTravelledM)} driven" } ?: "${o.pickupKm} km away", 13f, 500, C.Muted)
                }
                Box(Modifier.clip(RoundedCornerShape(10.dp)).background(C.Bg).border(1.5.dp, C.Border, RoundedCornerShape(10.dp)).padding(horizontal = 12.dp, vertical = 7.dp)) {
                    Txt("Trip ${o.code}", 14f, 700, letterSpacing = 0.5f)
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                com.ninejaride.core.ui.components.Avatar(o.rider.name.take(1), 46.dp, 19f)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Txt(o.rider.name, 16f, 700)
                }
            }
            ContactRow(vm, noShow = false)
            RouteBlock(o.pickup, o.dropoff)
            // The first time, Android asks for the microphone; whatever the answer, arrival is confirmed and the trip carries on.
            val mic = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) { vm.arrived() }
            Btn("I've arrived", { if (vm.needsMicrophoneAtArrival()) mic.launch(android.Manifest.permission.RECORD_AUDIO) else vm.arrived() }, Modifier.fillMaxWidth())
            Btn("Cancel trip", { vm.confirm("Cancel this trip?", "Cancelling often lowers how many rides you are offered.", "Yes, cancel trip", true, vm::cancelTrip) }, Modifier.fillMaxWidth(), kind = BtnKind.Outline, height = 46.dp)
        }
        if (guiding) GuidanceScreen(vm.demoPickup, o.pickup.substringBefore(',')) { guiding = false }
    }
}

/** D03: at the pickup point, waiting. */
@Composable
fun WaitingScreen(vm: DriverViewModel) {
    val o = vm.offer
    val ctx = LocalContext.current
    var sheetPx by remember { mutableStateOf(0) } // the sheet's measured height: the map runs behind it and frames what matters above it
    val density = androidx.compose.ui.platform.LocalDensity.current
    Box(Modifier.fillMaxSize().background(C.Bg)) {
        MapPanel(
            Modifier.fillMaxSize(), bottomInset = with(density) { sheetPx.toDp() },
            markers = listOf(MapMarker(vm.demoPickup, MarkerKind.Pickup)) + carMarkers(vm),
            center = vm.demoPickup, zoom = 17.0,
        )
        TopOverlay(vm, null)
        BottomSheetCard(onHeight = { sheetPx = it }) {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Txt("Waiting for ${o.rider.name}", 22f, 800)
                Txt("Pickup point · ${o.pickup.substringBefore(',')}, ${o.pickup.split(',').getOrElse(1) { "" }.trim()}", 13f, 500, C.Muted)
            }
            // where the rider is going, here too, so a change made while the driver waits is seen without starting the trip
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Bg).padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon24(Ic.Pin, C.Orange, 20.dp)
                Column(Modifier.weight(1f)) {
                    Txt("Destination", 11f, 600, C.Muted)
                    Txt(o.dropoff, 13.5f, 700, maxLines = 2)
                }
            }
            RiderRow(vm, o.rider.name, "Waiting ${clock(vm.waitingSeconds)} · charged after the free window")
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Bg)
                    .tap({ vm.confirm("Rider did not show up?", "The trip ends and you go back to waiting for rides.", "Yes, no-show", true, vm::noShow) }, "Rider not here? No-show")
                    .padding(horizontal = 14.dp, vertical = 13.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon24(Ic.Clock, C.Muted, 18.dp)
                Txt("Rider not here? No-show", 13.5f, 700, modifier = Modifier.weight(1f))
                Icon24(Ic.Chevron, C.Faint, 18.dp)
            }
            Btn("Start trip", { vm.confirm("Start the trip?", "Only start once the rider is in the car.", "Yes, start trip", false, vm::startTrip) }, Modifier.fillMaxWidth())
        }
        if (!vm.demo) com.ninejaride.core.ui.components.DestinationNotice(vm.destination, "driver")
    }
}

/** D04: the trip is running. Stop reasons are saved with the trip to protect the driver. */
@Composable
fun InTripScreen(vm: DriverViewModel) {
    val o = vm.offer
    val ctx = LocalContext.current
    var stopSheet by remember { mutableStateOf(false) }
    var guiding by remember { mutableStateOf(false) }
    var sheetPx by remember { mutableStateOf(0) } // the sheet's measured height: the map runs behind it and frames what matters above it
    val density = androidx.compose.ui.platform.LocalDensity.current
    Box(Modifier.fillMaxSize().background(C.Bg)) {
        MapPanel(
            Modifier.fillMaxSize(), bottomInset = with(density) { sheetPx.toDp() },
            markers = listOf(MapMarker(vm.demoDropoff, MarkerKind.Dropoff)) + carMarkers(vm),
            route = vm.routeTrip, fit = true, fitBorderDp = 120, follow = if (vm.demo) null else vm.carPoint,
        )
        TopOverlay(vm, { if (vm.demo) DirectionBanner("Continue on Iwo Road", "1.1 km") else NavBanner(vm, "Continue to ${o.dropoff.substringBefore(',')}") }, onNavigate = if (vm.demo || vm.atDestination) null else ({ guiding = true }))
        BottomSheetCard(onHeight = { sheetPx = it }) {
            if (vm.atDestination) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Txt("You have arrived", 24f, 800, C.GreenAccent)
                    Txt("Tap End trip when the rider is out of the car", 13.5f, 500, C.Muted)
                }
            } else {
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Txt("${vm.etaMin ?: maxOf(1, 9 - vm.tripSeconds / 60)} min", 26f, 800)
                    vm.remainingM?.let { Txt("· ${com.ninejaride.core.format.distanceText(it)} left", 13.5f, 600, C.Muted, modifier = Modifier.padding(bottom = 3.dp)) }
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.size(10.dp).clip(RoundedCornerShape(2.dp)).background(C.Orange))
                    Txt(o.dropoff.substringBefore(','), 14f, 700, modifier = Modifier.weight(1f), maxLines = 1)
                    Txt("%.1f km travelled".format(vm.tripKm), 12f, 500, C.Muted)
                }
                Divider()
            }
            RiderRow(vm, o.rider.name, "${o.payment} · ${naira(o.fare)} estimate")
            if (vm.stopover != null || vm.stopoverAvailable) StopoverRow(vm)
            vm.nextTrip?.let { n ->
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.GreenTint).padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Txt("NEXT TRIP  -  STARTS AFTER THIS ONE", 10.5f, 700, C.GreenAccent, letterSpacing = 0.8f)
                    Txt("${n.riderName}  -  pickup at ${n.pickupAddress?.substringBefore(',') ?: "the pickup point"}", 13.5f, 700, maxLines = 1)
                }
            }
            if (!vm.atDestination) {
                // the four reasons are only needed when the car has stopped, so they sit behind one row
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Bg).tap({ stopSheet = true }, "Stopped? Tell us why").padding(horizontal = 14.dp, vertical = 13.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Icon24(Ic.Clock, C.Muted, 18.dp)
                    Txt(vm.stopReason?.let { "Stopped: $it" } ?: "Stopped? Tell us why", 13.5f, 700, modifier = Modifier.weight(1f))
                    Icon24(Ic.Chevron, C.Faint, 18.dp)
                }
            }
            if (vm.endPending) {
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.OrangeTint).padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Txt("Trip ended. Saving it...", 14f, 800)
                    Txt("There is no network right now. Your end time is kept, and the trip is saved as soon as the network is back. You do not need to do anything.", 12.5f, 500, C.Muted)
                }
            } else {
                Btn("End trip", { vm.confirm("End the trip?", "Do this at your destination. The fare is worked out when you end the trip.", "Yes, end trip", false, vm::endTrip) }, Modifier.fillMaxWidth())
            }
        }
        if (guiding) GuidanceScreen(vm.demoDropoff, o.dropoff.substringBefore(',')) { guiding = false }
        if (!vm.demo) com.ninejaride.core.ui.components.DestinationNotice(vm.destination, "driver")
        if (stopSheet) StopReasonSheet(vm) { stopSheet = false }
        if (vm.safetyCheckOpen) com.ninejaride.core.ui.components.SafetyCheckSheet(onFine = { vm.answerSafety(true) }, onNeedHelp = { vm.answerSafety(false) })
        vm.nextOffer?.let { n ->
            Column(
                Modifier.align(Alignment.BottomCenter).fillMaxWidth().clip(RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp)).background(C.Surface).navigationBarsPadding().padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Txt("NEW TRIP REQUEST", 11f, 700, C.GreenAccent, Modifier.weight(1f), letterSpacing = 1f)
                    Txt("${vm.nextOfferSeconds}s", 13f, 700, C.Muted)
                }
                Txt("${n.riderName}  -  ${naira(n.expectedKobo ?: 0L)} estimate", 17f, 800)
                Txt("Pickup: ${n.pickupAddress?.substringBefore(',') ?: "Pickup point"}", 13.5f, 600)
                Txt("To: ${n.dropoffAddress?.substringBefore(',') ?: "Drop-off point"}", 13.5f, 600)
                Txt("It starts after you finish this trip. This trip's price does not change.", 12.5f, 500, C.Muted)
                Gap(4.dp)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Btn("Decline", vm::declineNextTrip, Modifier.weight(1f), kind = BtnKind.Outline)
                    Btn("Accept", vm::acceptNextTrip, Modifier.weight(1f))
                }
            }
        }
    }
}

/** Why the car stopped. Saved with the trip, so it can protect the driver if a stop is questioned. */
@Composable
private fun StopReasonSheet(vm: DriverViewModel, onClose: () -> Unit) {
    SheetOverlay(onDismiss = onClose) {
        Txt("Why did you stop?", 18f, 800)
        Txt("Saved with the trip. It helps protect you if a stop is questioned.", 13f, 500, C.Muted)
        STOP_REASONS.forEachIndexed { i, r ->
            val danger = i == 3
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(if (danger) C.RedCard else C.Bg).tap({ vm.stopReason = r; onClose() }, r).padding(horizontal = 14.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Txt(r, 14.5f, 700, if (danger) C.RedText else C.Ink, modifier = Modifier.weight(1f))
                if (vm.stopReason == r) Icon24(Ic.Check, C.GreenAccent, 18.dp, 2.4f)
            }
        }
        Btn("Close", onClose, Modifier.fillMaxWidth(), kind = BtnKind.Outline)
    }
}

/**
 * The rider, with Call and Chat as round buttons beside the name. Call opens the phone's own dialler (the number is never shown); Chat shows a count
 * when messages are waiting.
 */
@Composable
private fun RiderRow(vm: DriverViewModel, name: String, detail: String) {
    val ctx = LocalContext.current
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Avatar(name.take(1), 44.dp, 16f)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Txt(name, 15f, 800)
            Txt(detail, 12f, 500, C.Muted, maxLines = 2)
        }
        val phone = vm.riderPhone
        if (phone != null || vm.demo) Box(Modifier.size(46.dp).clip(CircleShape).background(C.GreenTint).tap({ ctx.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:${phone.orEmpty()}"))) }, "Call"), contentAlignment = Alignment.Center) { Icon24(Ic.Phone, C.GreenAccent, 22.dp) }
        if (!vm.demo) Box {
            Box(Modifier.size(46.dp).clip(CircleShape).background(C.GreenTint).tap({ vm.chatOpen = true }, "Chat"), contentAlignment = Alignment.Center) { Icon24(Ic.Chat, C.GreenAccent, 22.dp) }
            com.ninejaride.core.ui.components.ChatBadge(vm.chat.unread, Modifier.align(Alignment.TopEnd))
        }
    }
}

/**
 * How the driver reaches the rider: Call (the phone's own dialler, the number is never shown), Chat (with a count when messages
 * are waiting) and, at the pickup, No-show, which is a separate action and not part of calling.
 */
@Composable
private fun ContactRow(vm: DriverViewModel, noShow: Boolean) {
    val ctx = LocalContext.current
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val phone = vm.riderPhone
        if (phone != null || vm.demo) Btn("Call", { ctx.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:${phone.orEmpty()}"))) }, Modifier.weight(1f), kind = BtnKind.Outline, height = 46.dp)
        if (!vm.demo) Box(Modifier.weight(1f)) {
            Btn("Chat", { vm.chatOpen = true }, Modifier.fillMaxWidth(), kind = BtnKind.Outline, height = 46.dp)
            com.ninejaride.core.ui.components.ChatBadge(vm.chat.unread, Modifier.align(Alignment.TopEnd).padding(top = 0.dp, end = 6.dp))
        }
        if (noShow) Btn("No-show", { vm.confirm("Rider did not show up?", "The trip ends and you go back to waiting for rides.", "Yes, no-show", true, vm::noShow) }, Modifier.weight(1f), kind = BtnKind.Outline, height = 46.dp)
    }
}

/** One line of the receipt: the words in the regular weight, the price in the heaviest stroke so it is the first thing read. */
@Composable
private fun ReceiptLine(label: String, amount: String, labelColor: Color = C.Muted, amountColor: Color = C.Ink, strong: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.Top) {
        Txt(label, if (strong) 14.5f else 13f, if (strong) 700 else 500, labelColor, Modifier.weight(1f).padding(end = 12.dp))
        Txt(amount, if (strong) 15.5f else 13.5f, 800, amountColor)
    }
}

@Composable
private fun ReceiptHeading(text: String) = Txt(text, 10.5f, 700, C.GreenAccent, Modifier.padding(top = 4.dp, bottom = 4.dp), letterSpacing = 1f)

/** The fare as the rider was charged it, then what the driver earned from it: the same clean layout as the rider's receipt. */
@Composable
fun ReceiptCard(r: FareReceipt, paymentIsCash: Boolean) {
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(20.dp)).padding(horizontal = 18.dp, vertical = 16.dp)) {
        ReceiptHeading("FARE DETAILS")
        r.lines.forEach { l -> ReceiptLine(l.label, if (l.signed) nairaSigned(l.amount) else naira(l.amount, true), labelColor = C.Muted) }
        Divider()
        ReceiptLine("Fare", naira(r.total), labelColor = C.Ink, strong = true)
        Box(Modifier.padding(top = 10.dp)) { ReceiptHeading("YOUR EARNINGS") }
        EarningsBreakdown(r)
        Box(Modifier.fillMaxWidth().padding(top = 16.dp), contentAlignment = Alignment.Center) {
            androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(com.ninejaride.driver.R.drawable.brand_logo), "9jaRide Pro", Modifier.height(24.dp), contentScale = androidx.compose.ui.layout.ContentScale.Fit)
        }
        Txt("Thank you for driving with 9jaRide Pro.", 10.5f, 500, C.Muted, Modifier.fillMaxWidth().padding(top = 10.dp), align = androidx.compose.ui.text.style.TextAlign.Center)
    }
}

/**
 * What came off the fare, in the order it came off: the 9jaRide service charge and the tax first (the tax is in the fare lines above), then what the driver
 * earned, then, if they have one, the vehicle line (a share of the earnings, never of the fare), then what they keep. The vehicle line is always shown on
 * its own: it is not a service charge, not tax and not a business revenue share.
 */
@Composable
fun EarningsBreakdown(r: FareReceipt) {
    ReceiptLine("9jaRide service charge · ${r.serviceRatePercent}%", naira(r.serviceCharge, true))
    val hasVehicle = r.vehicleDeduction > 0
    ReceiptLine(if (hasVehicle) "You earn (before the vehicle payment)" else "You earn", naira(r.earn, true), labelColor = C.Ink, strong = !hasVehicle)
    if (hasVehicle) {
        val v = r.vehicle
        val pct = v?.percent?.let { if (it % 1.0 == 0.0) it.toInt().toString() else it.toString() } ?: r.vehicleSharePercent.takeIf { it > 0 }?.toString()
        ReceiptLine((v?.label ?: "Vehicle payment") + (if (pct != null) " · $pct%" else ""), naira(r.vehicleDeduction, true))
        if (v != null) {
            ReceiptLine(if (v.kind == "savings") "Saved so far" else "Repaid so far", naira(v.cumulativeKobo, true))
            v.outstandingKobo?.let { left -> ReceiptLine(if (v.kind == "savings") "Still owed on your vehicle" else "Still to repay", naira(left, true)) }
        }
        Divider()
        ReceiptLine("You keep", naira(r.earn - r.vehicleDeduction, true), labelColor = C.Ink, strong = true)
    }
}

/** D05: end of trip. A cash trip: the driver collects the fare in hand. A wallet trip: it is already paid, there is nothing to collect. */
@Composable
fun CollectFareScreen(vm: DriverViewModel) {
    val r = vm.receipt
    val wallet = vm.paidByWallet
    Column(Modifier.fillMaxSize().background(C.Bg).statusBarsPadding().navigationBarsPadding().softScroll().padding(horizontal = 20.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.padding(top = 24.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt(if (wallet) "Trip fare" else "Collect cash from rider", 13f, 500, C.Muted)
            Txt(naira(r.total), 46f, 800)
        }
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Txt("Payment method", 11.5f, 500, C.Muted)
                Txt(if (wallet) "Wallet" else "Cash", 15f, 700)
            }
            // "Paid" for a wallet trip only once the server has confirmed the money moved; a cash trip is paid when the driver is handed the cash
            if (wallet) { if (vm.paymentConfirmed) com.ninejaride.core.ui.components.Chip("Paid") else com.ninejaride.core.ui.components.Chip("Confirming payment", C.Orange, C.OrangeTint) }
        }
        ReceiptCard(r, !wallet)
        if (wallet) {
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Bg).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(14.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon24(Ic.Wallet, C.Muted, 20.dp)
                Txt(if (vm.paymentConfirmed) "The rider paid from their wallet. Your earnings are in your wallet; you have nothing to collect." else "The rider chose to pay from their wallet. The payment is being confirmed; you do not collect anything.", 12.5f, 500, C.Muted, Modifier.weight(1f))
            }
            Btn("Continue", vm::cashCollected, Modifier.fillMaxWidth())
        } else {
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Bg).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(14.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon24(Ic.Wallet, C.Muted, 20.dp)
                Txt(r.cashWalletNote, 12.5f, 500, C.Muted, Modifier.weight(1f))
            }
            // the driver says in so many words that the cash is in their hand: Yes carries on, No opens Report a problem and leaves the screen as it is
            Btn("Cash collected", { vm.askYesNo("Have you received payment?", "Tap Yes only when the rider has handed you ${naira(r.total)} in cash.", { vm.cashCollected() }, { vm.reportCashNotPaid() }) }, Modifier.fillMaxWidth())
        }
        Btn("Report a problem", { vm.push(com.ninejaride.driver.state.Dest.Help) }, Modifier.fillMaxWidth(), kind = BtnKind.Outline, height = 46.dp)
    }
}

/** The trip is over: what the driver earned, and the way home. (Riders rate drivers; drivers do not rate riders.) */
@Composable
fun TripCompleteScreen(vm: DriverViewModel) {
    Box(Modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize().background(C.Bg).statusBarsPadding().navigationBarsPadding().softScroll().padding(horizontal = 20.dp, vertical = 40.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Box(Modifier.padding(top = 6.dp, bottom = 8.dp).size(60.dp).clip(CircleShape).background(C.GreenAccent), contentAlignment = Alignment.Center) {
                Icon24(Ic.Check, Color.White, 30.dp, 2.6f)
            }
            Txt("Trip complete", 22f, 800)
            Txt("You earned ${naira(vm.receipt.earn - vm.receipt.vehicleDeduction, true)}", 14f, 500, C.Muted)
        }
        Txt("Report a problem", 14.5f, 700, C.Green, Modifier.fillMaxWidth().padding(4.dp).tap({ vm.push(com.ninejaride.driver.state.Dest.Help) }), align = androidx.compose.ui.text.style.TextAlign.Center)
        Txt("Flag the rider", 14.5f, 700, C.RedText, Modifier.fillMaxWidth().padding(4.dp).tap({ vm.flagOpen = true }, "Flag the rider"), align = androidx.compose.ui.text.style.TextAlign.Center)
        Btn("Back to home", vm::finishRide, Modifier.fillMaxWidth(), height = 46.dp)
    }
    if (vm.flagOpen) FlagRiderSheet(vm)
    }
}

/** The driver tells the support team about a rider: an insult, harassment, or confrontation. The rider is not told. */
@Composable
private fun FlagRiderSheet(vm: DriverViewModel) {
    SheetOverlay(onDismiss = { vm.flagOpen = false }) {
        Txt("Flag this rider", 20f, 800)
        Txt("Tell us what happened. Our team will look into it. The rider is not told.", 13.5f, 500, C.Muted)
        Gap(10.dp)
        listOf("insult" to "Insult", "harassment" to "Harassment", "confrontation" to "Confrontation", "other" to "Something else").forEach { (key, label) ->
            val on = vm.flagReason == key
            Row(
                Modifier.fillMaxWidth().padding(vertical = 3.dp).clip(RoundedCornerShape(12.dp)).background(if (on) C.GreenTint else C.Bg).border(1.dp, if (on) C.GreenAccent else C.Border, RoundedCornerShape(12.dp)).tap({ vm.flagReason = key }, label).padding(horizontal = 14.dp, vertical = 11.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) { Txt(label, 14f, if (on) 700 else 500) }
        }
        Gap(8.dp)
        com.ninejaride.core.ui.components.InputField("What happened (optional)", vm.flagNote, { vm.flagNote = it.take(500) }, "A few words help the team", capitalization = androidx.compose.ui.text.input.KeyboardCapitalization.Sentences)
        Gap(10.dp)
        Btn("Send to the support team", vm::sendFlag, Modifier.fillMaxWidth())
    }
}

/** D07: the alert is saved first, then the staff are told, then someone acknowledges. */
@Composable
fun SosSentScreen(vm: DriverViewModel) {
    val ctx = LocalContext.current
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        Row(Modifier.fillMaxWidth().background(C.RedCard).statusBarsPadding().padding(horizontal = 20.dp, vertical = 22.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon24(Ic.Warning, C.RedText, 26.dp)
            Txt("Emergency alert sent", 20f, 800, C.RedText)
        }
        Column(Modifier.weight(1f).softScroll().padding(start = 20.dp, top = 20.dp, end = 20.dp, bottom = 40.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(18.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                SosStep(true, "Alert saved", "Your location and trip are attached")
                SosStep(vm.sosSteps >= 2, "Admin team notified", "Phone alert sent to staff on duty")
                SosStep(vm.sosSteps >= 3, if (vm.sosAdmin != null) "Admin has acknowledged" else "Waiting for the admin team", vm.sosAdmin ?: "Keep your phone with you. Staff will call you")
            }
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Txt("SHARED WITH ADMIN", 12f, 500, C.Muted, letterSpacing = 1f)
                Txt("Trip ${vm.offer.code} · ${vm.profile.vehicle?.plate ?: ""}", 14f, 600)
                Txt("Live location, updated every few seconds", 13.5f, 500, C.Muted)
            }
        }
        Column(Modifier.padding(horizontal = 20.dp).navigationBarsPadding().padding(bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn("Call emergency services (112)", { ctx.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:112"))) }, Modifier.fillMaxWidth(), kind = BtnKind.Danger)
            Btn("I am safe, cancel the alert", vm::cancelSos, Modifier.fillMaxWidth(), kind = BtnKind.Outline)
        }
    }
}

@Composable
private fun SosStep(done: Boolean, title: String, detail: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (done) {
            Box(Modifier.size(26.dp).clip(CircleShape).background(C.Green), contentAlignment = Alignment.Center) { Icon24(Ic.Check, Color.White, 14.dp, 2.6f) }
        } else {
            Box(Modifier.size(26.dp).clip(CircleShape).border(2.dp, C.Orange, CircleShape), contentAlignment = Alignment.Center) {
                Box(Modifier.size(9.dp).clip(CircleShape).background(C.Orange))
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Txt(title, 14.5f, 600)
            Txt(detail, 12.5f, 500, C.Muted)
        }
    }
}

/** Chooses the full-screen ride screen for the current phase. */
@Composable
fun RideFlow(vm: DriverViewModel) {
    // the chat with the rider covers the trip screens while it is open
    if (vm.chatOpen && vm.phase in setOf(Phase.ToPickup, Phase.Waiting, Phase.InTrip)) {
        androidx.activity.compose.BackHandler { vm.chatOpen = false }
        com.ninejaride.core.ui.components.ChatScreen(vm.chat, "Chat with ${vm.offer.rider.name}", "rider") { vm.chatOpen = false }
        return
    }
    when (vm.phase) {
        Phase.Offer -> OfferScreen(vm)
        Phase.ToPickup -> ToPickupScreen(vm)
        Phase.Waiting -> WaitingScreen(vm)
        Phase.InTrip -> InTripScreen(vm)
        Phase.Collect -> CollectFareScreen(vm)
        Phase.Complete -> TripCompleteScreen(vm)
        Phase.SosSent -> SosSentScreen(vm)
        Phase.None -> {}
    }
    HomeDialogs(vm)
}

/** The Stopover button, and while one is running: how long it has been, that the first 90 seconds are free, and what the rider said. */
@Composable
private fun StopoverRow(vm: DriverViewModel) {
    val s = vm.stopover
    if (s == null) {
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Bg).tap({ vm.confirm("Start a stopover?", "Use this when the rider stops to get something. The first 90 seconds are free, then your waiting is paid by the minute. The rider is told.", "Yes, start", false, vm::startStopover) }, "Stopover").padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon24(Ic.Pin, C.Muted, 18.dp)
            Column(Modifier.weight(1f)) { Txt("Stopover", 13.5f, 700); Txt("The rider is stopping to get something", 11.5f, 500, C.Muted) }
            Icon24(Ic.Chevron, C.Faint, 18.dp)
        }
        return
    }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(s.startedAtMs) { while (true) { now = System.currentTimeMillis(); kotlinx.coroutines.delay(1000) } }
    val secs = ((now - s.startedAtMs) / 1000).toInt().coerceAtLeast(0)
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.OrangeTint).padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Txt("STOPOVER", 10.5f, 700, C.Orange, Modifier.weight(1f), letterSpacing = 0.8f)
            Txt("%d:%02d".format(secs / 60, secs % 60), 15f, 800)
        }
        Txt(
            when {
                s.riderSaidNo -> "The rider says this is not a stopover. Waiting is no longer charged."
                secs < 90 -> "The first 90 seconds are free. Waiting is charged after that."
                else -> "Waiting is being charged."
            }, 12.5f, 500, C.Muted,
        )
        Btn("Resume trip", vm::resumeTrip, Modifier.fillMaxWidth(), kind = BtnKind.Outline, height = 44.dp, size = 14f)
    }
}
