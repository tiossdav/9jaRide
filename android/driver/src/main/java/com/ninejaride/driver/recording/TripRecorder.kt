package com.ninejaride.driver.recording

import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.ContextCompat

/**
 * The one place the rest of the app starts and stops trip audio. Recording begins only when:
 *   1. the server has switched trip audio on and this driver has agreed to the current notice ([setAllowed], set from the server's answer), and
 *   2. the driver has allowed the microphone, and
 *   3. the trip has begun: the driver tapped "Start trip" (or the app is reopened on a trip already under way), never because the phone is merely near the pickup.
 * Each failure of 1 or 2 leaves a plain note on the driver's screen instead of recording quietly or failing silently.
 */
object TripRecorder {
    private fun prefs(context: Context) = context.getSharedPreferences("trip_audio", Context.MODE_PRIVATE)

    fun allowed(context: Context): Boolean = prefs(context).getBoolean("allowed", false)

    /** Remembered on the phone so a trip that is restored after the app restarts is handled the same way. */
    fun setAllowed(context: Context, allowed: Boolean) { prefs(context).edit().putBoolean("allowed", allowed).apply() }

    /** True when recording will happen on arrival but the microphone has not been allowed yet: the screen asks for it first. */
    fun needsMicrophonePermission(context: Context): Boolean = allowed(context) && !TripRecordingService.canRecord(context)

    fun startIfAllowed(context: Context, rideId: String): Boolean {
        if (!allowed(context)) { RecordingStatus.note = null; return false } // switched off, or not agreed yet: there is nothing to record and nothing to claim
        if (!TripRecordingService.canRecord(context)) { RecordingStatus.note = "Not recording: the microphone is not allowed. The trip carries on as normal."; return false }
        return try {
            ContextCompat.startForegroundService(context, Intent(context, TripRecordingService::class.java).setAction(TripRecordingService.ACTION_START).putExtra(TripRecordingService.EXTRA_RIDE, rideId))
            true
        } catch (e: Exception) {
            Log.w("TripRecorder", "recording could not be started: ${e.javaClass.simpleName}")
            RecordingStatus.note = "Not recording: Android did not allow the recording to start."
            false
        }
    }

    /** The trip has ended or been cancelled: save the last piece, send what is waiting and stop. Safe to call when nothing is recording. */
    fun stop(context: Context) {
        runCatching { context.startService(Intent(context, TripRecordingService::class.java).setAction(TripRecordingService.ACTION_STOP)) }
        RecordingStatus.active = false
    }
}
