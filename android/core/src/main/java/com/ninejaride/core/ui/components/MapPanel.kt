package com.ninejaride.core.ui.components

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntSize
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.GoogleMapOptions
import com.google.android.gms.maps.model.BitmapDescriptorFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.android.gms.maps.model.LatLngBounds
import com.google.android.gms.maps.model.MapStyleOptions
import com.google.android.gms.maps.model.RoundCap
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapProperties
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.Marker
import com.google.maps.android.compose.Polyline
import com.google.maps.android.compose.rememberCameraPositionState
import com.google.maps.android.compose.rememberUpdatedMarkerState
import com.ninejaride.core.data.MapPoint
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop

enum class MarkerKind { Car, Pickup, Dropoff }

data class MapMarker(val at: MapPoint, val kind: MarkerKind)

private val LAGOS = LatLng(6.5244, 3.3792)

private fun MapPoint.latLng() = LatLng(lat, lng)

/** Google's night look, used in the dark app so a dark screen never holds a bright map. */
private const val DARK_STYLE = """[
 {"elementType":"geometry","stylers":[{"color":"#1d2c24"}]},
 {"elementType":"labels.text.fill","stylers":[{"color":"#9fb3a6"}]},
 {"elementType":"labels.text.stroke","stylers":[{"color":"#0d1f12"}]},
 {"featureType":"administrative","elementType":"geometry","stylers":[{"color":"#3a4d42"}]},
 {"featureType":"poi","stylers":[{"visibility":"off"}]},
 {"featureType":"transit","stylers":[{"visibility":"off"}]},
 {"featureType":"road","elementType":"geometry","stylers":[{"color":"#2c3f35"}]},
 {"featureType":"road","elementType":"geometry.stroke","stylers":[{"color":"#1d2c24"}]},
 {"featureType":"road.highway","elementType":"geometry","stylers":[{"color":"#3e5a4a"}]},
 {"featureType":"water","elementType":"geometry","stylers":[{"color":"#0b1712"}]}
]"""

/** The light look keeps Google's streets but drops the shops and bus stops, so the pickup and destination pins stand out. */
private const val LIGHT_STYLE = """[
 {"featureType":"poi.business","stylers":[{"visibility":"off"}]},
 {"featureType":"transit","stylers":[{"visibility":"off"}]}
]"""

private fun markerBitmap(context: Context, kind: MarkerKind): Bitmap {
    val d = context.resources.displayMetrics.density
    val size = (when (kind) { MarkerKind.Car -> 38f; MarkerKind.Pickup -> 26f; MarkerKind.Dropoff -> 26f } * d).toInt()
    val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val p = Paint(Paint.ANTI_ALIAS_FLAG)
    val mid = size / 2f
    when (kind) {
        MarkerKind.Car -> {
            p.color = 0xFFFFFFFF.toInt(); c.drawCircle(mid, mid, mid, p)
            p.color = 0xFF0D1F12.toInt(); c.drawCircle(mid, mid, mid - 2f * d, p)
            p.color = 0xFFFFFFFF.toInt()
            c.drawRoundRect(RectF(mid - 8f * d, mid - 4f * d, mid + 8f * d, mid + 5f * d), 3f * d, 3f * d, p) // body
            c.drawRoundRect(RectF(mid - 5f * d, mid - 8f * d, mid + 5f * d, mid - 3f * d), 2.5f * d, 2.5f * d, p) // roof
            p.color = 0xFF0D1F12.toInt(); c.drawCircle(mid - 4.5f * d, mid + 5f * d, 2f * d, p); c.drawCircle(mid + 4.5f * d, mid + 5f * d, 2f * d, p)
        }
        MarkerKind.Pickup -> {
            p.color = 0xFFFFFFFF.toInt(); c.drawCircle(mid, mid, mid, p)
            p.color = 0xFF0D520D.toInt(); c.drawCircle(mid, mid, mid - 3f * d, p)
        }
        MarkerKind.Dropoff -> {
            p.color = 0xFFFFFFFF.toInt(); c.drawRoundRect(RectF(0f, 0f, size.toFloat(), size.toFloat()), 6f * d, 6f * d, p)
            p.color = 0xFFD9631A.toInt(); c.drawRoundRect(RectF(3f * d, 3f * d, size - 3f * d, size - 3f * d), 4f * d, 4f * d, p)
        }
    }
    return bmp
}

/**
 * The live map, drawn by Google Maps. The rest of the app only talks to this function, so the map's look and where its pictures
 * come from live in this one file. Where the car is comes from the driver's GPS through the 9jaRide server; this view only draws what it is given.
 * Searching places, finding addresses and routing are separate (see Geocoding and Routing) and are answered by the server.
 *
 * @param route a road line to draw; when [fit] is true the camera frames it and all the markers.
 * @param center where to look when there is no route to frame.
 * @param interactive false makes the map a picture that does not take touches (for use inside a scrolling page).
 */
@Composable
fun MapPanel(
    modifier: Modifier = Modifier,
    markers: List<MapMarker> = emptyList(),
    route: List<MapPoint> = emptyList(),
    center: MapPoint? = null,
    zoom: Double = 15.5,
    interactive: Boolean = true,
    fit: Boolean = false,
    /** Clear space kept around the framed route, so it is not hidden behind a banner above or a sheet below. */
    fitBorderDp: Int = 56,
    /** Called with the point under the centre of the map after the user moves it (for placing a pin). */
    onCenterChange: ((MapPoint) -> Unit)? = null,
    /** Navigation view: the camera stays on this point (the car), close in, and glides along as it moves. Overrides [fit]. */
    follow: MapPoint? = null,
    followZoom: Double = 17.0,
) {
    val context = LocalContext.current
    val density = LocalDensity.current.density
    val dark = com.ninejaride.core.ui.theme.C.dark
    val camera = rememberCameraPositionState { position = CameraPosition.fromLatLngZoom(center?.latLng() ?: LAGOS, if (center != null) zoom.toFloat() else 11f) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    var loaded by remember { mutableStateOf(false) }
    val ready = loaded && size.width > 0 && size.height > 0

    // Report the centre once the finger has stopped moving the map, not on every pixel of the drag.
    val latestCenterCallback = rememberUpdatedState(onCenterChange)
    LaunchedEffect(camera) {
        snapshotFlow { camera.isMoving }.drop(1).collectLatest { moving ->
            if (!moving) {
                delay(350)
                latestCenterCallback.value?.let { cb -> val t = camera.position.target; cb(MapPoint(t.latitude, t.longitude)) }
            }
        }
    }

    // Framing: only when the route or the fixed pins change, never because the car moved.
    val all = remember(route, markers) { (route + markers.map { it.at }).distinct() }
    val fitting = follow == null && fit && all.size >= 2
    val key = if (fitting) "fit:${markers.filter { it.kind != MarkerKind.Car }.map { it.at }}:${route.lastOrNull()}" else "at:$center:$zoom"
    LaunchedEffect(key, ready, follow == null) {
        if (follow != null || !ready) return@LaunchedEffect
        if (fitting) {
            val pts = all.filter { it.lat.isFinite() && it.lng.isFinite() && Math.abs(it.lat) <= 85 && Math.abs(it.lng) <= 180 }
            if (pts.isEmpty()) return@LaunchedEffect
            val latSpan = pts.maxOf { it.lat } - pts.minOf { it.lat }
            val lngSpan = pts.maxOf { it.lng } - pts.minOf { it.lng }
            if (pts.size < 2 || (latSpan < 0.0003 && lngSpan < 0.0003)) { // one spot (about 30 m): just centre on it
                camera.move(CameraUpdateFactory.newLatLngZoom(pts.first().latLng(), 16.5f)); return@LaunchedEffect
            }
            val b = LatLngBounds.builder().also { bb -> pts.forEach { bb.include(it.latLng()) } }.build()
            // never more border than a quarter of the view, so there is always room left to fit into
            var border = minOf((fitBorderDp * density).toInt(), size.width / 4, size.height / 4)
            while (border >= 0) {
                if (runCatching { camera.move(CameraUpdateFactory.newLatLngBounds(b, border)) }.isSuccess) break
                border = if (border > 8) border / 2 else -1
            }
        } else if (center != null) {
            camera.move(CameraUpdateFactory.newLatLngZoom(center.latLng(), zoom.toFloat()))
        }
    }

    // Navigation view: set the zoom once when following starts, then glide to the car instead of jumping.
    var following by remember { mutableStateOf(false) }
    LaunchedEffect(follow, ready) {
        if (follow == null) { following = false; return@LaunchedEffect }
        if (!ready) return@LaunchedEffect
        val target = follow.latLng()
        if (!following) { following = true; camera.move(CameraUpdateFactory.newLatLngZoom(target, followZoom.toFloat())) }
        else camera.animate(CameraUpdateFactory.newLatLng(target), 900)
    }

    Box(modifier.onSizeChanged { size = it }) {
        GoogleMap(
            modifier = Modifier.matchParentSize(),
            cameraPositionState = camera,
            // a map that cannot be touched is drawn as a picture (lite mode), so it can sit inside a scrolling page without stealing the scroll
            // (the driver app runs on the Navigation SDK, whose map refuses lite mode even when asked for "false": it only asks when it wants it, and goes without when refused.
            // Such a map still cannot be scrolled or zoomed, because the gestures are switched off below)
            googleMapOptionsFactory = { GoogleMapOptions().also { if (!interactive) runCatching { it.liteMode(true) } } },
            properties = MapProperties(mapStyleOptions = MapStyleOptions(if (dark) DARK_STYLE else LIGHT_STYLE), minZoomPreference = 4f),
            uiSettings = MapUiSettings(
                zoomControlsEnabled = false, compassEnabled = false, myLocationButtonEnabled = false, mapToolbarEnabled = false, rotationGesturesEnabled = false, tiltGesturesEnabled = false,
                scrollGesturesEnabled = interactive, zoomGesturesEnabled = interactive,
            ),
            onMapLoaded = { loaded = true },
        ) {
            if (route.size >= 2) {
                Polyline(points = route.map { it.latLng() }, color = androidx.compose.ui.graphics.Color(0xFF0D520D), width = 7f * density, startCap = RoundCap(), endCap = RoundCap())
            }
            val icons = remember { MarkerKind.values().associateWith { BitmapDescriptorFactory.fromBitmap(markerBitmap(context, it)) } }
            markers.forEachIndexed { i, m ->
                androidx.compose.runtime.key(i, m.kind) {
                    val state = rememberUpdatedMarkerState(position = m.at.latLng())
                    Marker(state = state, icon = icons[m.kind], anchor = Offset(0.5f, 0.5f), onClick = { true })
                }
            }
        }
    }
}
