package com.ninejaride.rider.ui.screens

import com.ninejaride.core.ui.components.softScroll
import android.content.Intent
import android.net.Uri
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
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
import com.ninejaride.core.data.MapPoint
import com.ninejaride.core.format.clock
import com.ninejaride.core.format.naira
import com.ninejaride.core.ui.components.Avatar
import com.ninejaride.core.ui.components.Btn
import com.ninejaride.core.ui.components.BtnKind
import com.ninejaride.core.ui.components.CircleIconButton
import com.ninejaride.core.ui.components.Gap
import com.ninejaride.core.ui.components.Ic
import com.ninejaride.core.ui.components.Icon24
import com.ninejaride.core.ui.components.MapMarker
import com.ninejaride.core.ui.components.MapPanel
import com.ninejaride.core.ui.components.MarkerKind
import com.ninejaride.core.ui.components.SheetOverlay
import com.ninejaride.core.ui.components.StarFilled
import com.ninejaride.core.ui.components.Txt
import com.ninejaride.core.ui.components.tap
import com.ninejaride.core.ui.theme.C
import com.ninejaride.rider.data.RideView
import com.ninejaride.rider.state.CANCEL_REASONS
import com.ninejaride.rider.state.Dialog
import com.ninejaride.rider.state.RiderViewModel
import com.ninejaride.core.ui.components.FeedbackForm
import com.ninejaride.core.ui.components.FeedbackThanks
import com.ninejaride.rider.state.categoryLabel

/** True while a ride covers the whole screen: finding a driver, on the way, in the car, or just finished. */
fun rideIsLive(vm: RiderViewModel): Boolean {
    if (vm.tripDone != null) return true
    val s = vm.ride?.status ?: return false
    return s in setOf("REQUESTED", "SEARCHING_DRIVER", "DRIVER_ASSIGNED", "DRIVER_ARRIVED", "IN_TRANSIT")
}

@Composable
fun RideOverlay(vm: RiderViewModel) {
    val done = vm.tripDone
    if (done != null) { TripCompleteScreen(vm, done); return }
    val r = vm.ride ?: return
    if (vm.chatOpen) {
        androidx.activity.compose.BackHandler { vm.chatOpen = false }
        com.ninejaride.core.ui.components.ChatScreen(vm.chat, "Chat with ${r.driver?.name?.substringBefore(' ') ?: "your driver"}", "driver") { vm.chatOpen = false }
        return
    }
    if (vm.destination.picking) {
        androidx.activity.compose.BackHandler { vm.destination.picking = false }
        com.ninejaride.core.ui.components.DestinationPicker(vm.destination, r.dropoff, r.dropoffAddress ?: "your destination", vm.location.point ?: vm.driverPoint) { vm.destination.picking = false }
        return
    }
    var audioInfo by remember { mutableStateOf(false) }
    var panelPx by remember { mutableStateOf(0) } // the panel's measured height, so the map frames the route above it
    val density = androidx.compose.ui.platform.LocalDensity.current
    Box(Modifier.fillMaxSize().background(C.Bg)) {
        val markers = buildList {
            add(MapMarker(r.pickup, MarkerKind.Pickup))
            add(MapMarker(r.dropoff, MarkerKind.Dropoff))
            vm.driverPoint?.let { add(MapMarker(it, MarkerKind.Car)) }
        }
        val searching = r.status == "REQUESTED" || r.status == "SEARCHING_DRIVER"
        MapPanel(
            // the map runs the full height behind the panel (no bare background between them); the route, pins and car are framed in the part above it
            Modifier.fillMaxSize(), markers = markers, bottomInset = with(density) { panelPx.toDp() },
            route = when (r.status) { "IN_TRANSIT" -> vm.tripRoute; "DRIVER_ASSIGNED" -> vm.pickupRoute; else -> emptyList() },
            fit = !searching, center = r.pickup, zoom = 15.0, interactive = false, fitBorderDp = 60,
        )
        if (r.status == "IN_TRANSIT" || r.status == "DRIVER_ASSIGNED" || r.status == "DRIVER_ARRIVED") {
            Box(Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(16.dp)) { SosButton(vm) }
        }
        // The rider is told, in the open, that the trip's audio is recorded for safety (only shown when the server has recording switched on):
        // a small chip says so, and the words are behind its (i).
        r.audioRecordingNotice?.let { notice ->
            Box(Modifier.align(Alignment.TopStart).statusBarsPadding().padding(start = 16.dp, top = 16.dp)) { AudioChip { audioInfo = true } }
            if (audioInfo) AudioInfoSheet(notice) { audioInfo = false }
        }
        Column(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().onSizeChanged { panelPx = it.height }.pointerInput(Unit) {
                var pulled = 0f
                detectVerticalDragGestures(onDragStart = { pulled = 0f }, onDragEnd = { if (pulled > 120f) vm.refreshRide() }) { _, dy -> pulled += dy }
            },
        ) { // the panel sits flush: edge to edge, straight under the map, down to the navigation bar
            if (vm.rideStale) Txt("Your trip may be out of date. Pull down to refresh.", 12.5f, 600, C.Muted, Modifier.align(Alignment.CenterHorizontally).padding(bottom = 8.dp).clip(RoundedCornerShape(50)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(50)).padding(horizontal = 14.dp, vertical = 7.dp))
            when (r.status) {
                "REQUESTED", "SEARCHING_DRIVER" -> SearchingCard(vm, r)
                "DRIVER_ASSIGNED" -> DriverCard(vm, r, "Your driver is on the way", vm.driverEtaMin?.let { "Arriving in about $it min" } ?: "Arriving shortly", canCancel = true, progress = pickupProgress(vm))
                "DRIVER_ARRIVED" -> DriverCard(vm, r, "Your driver has arrived", "Meet them at the pickup point", canCancel = true, progress = null)
                "IN_TRANSIT" -> DriverCard(vm, r, "In transit", vm.tripEtaMin?.let { "About $it min to go" } ?: "Enjoy the ride", canCancel = false, progress = tripProgress(vm))
            }
        }
        if (vm.sosOpen) SosOverlay(vm)
        com.ninejaride.core.ui.components.DestinationNotice(vm.destination, "rider")
    }
    when (vm.dialog) {
        Dialog.CancelRide -> CancelSheet(vm)
        Dialog.Notice -> com.ninejaride.rider.ui.screens.NoticeSheet(vm)
        else -> {}
    }
}

@Composable
private fun AudioChip(onClick: () -> Unit) {
    Row(
        Modifier.clip(RoundedCornerShape(999.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(999.dp)).tap(onClick, "About trip recording").padding(start = 12.dp, end = 10.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(C.Red))
        Txt("Trip recorded", 12f, 700)
        Icon24(Ic.Info, C.Muted, 18.dp)
    }
}

/** What "Trip recorded" means, said once and briefly. The first paragraph is the server's notice, so its wording lives in one place. */
@Composable
private fun AudioInfoSheet(notice: String, onClose: () -> Unit) {
    SheetOverlay(onDismiss = onClose) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(46.dp).clip(CircleShape).background(C.GreenTint), contentAlignment = Alignment.Center) { Icon24(Ic.Info, C.GreenAccent, 24.dp) }
            Txt("Trip recording", 17f, 800, modifier = Modifier.weight(1f))
        }
        Txt(notice, 13.5f, 500, C.Muted)
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Raised).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            listOf("Only authorised staff can listen, and every listen is logged", "Deleted automatically unless it is tied to a report").forEach { line ->
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Icon24(Ic.Check, C.GreenAccent, 18.dp, 2.4f)
                    Txt(line, 13f, 600, modifier = Modifier.weight(1f))
                }
            }
        }
        Btn("Got it", onClose, Modifier.fillMaxWidth())
    }
}

@Composable
private fun SosButton(vm: RiderViewModel) {
    Row(
        Modifier.clip(RoundedCornerShape(999.dp)).background(C.RedCard).border(1.dp, C.RedBorder, RoundedCornerShape(999.dp)).tap({ vm.confirm("Send an SOS alert?", "Our safety team gets your location and trip details straight away.", "Yes, send SOS", true, vm::sendSos) }, "SOS").padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon24(Ic.Warning, C.RedText, 18.dp)
        Txt("SOS", 13.5f, 800, C.RedText)
    }
}

@Composable
private fun SosOverlay(vm: RiderViewModel) {
    SheetOverlay(onDismiss = null) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(46.dp).clip(CircleShape).background(C.RedCard), contentAlignment = Alignment.Center) { Icon24(Ic.Warning, C.RedText, 24.dp) }
            Column(Modifier.weight(1f)) {
                Txt(if (vm.sosSteps >= 2) "Alert sent" else "Sending alert...", 17f, 800)
                Txt(if (vm.sosSteps >= 2) "Our safety team has your location and is acting on it." else "Sharing your location with our safety team.", 13f, 500, C.Muted)
            }
        }
        val ctx = LocalContext.current
        Btn("Call emergency services (112)", { ctx.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:112"))) }, Modifier.fillMaxWidth(), kind = BtnKind.Danger)
        Btn("I am safe, close", vm::cancelSos, Modifier.fillMaxWidth(), kind = BtnKind.Outline)
    }
}

/** The panel under the map while a ride is live: edge to edge, top corners rounded, its colour running down behind the navigation bar. */
@Composable
private fun TripSheet(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val top = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
    Column(
        modifier.fillMaxWidth().clip(top).background(C.Surface).border(1.dp, C.Border, top).navigationBarsPadding().padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 12.dp),
        content = content,
    )
}

@Composable
private fun SearchingCard(vm: RiderViewModel, r: RideView) {
    TripSheet {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(44.dp).clip(CircleShape).background(C.GreenTint), contentAlignment = Alignment.Center) { Icon24(Ic.Car, C.GreenAccent, 24.dp) }
            Column(Modifier.weight(1f)) {
                Txt("Finding your driver", 17f, 800)
                Txt("${categoryLabel(r.category)}  -  ${clock(vm.searchSeconds)}", 13f, 500, C.Muted)
            }
            r.estimate?.let { Txt(fareRange(it.first, it.second), 13f, 700) }
        }
        Gap(10.dp)
        com.ninejaride.core.ui.components.RouteBlock(r.pickupAddress ?: "Pickup", r.dropoffAddress ?: "Drop-off")
        Gap(12.dp)
        Btn("Cancel ride", vm::askCancel, Modifier.fillMaxWidth(), kind = BtnKind.Outline)
    }
}

@Composable
private fun DriverCard(vm: RiderViewModel, r: RideView, title: String, subtitle: String, canCancel: Boolean, progress: List<Pair<String, String>>? = null) {
    val d = r.driver
    val ctx = LocalContext.current
    val inTransit = r.status == "IN_TRANSIT"
    // what a rider wants at a glance sits on top; the route and the figures open under "Trip details"
    var open by remember { mutableStateOf(false) }
    TripSheet(Modifier.animateContentSize()) {
        Column(Modifier.heightIn(max = 470.dp).softScroll()) {
            if (inTransit) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Txt(vm.tripEtaMin?.let { "$it min" } ?: "In transit", 24f, 800)
                    vm.toDropM?.let { Txt("  \u00B7  ${com.ninejaride.core.format.distanceText(it)} left", 13f, 600, C.Muted, Modifier.padding(bottom = 3.dp)) }
                    Spacer(Modifier.weight(1f))
                    Box(Modifier.clip(RoundedCornerShape(999.dp)).background(C.GreenTint).padding(horizontal = 11.dp, vertical = 5.dp)) { Txt("In transit", 12f, 700, C.GreenAccent) }
                }
                (vm.runningFareKobo ?: r.runningFareKobo)?.let { Txt("${naira(it)} so far", 15f, 700, C.GreenAccent, Modifier.padding(top = 4.dp)) }
                vm.stopover?.let { s ->
                    Gap(8.dp)
                    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.OrangeTint).padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Txt("STOPOVER", 10.5f, 700, C.Orange, letterSpacing = 0.8f)
                        if (s.riderSaidNo) Txt("You told us this is not a stopover. Waiting is no longer charged, and your driver has been told.", 12.5f, 500, C.Muted)
                        else {
                            Txt("Your driver says you are stopping to get something. The first 90 seconds are free, then waiting is ${naira(s.ratePerMinuteKobo)} a minute.", 12.5f, 500, C.Muted)
                            Btn("No, this is not a stopover", vm::stopoverNo, Modifier.fillMaxWidth(), kind = BtnKind.Outline, height = 42.dp, size = 14f)
                        }
                    }
                }
                val left = vm.toDropM
                val done = vm.tripTravelledM
                if (left != null && done + left > 0) {
                    Gap(10.dp)
                    Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(C.GreenTint)) {
                        Box(Modifier.fillMaxWidth((done.toFloat() / (done + left)).coerceIn(0.02f, 1f)).height(6.dp).background(C.Green))
                    }
                }
            } else {
                Txt(title, 17f, 800)
                Txt(subtitle, 13f, 500, C.Muted)
            }
            // a car that has gone quiet is worth saying at once; when it is live the badge waits under "Trip details"
            if (progress != null && !vm.carLive) { Gap(6.dp); LiveBadge(vm) }
            Gap(12.dp)
            val place = r.dropoffAddress ?: "Drop-off"
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.size(10.dp).clip(RoundedCornerShape(2.dp)).background(C.Orange))
                Column(Modifier.weight(1f)) {
                    Txt(place.substringBefore(", "), 14f, 700, maxLines = 1)
                    place.substringAfter(", ", "").takeIf { it.isNotBlank() }?.let { Txt(it, 11.5f, 500, C.Muted, maxLines = 1) }
                }
                if (r.canEditDestination) {
                    Row(Modifier.clip(RoundedCornerShape(10.dp)).tap({ vm.destination.picking = true }, "Edit destination").padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Icon24(Ic.Edit, C.GreenAccent, 16.dp)
                        Txt("Edit", 12.5f, 700, C.GreenAccent)
                    }
                }
            }
            Gap(12.dp)
            Box(Modifier.fillMaxWidth().height(1.dp).background(C.Border))
            Gap(12.dp)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Avatar((d?.name ?: "D").take(1).uppercase(), 44.dp, 16f)
                Column(Modifier.weight(1f)) {
                    Txt(d?.name ?: "Your driver", 15f, 800, maxLines = 1)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        StarFilled(C.OrangeIcon, 13.dp)
                        Txt("%.1f".format(d?.rating ?: 5.0) + "  \u00B7  " + listOfNotNull(d?.colour?.ifBlank { null }, d?.make?.ifBlank { null }).joinToString(" ").ifEmpty { "Vehicle" }, 12f, 600, C.Muted, maxLines = 1)
                    }
                }
                Box(Modifier.clip(RoundedCornerShape(8.dp)).border(1.5.dp, C.Ink, RoundedCornerShape(8.dp)).padding(horizontal = 10.dp, vertical = 5.dp)) { Txt(d?.plate ?: "", 13f, 800, letterSpacing = 1f) }
            }
            // Talking to the driver: the phone's own dialler (the number is never shown), and the trip chat.
            Gap(10.dp)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                d?.phone?.let { phone ->
                    CommButton("Call", Ic.Phone, 0, Modifier.weight(1f)) { ctx.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$phone"))) }
                }
                CommButton("Chat", Ic.Chat, vm.chat.unread, Modifier.weight(1f)) { vm.chatOpen = true }
            }
            Gap(8.dp)
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).tap({ open = !open }, if (open) "Hide trip details" else "Show trip details").padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                Txt(if (open) "Hide trip details" else "Trip details", 12.5f, 700, C.Muted)
                Gap(4.dp)
                Icon24(if (open) Ic.ArrowUpIos else Ic.ArrowDownIos, C.Muted, 16.dp, 2.6f)
            }
            if (open) {
                Gap(6.dp)
                com.ninejaride.core.ui.components.RouteBlock(r.pickupAddress ?: "Pickup", r.dropoffAddress ?: "Drop-off")
                if (progress != null) {
                    Gap(10.dp)
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(C.GreenTint).padding(horizontal = 12.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        progress.forEach { (label, value) -> Column(Modifier.weight(1f)) { Txt(value, 14.5f, 800, C.GreenAccent); Txt(label, 11f, 500, C.Muted) } }
                    }
                    if (vm.carLive) { Gap(6.dp); LiveBadge(vm) }
                }
                Gap(10.dp)
                Txt(categoryLabel(r.category), 12f, 500, C.Muted)
            }
            if (canCancel) { Gap(12.dp); Btn("Cancel ride", vm::askCancel, Modifier.fillMaxWidth(), kind = BtnKind.Outline) }
        }
    }
}

/** A Call / Chat button: an icon and a word, with a red count on it when messages are waiting. */
@Composable
private fun CommButton(label: String, icon: List<String>, badge: Int, modifier: Modifier, onClick: () -> Unit) {
    Box(modifier) {
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.GreenTint).tap(onClick, label).padding(vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center,
        ) {
            Icon24(icon, C.GreenAccent, 20.dp)
            Gap(8.dp)
            Txt(label, 14.5f, 800, C.GreenAccent)
        }
        com.ninejaride.core.ui.components.ChatBadge(badge, Modifier.align(Alignment.TopEnd).padding(top = 2.dp, end = 10.dp))
    }
}

/** Whether the car on the map is where the driver is now, or where it was a while ago (no signal). */
@Composable
private fun LiveBadge(vm: RiderViewModel) {
    val live = vm.carLive
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(if (live) C.GreenAccent else C.OrangeIcon))
        Txt(if (live) "Live location" else if (vm.carAtMs > 0) "Last seen ${com.ninejaride.core.format.ageText((vm.nowMs - vm.carAtMs) / 1000)}. Waiting for the driver's signal" else "Waiting for the driver's location", 11.5f, 600, if (live) C.GreenAccent else C.OrangeIcon)
    }
}

private fun pickupProgress(vm: RiderViewModel): List<Pair<String, String>> = listOfNotNull(
    vm.toPickupM?.let { "Distance to you" to com.ninejaride.core.format.distanceText(it) },
    "Driven so far" to com.ninejaride.core.format.distanceText(vm.pickupTravelledM),
)

private fun tripProgress(vm: RiderViewModel): List<Pair<String, String>> = listOfNotNull(
    "Travelled" to com.ninejaride.core.format.distanceText(vm.tripTravelledM),
    vm.toDropM?.let { "Remaining" to com.ninejaride.core.format.distanceText(it) },
)

@Composable
private fun CancelSheet(vm: RiderViewModel) {
    SheetOverlay(onDismiss = { vm.dialog = null }) {
        Txt("Cancel this ride?", 18f, 800)
        Txt("Tell us why. This helps us improve.", 13f, 500, C.Muted)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            CANCEL_REASONS.forEach { reason ->
                val on = vm.cancelReason == reason
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(if (on) C.GreenTint else C.Raised).border(1.dp, if (on) C.GreenAccent else C.Border, RoundedCornerShape(12.dp)).tap({ vm.cancelReason = reason }, reason).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Txt(reason, 14f, 600, modifier = Modifier.weight(1f))
                    if (on) Icon24(Ic.Check, C.GreenAccent, 18.dp, 2.4f)
                }
            }
        }
        Btn("Cancel ride", vm::confirmCancel, Modifier.fillMaxWidth(), kind = BtnKind.Danger)
        Btn("Keep my ride", { vm.dialog = null }, Modifier.fillMaxWidth(), kind = BtnKind.Outline)
    }
}

@Composable
fun NoDriverSheet(vm: RiderViewModel) {
    SheetOverlay(onDismiss = null) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(46.dp).clip(CircleShape).background(C.OrangeTint), contentAlignment = Alignment.Center) { Icon24(Ic.Car, C.OrangeIcon, 24.dp) }
            Column(Modifier.weight(1f)) { Txt("No driver available", 17f, 800); Txt("We could not find a driver nearby. You were not charged.", 13f, 500, C.Muted) }
        }
        Btn("Try again", vm::retryAfterNoDriver, Modifier.fillMaxWidth())
        Btn("Close", { vm.dialog = null; vm.endRide() }, Modifier.fillMaxWidth(), kind = BtnKind.Outline)
    }
}

@Composable
private fun TripCompleteScreen(vm: RiderViewModel, r: RideView) {
    Column(Modifier.fillMaxSize().background(C.Bg).statusBarsPadding().navigationBarsPadding()) {
        Column(Modifier.weight(1f).softScroll().padding(start = 20.dp, top = 20.dp, end = 20.dp, bottom = 40.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Gap(16.dp)
            Box(Modifier.size(72.dp).clip(CircleShape).background(C.GreenAccent), contentAlignment = Alignment.Center) { Icon24(Ic.Check, Color.White, 36.dp, 2.8f) }
            Txt("You have arrived", 24f, 800, align = TextAlign.Center)
            Txt((r.payableKobo ?: r.fareKobo)?.let { naira(it) } ?: "", 34f, 800, C.GreenAccent)
            if (r.discountKobo > 0) Txt("${r.promoCode ?: "Promo"} saved you ${naira(r.discountKobo)}", 13.5f, 700, C.GreenAccent)
            Txt(if (r.paymentMethod == "wallet") "Paid from your wallet" else "Pay your driver in cash", 13.5f, 600, C.Muted)
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Raised).padding(14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) { Txt(com.ninejaride.core.format.distanceText(if (r.tripTravelledM > 0) r.tripTravelledM else r.distanceM ?: 0), 16f, 800); Txt("Trip distance", 11.5f, 500, C.Muted) }
                r.durationS?.let { Column(Modifier.weight(1f)) { Txt("${(it / 60).coerceAtLeast(1)} min", 16f, 800); Txt("Trip duration", 11.5f, 500, C.Muted) } }
            }
            if (vm.feedbackThanks) FeedbackThanks()
            else if (r.myRating == null) {
                Txt("How was ${r.driver?.name?.substringBefore(' ') ?: "your driver"}?", 16f, 800)
                FeedbackForm(vm.rating, vm::setStars, vm.ratingTags, vm::toggleTag, vm.ratingComment, { vm.ratingComment = it }, starSize = 38.dp)
            }
        }
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (r.myRating == null && !vm.feedbackThanks) Btn("Submit rating", vm::submitRating, Modifier.fillMaxWidth())
            else Btn("View receipt", { vm.finishTrip(true) }, Modifier.fillMaxWidth())
            Btn(if (r.myRating == null && !vm.feedbackThanks) "Skip" else "Done", { vm.finishTrip(showReceipt = false) }, Modifier.fillMaxWidth(), kind = BtnKind.Outline)
        }
    }
}
