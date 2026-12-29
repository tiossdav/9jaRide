package com.ninejaride.driver.ui.screens

import com.ninejaride.core.ui.components.softScroll
import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.platform.LocalContext
import com.ninejaride.driver.data.BatteryGuidance
import com.ninejaride.driver.location.LocationService
import com.ninejaride.driver.location.LocationStatus
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ninejaride.driver.state.Dest
import com.ninejaride.driver.state.Check
import com.ninejaride.driver.state.Dialog
import com.ninejaride.driver.state.DriverViewModel
import com.ninejaride.core.format.naira
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import com.ninejaride.core.data.MapPoint
import com.ninejaride.core.ui.components.Avatar
import com.ninejaride.core.ui.components.MapMarker
import com.ninejaride.core.ui.components.MapPanel
import com.ninejaride.core.ui.components.MarkerKind
import com.ninejaride.core.ui.components.Tab
import com.ninejaride.core.ui.components.Btn
import com.ninejaride.core.ui.components.tap
import com.ninejaride.core.ui.components.BtnKind
import com.ninejaride.core.ui.components.CarDot
import com.ninejaride.core.ui.components.Chip
import com.ninejaride.core.ui.components.CircleIconButton
import com.ninejaride.core.ui.components.Gap
import com.ninejaride.core.ui.components.Ic
import com.ninejaride.core.ui.components.Icon24
import com.ninejaride.core.ui.components.RoundIconTile
import com.ninejaride.core.ui.components.ScreenHeader
import com.ninejaride.core.ui.components.SheetOverlay
import com.ninejaride.core.ui.components.StreetMap
import com.ninejaride.core.ui.components.Toggle
import com.ninejaride.core.ui.components.Txt
import com.ninejaride.core.ui.theme.C

/** Where the map looks until the phone has a position: the middle of Nigeria, zoomed out, so no city is assumed. */
private val NIGERIA_CENTRE = MapPoint(9.082, 8.6753)

@Composable
fun HomeScreen(vm: DriverViewModel) {
    LaunchedEffect(Unit) { vm.startDeviceLocation(); vm.loadDestinationMode() }
    BoxWithConstraints(Modifier.fillMaxSize().statusBarsPadding()) {
    // Tall phones get the design's 150dp map; shorter ones a smaller map so the SOS card stays above the tab bar.
    val mapHeight = (maxHeight - 530.dp + 5.dp).coerceIn(101.dp, 175.dp)
Column(Modifier.fillMaxSize().padding(top = 12.dp)) {
        Row(Modifier.padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            // the picture opens Profile, where the settings are
            Box(Modifier.clip(CircleShape).tap({ vm.selectTab(com.ninejaride.core.ui.components.Tab.Profile) }, "Open my profile and settings")) { Avatar(vm.profile.name.take(1), photo = vm.photo) }
            Column(Modifier.weight(1f)) {
                Txt("Hello", 12f, 500, C.Muted)
                Txt(vm.profile.name.substringBefore(' '), 17f, 800)
            }
            com.ninejaride.core.ui.components.BellButton(vm.unreadMessages > 0, { vm.push(Dest.Inbox) })
        }

            com.ninejaride.core.ui.components.PullRefresh({ vm.loadAccount(); vm.loadDestinationMode() }, Modifier.weight(1f)) {
Column(Modifier.fillMaxSize().softScroll().padding(top = 12.dp, bottom = 36.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        EarningsCard(vm)

        Box(Modifier.padding(horizontal = 20.dp).fillMaxWidth().height(mapHeight).clip(RoundedCornerShape(20.dp))) {
            // The phone's real position when location is allowed; otherwise the whole country.
            val here = vm.deviceLocation
            MapPanel(
                Modifier.fillMaxSize(),
                markers = if (here != null) listOf(MapMarker(here, MarkerKind.Car)) else emptyList(),
                center = here ?: NIGERIA_CENTRE,
                zoom = if (here != null) 17.0 else 5.5,
                interactive = false,
            )
            // one small ring that breathes around the car while online ("looking for trips near you"); offline the car stands alone
            if (vm.online && here != null) OnlinePulse()
        }

        StatusCard(vm)
        WalletGlance(vm)
        SosCard(vm)
        if (!vm.demo) PreferredRouteCard(vm)
    }
}
        }
        // choosing the place for Preferred Route takes the whole screen
        if (vm.routePicking) {
            Box(Modifier.fillMaxSize().background(C.Bg)) {
                com.ninejaride.core.ui.components.PlaceSearchScreen(
                    title = "Preferred Route", prompt = "Search for a place", current = null, near = vm.deviceLocation, error = vm.routeError,
                    onPick = vm::choosePreferredRoute, onBack = { vm.routePicking = false },
                )
            }
        }
    }
}

/**
 * Destination Mode: one row, "Preferred Route". Set chooses the place and then the driver is offered only the rides going there, twice a day. It ends when the
 * driver finishes a trip or goes offline, and Set greys out once both uses are spent.
 */
@Composable
private fun PreferredRouteCard(vm: DriverViewModel) {
    val mode = vm.destinationMode
    val on = mode.active != null
    val spent = mode.usesLeft <= 0 && !on
    Column(
        Modifier.padding(horizontal = 20.dp).fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(20.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Txt("Destination Mode", 15f, 800)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RoundIconTile(Ic.Route, if (on) Color.White else C.GreenAccent, if (on) C.GreenAccent else C.GreenTint, 40.dp, iconSize = 20.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Txt("Preferred Route", 14.5f, 700)
                Txt(mode.active?.label ?: "Choose a place", 12f, 500, C.Muted, maxLines = 1)
            }
            if (on) {
                Box(Modifier.clip(RoundedCornerShape(999.dp)).border(1.5.dp, C.Border, RoundedCornerShape(999.dp)).tap(vm::preferredRouteTapped, "Turn off Preferred Route").padding(horizontal = 14.dp, vertical = 8.dp)) { Txt("Turn off", 12.5f, 700) }
            } else {
                val set = Modifier.clip(RoundedCornerShape(999.dp)).background(if (spent) C.Raised else C.GreenTint)
                Box((if (spent) set else set.tap(vm::preferredRouteTapped, "Set Preferred Route")).padding(horizontal = 18.dp, vertical = 8.dp)) { Txt("Set", 12.5f, 700, if (spent) C.Faint else C.GreenAccent) }
            }
        }
        Txt(
            if (spent) "Used ${mode.limit} of ${mode.limit} today. Back tomorrow." else if (on) "${mode.usesLeft} of ${mode.limit} uses left today. It ends when you finish a trip or go offline." else "${mode.usesLeft} of ${mode.limit} uses left today.",
            12.5f, if (spent) 600 else 500, if (spent) C.RedText else C.Muted,
        )
    }
}

@Composable
fun SosCard(vm: DriverViewModel) {
    Row(
        Modifier.padding(horizontal = 20.dp).fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.RedCard)
            .border(1.dp, C.RedBorder, RoundedCornerShape(18.dp)).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RoundIconTile(Ic.Warning, C.RedText, Color.White, 42.dp, round = false, iconSize = 22.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Txt("Emergency SOS", 15f, 800, C.RedText)
            Txt("In danger? Alert the admin team.", 12f, 500, C.RedText, maxLines = 2)
        }
        com.ninejaride.core.ui.components.Btn("SOS", vm::askSos, Modifier.width(70.dp), kind = com.ninejaride.core.ui.components.BtnKind.Danger, height = 42.dp, size = 14f)
    }
}

@Composable
private fun EarningsCard(vm: DriverViewModel) {
    val privacy = com.ninejaride.core.ui.components.AmountPrivacy
    Column(
        Modifier.padding(horizontal = 20.dp).fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(C.Green).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Txt("Earnings", 13f, 500, C.OnGreenMuted)
            com.ninejaride.core.ui.components.EyeButton(C.OnGreenMuted)
            Box(Modifier.weight(1f))
            // the arrow is the Ionicons down arrow, on one line with the word
            Row(Modifier.clip(RoundedCornerShape(999.dp)).background(Color.White.copy(alpha = 0.16f)).padding(horizontal = 10.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Txt("Today", 12f, 700, Color.White)
                Icon24(Ic.ArrowDownIos, Color.White, 11.dp, 2.6f)
            }
        }
        com.ninejaride.core.ui.components.AmountText(privacy.shown(naira(vm.earningsKobo)), maxSize = 26f, minSize = 14f, color = Color.White, modifier = Modifier.fillMaxWidth())
        if (vm.vehicleSharedToday > 0) Txt("After ${privacy.shown(naira(vm.vehicleSharedToday))} for your vehicle", 12f, 500, C.OnGreenMuted)
        Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Stat("${vm.tripsToday}", "Trips", Modifier.weight(1f))
            Stat("%.1f".format(vm.hoursToday), "Hours", Modifier.weight(1f))
            Stat("%.2f".format(vm.kmToday), "Km", Modifier.weight(1f))
        }
    }
}

/** The wallet at a glance, with the way to fund it. The amount is whole and fits; it hides with the eye like every other. */
@Composable
private fun WalletGlance(vm: DriverViewModel) {
    Row(
        Modifier.padding(horizontal = 20.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(16.dp)).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(30.dp).clip(RoundedCornerShape(10.dp)).background(C.GreenTint), contentAlignment = Alignment.Center) { Icon24(Ic.Wallet, C.GreenAccent, 17.dp, 1.9f) }
        Column(Modifier.weight(1f)) {
            Txt("Wallet", 11.5f, 600, C.Muted)
            com.ninejaride.core.ui.components.AmountText(com.ninejaride.core.ui.components.AmountPrivacy.shown(naira(vm.walletKobo, true)), maxSize = 16f, minSize = 12f, modifier = Modifier.fillMaxWidth())
        }
        Row(
            Modifier.clip(RoundedCornerShape(999.dp)).border(1.5.dp, C.Green, RoundedCornerShape(999.dp)).tap({ vm.push(Dest.FundWallet) }, "Fund wallet").padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon24(Ic.Plus, C.Green, 14.dp, 2.7f)
            Txt("Fund wallet", 12.5f, 700, C.Green, maxLines = 1)
        }
    }
}

/** The last trip done: where, when, and what it paid. Left out until there is one. */
@Composable
private fun Stat(value: String, label: String, modifier: Modifier) {
    Column(modifier.clip(RoundedCornerShape(14.dp)).background(Color.White.copy(alpha = 0.12f)).padding(horizontal = 12.dp, vertical = 7.dp)) {
        Txt(value, 17f, 800, Color.White)
        Txt(label, 11.5f, 500, C.OnGreenMuted)
    }
}

@Composable
private fun StatusCard(vm: DriverViewModel) {
    val v = vm.profile.vehicle
    Column(
        Modifier.padding(horizontal = 20.dp).fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(C.Surface)
            .border(1.dp, C.Border, RoundedCornerShape(20.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RoundIconTile(
                Ic.Wifi,
                if (vm.online) Color.White else C.GreenAccent,
                if (vm.online) C.GreenAccent else C.GreenTint,
                46.dp, round = false, iconSize = 24.dp,
            )
            Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                // The design sets this title in near-white on a white card; dark ink is used so it can be read.
                Txt(if (vm.online) "You're online" else "You're offline", 16f, 800)
                Txt(if (vm.online) (vm.destinationMode.active?.let { "Preferred Route: ${it.label.substringBefore(',')}" } ?: "Waiting for trip requests near you") else "Go online to start receiving trips", 12.5f, 500, C.Muted)
            }
        }
        if (v != null) {
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Bg).padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon24(Ic.Car, C.Muted, 20.dp)
                Column(Modifier.weight(1f)) {
                    Txt(v.model, 14f, 700)
                    Txt(v.colour, 12f, 500, C.Muted)
                }
                Box(Modifier.clip(RoundedCornerShape(10.dp)).background(C.Surface).border(1.5.dp, C.Border, RoundedCornerShape(10.dp)).padding(horizontal = 12.dp, vertical = 7.dp)) {
                    Txt(v.plate, 14f, 700, letterSpacing = 0.5f)
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Txt(if (vm.online) "Toggle to go offline" else "Toggle to go online", 13f, 500, C.Muted, Modifier.weight(1f))
            Toggle(
                on = vm.online,
                onToggle = { if (vm.online) vm.dialog = Dialog.GoOffline else vm.askGoOnline() },
                label = if (vm.online) "Go offline" else "Go online",
            )
        }
        LocationLine(vm)
        WalletLine(vm)
    }
}

/** While online with less than the minimum in the wallet: no trips are offered until a top-up, so say so with the way to fix it. */
@Composable
fun WalletLine(vm: DriverViewModel) {
    if (!vm.online || vm.demo || vm.walletShortKobo <= 0) return
    Txt("Your wallet is below ${naira(vm.walletMinimumKobo)}, so no new trips are sent. Tap to top up ${naira(vm.walletShortKobo)}.", 12.5f, 600, C.RedText,
        Modifier.tap({ vm.push(Dest.FundWallet) }, "Top up your wallet"))
}

/** The dialogs drawn over Home (and over the ride screens for SOS). */
@Composable
fun HomeDialogs(vm: DriverViewModel) {
    when (vm.dialog) {
        Dialog.GoOnline -> GoOnlineSheet(vm)
        Dialog.LocationDenied -> LocationDeniedSheet(vm)
        Dialog.Battery -> BatterySheet(vm)
        Dialog.RecordingPolicy -> RecordingPolicySheet(vm)
        Dialog.GoOffline -> SheetOverlay(onDismiss = { vm.dialog = null }) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                RoundIconTile(Ic.Help, C.OrangeIcon, C.OrangeTint, 46.dp)
                Txt("Go offline?", 18f, 800)
            }
            Txt("You'll stop receiving trip requests.", 13.5f, 500, C.Muted)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Btn("Cancel", { vm.dialog = null }, Modifier.weight(1f), kind = BtnKind.Outline)
                Btn("Yes, go offline", vm::confirmGoOffline, Modifier.weight(1f))
            }
        }
        Dialog.Appearance -> SheetOverlay(onDismiss = { vm.dialog = null }) {
            Txt("Appearance", 18f, 800)
            listOf("light" to "Light", "dark" to "Dark", "system" to "Match my phone").forEach { (key, label) ->
                val on = vm.appearance == key
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(if (on) C.GreenTint else C.Raised).border(1.5.dp, if (on) C.GreenAccent else C.Border, RoundedCornerShape(14.dp)).tap({ vm.chooseAppearance(key) }, label).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Txt(label, 15f, 700, modifier = Modifier.weight(1f))
                    if (on) Icon24(Ic.Check, C.GreenAccent, 20.dp, 2.4f)
                }
            }
        }
        Dialog.Sos -> SheetOverlay(onDismiss = { vm.dialog = null }) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                RoundIconTile(Ic.Warning, C.Red, Color(0xFFFDECEC), 46.dp)
                Txt("Send SOS alert?", 18f, 800)
            }
            Txt("This sends an emergency alert, with your live location and trip, to the admin team.", 13.5f, 500, C.Muted)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Btn("Cancel", { vm.dialog = null }, Modifier.weight(1f), kind = BtnKind.Outline)
                Btn("Send SOS", vm::sendSos, Modifier.weight(1f), kind = BtnKind.Danger)
            }
        }
        else -> {}
    }
}

@Composable
fun GoOnlineChecksScreen(vm: DriverViewModel) {
    // coming back from a phone settings page re-reads what is now allowed
    val lifecycle = androidx.compose.ui.platform.LocalLifecycleOwner.current.lifecycle
    androidx.compose.runtime.DisposableEffect(lifecycle) {
        val watcher = androidx.lifecycle.LifecycleEventObserver { _, e -> if (e == androidx.lifecycle.Lifecycle.Event.ON_RESUME) vm.checksTick++ }
        lifecycle.addObserver(watcher)
        onDispose { lifecycle.removeObserver(watcher) }
    }
    val ctx = LocalContext.current
    // location is read, never asked about here: it is one more check, passed when it is on
    val locationOn = com.ninejaride.core.ui.components.locationAllowed(ctx) && com.ninejaride.core.ui.components.locationSwitchedOn(ctx)
    val checks = vm.goOnlineChecks + if (vm.demo) emptyList() else listOf(
        if (locationOn) Check(true, "Location is on", "Checked for you") else Check(false, "Location is off", "Turn it on so trips near you can find you.", "Turn on", fix = "location"),
    )
    val required = checks.filter { !it.soft }
    val todo = required.filter { !it.ok }
    val passed = required.filter { it.ok }
    val extras = checks.filter { it.soft && !it.ok }
    var showPassed by androidx.compose.runtime.saveable.rememberSaveable { androidx.compose.runtime.mutableStateOf(false) }
    val ready = todo.isEmpty()
    val fix: (String?) -> Unit = { f ->
        when {
            f == "location" && com.ninejaride.core.ui.components.locationAllowed(ctx) ->
                runCatching { ctx.startActivity(android.content.Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
            f == "location" ->
                runCatching { ctx.startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:${ctx.packageName}")).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
            f != null -> vm.openAlertSetting(f)
            else -> vm.push(Dest.FundWallet)
        }
    }
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        ScreenHeader("Before you go online", "Quick checks so trips reach you", vm::pop)
        Column(Modifier.weight(1f).softScroll().padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            // how far along: a ring, and in words what is left
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(androidx.compose.ui.graphics.Brush.linearGradient(listOf(Color(0xFF0B4A0B), Color(0xFF137A1C)))).padding(horizontal = 18.dp, vertical = 16.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Box(Modifier.size(58.dp), contentAlignment = Alignment.Center) {
                    Canvas(Modifier.fillMaxSize()) {
                        val w = 6.dp.toPx()
                        val inset = w / 2
                        val arc = androidx.compose.ui.geometry.Size(size.width - w, size.height - w)
                        drawArc(Color.White.copy(alpha = 0.25f), 0f, 360f, false, topLeft = Offset(inset, inset), size = arc, style = androidx.compose.ui.graphics.drawscope.Stroke(w))
                        if (required.isNotEmpty()) drawArc(Color.White, -90f, 360f * passed.size / required.size, false, topLeft = Offset(inset, inset), size = arc,
                            style = androidx.compose.ui.graphics.drawscope.Stroke(w, cap = androidx.compose.ui.graphics.StrokeCap.Round))
                    }
                    Txt("${passed.size}/${required.size}", 15f, 800, Color.White)
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Txt(if (ready) "You are ready to go online" else if (todo.size == 1) "One step left" else "${todo.size} steps left", 16f, 800, Color.White)
                    Txt(if (ready) "All set. Trips can find you." else todo.first().title, 12.5f, 500, C.OnGreenMuted, maxLines = 2)
                }
            }

            // what is done, folded into one line; tap to see it
            if (passed.isNotEmpty()) {
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(16.dp))) {
                    Row(Modifier.fillMaxWidth().tap({ showPassed = !showPassed }, if (showPassed) "Hide passed checks" else "Show passed checks").padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Box(Modifier.size(34.dp).clip(CircleShape).background(C.GreenAccent), contentAlignment = Alignment.Center) { Icon24(Ic.Check, Color.White, 18.dp, 2.6f) }
                        Column(Modifier.weight(1f)) {
                            Txt(if (passed.size == 1) "1 check passed" else "${passed.size} checks passed", 14f, 700)
                            Txt(passed.joinToString(" · ") { it.title.removeSuffix(" is clear").removeSuffix(" is on").removeSuffix(" added").removeSuffix(" active") }, 12f, 500, C.Muted, maxLines = 1)
                        }
                        Icon24(if (showPassed) Ic.ArrowUpIos else Ic.ArrowDownIos, C.Muted, 16.dp, 2.6f)
                    }
                    if (showPassed) passed.forEach { c ->
                        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Icon24(Ic.Check, C.GreenAccent, 16.dp, 2.6f)
                            Txt(c.title, 13f, 700, modifier = Modifier.weight(1f), maxLines = 1)
                            Txt(c.detail, 12f, 500, C.Muted, maxLines = 1)
                        }
                    }
                }
            }

            if (todo.isNotEmpty()) {
                Txt("TO DO BEFORE YOU GO ONLINE", 11f, 700, C.Muted, letterSpacing = 1f)
                todo.forEach { c -> CheckRow(c, soft = false) { fix(c.fix) } }
            }
            if (extras.isNotEmpty()) {
                Txt("WORTH DOING (DOES NOT BLOCK YOU)", 11f, 700, C.Muted, letterSpacing = 1f)
                extras.forEach { c -> CheckRow(c, soft = true) { fix(c.fix) } }
            }
        }
        Column(Modifier.padding(horizontal = 20.dp).navigationBarsPadding().padding(bottom = 16.dp, top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Btn(
                if (ready) "Go online" else if (todo.size == 1) "Finish 1 step to go online" else "Finish ${todo.size} steps to go online",
                { vm.pop(); vm.dialog = Dialog.GoOnline }, Modifier.fillMaxWidth(), enabled = ready,
            )
            Txt("Cash-trip service charges can take your wallet below zero.", 12f, 500, C.Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        }
    }
}

/** One thing still to do: its words, and the one button that does it. */
@Composable
private fun CheckRow(c: Check, soft: Boolean, onAction: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(38.dp).clip(CircleShape).background(if (soft) C.OrangeTint else C.Red), contentAlignment = Alignment.Center) {
            if (soft) Icon24(Ic.Bell, C.Orange, 19.dp) else Icon24(Ic.Warning, Color.White, 18.dp, 2.4f)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Txt(c.title, 14.5f, 700)
            Txt(c.detail, 12.5f, 500, C.Muted)
        }
        if (c.action != null) {
            if (soft) Btn(c.action, onAction, Modifier.width(84.dp), kind = BtnKind.Outline, height = 38.dp, size = 13.5f)
            else Btn(c.action, onAction, Modifier.width(88.dp), height = 38.dp, size = 13.5f)
        }
    }
}

@Composable
fun InboxScreen(vm: DriverViewModel) {
    androidx.compose.runtime.LaunchedEffect(Unit) { vm.refreshInbox() }
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        ScreenHeader("Inbox", if (vm.unreadMessages > 0) "${vm.unreadMessages} new" else "You're all caught up", vm::pop)
        if (vm.inbox.isEmpty() && !vm.inboxLoad.loaded) com.ninejaride.core.ui.components.SkeletonList(rows = 4, modifier = Modifier.padding(20.dp), trailing = false)
        else if (vm.inbox.isEmpty()) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 30.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Gap(110.dp)
                Box(Modifier.size(96.dp).clip(CircleShape).background(C.Surface), contentAlignment = Alignment.Center) { Icon24(Ic.Mail, C.Muted, 40.dp) }
                Txt("No messages yet", 17f, 700, align = TextAlign.Center)
                Txt("Messages from 9jaRide will show here.", 13.5f, 500, C.Muted, align = TextAlign.Center)
            }
        } else com.ninejaride.core.ui.components.InboxList(vm.inbox, vm::readMessage)
    }
}


@Composable
private fun GoOnlineSheet(vm: DriverViewModel) {
    val ctx = LocalContext.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { vm.onPermissionResult() }
    SheetOverlay(onDismiss = { vm.dialog = null }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RoundIconTile(Ic.Help, C.OrangeIcon, C.OrangeTint, 46.dp)
            Txt("Go online?", 18f, 800)
        }
        Txt("Your wallet, email and vehicle are checked first. You will start receiving trip requests.", 13.5f, 500, C.Muted)
        if (vm.alertAdvice) Txt("New bookings may be quiet on this phone. See how to fix it", 13f, 700, C.Green, Modifier.tap({ vm.dialog = null; vm.push(Dest.GoOnlineChecks) }, "Booking alert settings"))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn("Cancel", { vm.dialog = null }, Modifier.weight(1f), kind = BtnKind.Outline)
            Btn("Yes, go online", {
                if (vm.demo || LocationService.hasLocationPermission(ctx)) vm.confirmGoOnline()
                else {
                    val perms = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                    if (Build.VERSION.SDK_INT >= 33) perms += Manifest.permission.POST_NOTIFICATIONS
                    launcher.launch(perms.toTypedArray())
                }
            }, Modifier.weight(1f))
        }
    }
}

@Composable
private fun LocationDeniedSheet(vm: DriverViewModel) {
    val ctx = LocalContext.current
    SheetOverlay(onDismiss = { vm.dialog = null }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RoundIconTile(Ic.Pin, C.OrangeIcon, C.OrangeTint, 46.dp)
            Txt("Location is needed", 18f, 800, modifier = Modifier.weight(1f))
        }
        Txt("9jaRide Pro can only send you trips near you if it can see where you are. Allow location for the app, then go online again.", 13.5f, 500, C.Muted)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn("Not now", { vm.dialog = null }, Modifier.weight(1f), kind = BtnKind.Outline)
            Btn("Open settings", {
                vm.dialog = null
                ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null)))
            }, Modifier.weight(1f))
        }
    }
}

/** Shown once, the first time the driver goes online. Android phones close background apps; these steps stop that. */
/** The trip audio notice, in plain words, with a clear Agree and a Not now. Agreeing is a step on its own; nothing is recorded because of a tap anywhere else. */
@Composable
fun RecordingPolicySheet(vm: DriverViewModel) {
    val policy = vm.recordingPolicy
    SheetOverlay(onDismiss = { vm.dialog = null }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RoundIconTile(Ic.Help, C.GreenAccent, C.GreenTint, 46.dp)
            Txt("Trip audio recording", 18f, 800, modifier = Modifier.weight(1f))
        }
        Column(Modifier.heightIn(max = 320.dp).softScroll(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            (policy?.text ?: "").split("\n\n").filter { it.isNotBlank() }.forEach { Txt(it, 13.5f, 500, C.Muted) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn("Not now", { vm.dialog = null }, Modifier.weight(1f), kind = BtnKind.Outline)
            Btn("I agree", vm::acceptRecordingPolicy, Modifier.weight(1f))
        }
    }
}

@Composable
private fun BatterySheet(vm: DriverViewModel) {
    val ctx = LocalContext.current
    val tips = BatteryGuidance.forDevice(vm.batteryTips, Build.MANUFACTURER)
    SheetOverlay(onDismiss = { vm.dialog = null }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RoundIconTile(Ic.Warning, C.OrangeIcon, C.OrangeTint, 46.dp)
            Txt("Keep 9jaRide Pro running", 18f, 800, modifier = Modifier.weight(1f))
        }
        Txt("Some phones close apps to save battery, and you would stop getting trips. Do this once:", 13.5f, 500, C.Muted)
        Column(Modifier.heightIn(max = 280.dp).softScroll(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            tips.forEach { t ->
                Txt(t.title, 14f, 700)
                t.steps.forEachIndexed { i, step -> Txt("${i + 1}. $step", 13f, 500, C.Muted) }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn("Later", { vm.dialog = null }, Modifier.weight(1f), kind = BtnKind.Outline)
            Btn("Open settings", {
                vm.dialog = null
                val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + ctx.packageName))
                runCatching { ctx.startActivity(direct) }.onFailure {
                    runCatching { ctx.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
                }
            }, Modifier.weight(1f))
        }
    }
}

/** A line under the toggle only when the position is NOT being shared, saying why. When all is well nothing shows (the phone's notification already says so). */
@Composable
fun LocationLine(vm: DriverViewModel) {
    if (!vm.online || vm.demo) return
    val problem = LocationStatus.problem ?: return
    Txt(problem, 12.5f, 600, C.RedText)
}

/** A soft ring around the car on the home map, growing and fading every two seconds while the driver is online. */
@Composable
private fun OnlinePulse() {
    val pulse = rememberInfiniteTransition(label = "online pulse")
    val t by pulse.animateFloat(
        initialValue = 0f, targetValue = 1f, label = "ring",
        animationSpec = infiniteRepeatable(tween(2000), RepeatMode.Restart),
    )
    Canvas(Modifier.fillMaxSize()) {
        val c = Offset(size.width / 2, size.height / 2)
        drawCircle(C.Green.copy(alpha = 0.14f), 24.dp.toPx(), c)
        drawCircle(C.Green.copy(alpha = 0.22f * (1f - t)), (20 + 14 * t).dp.toPx(), c)
    }
}
