package com.ninejaride.core.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import com.ninejaride.core.ui.theme.C
import kotlinx.coroutines.launch

/**
 * The Account / Profile page with a header that collapses as the page scrolls: at the top the bar says the page's name and the full header (picture, name,
 * details) is below it; scrolled, the header fades away and the bar carries only the person's name. The headset opens help and support, and shows a dot when
 * there are messages to read. Tapping the name scrolls back to the top.
 */
@Composable
fun CollapsingProfile(
    title: String,
    name: String,
    onHelp: () -> Unit,
    helpDot: Boolean = false,
    onRefresh: (() -> Unit)? = null,
    header: @Composable () -> Unit,
    body: @Composable () -> Unit,
) {
    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val fullRange = with(density) { 150.dp.toPx() }
    val smallest = with(density) { 48.dp.toPx() }
    // The header collapses over the scrolling the page really has: 150 dp at most, less on a page that barely scrolls, and not at all on one that fits the screen.
    // A fixed distance left the header stuck half faded on tall screens.
    val t by remember {
        derivedStateOf {
            val range = minOf(fullRange, scroll.maxValue.toFloat())
            if (range < smallest) 0f else (scroll.value / range).coerceIn(0f, 1f)
        }
    }
    Column(Modifier.fillMaxSize().background(C.Bg).statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().height(56.dp).padding(start = 20.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f).height(56.dp), contentAlignment = Alignment.CenterStart) {
                Txt(title, 20f, 800, modifier = Modifier.alpha(1f - t))
                Txt(name, 17f, 800, maxLines = 1, modifier = Modifier.alpha(t).tap({ if (t > 0.5f) scope.launch { scroll.animateScrollTo(0) } }, "Back to the top"))
            }
            Box(Modifier.size(44.dp).clip(CircleShape).tap(onHelp, "Help and support"), contentAlignment = Alignment.Center) {
                Icon24(Ic.Headset, C.Ink, 26.dp)
                if (helpDot) Box(Modifier.align(Alignment.TopEnd).padding(top = 8.dp, end = 8.dp).size(9.dp).clip(CircleShape).background(C.Red))
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(C.Border.copy(alpha = t)))
        val page: @Composable (Modifier) -> Unit = { m ->
            Column(m.softScroll(scroll).padding(bottom = 36.dp)) {
                Column(
                    Modifier.fillMaxWidth().graphicsLayer { alpha = 1f - t; translationY = -scroll.value * 0.35f }.padding(top = 12.dp, bottom = 16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp),
                ) { header() }
                body()
            }
        }
        // a pull down on the page refreshes it, when the screen says how
        if (onRefresh != null) PullRefresh(onRefresh, Modifier.weight(1f)) { page(Modifier.fillMaxSize()) } else page(Modifier.weight(1f))
    }
}
