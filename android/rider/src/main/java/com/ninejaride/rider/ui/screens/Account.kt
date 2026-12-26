package com.ninejaride.rider.ui.screens

import com.ninejaride.core.ui.components.softScroll
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.ninejaride.core.format.naira
import com.ninejaride.core.format.nairaSigned
import com.ninejaride.core.ui.components.Avatar
import com.ninejaride.core.ui.components.Btn
import com.ninejaride.core.ui.components.BtnKind
import com.ninejaride.core.ui.components.Card
import com.ninejaride.core.ui.components.Gap
import com.ninejaride.core.ui.components.Ic
import com.ninejaride.core.ui.components.Icon24
import com.ninejaride.core.ui.components.LabeledBox
import com.ninejaride.core.ui.components.MenuRow
import com.ninejaride.core.ui.components.ScreenHeader
import com.ninejaride.core.ui.components.SheetOverlay
import com.ninejaride.core.ui.components.Txt
import com.ninejaride.core.ui.components.tap
import com.ninejaride.core.ui.theme.C
import com.ninejaride.rider.state.Dest
import com.ninejaride.rider.state.Dialog
import com.ninejaride.rider.state.RiderViewModel

private const val SUPPORT_EMAIL = "support@9jaridepro.com"

/** The rider's Account, laid out as the driver's Profile is: the picture, the name and what they are, three small figures, then the menu. */
@Composable
fun AccountTab(vm: RiderViewModel) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val privacy = com.ninejaride.core.ui.components.AmountPrivacy
    val name = vm.profile?.name?.ifBlank { null } ?: "Rider"
    val scheduled = vm.schedules.sumOf { s -> s.rides.count { it.status == "SCHEDULED" } }
    com.ninejaride.core.ui.components.CollapsingProfile(
        title = "Account", name = name, onHelp = { vm.push(Dest.Help) }, helpDot = vm.unreadMessages > 0,
        onRefresh = { vm.refreshWallet(); vm.refreshTrips(); vm.refreshInbox() },
        header = {
            Avatar(name.take(1).uppercase(), 72.dp, 28f, vm.photo)
            Gap(6.dp)
            Txt(name, 20f, 800)
            Txt(vm.profile?.phone ?: "", 13f, 500, C.Muted)
        },
        body = {
            Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                AccountStat(vm.tripCount.toString(), "Trips", Modifier.weight(1f))
                AccountStat(vm.wallet?.let { privacy.shown(naira(it.availableKobo)) } ?: "-", "Wallet", Modifier.weight(1.3f))
                AccountStat(scheduled.toString(), "Scheduled", Modifier.weight(1f))
            }
            Column(Modifier.padding(horizontal = 20.dp, vertical = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Txt("MY DETAILS", 12f, 600, C.Muted, letterSpacing = 1f)
                MenuRow(Ic.User, "Personal details", "Photo, name and phone", { vm.push(Dest.PersonalDetails) })
                MenuRow(Ic.Wallet, "Wallet", vm.wallet?.let { privacy.shown(naira(it.availableKobo)) + " available" } ?: "Top up and pay for trips", { vm.refreshWallet(); vm.push(Dest.Wallet) })
                MenuRow(Ic.Gift, "Refer a friend", "Share 9jaRide", { vm.push(Dest.Refer) })
                MenuRow(Ic.Home, "Appearance", when (vm.appearance) { "light" -> "Light"; "dark" -> "Dark"; else -> "Match my phone" }, { vm.dialog = Dialog.Appearance })
                MenuRow(Ic.ShieldCheck, "Privacy policy", "How we use your information", { com.ninejaride.core.ui.components.Legal.open(ctx, com.ninejaride.core.ui.components.Legal.RIDER_PRIVACY) })
                Gap(6.dp)
                MenuRow(Ic.Logout, "Log out", null, { vm.dialog = Dialog.Logout }, tint = C.RedText, titleColor = C.RedText, showChevron = false)
                Txt("9jaRide 0.1.0", 11.5f, 500, C.Faint, Modifier.padding(top = 8.dp))
            }
        },
    )
    when (vm.dialog) {
        Dialog.Appearance -> AppearanceSheet(vm)
        Dialog.Logout -> SheetOverlay(onDismiss = { vm.dialog = null }) {
            Txt("Log out?", 18f, 800)
            Txt("You will need your phone number and a code to sign in again.", 13.5f, 500, C.Muted)
            Btn("Log out", vm::logout, Modifier.fillMaxWidth(), kind = BtnKind.Danger)
            Btn("Stay signed in", { vm.dialog = null }, Modifier.fillMaxWidth(), kind = BtnKind.Outline)
        }
        Dialog.Notice -> NoticeSheet(vm)
        else -> {}
    }
}

@Composable
private fun AccountStat(value: String, label: String, modifier: Modifier) {
    Column(modifier.clip(RoundedCornerShape(16.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(16.dp)).padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Txt(value, 15f, 800, C.Ink, maxLines = 1)
        Txt(label, 11.5f, 500, C.Muted)
    }
}

@Composable
private fun AppearanceSheet(vm: RiderViewModel) {
    SheetOverlay(onDismiss = { vm.dialog = null }) {
        Txt("Appearance", 18f, 800)
        listOf("system" to "Match my phone", "light" to "Light", "dark" to "Dark").forEach { (key, label) ->
            val on = vm.appearance == key
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(if (on) C.GreenTint else C.Raised).border(1.5.dp, if (on) C.GreenAccent else C.Border, RoundedCornerShape(14.dp)).tap({ vm.chooseAppearance(key) }, label).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                Txt(label, 15f, 700, modifier = Modifier.weight(1f))
                if (on) Icon24(Ic.Check, C.GreenAccent, 20.dp, 2.4f)
            }
        }
    }
}

@Composable
fun PersonalDetailsScreen(vm: RiderViewModel) {
    val name = vm.profile?.name?.ifBlank { null } ?: "Rider"
    val picker = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.GetContent()) { uri -> if (uri != null) vm.changePhoto(uri) }
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        Box(Modifier.statusBarsPadding()) { ScreenHeader("Personal details", onBack = vm::pop) }
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.size(76.dp).tap({ if (!vm.photoBusy) picker.launch("image/*") }, "Change photo")) {
                    Avatar(name.take(1).uppercase(), 76.dp, 30f, vm.photo)
                    if (vm.photoBusy) Box(Modifier.matchParentSize().clip(CircleShape).background(Color.Black.copy(alpha = 0.35f)), contentAlignment = Alignment.Center) { Txt("...", 22f, 800, Color.White) }
                    Box(
                        Modifier.align(Alignment.BottomEnd).size(26.dp).clip(CircleShape).background(C.OrangeIcon).border(2.dp, C.Bg, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) { Icon24(Ic.Edit, Color.White, 13.dp) }
                }
                vm.photoError?.let { Txt(it, 12.5f, 600, C.RedText, align = androidx.compose.ui.text.style.TextAlign.Center) }
                Txt(name, 18f, 800)
            }
            LabeledBox("Full name", vm.profile?.name ?: "")
            LabeledBox("Mobile number", vm.profile?.phone ?: "")
            Txt("To change your name or number, contact support.", 12.5f, 500, C.Muted)
            Txt("Delete account", 12f, 500, C.Faint, Modifier.fillMaxWidth().padding(top = 18.dp).tap({ vm.push(Dest.DeleteAccount) }, "Delete account"), align = androidx.compose.ui.text.style.TextAlign.Center)
        }
    }
}

/** The wallet as a screen of its own, opened from the Wallet tile on Home or from "Transactions". */
@Composable
fun WalletScreen(vm: RiderViewModel) {
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        Box(Modifier.statusBarsPadding()) { ScreenHeader("Wallet", onBack = vm::pop) }
        WalletBody(vm, Modifier.weight(1f))
    }
}

/** The wallet as a tab: the same balance box and activity, with the tab bar under it. */
@Composable
fun WalletTab(vm: RiderViewModel) {
    androidx.compose.runtime.LaunchedEffect(Unit) { vm.refreshWallet() }
    Column(Modifier.fillMaxSize().background(C.Bg).statusBarsPadding()) {
        Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 18.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt("Wallet", 20f, 800)
            Txt("Pay for trips without cash", 12f, 500, C.Muted)
        }
        WalletBody(vm, Modifier.weight(1f))
    }
}

@Composable
private fun WalletBody(vm: RiderViewModel, modifier: Modifier) {
    val held = (vm.wallet?.balanceKobo ?: 0) - (vm.wallet?.availableKobo ?: 0)
    val last = vm.walletTx.firstOrNull()
    com.ninejaride.core.ui.components.PullRefresh({ vm.refreshWallet() }, modifier) {
Column(Modifier.fillMaxSize().softScroll().padding(start = 18.dp, end = 18.dp, top = 8.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        OwedCard(vm)
        if (vm.wallet == null) com.ninejaride.core.ui.components.SkeletonBox(Modifier.fillMaxWidth().height(168.dp), RoundedCornerShape(24.dp))
        else com.ninejaride.core.ui.components.BalanceCard(
            label = "Available",
            amount = naira(vm.wallet?.availableKobo ?: 0, true),
            actionLabel = "Add money",
            onAction = { vm.push(Dest.TopUp) },
            metaLabel = if (held > 0) "Held for rides" else null,
            metaValue = if (held > 0) naira(held) else null,
            strip = last?.let { t ->
                com.ninejaride.core.ui.components.BalanceStrip(
                    t.memo?.ifBlank { null } ?: t.kind.replace('_', ' ').replaceFirstChar { it.uppercase() }, nairaSigned(t.amountKobo),
                ) { vm.push(Dest.Wallet) }
            },
        )
        Txt("ACTIVITY", 11f, 500, C.Muted, letterSpacing = 1f)
        if (vm.walletTx.isEmpty() && !vm.walletLoad.loaded) com.ninejaride.core.ui.components.SkeletonList(rows = 5)
        else if (vm.walletTx.isEmpty()) EmptyState(Ic.Wallet, "No activity yet", "Top-ups and ride payments will show here.")
        vm.walletTx.forEach { t ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.size(40.dp).clip(CircleShape).background(if (t.amountKobo >= 0) C.GreenTint else C.RedCard), contentAlignment = Alignment.Center) {
                    Icon24(if (t.amountKobo >= 0) Ic.ArrowDown else Ic.ArrowUp, if (t.amountKobo >= 0) C.GreenAccent else C.RedText, 20.dp)
                }
                Column(Modifier.weight(1f)) { Txt(t.memo?.ifBlank { null } ?: t.kind.replace('_', ' ').replaceFirstChar { it.uppercase() }, 14f, 700, maxLines = 1); Txt(whenText(t.at), 12f, 500, C.Muted) }
                Txt(com.ninejaride.core.ui.components.AmountPrivacy.shown(nairaSigned(t.amountKobo)), 14f, 800, if (t.amountKobo >= 0) C.GreenAccent else C.Ink)
            }
        }
        Gap(10.dp)
    }
}
}

@Composable
fun TopUpScreen(vm: RiderViewModel) {
    // what is typed in the box; the chips fill it in, and typing in it clears the chip highlight
    var text by remember { mutableStateOf((vm.topUpAmount / 100).toString()) }
    val typed = com.ninejaride.core.format.nairaTextToKobo(text)
    val problem = com.ninejaride.core.format.topUpProblem(typed)
    val ok = com.ninejaride.core.format.topUpAllowed(typed)
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        Box(Modifier.statusBarsPadding()) { ScreenHeader("Top up wallet", onBack = vm::pop) }
        Column(Modifier.weight(1f).softScroll().padding(start = 20.dp, end = 20.dp, bottom = 36.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Txt("Amount", 12.5f, 600, C.Muted)
            Txt(naira(typed ?: 0), 36f, 800, if (ok || typed == null) C.Ink else C.Orange)
            listOf(listOf(100_000L, 200_000L, 500_000L), listOf(1_000_000L, 2_000_000L, 5_000_000L)).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { a ->
                        val on = typed == a
                        Box(Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).background(if (on) C.GreenTint else C.Raised).border(1.5.dp, if (on) C.GreenAccent else C.Border, RoundedCornerShape(12.dp)).tap({ text = (a / 100).toString(); vm.topUpAmount = a }, naira(a)).padding(vertical = 14.dp), contentAlignment = Alignment.Center) {
                            Txt(naira(a), 14f, 700)
                        }
                    }
                }
            }
            com.ninejaride.core.ui.components.InputField(
                "Or enter any amount (naira)", text,
                { text = it; com.ninejaride.core.format.nairaTextToKobo(it)?.let { k -> vm.topUpAmount = k } },
                "Enter an amount, at least 1,000", keyboard = androidx.compose.ui.text.input.KeyboardType.Number,
                helper = "At least ${naira(com.ninejaride.core.format.MIN_TOPUP_KOBO)}.",
                format = { v -> v.filter { c -> c.isDigit() }.take(9) }, money = true, error = problem,
            )
            Txt("You pay securely with Paystack without leaving the app. Your balance updates as soon as the payment is confirmed.", 12.5f, 500, C.Muted)
        }
        Box(Modifier.navigationBarsPadding().padding(20.dp)) { Btn(if (vm.toppingUp) "Opening..." else if (ok) "Pay ${naira(typed!!)}" else "Enter an amount", { vm.confirm("Top up ${naira(typed!!)}?", "You will pay securely with Paystack inside the app.", "Yes, continue", false) { vm.startTopUp(typed!!) } }, Modifier.fillMaxWidth(), enabled = !vm.toppingUp && ok) }
    }
    if (vm.dialog == Dialog.Notice) NoticeSheet(vm)
}

@Composable
fun ReferScreen(vm: RiderViewModel) {
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        Box(Modifier.statusBarsPadding()) { ScreenHeader("Refer a friend", onBack = vm::pop) }
        Column(Modifier.weight(1f).softScroll().padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Box(Modifier.size(72.dp).clip(CircleShape).background(C.GreenTint), contentAlignment = Alignment.Center) { Icon24(Ic.Gift, C.GreenAccent, 34.dp) }
            Txt("Share 9jaRide", 22f, 800)
            com.ninejaride.core.ui.components.ReferralPanel(vm.apiClient) { code -> "Ride with 9jaRide - safe, affordable rides. Use my referral code $code when you sign up. https://9jaridepro.com" }
        }
    }
}

@Composable
fun HelpScreen(vm: RiderViewModel) {
    val ctx = LocalContext.current
    LaunchedEffect(Unit) { vm.loadReports() }
    Column(Modifier.fillMaxSize().background(C.Bg).imePadding()) {
        Box(Modifier.statusBarsPadding()) { ScreenHeader("Help and support", onBack = vm::pop) }
        Column(Modifier.weight(1f).softScroll().padding(start = 20.dp, top = 20.dp, end = 20.dp, bottom = 40.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            MenuRow(Ic.Bell, "Messages from 9jaRide", if (vm.unreadMessages > 0) "${vm.unreadMessages} new" else "Notices and updates", { vm.push(Dest.Inbox) })
            Gap(4.dp)
            com.ninejaride.core.ui.components.ReportProblemForm(vm.reportSending, vm.reportNotice) { topic, message -> vm.sendReport(topic, message) }
            com.ninejaride.core.ui.components.MyReports(vm.reports)
            Gap(8.dp)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                MenuRow(Ic.Mail, "Email support", SUPPORT_EMAIL, { ctx.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:$SUPPORT_EMAIL"))) })
                MenuRow(Ic.Warning, "Emergency (112)", "Call the national emergency line", { ctx.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:112"))) }, tint = C.RedText)
            }
            Txt("For a problem with a trip, include the trip code from Trips > Trip details.", 12.5f, 500, C.Muted, Modifier.padding(top = 8.dp))
        }
    }
}

@Composable
fun DeleteAccountScreen(vm: RiderViewModel) {
    val ctx = LocalContext.current
    var confirming by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    Box(Modifier.fillMaxSize().background(C.Bg)) {
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.statusBarsPadding()) { ScreenHeader("Delete account", onBack = vm::pop) }
        Column(Modifier.weight(1f).padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Txt("Deleting your account removes your profile and trip history. Money left in your wallet must be withdrawn or used first, and any ride in progress must finish.", 14f, 500, C.Muted)
            Txt("To start, contact support from the number on your account. We will confirm it is you before anything is deleted.", 14f, 500, C.Muted)
        }
        Box(Modifier.navigationBarsPadding().padding(20.dp)) { Btn("Contact support", { confirming = true }, Modifier.fillMaxWidth()) }
    }
    if (confirming) com.ninejaride.core.ui.components.SheetOverlay(onDismiss = { confirming = false }) {
        Txt("Delete your account?", 20f, 800)
        Txt("This cannot be undone. Your profile is removed. Trip and payment records we must keep are kept without your personal details.", 14f, 500, C.Muted)
        Btn("Yes, contact support", { confirming = false; ctx.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:$SUPPORT_EMAIL?subject=Delete my account"))) }, Modifier.fillMaxWidth())
        Btn("Cancel", { confirming = false }, Modifier.fillMaxWidth(), kind = com.ninejaride.core.ui.components.BtnKind.Outline)
    }
    }
}

@Composable
fun InboxScreen(vm: RiderViewModel) {
    androidx.compose.runtime.LaunchedEffect(Unit) { vm.refreshInbox() }
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        Box(Modifier.statusBarsPadding()) { ScreenHeader("Inbox", onBack = vm::pop) }
        if (vm.inbox.isEmpty() && !vm.inboxLoad.loaded) com.ninejaride.core.ui.components.SkeletonList(rows = 4, modifier = Modifier.padding(20.dp), trailing = false)
        else if (vm.inbox.isEmpty()) EmptyState(Ic.Bell, "You are all caught up", "Messages from 9jaRide will show here.")
        else com.ninejaride.core.ui.components.InboxList(vm.inbox, vm::readMessage)
    }
}

/** Shown while the rider owes for a trip the driver says was not paid in cash: what is owed, and a way to pay it in the app. */
@Composable
fun OwedCard(vm: RiderViewModel) {
    if (vm.owed.isEmpty()) return
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.OrangeTint).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Txt("You have an unpaid trip", 15f, 800)
        Txt("Your driver says they were not paid in cash. You cannot request another trip until it is paid. If you already paid the driver, ask them to confirm it in their app.", 12.5f, 500, C.Muted)
        vm.owed.forEach { t ->
            Row(Modifier.fillMaxWidth().padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Txt("Trip ${t.code}", 13.5f, 700, modifier = Modifier.weight(1f))
                Txt(naira(t.amountKobo, true), 14f, 800)
            }
            Btn(if (vm.toppingUp) "Please wait..." else "Pay ${naira(t.amountKobo, true)} now", { vm.payOwed(t) }, Modifier.fillMaxWidth(), enabled = !vm.toppingUp)
        }
    }
}
