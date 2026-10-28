package com.ninejaride.driver.alert

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import com.ninejaride.driver.MainActivity
import com.ninejaride.driver.R

/**
 * The loud alert for a new booking. It does two things together, because each covers what the other cannot:
 *  - a high-priority notification with a full-screen intent, which Android allows to light up the screen and open the app
 *    over the lock screen or another app (it needs a high-importance channel, but not a sound of its own);
 *  - a looping ringtone on the alarm volume, which keeps sounding until the driver answers or the offer runs out.
 *
 * The ring comes from ONE place. The notification is posted on a channel with no sound and no vibration of its own, so the looping ring is never laid over a
 * second copy of itself; only when the looping ring cannot be played is the notification posted on the channel that carries the sound. Starting and stopping
 * are one at a time (the push handler, the offer watcher and the screen can all call them at once) and the ring ends by itself when the offer does.
 * Only Android's own notification channel settings decide whether the notification gets through Do Not Disturb, so the app also asks the driver to allow it
 * (see [needsDndAccess]). Call [start] again for the same booking and nothing doubles up.
 */
object BookingAlert {
    /**
     * The booking sound and vibration: the preferred ringtone (res/raw/booking_ring.mp3), looping on the alarm volume until the driver answers
     * or the offer runs out. Set to false to make bookings silent (the notification and Accept / Decline screen still show).
     */
    const val ALARM_ON = true

    // A notification channel keeps the sound it was first created with, so the new ringtone needs a new channel; the old ones are removed.
    private const val CHANNEL = "booking_alerts_v2" // carries the ring itself: used only when the looping ring could not be played
    private const val RING_CHANNEL = "booking_alerts_v3" // the usual one: high importance (so the full-screen intent works), but no sound or vibration of its own
    private const val OLD_CHANNEL = "booking_alerts_v1"
    private const val QUIET_CHANNEL = "booking_quiet_v1"
    private const val NOTIFICATION_ID = 9001

    private var player: MediaPlayer? = null
    private var ringingFor: String? = null
    private var savedVolume: Int? = null

    private fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        runCatching { manager.deleteNotificationChannel(OLD_CHANNEL) } // it still carries the old ringtone
        if (!ALARM_ON) {
            if (manager.getNotificationChannel(QUIET_CHANNEL) == null) {
                manager.createNotificationChannel(NotificationChannel(QUIET_CHANNEL, "New bookings (silent)", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "A booking pop-up with no sound"
                    setSound(null, null)
                    enableVibration(false)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    setShowBadge(true)
                })
            }
            return
        }
        if (manager.getNotificationChannel(RING_CHANNEL) == null) {
            manager.createNotificationChannel(NotificationChannel(RING_CHANNEL, "New bookings", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "The pop-up for a booking; the ring comes from the app"
                setSound(null, null)
                enableVibration(false)
                enableLights(true)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                setBypassDnd(true) // only takes effect once the driver has allowed Do Not Disturb access
                setShowBadge(true)
            })
        }
        if (manager.getNotificationChannel(CHANNEL) != null) return
        val sound = Uri.parse("android.resource://${context.packageName}/${R.raw.booking_ring}")
        val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "New bookings", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "A loud alert when a rider asks for a trip"
            setSound(sound, attrs)
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 600, 300, 600, 300, 600)
            enableLights(true)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setBypassDnd(true) // only takes effect once the driver has allowed Do Not Disturb access
            setShowBadge(true)
        })
    }

    /** Starts (or keeps) the alert for this booking. [seconds] is how long the offer lasts, so the alert ends with it. */
    @Synchronized
    fun start(context: Context, rideId: String, riderName: String, pickup: String, seconds: Int) {
        val app = context.applicationContext
        if (ringingFor == rideId) return
        stop(app)
        ringingFor = rideId
        ensureChannel(app)
        // the ring first, so the notification below knows whether it has to carry the sound itself
        val rang = ALARM_ON && ring(app)
        // The full-screen intent opens a small Accept / Decline screen over the lock screen, not the whole app.
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val open = PendingIntent.getActivity(app, 1, IncomingBookingActivity.intent(app, rideId, riderName, pickup, seconds), flags)
        val acceptNow = PendingIntent.getActivity(app, 2, IncomingBookingActivity.intent(app, rideId, riderName, pickup, seconds, auto = "accept"), flags)
        val declineNow = PendingIntent.getActivity(app, 3, IncomingBookingActivity.intent(app, rideId, riderName, pickup, seconds, auto = "decline"), flags)
        val note = NotificationCompat.Builder(app, if (!ALARM_ON) QUIET_CHANNEL else if (rang) RING_CHANNEL else CHANNEL)
            .setSmallIcon(com.ninejaride.core.R.drawable.ic_stat_9)
            .setContentTitle("New booking")
            .setContentText("$riderName is waiting at $pickup")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setFullScreenIntent(open, true)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true) // posting it again never sounds it again
            .setAutoCancel(false)
            .setTimeoutAfter(seconds.coerceAtLeast(5) * 1000L)
            .addAction(0, "Decline", declineNow)
            .addAction(0, "Accept", acceptNow)
            .build()
        runCatching { app.getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, note) }
        if (ALARM_ON) vibrate(app, true)
        wake(app, seconds)
        // however the offer ends, the ring does not outlive it: a lost connection or a missed stop cannot leave it sounding
        val end = Runnable { stop(app) }
        autoStop = end
        mainHandler.postDelayed(end, (seconds.coerceAtLeast(5) + 2) * 1000L)
    }

    private val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var autoStop: Runnable? = null

    private var wakeLock: android.os.PowerManager.WakeLock? = null

    /** Lights the screen for the length of the offer, for phones that do not show the full-screen screen by themselves. */
    @Suppress("DEPRECATION")
    private fun wake(context: Context, seconds: Int) {
        runCatching {
            val pm = context.getSystemService(android.os.PowerManager::class.java)
            wakeLock = pm.newWakeLock(android.os.PowerManager.SCREEN_BRIGHT_WAKE_LOCK or android.os.PowerManager.ACQUIRE_CAUSES_WAKEUP, "9jaRidePro:booking")
                .apply { acquire(seconds.coerceIn(5, 60) * 1000L) }
        }
    }

    /** Ends the alert: the driver answered, the offer ran out, or the ride was taken. Safe to call at any time. */
    @Synchronized
    fun stop(context: Context) {
        val app = context.applicationContext
        ringingFor = null
        autoStop?.let { mainHandler.removeCallbacks(it) }
        autoStop = null
        player?.let { runCatching { it.stop() }; it.release() }
        player = null
        savedVolume?.let { v -> runCatching { app.getSystemService(AudioManager::class.java).setStreamVolume(AudioManager.STREAM_ALARM, v, 0) } }
        savedVolume = null
        vibrate(app, false)
        runCatching { wakeLock?.takeIf { it.isHeld }?.release() }
        wakeLock = null
        runCatching { app.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID) }
    }

    /** Plays the looping ring. False when it could not be played, so the notification carries the sound instead. */
    private fun ring(context: Context): Boolean =
        runCatching { ringOrThrow(context); true }.getOrElse {
            android.util.Log.w("BookingAlert", "the booking ringtone could not be played: $it")
            player?.let { p -> runCatching { p.release() } }; player = null
            false
        }

    private fun ringOrThrow(context: Context) {
        run {
            val audio = context.getSystemService(AudioManager::class.java)
            // The alarm volume is raised for the length of the alert, then put back as the driver had it.
            if (savedVolume == null) savedVolume = audio.getStreamVolume(AudioManager.STREAM_ALARM) // never keep a volume the ring itself had raised
            audio.setStreamVolume(AudioManager.STREAM_ALARM, audio.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
            player = MediaPlayer().apply {
                setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                context.resources.openRawResourceFd(R.raw.booking_ring).use { setDataSource(it.fileDescriptor, it.startOffset, it.length) }
                isLooping = true
                prepare()
                start()
            }
        }
    }

    private fun vibrate(context: Context, on: Boolean) {
        runCatching {
            val vibrator: Vibrator = if (Build.VERSION.SDK_INT >= 31) context.getSystemService(VibratorManager::class.java).defaultVibrator else @Suppress("DEPRECATION") context.getSystemService(Vibrator::class.java)
            if (on) vibrator.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 600, 300, 600, 900), 0), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
            else vibrator.cancel()
        }
    }

    // ---- what the driver has allowed, for the checks before going online

    fun notificationsAllowed(context: Context): Boolean = context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()

    fun fullScreenAllowed(context: Context): Boolean = Build.VERSION.SDK_INT < 34 || context.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()

    fun needsDndAccess(context: Context): Boolean = !context.getSystemService(NotificationManager::class.java).isNotificationPolicyAccessGranted

    /**
     * Not every phone has a Do Not Disturb access page (some makers replace it with their own). When this phone has none, the app
     * cannot ask for it, so it does not nag; the booking still rings on the alarm volume.
     */
    fun dndSettingsAvailable(context: Context): Boolean =
        Intent(android.provider.Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS).resolveActivity(context.packageManager) != null
}
