package com.ninejaride.core.ui.components

import android.provider.Settings
import androidx.compose.animation.core.DecayAnimationSpec
import androidx.compose.animation.core.AnimationState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDecay
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.exponentialDecay
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.gestures.FlingBehavior
import androidx.compose.foundation.gestures.ScrollScope
import androidx.compose.foundation.gestures.ScrollableDefaults
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ninejaride.core.R
import com.ninejaride.core.ui.theme.C
import kotlinx.coroutines.delay
import kotlin.math.abs

/** True when the person turned animations off in the phone's settings (Remove animations, or Developer options set to Off). */
@Composable
fun rememberReducedMotion(): Boolean {
    val resolver = LocalContext.current.contentResolver
    return remember { runCatching { Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }.getOrDefault(false) }
}

/** A fling that glides a little longer and softer than the stock one, so a flick has a natural drag to it. */
private class SoftFling(private val decay: DecayAnimationSpec<Float>) : FlingBehavior {
    override suspend fun ScrollScope.performFling(initialVelocity: Float): Float {
        if (abs(initialVelocity) <= 1f) return initialVelocity
        var last = 0f
        var left = initialVelocity
        AnimationState(0f, initialVelocity).animateDecay(decay) {
            val delta = value - last
            val consumed = scrollBy(delta)
            last = value
            left = velocity
            if (abs(delta - consumed) > 0.5f) cancelAnimation()
        }
        return left
    }
}

@Composable
fun rememberSoftFling(): FlingBehavior {
    val reduced = rememberReducedMotion()
    val stock = ScrollableDefaults.flingBehavior()
    return remember(reduced, stock) { if (reduced) stock else SoftFling(exponentialDecay(frictionMultiplier = 0.7f, absVelocityThreshold = 1f)) }
}

/** The page scroll used everywhere: vertical, with the softer fling. */
fun Modifier.softScroll(state: ScrollState? = null): Modifier = composed {
    verticalScroll(state ?: rememberScrollState(), flingBehavior = rememberSoftFling())
}

/**
 * The loader: the small 9 on its own, centred, softly pulsing. It appears after a moment (so quick work never flashes it) and it stays
 * still, at full strength, when animations are turned off.
 */
@Composable
fun NineLoader(modifier: Modifier = Modifier, height: Dp = 22.dp, delayMs: Long = 150) {
    val reduced = rememberReducedMotion()
    var shown by remember { mutableStateOf(delayMs <= 0) }
    LaunchedEffect(Unit) { if (!shown) { delay(delayMs); shown = true } }
    val fade by animateFloatAsState(if (shown) 1f else 0f, tween(if (reduced) 0 else 180), label = "loaderFade")
    val beat by rememberInfiniteTransition(label = "loaderBeat").animateFloat(0f, 1f, infiniteRepeatable(tween(1200, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "beat")
    val pulse = if (reduced) 1f else beat
    val dark = C.Ink.luminance() > 0.5f
    Image(
        painterResource(if (dark) R.drawable.brand_mark_white else R.drawable.brand_mark_green), contentDescription = "Loading",
        modifier.size(width = height * 0.67f, height = height).alpha(fade * (0.45f + 0.55f * pulse)).scale(if (reduced) 1f else 0.92f + 0.16f * pulse),
    )
}
