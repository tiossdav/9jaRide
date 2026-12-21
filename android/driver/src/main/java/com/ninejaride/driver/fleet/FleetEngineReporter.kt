package com.ninejaride.driver.fleet

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.google.android.libraries.mapsplatform.transportation.driver.api.base.data.AuthTokenContext
import com.google.android.libraries.mapsplatform.transportation.driver.api.base.data.DriverContext
import com.google.android.libraries.mapsplatform.transportation.driver.api.ridesharing.RidesharingDriverApi
import com.google.android.libraries.mapsplatform.transportation.driver.api.ridesharing.vehiclereporter.RidesharingVehicleReporter
import com.google.android.libraries.navigation.NavigationApi
import com.google.android.libraries.navigation.Navigator
import com.ninejaride.core.data.ApiClient
import com.ninejaride.driver.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/**
 * Tells Google Fleet Engine where this car is and whether it is available, through Google's Driver SDK.
 *
 * It runs next to the app's own location upload, not instead of it: our server still gets the position the way it always did, and Fleet Engine gets its own copy.
 * That is deliberate for now, so a problem on Google's side can never stop a driver working. The server turns our rides into Fleet Engine trips
 * (see backend/src/fleet-engine), so the vehicle reported here and the trip the rider follows meet in Fleet Engine.
 *
 * What Google needs from us is only a token for this one vehicle, which the 9jaRide server hands out ([TokenSource]). No Google key is in the app for this.
 * Everything here is switched off unless the app is built with -PfleetEngine=true (see driver/build.gradle.kts), and never runs in the demo.
 */
object FleetEngineReporter {
    private const val TAG = "FleetEngine"
    private const val OFFLINE_GRACE_MS = 5_000L

    private var reporter: RidesharingVehicleReporter? = null
    private var starting = false

    /** Called when the driver goes online or offline (and when the screen comes back while online). Safe to call again and again. */
    suspend fun follow(activity: Activity?, client: ApiClient, online: Boolean) {
        if (!BuildConfig.FLEET_ENGINE || BuildConfig.DEMO_MODE) return
        if (!online) { stop(); return }
        if (activity == null || reporter != null || starting) return
        starting = true
        try {
            val tokens = TokenSource(client)
            // The first token also tells us which vehicle this driver is on, which Fleet Engine needs before anything else.
            val vehicleId = withContext(Dispatchers.IO) { tokens.fresh().vehicleId }
            if (!termsAccepted(activity)) return
            val navigator = navigator(activity) ?: return
            val roads = NavigationApi.getRoadSnappedLocationProvider(activity.application) ?: error("no road-snapped location provider")
            val context = DriverContext.builder(activity.application)
                .setProviderId(BuildConfig.FLEET_PROVIDER_ID)
                .setVehicleId(vehicleId)
                .setAuthTokenFactory { tokens.forSdk() }
                .setNavigator(navigator)
                .setRoadSnappedLocationProvider(roads)
                .setDriverStatusListener { level, code, message, _ -> Log.i(TAG, "$level $code: $message") }
                .build()
            val r = RidesharingDriverApi.createInstance(context).ridesharingVehicleReporter
            r.enableLocationTracking()
            r.setVehicleState(RidesharingVehicleReporter.VehicleState.ONLINE)
            reporter = r
            Log.i(TAG, "reporting vehicle $vehicleId")
        } catch (e: Exception) {
            Log.w(TAG, "could not start: ${e.message}") // never stops the driver working; the app's own upload carries on
        } finally {
            starting = false
        }
    }

    /** The car is no longer available: tell Fleet Engine, then stop reporting its position. */
    fun stop() {
        val r = reporter ?: return
        reporter = null
        runCatching { r.setVehicleState(RidesharingVehicleReporter.VehicleState.OFFLINE) }
        // The SDK sends the new state with its next update. Switching tracking off straight away stops it before that update goes, and Fleet Engine keeps saying ONLINE
        // (seen on a real run), so tracking is switched off a few seconds later, unless the driver has gone online again in the meantime.
        Handler(Looper.getMainLooper()).postDelayed({ if (reporter == null) runCatching { r.disableLocationTracking() } }, OFFLINE_GRACE_MS)
    }

    /** Google's navigation terms are shown once, the first time. Returns whether they are accepted. */
    internal suspend fun termsAccepted(activity: Activity): Boolean {
        if (NavigationApi.areTermsAccepted(activity.application)) return true
        return withContext(Dispatchers.Main) {
            kotlinx.coroutines.suspendCancellableCoroutine { k ->
                NavigationApi.showTermsAndConditionsDialog(activity, "9jaRide") { accepted -> if (k.isActive) k.resumeWith(Result.success(accepted)) }
            }
        }
    }

    internal suspend fun navigator(activity: Activity): Navigator? = withContext(Dispatchers.Main) {
        kotlinx.coroutines.suspendCancellableCoroutine { k ->
            NavigationApi.getNavigator(activity, object : NavigationApi.NavigatorListener {
                override fun onNavigatorReady(navigator: Navigator) { if (k.isActive) k.resumeWith(Result.success(navigator)) }
                override fun onError(errorCode: Int) { Log.w(TAG, "navigation could not start (error $errorCode)"); if (k.isActive) k.resumeWith(Result.success(null)) }
            })
        }
    }

    /**
     * Gets a Fleet Engine token from our server and keeps it until a minute before it ends. The Driver SDK asks for one whenever it needs it,
     * from its own background thread, so asking blocks that thread and nothing else.
     */
    internal class TokenSource(private val client: ApiClient) {
        class Token(val value: String, val vehicleId: String, val endsAtMs: Long)

        @Volatile private var held: Token? = null

        suspend fun fresh(): Token {
            val o = client.call("GET", "/driver/fleet-engine/token", auth = true)
            val seconds = o["expiresInSeconds"]?.jsonPrimitive?.longOrNull ?: 600L
            val t = Token(o["token"]?.jsonPrimitive?.contentOrNull ?: error("no token"), o["vehicleId"]?.jsonPrimitive?.contentOrNull ?: error("no vehicle"),
                System.currentTimeMillis() + seconds * 1000)
            held = t
            return t
        }

        fun forSdk(): String {
            held?.takeIf { it.endsAtMs - System.currentTimeMillis() > 60_000 }?.let { return it.value }
            return runBlocking { fresh().value }
        }
    }
}
