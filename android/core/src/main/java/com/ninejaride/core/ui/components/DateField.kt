package com.ninejaride.core.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.ninejaride.core.ui.theme.C
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.TextStyle
import java.util.Locale

/**
 * The date picker, in the shadcn/ui Date Picker's design: an outline button with a calendar icon that reads "Pick a date" until one is chosen, and a calendar
 * card with the month and year as dropdowns and arrows either side. A date is chosen from the calendar instead of typed, so an impossible date can never be
 * entered. The value is kept as DD/MM/YYYY (empty until chosen). [earliest] and [latest] grey out the days that are not allowed.
 */
@Composable
fun DateField(
    label: String,
    value: String,
    onPick: (String) -> Unit,
    hint: String = "Pick a date",
    earliest: LocalDate? = null,
    latest: LocalDate? = null,
    opensAt: LocalDate = LocalDate.now(),
) {
    var open by remember { mutableStateOf(false) }
    val picked = parseDdMmYyyy(value)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Txt(label, 12.5f, 600, C.Muted)
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(10.dp))
                .tap({ open = true }, if (picked != null) "$label: ${shownDate(picked)}" else "$label: not chosen")
                .padding(horizontal = 14.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon24(Ic.Calendar, C.Muted, 18.dp)
            Txt(if (picked != null) shownDate(picked) else hint, 15f, 500, if (picked == null) C.Muted else C.Ink)
        }
    }
    if (open) {
        CalendarDialog(
            start = (picked ?: opensAt).coerceIn(earliest, latest), selected = picked, earliest = earliest, latest = latest,
            onDismiss = { open = false },
            onPick = { d -> onPick("%02d/%02d/%04d".format(d.dayOfMonth, d.monthValue, d.year)); open = false },
        )
    }
}

private fun parseDdMmYyyy(v: String): LocalDate? = Regex("^([0-9]{2})/([0-9]{2})/([0-9]{4})$").matchEntire(v)?.let {
    runCatching { LocalDate.of(it.groupValues[3].toInt(), it.groupValues[2].toInt(), it.groupValues[1].toInt()) }.getOrNull()
}

private fun shownDate(d: LocalDate) = "${d.dayOfMonth} ${d.month.getDisplayName(TextStyle.FULL, Locale.ENGLISH)} ${d.year}"

private fun LocalDate.coerceIn(lo: LocalDate?, hi: LocalDate?): LocalDate = when {
    lo != null && this.isBefore(lo) -> lo
    hi != null && this.isAfter(hi) -> hi
    else -> this
}

private enum class CalendarView { Days, Months, Years }

@Composable
private fun CalendarDialog(start: LocalDate, selected: LocalDate?, earliest: LocalDate?, latest: LocalDate?, onDismiss: () -> Unit, onPick: (LocalDate) -> Unit) {
    var month by remember { mutableStateOf(YearMonth.from(start)) }
    var view by remember { mutableStateOf(CalendarView.Days) }
    val today = LocalDate.now()
    val firstYear = earliest?.year ?: (today.year - 100)
    val lastYear = latest?.year ?: (today.year + 20)
    val canGoBack = earliest == null || month.atDay(1).isAfter(earliest)
    val canGoForward = latest == null || month.atEndOfMonth().isBefore(latest)

    Dialog(onDismissRequest = onDismiss) {
        Column(
            Modifier.clip(RoundedCornerShape(14.dp)).background(C.Surface).border(1.dp, C.Border, RoundedCornerShape(14.dp)).padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            // the heading: arrows either side, the month and the year as dropdowns between them
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                NavArrow(left = true, enabled = canGoBack && view == CalendarView.Days) { month = month.minusMonths(1) }
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    DropdownLabel(month.month.getDisplayName(TextStyle.SHORT, Locale.ENGLISH), view == CalendarView.Months) { view = if (view == CalendarView.Months) CalendarView.Days else CalendarView.Months }
                    DropdownLabel(month.year.toString(), view == CalendarView.Years) { view = if (view == CalendarView.Years) CalendarView.Days else CalendarView.Years }
                }
                NavArrow(left = false, enabled = canGoForward && view == CalendarView.Days) { month = month.plusMonths(1) }
            }
            when (view) {
                CalendarView.Days -> DaysGrid(month, selected, today, earliest, latest, onPick)
                CalendarView.Months -> Column(Modifier.fillMaxWidth().height(CELL * 7), verticalArrangement = Arrangement.SpaceEvenly) {
                    (1..12).chunked(3).forEach { row ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                            row.forEach { m ->
                                val ym = YearMonth.of(month.year, m)
                                val ok = (earliest == null || !ym.atEndOfMonth().isBefore(earliest)) && (latest == null || !ym.atDay(1).isAfter(latest))
                                Choice(ym.month.getDisplayName(TextStyle.SHORT, Locale.ENGLISH), ym == month, ok, Modifier.width(78.dp)) { month = ym; view = CalendarView.Days }
                            }
                        }
                    }
                }
                CalendarView.Years -> {
                    val years = (firstYear..lastYear).toList()
                    val list = rememberLazyListState()
                    LaunchedEffect(Unit) { list.scrollToItem((years.indexOf(month.year) - 2).coerceAtLeast(0)) }
                    LazyColumn(Modifier.fillMaxWidth().height(CELL * 7), state = list, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        items(years) { y -> Choice(y.toString(), y == month.year, true, Modifier.fillMaxWidth()) { month = YearMonth.of(y, month.monthValue).let { ym -> clampMonth(ym, earliest, latest) }; view = CalendarView.Days } }
                    }
                }
            }
        }
    }
}

private val CELL = 40.dp

private fun clampMonth(ym: YearMonth, earliest: LocalDate?, latest: LocalDate?): YearMonth = when {
    earliest != null && ym.atEndOfMonth().isBefore(earliest) -> YearMonth.from(earliest)
    latest != null && ym.atDay(1).isAfter(latest) -> YearMonth.from(latest)
    else -> ym
}

@Composable
private fun NavArrow(left: Boolean, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.size(32.dp).clip(RoundedCornerShape(8.dp)).then(if (enabled) Modifier.tap(onClick, if (left) "Previous month" else "Next month") else Modifier),
        contentAlignment = Alignment.Center,
    ) { Icon24(Ic.Chevron, if (enabled) C.Ink else C.Disabled, 18.dp, modifier = Modifier.rotate(if (left) 180f else 0f)) }
}

@Composable
private fun DropdownLabel(text: String, expanded: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.clip(RoundedCornerShape(8.dp)).tap(onClick, text).padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Txt(text, 14.5f, 700)
        Icon24(Ic.Chevron, C.Muted, 14.dp, modifier = Modifier.rotate(if (expanded) -90f else 90f))
    }
}

@Composable
private fun Choice(text: String, isSelected: Boolean, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Box(
        modifier.height(CELL).clip(RoundedCornerShape(8.dp)).background(if (isSelected) C.Green else Color.Transparent).then(if (enabled) Modifier.tap(onClick, text) else Modifier),
        contentAlignment = Alignment.Center,
    ) { Txt(text, 14f, if (isSelected) 700 else 500, if (isSelected) Color.White else if (enabled) C.Ink else C.Disabled, align = TextAlign.Center) }
}

@Composable
private fun DaysGrid(month: YearMonth, selected: LocalDate?, today: LocalDate, earliest: LocalDate?, latest: LocalDate?, onPick: (LocalDate) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row {
            listOf("Su", "Mo", "Tu", "We", "Th", "Fr", "Sa").forEach { d -> Box(Modifier.width(CELL), contentAlignment = Alignment.Center) { Txt(d, 12f, 600, C.Muted) } }
        }
        val lead = month.atDay(1).dayOfWeek.value % 7 // Sunday first, as the web calendar has it
        val cells: List<LocalDate?> = List(lead) { null } + (1..month.lengthOfMonth()).map { month.atDay(it) }
        cells.chunked(7).forEach { week ->
            Row {
                (0 until 7).forEach { i ->
                    val d = week.getOrNull(i)
                    Box(Modifier.size(CELL), contentAlignment = Alignment.Center) {
                        if (d != null) {
                            val ok = (earliest == null || !d.isBefore(earliest)) && (latest == null || !d.isAfter(latest))
                            val isSelected = d == selected
                            Box(
                                Modifier.size(36.dp).clip(RoundedCornerShape(8.dp))
                                    .background(if (isSelected) C.Green else if (d == today) C.Raised else Color.Transparent)
                                    .then(if (ok) Modifier.tap({ onPick(d) }, shownDate(d)) else Modifier),
                                contentAlignment = Alignment.Center,
                            ) { Txt(d.dayOfMonth.toString(), 14f, if (isSelected) 700 else 500, if (isSelected) Color.White else if (ok) C.Ink else C.Disabled) }
                        }
                    }
                }
            }
        }
    }
}
