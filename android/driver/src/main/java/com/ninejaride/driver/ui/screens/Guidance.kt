package com.ninejaride.driver.ui.screens

import android.app.Activity
import android.util.Log
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.google.android.libraries.navigation.NavigationView
import com.google.android.libraries.navigation.Navigator
import com.google.android.libraries.navigation.Waypoint
import com.ninejaride.core.data.MapPoint
import com.ninejaride.core.ui.components.Btn
import com.ninejaride.core.ui.components.BtnKind
import com.ninejaride.core.ui.theme.C
import com.ninejaride.driver.BuildConfig
import com.ninejaride.driver.fleet.FleetEngineReporter

private const val TAG = "Guidance"

/**
 * Google's turn-by-turn navigation (the Navigation SDK) to one place: spoken directions, lane guidance, live traffic and rerouting on its own.
 * It covers the whole screen until the driver closes it. The same Navigator is the one the Fleet Engine reporter uses, so while this runs
 * Google also sees the route and the arrival time, and the rider's app can show them.
 *
 * Nothing here changes the trip: starting, arriving and ending still happen on the ride screens. Closing this only stops the voice and the route.
 */
@Composable
fun GuidanceScreen(destination: MapPoint, title: String, onClose: () -> Unit) {
    val activity = LocalContext.current as? Activity
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var view by remember { mutableStateOf<NavigationView?>(null) }
    var navigator by remember { mutableStateOf<Navigator?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }

    BackHandler { onClose() }

    // the map view must be told what the screen is doing, or it draws nothing
    DisposableEffect(view, lifecycle) {
        val v = view ?: return@DisposableEffect onDispose { }
        val state = lifecycle.currentState
        if (state.isAtLeast(Lifecycle.State.STARTED)) v.onStart()
        if (state.isAtLeast(Lifecycle.State.RESUMED)) v.onResume()
        val watcher = LifecycleEventObserver { _, e ->
            when (e) {
                Lifecycle.Event.ON_START -> v.onStart()
                Lifecycle.Event.ON_RESUME -> v.onResume()
                Lifecycle.Event.ON_PAUSE -> v.onPause()
                Lifecycle.Event.ON_STOP -> v.onStop()
                else -> {}
            }
        }
        lifecycle.addObserver(watcher)
        onDispose {
            lifecycle.removeObserver(watcher)
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) v.onPause()
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) v.onStop()
            v.onDestroy()
        }
    }

    // get Google's navigator (the first time, Google's terms are shown), give it the place, and start speaking
    LaunchedEffect(activity) {
        if (activity == null) return@LaunchedEffect
        if (!FleetEngineReporter.termsAccepted(activity)) { problem = "Navigation needs you to accept Google's terms."; return@LaunchedEffect }
        navigator = FleetEngineReporter.navigator(activity) ?: run { problem = "Navigation could not start on this phone."; null }
    }
    LaunchedEffect(navigator, view, destination) {
        val n = navigator ?: return@LaunchedEffect
        val v = view ?: return@LaunchedEffect
        runCatching {
            v.setNavigationUiEnabled(true)
            v.getMapAsync { map -> map.followMyLocation(com.google.android.gms.maps.GoogleMap.CameraPerspective.TILTED) }
            n.setAudioGuidance(Navigator.AudioGuidance.VOICE_ALERTS_AND_GUIDANCE)
            val place = Waypoint.builder().setLatLng(destination.lat, destination.lng).setTitle(title).build()
            n.setDestination(place).setOnResultListener { status ->
                if (status == Navigator.RouteStatus.OK) n.startGuidance()
                else { Log.w(TAG, "no route: $status"); problem = "No driving route was found to $title." }
            }
        }.onFailure { Log.w(TAG, "could not start guidance: ${it.message}"); problem = "Navigation could not start." }
    }
    DisposableEffect(navigator) {
        onDispose { navigator?.let { n -> runCatching { n.stopGuidance(); n.clearDestinations() } } }
    }

    Box(Modifier.fillMaxSize().background(C.Bg)) {
        AndroidView(modifier = Modifier.fillMaxSize(), factory = { ctx -> NavigationView(ctx).also { it.onCreate(null); view = it } })
        Box(Modifier.align(Alignment.TopStart).statusBarsPadding().padding(12.dp)) {
            Btn("Close", onClose, kind = BtnKind.Light, height = 40.dp)
        }
        problem?.let { Box(Modifier.align(Alignment.Center).padding(24.dp).background(C.Bg).padding(16.dp)) { com.ninejaride.core.ui.components.Txt(it, 15f, 600) } }
    }
}
