package com.ninejaride.rider.fleet

import android.app.Application
import android.util.Log
import com.google.android.libraries.mapsplatform.transportation.consumer.ConsumerApi
import com.google.android.libraries.mapsplatform.transportation.consumer.managers.TripModel
import com.google.android.libraries.mapsplatform.transportation.consumer.managers.TripModelCallback
import com.google.android.libraries.mapsplatform.transportation.consumer.model.TripInfo
import com.google.android.libraries.mapsplatform.transportation.consumer.model.VehicleLocation
import com.ninejaride.core.data.ApiClient
import com.ninejaride.core.data.MapPoint
import com.ninejaride.rider.BuildConfig
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/** What Google Fleet Engine says about the trip right now. Only what the rider screen can use; each field is null until Google has sent it. */
class FleetLive(val car: MapPoint?, val heading: Int?, val etaAtMs: Long?, val metresLeft: Int?, val atMs: Long)

/**
 * Follows one trip in Google Fleet Engine through the Consumer SDK and publishes the car's position, the arrival time and the distance left in [live].
 *
 * It does not draw anything: the rider screen keeps its own map and uses these numbers instead of asking our server when they are there, and
 * falls back to the server's own answer whenever they are not. So nothing breaks if Google is slow or the trip is not in Fleet Engine yet.
 * The SDK only needs a token for this one trip, which the 9jaRide server hands out ([tokenFor]); no Google key is in the app for this.
 * Everything here is off unless the app is built with -PfleetEngine=true (see rider/build.gradle.kts).
 */
class FleetEngineTracker(private val app: Application, private val client: ApiClient) {
    private val _live = MutableStateFlow<FleetLive?>(null)
    val live: StateFlow<FleetLive?> = _live

    private var api: ConsumerApi? = null
    private var model: TripModel? = null
    private var callback: TripModelCallback? = null
    private var following: String? = null

    /** The trip id Fleet Engine knows this ride by, and the token for it, kept until a minute before it ends. */
    private class Held(val tripId: String, val token: String, val endsAtMs: Long)
    @Volatile private var held: Held? = null
    @Volatile private var rideId: String? = null

    private suspend fun fetch(ride: String): Held {
        val o = client.call("GET", "/rides/$ride/fleet-engine/token", auth = true)
        val seconds = o["expiresInSeconds"]?.jsonPrimitive?.longOrNull ?: 600L
        return Held(o["tripId"]?.jsonPrimitive?.contentOrNull ?: error("no trip"), o["token"]?.jsonPrimitive?.contentOrNull ?: error("no token"),
            System.currentTimeMillis() + seconds * 1000).also { held = it }
    }

    /** Called by the SDK from its own thread whenever it needs a token. */
    private fun tokenFor(): String {
        held?.takeIf { it.endsAtMs - System.currentTimeMillis() > 60_000 }?.let { return it.token }
        val ride = rideId ?: error("no ride")
        return runBlocking { fetch(ride).token }
    }

    /** Start following this ride (the same ride again does nothing). */
    suspend fun follow(ride: String) {
        if (!BuildConfig.FLEET_ENGINE || following == ride) return
        stop()
        following = ride
        rideId = ride
        try {
            val first = withContext(Dispatchers.IO) { fetch(ride) }
            val consumer = api ?: initialize()
            api = consumer
            // the SDK wants the trip's full name, providers/<project>/trips/<id>, not the bare id
            val trip = consumer.tripModelManager?.getTripModel("providers/${BuildConfig.FLEET_PROVIDER_ID}/trips/${first.tripId}") ?: error("no trip manager")
            val cb = object : TripModelCallback() {
                override fun onTripVehicleLocationUpdated(info: TripInfo, v: VehicleLocation?) { publish(info, v) }
                override fun onTripETAToNextWaypointUpdated(info: TripInfo, etaMs: Long?) { publish(info, info.vehicleLocation) }
                override fun onTripActiveRouteRemainingDistanceUpdated(info: TripInfo, metres: Int?) { publish(info, info.vehicleLocation) }
            }
            trip.registerTripCallback(cb)
            model = trip; callback = cb
            Log.i(TAG, "following trip ${first.tripId}")
        } catch (e: Exception) {
            Log.w(TAG, "could not follow: ${e.message}") // the screen carries on with our server's answer
            following = null
        }
    }

    fun stop() {
        runCatching { model?.let { m -> callback?.let { m.unregisterTripCallback(it) } } }
        model = null; callback = null; following = null; rideId = null; held = null
        _live.value = null
    }

    private fun publish(info: TripInfo, v: VehicleLocation?) {
        val car = v?.let { it.latLng?.let { p -> MapPoint(p.latitude, p.longitude) } }
        val eta = info.nextWaypoint?.let { runCatching { it.etaMillis }.getOrNull() }
        _live.value = FleetLive(car, v?.heading, eta, info.activeRouteRemainingDistanceMeters, System.currentTimeMillis())
    }

    private suspend fun initialize(): ConsumerApi = suspendCancellableCoroutine { k ->
        val task = ConsumerApi.initialize(app, BuildConfig.FLEET_PROVIDER_ID) { tokenFor() }
        if (task == null) { k.resumeWith(Result.failure(IllegalStateException("Consumer SDK did not start"))); return@suspendCancellableCoroutine }
        task.addOnSuccessListener { if (k.isActive) k.resumeWith(Result.success(it)) }
            .addOnFailureListener { if (k.isActive) k.resumeWith(Result.failure(it)) }
    }

    private companion object { const val TAG = "FleetEngine" }
}
