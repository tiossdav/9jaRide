package com.ninejaride.core.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.unit.dp

/**
 * "Are you okay?": asked of both the rider and the driver when the car has not moved for 5 minutes. A traffic jam is fine: one tap closes it and nobody else hears.
 * "I need help" tells the team at once. Either person answering is enough.
 */
@Composable
fun SafetyCheckSheet(onFine: () -> Unit, onNeedHelp: () -> Unit) {
    SheetOverlay(onDismiss = null) {
        Txt("Are you okay?", 20f, 800)
        Gap(4.dp)
        Txt("The car has not moved for a few minutes. If you are just in traffic, tap the first button.", 14f, 500, com.ninejaride.core.ui.theme.C.Muted)
        Gap(14.dp)
        Btn("I am fine, still on the way", onFine, Modifier.fillMaxWidth())
        Gap(8.dp)
        Btn("I need help", onNeedHelp, Modifier.fillMaxWidth(), kind = BtnKind.Danger)
    }
}
