package com.ninejaride.core.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/**
 * Swipe down to refresh. Wrap a page that scrolls: when the page is already at the top and the finger keeps pulling down, the page follows the finger and the
 * small 9 appears above it; let go past the line and [onRefresh] runs. The refreshes in the apps start their own work and return at once, so the 9 stays a moment
 * (about 0.8 s) to show that something happened.
 */
@Composable
fun PullRefresh(onRefresh: () -> Unit, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val density = LocalDensity.current
    val trigger = with(density) { 72.dp.toPx() }
    val maxPull = trigger * 1.6f
    val scope = rememberCoroutineScope()
    val latest by rememberUpdatedState(onRefresh)
    var pull by remember { mutableFloatStateOf(0f) }
    var busy by remember { mutableStateOf(false) }

    val connection = remember(trigger, maxPull) {
        object : NestedScrollConnection {
            // a finger moving back up first gives the pull back, before the page scrolls
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (busy || source != NestedScrollSource.UserInput || pull <= 0f || available.y >= 0f) return Offset.Zero
                val take = maxOf(available.y, -pull)
                pull += take
                return Offset(0f, take)
            }

            // what the page could not scroll (it is at the top) becomes the pull, a little heavier than the finger
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (busy || source != NestedScrollSource.UserInput || available.y <= 0f) return Offset.Zero
                val before = pull
                pull = (pull + available.y * 0.5f).coerceAtMost(maxPull)
                return Offset(0f, (pull - before) * 2f)
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (busy || pull <= 0f) return Velocity.Zero
                if (pull >= trigger) {
                    busy = true
                    pull = trigger * 0.75f
                    latest()
                    scope.launch { delay(800); pull = 0f; busy = false }
                } else pull = 0f
                return Velocity.Zero
            }
        }
    }

    Box(modifier.nestedScroll(connection)) {
        Box(Modifier.offset { IntOffset(0, pull.roundToInt()) }) { content() }
        val shown = if (busy) 1f else (pull / trigger).coerceIn(0f, 1f)
        if (shown > 0f) NineLoader(Modifier.align(Alignment.TopCenter).offset { IntOffset(0, (pull / 2f - 30.dp.toPx()).roundToInt().coerceAtLeast(4.dp.roundToPx())) }.alpha(shown), height = 26.dp, delayMs = 0)
    }
}
