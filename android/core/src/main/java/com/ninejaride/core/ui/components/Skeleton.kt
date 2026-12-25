package com.ninejaride.core.ui.components

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ninejaride.core.ui.theme.C

/*
 * Skeletons: grey shapes where the content will be, gently pulsing, shown while a page loads. They take the place of spinners
 * and "Loading..." text, so the page keeps its shape and the content drops into place when it arrives.
 */

/** One grey placeholder shape. It pulses unless the phone has animations turned off. */
@Composable
fun SkeletonBox(modifier: Modifier = Modifier, shape: Shape = RoundedCornerShape(8.dp)) {
    val reduced = rememberReducedMotion()
    val pulse by rememberInfiniteTransition(label = "skeleton").animateFloat(
        initialValue = 1f, targetValue = if (reduced) 1f else 0.45f,
        animationSpec = infiniteRepeatable(tween(850), RepeatMode.Reverse), label = "pulse",
    )
    Spacer(modifier.alpha(pulse).clip(shape).background(C.Border))
}

/** A line of text that has not arrived yet. */
@Composable
fun SkeletonLine(width: Dp? = null, height: Dp = 12.dp, modifier: Modifier = Modifier) =
    SkeletonBox((if (width == null) modifier.fillMaxWidth() else modifier.width(width)).height(height), RoundedCornerShape(6.dp))

/** Rows of a list that is loading: a round icon, a title and a shorter line under it, and an amount on the right. */
@Composable
fun SkeletonList(rows: Int = 5, modifier: Modifier = Modifier, icon: Boolean = true, trailing: Boolean = true) {
    Column(modifier.fillMaxWidth().semantics { contentDescription = "Loading" }, verticalArrangement = Arrangement.spacedBy(18.dp)) {
        repeat(rows) { i ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                if (icon) { SkeletonBox(Modifier.size(40.dp), CircleShape); Spacer(Modifier.width(12.dp)) }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    SkeletonLine(height = 13.dp, modifier = Modifier.fillMaxWidth(if (i % 2 == 0) 0.75f else 0.6f))
                    SkeletonLine(height = 11.dp, modifier = Modifier.fillMaxWidth(0.4f))
                }
                if (trailing) { Spacer(Modifier.width(12.dp)); SkeletonLine(56.dp, 13.dp) }
            }
        }
    }
}

/** A card that is loading: a heading and a few lines of details. */
@Composable
fun SkeletonCard(lines: Int = 3, modifier: Modifier = Modifier) {
    Card(modifier.fillMaxWidth().semantics { contentDescription = "Loading" }) {
        SkeletonLine(height = 11.dp, modifier = Modifier.fillMaxWidth(0.35f))
        Spacer(Modifier.height(14.dp))
        repeat(lines) { i ->
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                SkeletonLine(height = 12.dp, modifier = Modifier.weight(1f).padding(end = 40.dp))
                SkeletonLine(if (i == lines - 1) 72.dp else 52.dp, 12.dp)
            }
        }
    }
}

/** A page that is loading: a large figure on top (a fare, a total), then cards of details. */
@Composable
fun SkeletonPage(cards: Int = 2, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().semantics { contentDescription = "Loading" }, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SkeletonLine(height = 11.dp, modifier = Modifier.fillMaxWidth(0.3f))
        SkeletonLine(140.dp, 30.dp)
        Spacer(Modifier.height(4.dp))
        repeat(cards) { SkeletonCard(if (it == 0) 3 else 2) }
    }
}

/** Chat bubbles that are loading, some on each side. */
@Composable
fun SkeletonChat(modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(16.dp).semantics { contentDescription = "Loading" }, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        listOf(0.6f to false, 0.45f to true, 0.7f to false, 0.35f to true).forEach { (w, mine) ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
                SkeletonBox(Modifier.fillMaxWidth(w).height(38.dp), RoundedCornerShape(16.dp))
            }
        }
    }
}
