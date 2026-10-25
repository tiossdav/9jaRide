package com.ninejaride.core.ui.components

import android.content.Context
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ninejaride.core.ui.theme.C
import com.ninejaride.core.ui.theme.type

/**
 * Whether money is hidden on screen (the eye on a balance). Remembered on the phone, and shared by every balance, so one tap hides them all.
 * Hidden amounts are always four dots, whatever the amount, so nothing about how much it is can be read from the width.
 */
object AmountPrivacy {
    private const val FILE = "amount_privacy"
    private const val KEY = "hidden"
    var hidden by mutableStateOf(false); private set
    private var loaded = false

    fun load(context: Context) {
        if (loaded) return
        loaded = true
        hidden = context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getBoolean(KEY, false)
    }

    fun toggle(context: Context) {
        hidden = !hidden
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putBoolean(KEY, hidden).apply()
    }

    /** The text as it should be shown now: itself, or four dots (with the naira sign kept when it has one, and its plus or minus). */
    fun shown(text: String): String {
        if (!hidden) return text
        val sign = text.firstOrNull()?.takeIf { it == '+' || it == '−' || it == '-' }?.toString() ?: ""
        val naira = if ('₦' in text) "₦ " else ""
        return "$sign$naira••••"
    }
}

/** The text with the naira sign drawn by the phone's own font: the app font draws it with one stroke and the real sign has two. */
fun nairaAnnotated(text: String): AnnotatedString =
    if ('₦' !in text) AnnotatedString(text) else buildAnnotatedString {
        text.forEach { ch -> if (ch == '₦') { pushStyle(SpanStyle(fontFamily = FontFamily.SansSerif)); append(ch); pop() } else append(ch) }
    }

/**
 * An amount on one line, always whole. It is as big as [maxSize] when it fits and gets smaller, down to [minSize], only as far as it needs to, so a
 * balance of 10,000 and one of 10,000,000.00 both sit in the same box without being shortened.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun AmountText(text: String, maxSize: Float, minSize: Float = 12f, weight: Int = 800, color: Color = C.Ink, modifier: Modifier = Modifier) {
    BasicText(
        text = nairaAnnotated(text),
        modifier = modifier,
        style = type(maxSize, weight, color),
        maxLines = 1,
        autoSize = TextAutoSize.StepBased(minFontSize = minSize.sp, maxFontSize = maxSize.sp, stepSize = 0.5.sp),
    )
}

/** The eye beside a balance: hides or shows every amount. */
@Composable
fun EyeButton(tint: Color) {
    val ctx = LocalContext.current
    remember { AmountPrivacy.load(ctx) }
    val hidden = AmountPrivacy.hidden
    Box(Modifier.size(30.dp).clip(CircleShape).tap({ AmountPrivacy.toggle(ctx) }, if (hidden) "Show amounts" else "Hide amounts"), contentAlignment = Alignment.Center) {
        Icon24(if (hidden) Ic.EyeOff else Ic.Eye, tint, 19.dp)
    }
}

/** The notification bell: a round white button, with a red dot while something is unread. */
@Composable
fun BellButton(unread: Boolean, onClick: () -> Unit, size: androidx.compose.ui.unit.Dp = 40.dp) {
    Box(Modifier.size(size)) {
        Box(Modifier.size(size).clip(CircleShape).background(C.Surface).border(1.dp, C.Border, CircleShape).tap(onClick, if (unread) "Notifications, unread" else "Notifications"), contentAlignment = Alignment.Center) {
            Icon24(Ic.Bell, C.Ink, 20.dp)
        }
        if (unread) Box(Modifier.align(Alignment.TopEnd).padding(top = 8.dp, end = 9.dp).size(10.dp).clip(CircleShape).background(C.Red).border(2.dp, C.Surface, CircleShape))
    }
}

/** What sits at the foot of a balance box: the last movement, and the way to all of them. */
class BalanceStrip(val title: String, val amount: String, val onTransactions: () -> Unit)

/**
 * The balance box, for the driver's earnings and the rider's wallet: the label with the eye on the left and the main action on the right, the amount whole
 * below them, a line under it (earned today, spent this month) with small facts at its right, and the last movement with a way to all of them at the foot.
 */
@Composable
fun BalanceCard(
    label: String,
    amount: String,
    actionLabel: String,
    onAction: () -> Unit,
    metaLabel: String? = null,
    metaValue: String? = null,
    facts: List<String> = emptyList(),
    strip: BalanceStrip? = null,
    modifier: Modifier = Modifier,
) {
    val ctx = LocalContext.current
    remember { AmountPrivacy.load(ctx) }
    Column(modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp))) {
        Column(
            Modifier.fillMaxWidth().background(Brush.linearGradient(listOf(Color(0xFF0A4A0A), Color(0xFF148024)))).padding(start = 14.dp, end = 14.dp, top = 12.dp, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Icon24(Ic.ShieldCheck, C.OnGreenMuted, 16.dp)
                Txt(label, 12f, 600, C.OnGreenMuted)
                EyeButton(C.OnGreenMuted)
                Box(Modifier.weight(1f))
                // the plus and the words sit on one line, centred on each other
                Row(
                    Modifier.clip(RoundedCornerShape(999.dp)).background(Color.White.copy(alpha = 0.14f)).border(1.5.dp, Color.White.copy(alpha = 0.7f), RoundedCornerShape(999.dp))
                        .tap(onAction, actionLabel).padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon24(Ic.Plus, Color.White, 14.dp, 2.7f)
                    Txt(actionLabel, 12.5f, 700, Color.White, maxLines = 1)
                }
            }
            AmountText(AmountPrivacy.shown(amount), maxSize = 26f, minSize = 13f, color = Color.White, modifier = Modifier.fillMaxWidth())
            if (metaLabel != null || facts.isNotEmpty()) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (metaLabel != null) Txt(metaLabel, 12f, 600, C.OnGreenMuted, maxLines = 1)
                    if (metaValue != null) Txt(AmountPrivacy.shown(metaValue), 12.5f, 800, Color.White, maxLines = 1)
                    Box(Modifier.weight(1f))
                    facts.forEach { f ->
                        Box(Modifier.clip(RoundedCornerShape(999.dp)).background(Color.White.copy(alpha = 0.14f)).padding(horizontal = 9.dp, vertical = 3.dp)) { Txt(f, 11f, 700, Color.White, maxLines = 1) }
                    }
                }
            }
        }
        if (strip != null) {
            Row(Modifier.fillMaxWidth().background(C.GreenTint).padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.size(20.dp).clip(CircleShape).border(2.dp, C.GreenAccent, CircleShape), contentAlignment = Alignment.Center) { Icon24(Ic.Check, C.GreenAccent, 11.dp, 3f) }
                Txt(strip.title, 12f, 600, modifier = Modifier.weight(1f), maxLines = 1)
                Txt(AmountPrivacy.shown(strip.amount), 12f, 800, C.GreenAccent, maxLines = 1)
                Row(Modifier.clip(RoundedCornerShape(8.dp)).tap(strip.onTransactions, "Transactions"), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    Txt("Transactions", 12f, 700, maxLines = 1)
                    Icon24(Ic.Chevron, C.Ink, 12.dp, 2.4f)
                }
            }
        }
    }
}
