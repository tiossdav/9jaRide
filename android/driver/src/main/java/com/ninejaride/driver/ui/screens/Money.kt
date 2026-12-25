package com.ninejaride.driver.ui.screens

import com.ninejaride.core.ui.components.softScroll
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ninejaride.driver.state.Dest
import com.ninejaride.driver.state.Dialog
import com.ninejaride.driver.state.DriverViewModel
import com.ninejaride.core.format.Kobo
import com.ninejaride.driver.state.TxDirection
import com.ninejaride.core.format.naira
import com.ninejaride.core.format.nairaMinus
import com.ninejaride.core.ui.components.CircleIconButton
import com.ninejaride.core.ui.components.Btn
import com.ninejaride.core.ui.components.BtnKind
import com.ninejaride.core.ui.components.Chip
import com.ninejaride.core.ui.components.Divider
import com.ninejaride.core.ui.components.Gap
import com.ninejaride.core.ui.components.Ic
import com.ninejaride.core.ui.components.Icon24
import com.ninejaride.core.ui.components.LabeledBox
import com.ninejaride.core.ui.components.MenuRow
import com.ninejaride.core.ui.components.MoneyLine
import com.ninejaride.core.ui.components.RoundIconTile
import com.ninejaride.core.ui.components.ScreenHeader
import com.ninejaride.core.ui.components.SheetOverlay
import com.ninejaride.core.ui.components.Tab
import com.ninejaride.core.ui.components.Txt
import com.ninejaride.core.ui.components.tap
import com.ninejaride.core.ui.theme.C
import com.ninejaride.core.ui.theme.type
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val NIGERIA_TIME = ZoneId.of("Africa/Lagos")

@Composable
private fun StatTile(value: String, label: String, modifier: Modifier = Modifier, valueColor: Color = C.Ink) {
    Column(modifier.clip(RoundedCornerShape(16.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(16.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Txt(label, 11f, 600, C.Muted, letterSpacing = 0.8f)
        Txt(value, 18f, 800, valueColor)
    }
}

/**
 * What the driver owes and how it is being paid back. The cash-trip service charge can take the wallet below zero; wallet earnings, top-ups
 * and bonuses that arrive then pay it first, automatically, before anything is theirs to spend.
 */
@Composable
private fun DebtCard(d: com.ninejaride.driver.state.DebtSummary) {
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(if (d.outstandingKobo > 0) C.OrangeTint else Color.White).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Txt(if (d.outstandingKobo > 0) "You owe 9jaRide" else "No debt", 12f, 700, C.Muted, letterSpacing = 0.8f)
        Txt(naira(d.outstandingKobo, d.outstandingKobo % 100L != 0L), 26f, 800, if (d.outstandingKobo > 0) C.Ink else C.Green)
        if (d.outstandingKobo > 0) Txt("Money that reaches your wallet, such as wallet-trip earnings, top-ups and bonuses, pays this off first, automatically.", 12.5f, 500, C.Muted)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f)) { Txt("Total owed", 11f, 500, C.Muted); Txt(naira(d.incurredKobo, d.incurredKobo % 100L != 0L), 14f, 700) }
            Column(Modifier.weight(1f)) { Txt("Paid back", 11f, 500, C.Muted); Txt(naira(d.recoveredKobo, d.recoveredKobo % 100L != 0L), 14f, 700, C.Green) }
        }
        if (d.history.isNotEmpty()) {
            Divider()
            d.history.take(6).forEach { e ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Column(Modifier.weight(1f)) {
                        Txt(e.reason, 13f, 600, maxLines = 1)
                        Txt(e.at + " · still owed " + naira(e.debtAfterKobo, e.debtAfterKobo % 100L != 0L), 11.5f, 500, C.Muted, maxLines = 1)
                    }
                    Txt((if (e.debtChangeKobo < 0) "- " else "+ ") + naira(Math.abs(e.debtChangeKobo), Math.abs(e.debtChangeKobo) % 100L != 0L), 13f, 700, if (e.debtChangeKobo < 0) C.Green else C.Ink)
                }
            }
        }
    }
}

/**
 * The driver's vehicle payment savings ("My Car, Payment in Progress"): money set aside from trip earnings toward what is still owed on their car.
 * It is shown apart from the wallet on purpose: it cannot be spent or withdrawn. Every figure comes from the server.
 */
@Composable
private fun VehicleSavingsCard(vm: DriverViewModel, s: com.ninejaride.driver.state.VehicleSavings) {
    val status = when (s.status) { "active" -> "Saving"; "awaiting_agreement" -> "Needs your acceptance"; "suspended" -> "Suspended"; "completed" -> "Completed"; else -> "Cancelled" }
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Txt("VEHICLE PAYMENT SAVINGS", 12f, 700, C.Muted, Modifier.weight(1f), letterSpacing = 0.8f)
            Txt(status, 12f, 700, if (s.status == "completed") C.Green else C.Muted)
        }
        Txt(naira(s.savedKobo, s.savedKobo % 100L != 0L), 26f, 800, C.Green)
        Txt("saved toward your vehicle", 12.5f, 500, C.Muted)
        Box(Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(999.dp)).background(C.Raised)) {
            Box(Modifier.fillMaxWidth((s.percentPaid / 100f).coerceIn(0f, 1f)).height(8.dp).background(C.Green))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f)) { Txt("Owed when approved", 11f, 500, C.Muted); Txt(naira(s.outstandingKobo, s.outstandingKobo % 100L != 0L), 14f, 700) }
            Column(Modifier.weight(1f)) { Txt("Remaining", 11f, 500, C.Muted); Txt(naira(s.remainingKobo, s.remainingKobo % 100L != 0L), 14f, 700) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f)) { Txt("Share of each trip", 11f, 500, C.Muted); Txt((if (s.percent % 1.0 == 0.0) s.percent.toInt().toString() else s.percent.toString()) + "%", 14f, 700) }
            Column(Modifier.weight(1f)) { Txt("Paid so far", 11f, 500, C.Muted); Txt("${s.percentPaid}%", 14f, 700) }
        }
        if (s.status == "active" || s.status == "awaiting_agreement" || s.status == "suspended") {
            // the driver changes their own share: a whole percent, held to the approved limits by the server, which says so in plain words when it is outside them
            var editing by remember { mutableStateOf(false) }
            var text by remember { mutableStateOf("") }
            if (editing) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    com.ninejaride.core.ui.components.InputField("New share of each trip (%)", text, { text = it.filter(Char::isDigit).take(2) }, "20", keyboard = KeyboardType.Number)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Btn("Cancel", { editing = false; vm.savingsError = null }, Modifier.weight(1f), kind = BtnKind.Outline, height = 44.dp, size = 14f)
                        Btn("Save", {
                            val n = text.toIntOrNull() ?: return@Btn
                            vm.confirm("Change your share to $n%?", "From your next trip, $n% of your net earnings is set aside toward your vehicle. Trips already done are not changed. By saying yes you agree to this share.", "Yes, I agree") { vm.changeVehicleShare(n) { ok -> if (ok) editing = false } }
                        }, Modifier.weight(1f), height = 44.dp, size = 14f)
                    }
                    vm.savingsError?.let { Txt(it, 12.5f, 600, C.RedText) }
                }
            } else Btn("Change my share", { text = Math.round(s.percent).toInt().toString(); editing = true }, Modifier.fillMaxWidth(), kind = BtnKind.Outline, height = 40.dp, size = 13.5f)
        }
        Txt(s.explanation.ifBlank { "This is money set aside from your trip earnings toward your vehicle. It is kept apart from your wallet: you cannot spend or withdraw it." }, 12.5f, 500, C.Muted)
        if (s.needsAgreement) {
            Txt("The terms of your plan were set or changed. Nothing is set aside from your trips until you accept them.", 12.5f, 600, C.Ink)
            Btn("Accept the terms", { vm.acceptSavingsTerms() }, Modifier.fillMaxWidth(), height = 44.dp, size = 14f)
            vm.savingsError?.let { Txt(it, 12.5f, 600, C.Red) }
        }
        if (s.contributions.isNotEmpty()) {
            Divider()
            // the trips that added to the savings sit in a drop-down, closed to begin with, so the card stays short
            var open by remember { mutableStateOf(false) }
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Raised).tap({ open = !open }, if (open) "Hide the trips that added to your savings" else "Show the trips that added to your savings")
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Txt("Trips that added to your savings", 14f, 700)
                    Txt(if (s.contributions.size == 1) "1 trip" else "${s.contributions.take(10).size} trips", 11.5f, 500, C.Muted)
                }
                Icon24(if (open) Ic.ArrowUpIos else Ic.ArrowDownIos, C.Muted, 18.dp, 2.4f)
            }
            if (open) Txt("Each trip used the share that was set when it was made, so it can differ from the share now.", 11.5f, 500, C.Muted)
            if (open) s.contributions.take(10).forEach { c ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Column(Modifier.weight(1f)) {
                        Txt("Trip ${c.tripCode}", 13f, 600, maxLines = 1)
                        Txt(c.at + " · " + (if (c.percent % 1.0 == 0.0) c.percent.toInt().toString() else c.percent.toString()) + "% · still to pay " + naira(c.remainingAfterKobo, c.remainingAfterKobo % 100L != 0L), 11.5f, 500, C.Muted, maxLines = 1)
                    }
                    Txt("+ " + naira(c.amountKobo, c.amountKobo % 100L != 0L), 13f, 700, C.Green)
                }
            }
        }
    }
}

/** E1: wallet, overview and the way into daily earnings and payouts. */
@Composable
fun EarningsScreen(vm: DriverViewModel) {
    val gross = vm.trips.sumOf { it.receipt.total }
    val last = vm.transactions.firstOrNull()
    val money = com.ninejaride.core.ui.components.AmountPrivacy
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().statusBarsPadding().padding(start = 18.dp, end = 18.dp, top = 18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // who, help and the bell
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                com.ninejaride.core.ui.components.Avatar(vm.profile.name.take(1), 40.dp, 16f, photo = vm.photo)
                Column(Modifier.weight(1f)) {
                    Txt("Hi, " + vm.profile.name.substringBefore(' '), 15f, 800, maxLines = 1)
                    Txt("Earnings and wallet", 11.5f, 500, C.Muted)
                }
                com.ninejaride.core.ui.components.CircleIconButton(Ic.Headset, "Help", { vm.push(Dest.Help) }, 40.dp)
                com.ninejaride.core.ui.components.BellButton(vm.unreadMessages > 0, { vm.push(Dest.Inbox) })
            }

            Column(Modifier.weight(1f).softScroll().padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // the balance box: Available and the eye on the left, Fund wallet on the right, the amount whole below, then earned today, and the last movement
            if (!vm.moneyLoad.loaded && !vm.demo) com.ninejaride.core.ui.components.SkeletonBox(Modifier.fillMaxWidth().height(168.dp), RoundedCornerShape(24.dp))
            else com.ninejaride.core.ui.components.BalanceCard(
                label = "Available",
                amount = naira(vm.walletKobo, true),
                actionLabel = "Fund wallet",
                onAction = { vm.push(Dest.FundWallet) },
                metaLabel = "Earned today",
                metaValue = naira(vm.earningsKobo),
                facts = listOf(if (vm.tripsToday == 1) "1 trip" else "${vm.tripsToday} trips"),
                strip = last?.let { t ->
                    com.ninejaride.core.ui.components.BalanceStrip(t.title, (if (t.direction == TxDirection.In) "+" else "−") + naira(t.amount, true)) { vm.push(Dest.Transactions) }
                },
            )

            // only what matters now
            if (vm.walletKobo < 0) {
                SmartNote(Ic.Warning, "Wallet owes ${money.shown(naira(-vm.walletKobo))}. Top up to go online.", "Top up", { vm.push(Dest.FundWallet) }, warn = true)
            }

            // quick actions
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(16.dp)).padding(vertical = 12.dp, horizontal = 6.dp)) {
                QuickTile(Ic.Bank, "Payout", Modifier.weight(1f)) { vm.push(Dest.Payout) }
                QuickTile(Ic.Wallet, "Fund wallet", Modifier.weight(1f)) { vm.push(Dest.FundWallet) }
                QuickTile(Ic.Calendar, "Daily", Modifier.weight(1f)) { vm.push(Dest.DailyEarnings) }
                QuickTile(Ic.Gift, "Bonus", Modifier.weight(1f)) { vm.push(Dest.Bonus) }
            }

            // the four figures in one box; each one fits its tile whatever the amount
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(16.dp)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Txt("Earnings overview", 14f, 800, modifier = Modifier.weight(1f))
                    Row(
                        Modifier.clip(RoundedCornerShape(999.dp)).background(C.Raised).border(1.dp, C.Border, RoundedCornerShape(999.dp)).tap({ vm.dialog = Dialog.DateFilter }, "Filter by date").padding(horizontal = 11.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Txt(vm.filterLabel ?: "Filter", 12f, 700, maxLines = 1)
                        Icon24(Ic.ArrowDownIos, C.Ink, 12.dp, 2.6f)
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FigureTile("REVENUE", money.shown(naira(gross)), Modifier.weight(1f))
                    FigureTile("TRIPS DONE", vm.trips.size.toString(), Modifier.weight(1f))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FigureTile("BONUS", money.shown(naira(vm.bonusKobo)), Modifier.weight(1f))
                    FigureTile("PENDING", money.shown(naira(0)), Modifier.weight(1f))
                }
            }

            vm.vehicleSavings?.let { VehicleSavingsCard(vm, it) }
            vm.debt?.takeIf { it.outstandingKobo > 0 || it.history.isNotEmpty() }?.let { DebtCard(it) }
            MenuRow(Ic.Calendar, "Daily earnings", "Breakdown of settled trips", { vm.push(Dest.DailyEarnings) })
            MenuRow(Ic.Bank, "Payout history", "Your payouts and the next one", { vm.push(Dest.Payout) })
        }
        }
    }
}

/** A short line that matters now, with the one action that answers it. */
@Composable
private fun SmartNote(icon: List<String>, text: String, action: String, onAction: () -> Unit, warn: Boolean) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(if (warn) C.OrangeTint else C.Surface).border(1.dp, if (warn) C.Orange.copy(alpha = 0.4f) else C.Border, RoundedCornerShape(14.dp)).padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(28.dp).clip(CircleShape).background(if (warn) C.OrangeTint else C.GreenTint), contentAlignment = Alignment.Center) { Icon24(icon, if (warn) C.Orange else C.GreenAccent, 15.dp, 2.2f) }
        Txt(text, 12f, 600, modifier = Modifier.weight(1f))
        Box(Modifier.clip(RoundedCornerShape(10.dp)).background(if (warn) C.Orange else C.Green).tap(onAction, action).padding(horizontal = 11.dp, vertical = 7.dp)) { Txt(action, 12f, 700, Color.White, maxLines = 1) }
    }
}

@Composable
private fun QuickTile(icon: List<String>, label: String, modifier: Modifier, onClick: () -> Unit) {
    Column(modifier.clip(RoundedCornerShape(14.dp)).tap(onClick, label), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(46.dp).clip(RoundedCornerShape(14.dp)).background(C.GreenTint), contentAlignment = Alignment.Center) { Icon24(icon, C.GreenAccent, 23.dp) }
        Txt(label, 11.5f, 700, maxLines = 1)
    }
}

/** One of the four figures: its label, and the amount at its largest that still fits the tile without being shortened. */
@Composable
private fun FigureTile(label: String, value: String, modifier: Modifier) {
    Column(modifier.clip(RoundedCornerShape(12.dp)).background(C.Raised).padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Txt(label, 10f, 700, C.Muted, letterSpacing = 0.6f)
        com.ninejaride.core.ui.components.AmountText(value, maxSize = 16f, minSize = 10f, modifier = Modifier.fillMaxWidth())
    }
}

@Composable
fun DateFilterSheet(vm: DriverViewModel) {
    var month by remember { mutableStateOf(YearMonth.now(NIGERIA_TIME)) }
    var start by remember { mutableStateOf<LocalDate?>(vm.filterStart) }
    var end by remember { mutableStateOf<LocalDate?>(vm.filterEnd) }
    val fmt = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
    SheetOverlay(onDismiss = { vm.dialog = null }) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt("Filter by date", 18f, 800)
            Txt("Pick a start and end date for the overview", 13f, 500, C.Muted)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            DateBox("START DATE", start?.format(fmt) ?: "Select", Modifier.weight(1f), start == null || end != null)
            DateBox("END DATE", end?.format(fmt) ?: "Select", Modifier.weight(1f), start != null && end == null)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Txt(month.month.getDisplayName(java.time.format.TextStyle.FULL, Locale.ENGLISH), 16f, 800)
                Txt("${month.year}", 12.5f, 500, C.Muted)
            }
            Box(Modifier.size(38.dp).clip(CircleShape).border(1.dp, C.Border, CircleShape).tap({ month = month.minusMonths(1) }, "Previous month"), contentAlignment = Alignment.Center) { Icon24(Ic.Back, C.Ink, 18.dp) }
            Box(Modifier.width(8.dp))
            Box(Modifier.size(38.dp).clip(CircleShape).border(1.dp, C.Border, CircleShape).tap({ month = month.plusMonths(1) }, "Next month"), contentAlignment = Alignment.Center) { Icon24(Ic.Chevron, C.Ink, 18.dp) }
        }
        Row { listOf("S", "M", "T", "W", "T", "F", "S").forEach { Txt(it, 12f, 600, C.Muted, Modifier.weight(1f), align = TextAlign.Center) } }
        val first = month.atDay(1)
        val offset = first.dayOfWeek.value % 7 // Sunday first
        val cells = offset + month.lengthOfMonth()
        val rows = (cells + 6) / 7
        for (r in 0 until rows) {
            Row {
                for (c in 0 until 7) {
                    val dayNum = r * 7 + c - offset + 1
                    Box(Modifier.weight(1f).aspectRatio(1f).padding(2.dp), contentAlignment = Alignment.Center) {
                        if (dayNum in 1..month.lengthOfMonth()) {
                            val d = month.atDay(dayNum)
                            val inRange = start != null && end != null && !d.isBefore(start) && !d.isAfter(end)
                            val edge = d == start || d == end
                            Box(
                                Modifier.fillMaxSize().clip(CircleShape).background(if (edge) C.Green else if (inRange) C.GreenTint else Color.Transparent)
                                    .tap({
                                        if (start == null || end != null) { start = d; end = null }
                                        else if (d.isBefore(start)) { start = d } else { end = d }
                                    }, "$dayNum"),
                                contentAlignment = Alignment.Center,
                            ) { Txt("$dayNum", 13.5f, 600, if (edge) Color.White else C.Ink) }
                        }
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn("Reset", { start = null; end = null; vm.setFilter(null, null); vm.dialog = null }, Modifier.weight(1f), kind = BtnKind.Outline)
            Btn("Apply", { vm.setFilter(start, end); vm.dialog = null }, Modifier.weight(1f), enabled = start != null && end != null)
        }
    }
}

@Composable
private fun DateBox(label: String, value: String, modifier: Modifier, active: Boolean) {
    Column(
        modifier.clip(RoundedCornerShape(14.dp)).background(C.Surface).border(1.5.dp, if (active) C.GreenAccent else C.Border, RoundedCornerShape(14.dp)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Txt(label, 10.5f, 600, C.Muted, letterSpacing = 1f)
        Txt(value, 14.5f, 700, if (value == "Select") C.Faint else C.Ink)
    }
}

/** D10: one chosen day's money (Nigeria time), worked out by the server. The day is picked on a calendar. */
@Composable
fun DailyEarningsScreen(vm: DriverViewModel) {
    val today = LocalDate.now(NIGERIA_TIME)
    var picking by remember { mutableStateOf(false) }
    androidx.compose.runtime.LaunchedEffect(Unit) { if (vm.earningsDay == null) vm.showEarningsDay(today) }
    val day = vm.earningsDay ?: today
    val d = vm.dayEarnings
    fun line(r: com.ninejaride.driver.state.DayRow): String = when (r.kind) {
        "minus" -> nairaMinus(r.amountKobo)
        "plus" -> "+" + naira(r.amountKobo, true)
        else -> naira(r.amountKobo, true)
    }
    Box(Modifier.fillMaxSize().background(C.Bg)) {
        Column(Modifier.fillMaxSize()) {
            ScreenHeader("Daily earnings", "Nigeria time", vm::pop)
            Column(Modifier.weight(1f).softScroll().padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 36.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(14.dp)).tap({ picking = true }, "Choose a day").padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Txt("Day", 11.5f, 600, C.Muted)
                        Txt((if (day == today) "Today · " else "") + day.format(DateTimeFormatter.ofPattern("EEE d MMM yyyy", Locale.ENGLISH)), 15f, 700)
                    }
                    Icon24(Ic.Calendar, C.GreenAccent, 20.dp)
                }
                when {
                    d == null -> Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) { // asked again by itself until it arrives
                        com.ninejaride.core.ui.components.SkeletonBox(Modifier.fillMaxWidth().height(118.dp), RoundedCornerShape(22.dp))
                        com.ninejaride.core.ui.components.SkeletonCard(lines = 4)
                    }
                    else -> {
                        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(C.Green).padding(18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Txt("You earned", 13f, 500, C.OnGreenMuted)
                            Txt(naira(d.earnedKobo), 38f, 800, Color.White)
                            Txt("${d.trips} trip${if (d.trips == 1) "" else "s"} · Cash ${naira(d.cashKobo)} · Wallet ${naira(d.walletKobo)}", 12.5f, 500, C.OnGreenMuted)
                        }
                        if (d.trips == 0) Txt("No trips on this day.", 14f, 600, C.Muted, Modifier.padding(top = 4.dp))
                        else {
                            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(16.dp)) {
                                d.breakdown.forEach { r ->
                                    if (r.kind == "total") Divider()
                                    Box(Modifier.padding(vertical = 9.dp)) { MoneyLine(r.label, line(r), bold = r.kind == "total", labelColor = C.Ink) }
                                }
                            }
                            if (d.hand.isNotEmpty()) Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(16.dp)) {
                                d.hand.forEach { r ->
                                    val red = r.kind == "minus"
                                    Box(Modifier.padding(vertical = 6.dp)) { MoneyLine(r.label, line(r), amountColor = if (red) C.RedText else C.Ink, labelColor = if (red) C.RedText else C.Ink) }
                                }
                            }
                        }
                    }
                }
            }
        }
        if (picking) DayCalendarSheet(day, today, onPick = { picking = false; if (it != day) vm.showEarningsDay(it) }, onDismiss = { picking = false })
    }
}

/** A month calendar for choosing the day. Days that have not happened yet cannot be chosen. */
@Composable
private fun DayCalendarSheet(selected: LocalDate, today: LocalDate, onPick: (LocalDate) -> Unit, onDismiss: () -> Unit) {
    var month by remember { mutableStateOf(java.time.YearMonth.from(selected)) }
    val thisMonth = java.time.YearMonth.from(today)
    SheetOverlay(onDismiss = onDismiss) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            CircleIconButton(Ic.Back, "Previous month", { month = month.minusMonths(1) }, 38.dp)
            Txt(month.format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.ENGLISH)), 16f, 800, modifier = Modifier.weight(1f), align = TextAlign.Center)
            Box(Modifier.alpha(if (month < thisMonth) 1f else 0.3f)) { CircleIconButton(Ic.Chevron, "Next month", { if (month < thisMonth) month = month.plusMonths(1) }, 38.dp) }
        }
        Row(Modifier.fillMaxWidth()) {
            listOf("M", "T", "W", "T", "F", "S", "S").forEach { Txt(it, 12f, 700, C.Muted, Modifier.weight(1f), align = TextAlign.Center) }
        }
        val blanks = month.atDay(1).dayOfWeek.value - 1
        val cells: List<LocalDate?> = List(blanks) { null } + (1..month.lengthOfMonth()).map { month.atDay(it) }
        cells.chunked(7).forEach { week ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                (week + List(7 - week.size) { null }).forEach { c ->
                    if (c == null) Box(Modifier.weight(1f).aspectRatio(1f)) else {
                        val future = c.isAfter(today)
                        val on = c == selected
                        Box(
                            Modifier.weight(1f).aspectRatio(1f).clip(CircleShape).background(if (on) C.Green else Color.Transparent)
                                .border(if (c == today && !on) 1.5.dp else 0.dp, if (c == today && !on) C.GreenAccent else Color.Transparent, CircleShape)
                                .let { if (future) it else it.tap({ onPick(c) }, c.format(DateTimeFormatter.ofPattern("d MMMM", Locale.ENGLISH))) },
                            contentAlignment = Alignment.Center,
                        ) { Txt(c.dayOfMonth.toString(), 14f, if (on) 800 else 600, if (on) Color.White else if (future) C.Faint else C.Ink, align = TextAlign.Center) }
                    }
                }
            }
        }
    }
}

/** E4: automatic payouts. Only wallet earnings count; cash stays with the driver. */
@Composable
fun PayoutScreen(vm: DriverViewModel) {
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        ScreenHeader("Payout", "Paid out automatically to your bank", vm::pop)
        Column(Modifier.weight(1f).softScroll().padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 36.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(C.Green).padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Txt("Next payout balance", 13f, 500, C.OnGreenMuted)
                Txt(naira(vm.payoutAvailable?.payable ?: 0L), 38f, 800, Color.White)
                Txt("Paid out automatically once wallet earnings reach ₦5,000", 12.5f, 500, C.OnGreenMuted)
                vm.payoutAvailable?.takeIf { it.keptForFees > 0 }?.let { Txt("${naira(it.keptForFees)} you topped up stays in your wallet for cash-trip fees", 12.5f, 500, C.OnGreenMuted) }
                vm.payoutAvailable?.takeIf { it.owed > 0 }?.let { Txt("You owe ${naira(it.owed)} in cash-trip fees. Top up to clear it.", 12.5f, 600, Color.White) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                StatTile(naira(0), "IN PROGRESS", Modifier.weight(1f))
                StatTile(naira(vm.payouts.sumOf { it.amount }), "TOTAL PAID", Modifier.weight(1f))
            }
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(14.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                RoundIconTile(Ic.Bank, C.GreenAccent, C.GreenTint, 42.dp, round = false, iconSize = 20.dp)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Txt("Bank account", 15f, 700)
                    val b = vm.profile.bank
                    Txt(if (b == null) "Not added yet" else "${b.bank} · ${b.number.takeLast(4).padStart(10, '*')}", 12.5f, 500, C.Muted)
                }
                Btn(if (vm.profile.bank == null) "Add" else "Change", { vm.push(Dest.BankAccountForm) }, Modifier.width(78.dp), height = 38.dp, size = 13.5f)
            }
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color.White.copy(alpha = 0.6f)).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon24(Ic.Wallet, C.Muted, 18.dp)
                Txt("Cash you collect from riders stays with you. Only wallet-trip earnings are paid out.", 12.5f, 500, C.Muted, Modifier.weight(1f))
            }
            if (vm.payouts.isEmpty()) {
                Column(Modifier.fillMaxWidth().padding(top = 28.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.size(72.dp).clip(CircleShape).background(C.Surface), contentAlignment = Alignment.Center) { Icon24(Ic.Bank, C.Faint, 30.dp) }
                    Txt("No payouts yet", 16f, 700)
                    Txt("Your payouts will show here.", 13f, 500, C.Muted)
                }
            } else {
                vm.payouts.forEach { p ->
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(16.dp)).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { Txt(naira(p.amount), 15f, 700); Txt(p.whenText, 12.5f, 500, C.Muted) }
                        Chip(p.status)
                    }
                }
            }
        }
    }
}

private val BANKS = listOf(
    "Access Bank", "Fidelity Bank", "First Bank", "FCMB", "GTBank", "Kuda", "Moniepoint", "Opay", "PalmPay",
    "Polaris Bank", "Stanbic IBTC", "Sterling Bank", "UBA", "Union Bank", "Wema Bank", "Zenith Bank",
)

/** D09. The account name comes back from the bank and is shown to the driver to confirm; they cannot type it. */
@Composable
fun BankAccountScreen(vm: DriverViewModel) {
    var bank by remember { mutableStateOf(vm.profile.bank?.bank ?: "") }
    var number by remember { mutableStateOf(vm.profile.bank?.number ?: "") }
    var picking by remember { mutableStateOf(false) }
    val nameShown = if (number.length == 10 && bank.isNotEmpty()) vm.profile.name.uppercase() else null
    Box(Modifier.fillMaxSize().background(C.Bg)) {
        Column(Modifier.fillMaxSize()) {
            ScreenHeader("Payout bank account", "Where we send your earnings", vm::pop)
            Column(Modifier.weight(1f).softScroll().padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 36.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Column(Modifier.tap({ picking = true }, "Select bank")) {
                    LabeledBox("Bank", bank.ifEmpty { "Select your bank" }, if (bank.isEmpty()) C.Faint else C.Ink) { Icon24(Ic.Chevron, C.Faint, 18.dp) }
                }
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Txt("Account number", 12.5f, 600, C.Muted)
                    BasicTextField(
                        value = number,
                        onValueChange = { number = it.filter(Char::isDigit).take(10) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        textStyle = type(15f, 500, C.Ink),
                        modifier = Modifier.fillMaxWidth(),
                        decorationBox = { inner ->
                            Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(14.dp)).padding(horizontal = 16.dp, vertical = 15.dp)) {
                                if (number.isEmpty()) Txt("0123456789", 15f, 500, C.Disabled)
                                inner()
                            }
                        },
                    )
                }
                LabeledBox("Account name", nameShown ?: "Shown after we check your account", if (nameShown == null) C.Faint else C.Ink) {
                    if (nameShown != null) Icon24(Ic.Check, C.GreenAccent, 20.dp, 2.4f)
                }
                Txt("Wallet earnings of ₦5,000 or more are paid out automatically. Cash you collect stays with you.", 12.5f, 500, C.Muted)
            }
            Box(Modifier.padding(horizontal = 20.dp).navigationBarsPadding().padding(bottom = 20.dp)) {
                Btn("Save bank account", { vm.confirm("Save this bank account?", "Your payouts will go to this account. Check the name shown is yours.", "Yes, save", false) { vm.saveBank(bank, number) } }, Modifier.fillMaxWidth(), enabled = nameShown != null)
            }
        }
        if (picking) {
            SheetOverlay(onDismiss = { picking = false }) {
                Txt("Select your bank", 18f, 800)
                LazyColumn(Modifier.height(380.dp)) {
                    items(BANKS) { b ->
                        Row(Modifier.fillMaxWidth().tap({ bank = b; picking = false }, b).padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                            Txt(b, 15f, 600, modifier = Modifier.weight(1f))
                            if (b == bank) Icon24(Ic.Check, C.GreenAccent, 20.dp, 2.4f)
                        }
                        Divider()
                    }
                }
            }
        }
    }
}

/** E5. */
@Composable
fun TransactionsScreen(vm: DriverViewModel) {
    var filter by remember { mutableStateOf("All") }
    val inflow = vm.transactions.filter { it.direction == TxDirection.In }.sumOf { it.amount }
    val outflow = vm.transactions.filter { it.direction == TxDirection.Out }.sumOf { it.amount }
    val shown = vm.transactions.filter { filter == "All" || (filter == "Inflow") == (it.direction == TxDirection.In) }
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        ScreenHeader("Transactions", null, vm::pop)
        Column(Modifier.weight(1f).softScroll().padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 36.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Column(Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(16.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Icon24(Ic.ArrowDown, C.GreenAccent, 16.dp); Txt("INFLOW", 11f, 600, C.Muted, letterSpacing = 0.8f) }
                    Txt(naira(inflow), 18f, 800)
                }
                Column(Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(16.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Icon24(Ic.ArrowUp, C.Orange, 16.dp); Txt("OUTFLOW", 11f, 600, C.Muted, letterSpacing = 0.8f) }
                    Txt(naira(outflow), 18f, 800)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("All", "Inflow", "Outflow").forEach { f ->
                    val on = f == filter
                    Box(Modifier.clip(RoundedCornerShape(999.dp)).background(if (on) C.Green else Color.White).border(1.dp, if (on) C.Green else C.Border, RoundedCornerShape(999.dp)).tap({ filter = f }, f).padding(horizontal = 14.dp, vertical = 7.dp)) {
                        Txt(f, 13f, 600, if (on) Color.White else C.Ink)
                    }
                }
            }
            Txt("HISTORY", 12f, 600, C.Muted, letterSpacing = 1f)
            if (shown.isEmpty() && !vm.moneyLoad.loaded) com.ninejaride.core.ui.components.SkeletonList(rows = 5)
            else if (shown.isEmpty()) {
                Column(Modifier.fillMaxWidth().padding(top = 30.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.size(72.dp).clip(CircleShape).background(C.Surface), contentAlignment = Alignment.Center) { Icon24(Ic.Wallet, C.Faint, 30.dp) }
                    Txt("No transactions yet", 15f, 700, C.Muted)
                }
            } else shown.forEach { t ->
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(16.dp)).padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    RoundIconTile(if (t.direction == TxDirection.In) Ic.ArrowDown else Ic.ArrowUp, if (t.direction == TxDirection.In) C.GreenAccent else C.Orange, if (t.direction == TxDirection.In) C.GreenTint else C.OrangeTint, 40.dp, iconSize = 18.dp)
                    Column(Modifier.weight(1f)) { Txt(t.title, 14f, 700); Txt(t.whenText, 12f, 500, C.Muted) }
                    Txt((if (t.direction == TxDirection.In) "+" else "−") + naira(t.amount, true), 14.5f, 800, if (t.direction == TxDirection.In) C.GreenAccent else C.Ink)
                }
            }
        }
    }
}

/** E6 then top-up. In the demo, paying needs a verified email; for real, Paystack takes the payment and the server credits the wallet. */
@Composable
fun FundWalletScreen(vm: DriverViewModel) {
    val debt: Kobo = if (vm.walletKobo < 0) -vm.walletKobo else 0
    val presets = listOf(100_000L, 200_000L, 500_000L, 1_000_000L, 2_000_000L)
    var amountText by remember { mutableStateOf((maxOf(if (debt > 0) ((debt + 9_999) / 10_000) * 10_000 else 100_000L, com.ninejaride.core.format.MIN_TOPUP_KOBO) / 100).toString()) }
    val typed = com.ninejaride.core.format.nairaTextToKobo(amountText)
    val amount: Kobo = typed ?: 0
    val problem = com.ninejaride.core.format.topUpProblem(typed)
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        ScreenHeader("Fund wallet", null, vm::pop)
        Column(Modifier.weight(1f).softScroll().padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 36.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            if (vm.demo && !vm.profile.emailVerified) {
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(18.dp)).padding(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.size(64.dp).clip(CircleShape).background(C.GreenTint), contentAlignment = Alignment.Center) { Icon24(Ic.Mail, C.GreenAccent, 28.dp) }
                    Txt("Verify your email first", 18f, 800, align = TextAlign.Center)
                    Txt("We need a verified email to start a payment and send your receipt.", 13.5f, 500, C.Muted, align = TextAlign.Center)
                }
                LabeledBox("Email address", vm.profile.email) { Chip("Unverified", C.Orange, C.OrangeTint) }
                if (!vm.emailSent) Btn("Send verification email", vm::sendVerificationEmail, Modifier.fillMaxWidth())
                else {
                    Txt("Open the link in your email, then come back here.", 13f, 500, C.Muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                    if (vm.demo) Btn("Demo: I opened the link", vm::emailVerifiedNow, Modifier.fillMaxWidth(), kind = BtnKind.Outline)
                }
                Btn("Back to earnings", vm::pop, Modifier.fillMaxWidth(), kind = BtnKind.Outline)
            } else {
                if (debt > 0) {
                    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(C.OrangeTint).padding(14.dp)) {
                        Txt("Your wallet is ${naira(vm.walletKobo)}. Top up at least ${naira(debt)} to go online.", 13.5f, 600, C.Ink)
                    }
                }
                Txt("Amount", 12.5f, 600, C.Muted)
                presets.chunked(3).forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        row.forEach { p ->
                            val on = p == typed
                            Box(
                                Modifier.weight(1f).height(52.dp).clip(RoundedCornerShape(14.dp)).background(if (on) C.GreenTint else Color.White)
                                    .border(1.5.dp, if (on) C.GreenAccent else C.Border, RoundedCornerShape(14.dp)).tap({ amountText = (p / 100).toString() }, naira(p)),
                                contentAlignment = Alignment.Center,
                            ) { Txt(naira(p), 15f, 700, if (on) C.Green else C.Ink) }
                        }
                        repeat(3 - row.size) { Box(Modifier.weight(1f)) }
                    }
                }
                com.ninejaride.core.ui.components.InputField(
                    "Or enter any amount (naira)", amountText, { amountText = it }, "Enter an amount, at least 1,000",
                    keyboard = androidx.compose.ui.text.input.KeyboardType.Number, helper = "At least ${naira(com.ninejaride.core.format.MIN_TOPUP_KOBO)}.",
                    format = { v -> v.filter { c -> c.isDigit() }.take(9) }, money = true, error = problem,
                )
                Txt("You pay with your card or bank transfer on a secure Paystack page, inside this app.", 12.5f, 500, C.Muted)
            }
        }
        if (!vm.demo || vm.profile.emailVerified) {
            Box(Modifier.padding(horizontal = 20.dp).navigationBarsPadding().padding(bottom = 20.dp)) {
                Btn("Pay ${naira(amount)}", { vm.confirm("Pay ${naira(amount)}?", "This amount is added to your wallet to cover what you owe.", "Yes, pay", false) { vm.topUp(amount) } }, Modifier.fillMaxWidth(), enabled = com.ninejaride.core.format.topUpAllowed(typed) && amount >= debt)
            }
        }
    }
}
