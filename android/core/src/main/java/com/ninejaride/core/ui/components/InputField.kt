package com.ninejaride.core.ui.components

import androidx.compose.foundation.layout.size
import androidx.compose.animation.core.animateFloat
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ninejaride.core.ui.theme.C
import com.ninejaride.core.ui.theme.type

/** A labelled single-line text box in the apps' style. Shared by the sign-up and onboarding forms. */
@Composable
fun InputField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    hint: String,
    keyboard: KeyboardType = KeyboardType.Text,
    helper: String? = null,
    /** Tidies what was typed before it is stored, for example dates that get their slashes by themselves. */
    format: (String) -> String = { it },
    /** Shows a Nigerian mobile number as 0803 000 0010 while only the digits are stored. */
    phone: Boolean = false,
    /** A number plate: capitals and digits are stored, and it is shown with its dash (KJA-482AB) without the cursor ever moving. */
    plate: Boolean = false,
    /** What is wrong with this field, shown in red right under it. Everything else the person typed is left alone. */
    error: String? = null,
    /** An amount of naira: shown with thousands separators as it is typed (1000 becomes 1,000), stored as plain digits. See [MoneyTransformation]. */
    money: Boolean = false,
    /** Not editable: drawn flat and dimmed, and says why when [helper] is given. */
    enabled: Boolean = true,
    /** Editable by nobody here but still readable and selectable: drawn with a dashed-look flat border. */
    readOnly: Boolean = false,
    /** Which letters the keyboard starts in capitals (the text is also corrected as it is typed, for keyboards that ignore the hint, and for pasted text). Left out: each word for ordinary text (names, addresses), nothing for emails, passwords, numbers and plates. */
    capitalization: KeyboardCapitalization? = null,
    /** The live check of a number against other people's (NIN, licence): a spinner while it asks, a green tick when it is free, a red cross when it is taken. Left out: nothing is shown. */
    status: FieldCheck? = null,
) {
    val caps = capitalization ?: if (keyboard == KeyboardType.Text && !phone && !plate && !money) KeyboardCapitalization.Words else KeyboardCapitalization.None
    var focused by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Txt(label, 12.5f, 600, C.Muted)
        BasicTextField(
            value = value, onValueChange = { onChange(if (plate) com.ninejaride.core.format.normalizePlate(it) else if (caps == KeyboardCapitalization.Words) capitaliseText(format(it)) else if (caps == KeyboardCapitalization.Sentences) com.ninejaride.core.format.capitaliseSentences(format(it)) else if (money) it.filter(Char::isDigit).trimStart('0').ifEmpty { if (it.any(Char::isDigit)) "0" else "" }.take(12) else format(it)) }, singleLine = true,
            enabled = enabled, readOnly = readOnly,
            visualTransformation = if (phone) PhoneTransformation else if (plate) PlateTransformation else if (money) MoneyTransformation else androidx.compose.ui.text.input.VisualTransformation.None,
            keyboardOptions = KeyboardOptions(keyboardType = if (money) KeyboardType.Number else keyboard, capitalization = caps),
            textStyle = type(15f, 500, C.Ink),
            cursorBrush = SolidColor(C.GreenAccent),
            modifier = Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused },
            decorationBox = { inner ->
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(if (!enabled || readOnly) C.Raised else C.Surface).border(if (error != null || focused) 1.5.dp else 1.dp, if (error != null) C.Red else if (focused) C.GreenAccent else C.Border, RoundedCornerShape(14.dp)).padding(horizontal = 16.dp, vertical = 15.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.weight(1f)) { if (value.isEmpty()) Txt(hint, 15f, 500, C.Disabled); inner() }
                    if (status != null) { androidx.compose.foundation.layout.Spacer(Modifier.size(10.dp)); CheckIcon(status) }
                }
            },
        )
        if (error != null) Txt(error, 12.5f, 600, C.RedText) else helper?.let { Txt(it, 12f, 500, C.Muted) }
    }
}

/** One choice among several, drawn as a card that lights up when picked. */
@Composable
fun ChoiceCard(title: String, text: String, selected: Boolean, onClick: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(if (selected) C.GreenTint else C.Surface)
            .border(1.5.dp, if (selected) C.GreenAccent else C.Border, RoundedCornerShape(16.dp)).tap(onClick, title).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Txt(title, 15.5f, 700, if (selected) C.GreenAccent else C.Ink)
        Txt(text, 13f, 500, C.Muted)
    }
}

/** A small pill choice, for short lists such as the vehicle category. */
@Composable
fun PillChoice(label: String, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier.clip(RoundedCornerShape(12.dp)).background(if (selected) C.GreenTint else C.Raised)
            .border(1.5.dp, if (selected) C.GreenAccent else C.Border, RoundedCornerShape(12.dp)).tap(onClick, label).padding(vertical = 12.dp, horizontal = 10.dp),
        contentAlignment = Alignment.Center,
    ) { Txt(label, 13.5f, 700, if (selected) C.GreenAccent else C.Ink, maxLines = 1) }
}

/** 08030000010 shown as 0803 000 0010. */
val PhoneTransformation = androidx.compose.ui.text.input.VisualTransformation { text ->
    val shown = buildString { text.text.forEachIndexed { i, c -> if (i == 4 || i == 7) append(' '); append(c) } }
    androidx.compose.ui.text.input.TransformedText(
        androidx.compose.ui.text.AnnotatedString(shown),
        object : androidx.compose.ui.text.input.OffsetMapping {
            override fun originalToTransformed(offset: Int) = offset + (if (offset > 4) 1 else 0) + (if (offset > 7) 1 else 0)
            override fun transformedToOriginal(offset: Int) = offset - (if (offset > 5) 1 else 0) - (if (offset > 9) 1 else 0)
        },
    )
}

/** 12052026 becomes 12/05/2026 as the digits are typed. */
fun formatDateInput(typed: String): String {
    val d = typed.filter(Char::isDigit).take(8)
    return when {
        d.length <= 2 -> d
        d.length <= 4 -> d.substring(0, 2) + "/" + d.substring(2)
        else -> d.substring(0, 2) + "/" + d.substring(2, 4) + "/" + d.substring(4)
    }
}

/**
 * Shows a stored plate with its dash. Only the display changes; what is stored stays plain, and the transformation maps
 * every cursor position both ways, so typing, deleting and pasting in the middle all keep the cursor where it belongs.
 */
val PlateTransformation = androidx.compose.ui.text.input.VisualTransformation { text ->
    val raw = text.text
    val shown = com.ninejaride.core.format.formatPlate(raw)
    androidx.compose.ui.text.input.TransformedText(
        androidx.compose.ui.text.AnnotatedString(shown),
        object : androidx.compose.ui.text.input.OffsetMapping {
            override fun originalToTransformed(offset: Int) = if (raw.length > 3 && offset > 3) offset + 1 else offset
            override fun transformedToOriginal(offset: Int) = if (raw.length > 3 && offset > 3) offset - 1 else offset
        },
    )
}

/**
 * Shows stored digits with thousands separators (2500000 becomes 2,500,000). Only the display changes; what is stored stays plain digits, so the amount
 * sent to the server never contains a comma, and the transformation maps every cursor position both ways so typing, deleting and pasting in the middle
 * keep the cursor where it belongs.
 */
val MoneyTransformation = androidx.compose.ui.text.input.VisualTransformation { text ->
    val raw = text.text
    val shown = raw.reversed().chunked(3).joinToString(",").reversed()
    // a comma sits before original offset n when (raw.length - n) is a positive multiple of 3
    fun commasBefore(n: Int): Int = (1 until n).count { i -> (raw.length - i) % 3 == 0 }
    androidx.compose.ui.text.input.TransformedText(
        androidx.compose.ui.text.AnnotatedString(shown),
        object : androidx.compose.ui.text.input.OffsetMapping {
            override fun originalToTransformed(offset: Int) = (offset + commasBefore(offset)).coerceIn(0, shown.length)
            override fun transformedToOriginal(offset: Int): Int {
                var digits = 0
                for (i in 0 until offset.coerceAtMost(shown.length)) if (shown[i] != ',') digits++
                return digits.coerceIn(0, raw.length)
            }
        },
    )
}

private fun capitaliseText(t: String) = com.ninejaride.core.format.capitaliseWords(t)

/** The state of a live check, shown at the end of an input box. */
enum class FieldCheck { Checking, Ok, Taken }

@Composable
private fun CheckIcon(status: FieldCheck) {
    val words = when (status) { FieldCheck.Checking -> "Checking"; FieldCheck.Ok -> "Available"; FieldCheck.Taken -> "Already registered" }
    val spin = if (status == FieldCheck.Checking && !rememberReducedMotion()) {
        androidx.compose.animation.core.rememberInfiniteTransition(label = "check").animateFloat(
            0f, 360f, androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(900, easing = androidx.compose.animation.core.LinearEasing)), label = "spin",
        ).value
    } else 0f
    androidx.compose.foundation.Canvas(Modifier.size(22.dp).semantics { contentDescription = words }) {
        val w = size.width
        when (status) {
            FieldCheck.Checking -> {
                val stroke = androidx.compose.ui.graphics.drawscope.Stroke(width = w * 0.13f, cap = androidx.compose.ui.graphics.StrokeCap.Round)
                val inset = w * 0.1f
                val box = androidx.compose.ui.geometry.Size(w - 2 * inset, w - 2 * inset)
                drawArc(C.Faint.copy(alpha = 0.3f), 0f, 360f, false, androidx.compose.ui.geometry.Offset(inset, inset), box, style = stroke)
                drawArc(C.Faint, spin - 90f, 90f, false, androidx.compose.ui.geometry.Offset(inset, inset), box, style = stroke)
            }
            else -> {
                drawCircle(if (status == FieldCheck.Ok) Color(0xFF1F8A3B) else Color(0xFFE24D4D))
                val line = androidx.compose.ui.graphics.drawscope.Stroke(width = w * 0.12f, cap = androidx.compose.ui.graphics.StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round)
                val path = androidx.compose.ui.graphics.Path().apply {
                    if (status == FieldCheck.Ok) { moveTo(w * 0.27f, w * 0.52f); lineTo(w * 0.43f, w * 0.68f); lineTo(w * 0.74f, w * 0.34f) }
                    else { moveTo(w * 0.32f, w * 0.32f); lineTo(w * 0.68f, w * 0.68f); moveTo(w * 0.68f, w * 0.32f); lineTo(w * 0.32f, w * 0.68f) }
                }
                drawPath(path, Color.White, style = line)
            }
        }
    }
}
