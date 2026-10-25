package com.ninejaride.core.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ninejaride.core.ui.theme.C

/**
 * Keeps track of slow work so the screen can say "Please wait..." while it runs. Wrap any request in [run]: the message shows at once, a
 * second tap on the same button is ignored while it runs (the work does not start twice), and the message is always cleared afterwards,
 * whether the work succeeded or failed.
 */
class BusyTracker {
    /** What to tell the person, or null when nothing is running. */
    var message by mutableStateOf<String?>(null); private set
    private var running by mutableIntStateOf(0)
    val isBusy get() = running > 0

    /**
     * Runs [block] behind the overlay. If something else is already running it is refused (returns null) rather than started twice.
     * Errors still reach the caller, who shows them; the overlay is gone by then.
     */
    suspend fun <T> run(text: String = "Please wait...", block: suspend () -> T): T? {
        if (running > 0) return null
        running++
        message = text
        try { return block() } finally { running--; if (running == 0) message = null }
    }
}

/**
 * Slow work in progress: the small 9, centred and softly pulsing, with the screen left exactly as it was (no dimming, no box). It swallows
 * every touch and the back button until it goes away, so nothing can be tapped twice or run on top of the work in progress.
 */
@Composable
fun LoadingOverlay(message: String?) {
    if (message == null) return
    BackHandler { /* wait for the work to finish */ }
    Box(
        Modifier.fillMaxSize().clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { }
            .semantics { liveRegion = LiveRegionMode.Polite; contentDescription = message },
        contentAlignment = Alignment.Center,
    ) { NineLoader() }
}
