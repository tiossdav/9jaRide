package com.ninejaride.core.ui.components

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.ninejaride.core.ui.theme.C

/** Whether the app may use the phone's location. Read without asking. */
fun locationAllowed(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

/** Whether the phone's location switch is on. Read without asking. */
fun locationSwitchedOn(context: Context): Boolean =
    runCatching { LocationManagerCompat.isLocationEnabled(context.getSystemService(Context.LOCATION_SERVICE) as LocationManager) }.getOrDefault(true)

/**
 * The only time the app speaks about location: when it is not allowed, or the phone's location is switched off. Android's own question comes first
 * (right after sign-in); this sheet appears only when location is off or refused, and says nothing at all while it is on. It looks again each time
 * the app comes back to the front, so turning location on in Settings clears it by itself.
 *
 * @param reason what location is for, in a few words, for this app
 */
@Composable
fun LocationGuard(reason: String) {
    val ctx = LocalContext.current
    var look by remember { mutableIntStateOf(0) }
    var closed by rememberSaveable { mutableStateOf(false) }
    var asked by rememberSaveable { mutableStateOf(false) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val watcher = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) look++ }
        lifecycle.addObserver(watcher)
        onDispose { lifecycle.removeObserver(watcher) }
    }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { look++ }
    // `look` is read so the checks below run again whenever the app returns to the front or an answer comes back
    val allowed = look >= 0 && locationAllowed(ctx)
    val on = look >= 0 && locationSwitchedOn(ctx)
    if ((allowed && on) || closed) return

    val switchOff = allowed && !on
    SheetOverlay(onDismiss = { closed = true }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RoundIconTile(Ic.Pin, C.OrangeIcon, C.OrangeTint, 46.dp)
            Txt(if (switchOff) "Location is off" else "Location is not allowed", 18f, 800, modifier = androidx.compose.ui.Modifier.weight(1f))
        }
        Txt(reason, 13.5f, 500, C.Muted)
        Btn(
            if (switchOff) "Turn on location" else "Allow location",
            {
                when {
                    switchOff -> runCatching { ctx.startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    !asked -> { asked = true; launcher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) }
                    // Android stops asking after a refusal: the person has to allow it in the app's own settings
                    else -> runCatching { ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                }
            },
            androidx.compose.ui.Modifier.fillMaxWidth(),
        )
        Btn("Not now", { closed = true }, androidx.compose.ui.Modifier.fillMaxWidth(), kind = BtnKind.Outline)
    }
}
