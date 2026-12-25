package com.ninejaride.driver.recording

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.ninejaride.core.data.ApiClient
import com.ninejaride.core.data.RecordingRules
import com.ninejaride.driver.BuildConfig
import com.ninejaride.driver.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File

/** What the driver sees about recording: whether it is on, and if not, why. Read by the ride screens. */
object RecordingStatus {
    var active by mutableStateOf(false)
    var note by mutableStateOf<String?>(null)
}

/**
 * Records a trip's audio, in the open. It is a foreground service with the microphone type, so Android shows its own microphone indicator and a
 * notification says plainly that recording is on. It is started only when the trip begins (the driver's own tap on "Start trip") (see [TripRecorder]) and stops when the trip
 * ends. It cuts the audio into ten-minute pieces and hands each to [RecordingUploader]; if the microphone is taken by something else, it says so
 * instead of pretending.
 */
class TripRecordingService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var recorder: MediaRecorder? = null
    private var rideId: String? = null
    private var segmentNo = 0
    private var segmentStart = 0L
    private var current: File? = null
    private var stopping = false
    private var failures = 0
    private lateinit var api: ApiClient

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        api = ApiClient(this, BuildConfig.API_BASE_URL, BuildConfig.VERSION_NAME)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { finish(); return START_NOT_STICKY }
            ACTION_START -> {
                val ride = intent.getStringExtra(EXTRA_RIDE)
                startInForeground() // Android requires the notice within seconds of startForegroundService
                if (ride == null || !canRecord(this)) { RecordingStatus.note = "Not recording: the microphone permission is off."; stopSelf(); return START_NOT_STICKY }
                if (recorder != null && rideId == ride) return START_NOT_STICKY // already recording this trip: never a second recording
                rideId = ride
                stopping = false; failures = 0
                segmentNo = nextSegmentNo(this, ride)
                if (!startSegment()) { RecordingStatus.active = false; stopSelf(); return START_NOT_STICKY }
                return START_NOT_STICKY // not restarted by Android with no intent: a recording must only ever start from the driver's tap
            }
        }
        stopSelf()
        return START_NOT_STICKY
    }

    private fun startInForeground() {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Trip audio recording", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Shown while a trip's audio is being recorded for safety"
            setShowBadge(false)
        })
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val note: Notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(com.ninejaride.core.R.drawable.ic_stat_9)
            .setContentTitle("Trip audio is being recorded")
            .setContentText("For safety. It stops when the trip ends.")
            .setOngoing(true)
            .setContentIntent(open)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
        if (Build.VERSION.SDK_INT >= 30) startForeground(NOTIFICATION_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) else startForeground(NOTIFICATION_ID, note)
    }

    @Suppress("DEPRECATION")
    private fun newRecorder() = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(this) else MediaRecorder()

    /** Begins the next piece. False (and a note for the driver) when the microphone cannot be opened. */
    private fun startSegment(): Boolean {
        val ride = rideId ?: return false
        val dir = File(RecordingUploader.folder(this), ride).apply { mkdirs() }
        val file = File(dir, "seg-$segmentNo.m4a.part")
        return try {
            recorder = newRecorder().apply {
                setAudioSource(MediaRecorder.AudioSource.MIC)
                setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                setAudioChannels(1); setAudioSamplingRate(16_000); setAudioEncodingBitRate(32_000) // clear speech, about 14 MB an hour
                setMaxDuration(RecordingRules.SEGMENT_MS.toInt())
                setOutputFile(file.absolutePath)
                setOnInfoListener { _, what, _ -> if (what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED) handler.post { rotate() } }
                setOnErrorListener { _, what, _ -> Log.w(TAG, "the recorder reported error $what"); handler.post { onRecorderError() } }
                prepare(); start()
            }
            current = file; segmentStart = System.currentTimeMillis()
            RecordingStatus.active = true; RecordingStatus.note = null
            true
        } catch (e: Exception) {
            Log.w(TAG, "could not start recording: ${e.javaClass.simpleName}")
            runCatching { recorder?.release() }; recorder = null; file.delete()
            RecordingStatus.note = "Not recording: the microphone could not be opened (another app may be using it)."
            false
        }
    }

    /** Ends the current piece and, when it holds sound, saves it with its details so it can be sent. */
    private fun endSegment() {
        val r = recorder ?: return
        val file = current
        val endedAt = System.currentTimeMillis()
        recorder = null; current = null
        val ok = try { r.stop(); true } catch (e: RuntimeException) { false } // stop() throws when nothing was recorded
        runCatching { r.release() }
        if (file == null) return
        if (!ok || file.length() < 2_000) { file.delete(); return }
        val done = File(file.path.removeSuffix(".part"))
        if (!file.renameTo(done)) { file.delete(); return }
        // the details file is written last: a piece without one is never sent, so a half-saved piece cannot be mistaken for a whole one
        File(done.path + ".json").writeText(JSONObject().put("rideId", rideId).put("segmentNo", segmentNo).put("startedAtMs", segmentStart).put("endedAtMs", endedAt).toString())
        segmentNo = nextSegmentNo(this, rideId ?: return)
        scope.launch { RecordingUploader.drain(this@TripRecordingService, api) }
    }

    private fun rotate() { if (stopping) return; endSegment(); if (!startSegment()) giveUp() }

    /** The microphone was taken or the recorder failed: keep what was recorded, and try once or twice more before saying it has stopped. */
    private fun onRecorderError() {
        if (stopping) return
        endSegment()
        if (++failures > 3) { giveUp(); return }
        scope.launch { delay(3_000); handler.post { if (!stopping && !startSegment()) giveUp() } }
    }

    private fun giveUp() {
        RecordingStatus.active = false
        if (RecordingStatus.note == null) RecordingStatus.note = "Recording stopped: the microphone is not available."
        finish(sendRemaining = true)
    }

    /** The trip is over (or recording cannot go on): save the last piece, send what is waiting, and stop. */
    private fun finish(sendRemaining: Boolean = true) {
        stopping = true
        endSegment()
        RecordingStatus.active = false
        scope.launch {
            if (sendRemaining) {
                var attempt = 0
                // a few tries while the network recovers; whatever is still left is sent the next time the app starts
                while (!RecordingUploader.drain(this@TripRecordingService, api) && attempt < 4) { delay(RecordingRules.retryDelayMs(attempt)); attempt++ }
            }
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    override fun onDestroy() {
        stopping = true
        runCatching { recorder?.let { it.stop(); it.release() } }
        recorder = null
        RecordingStatus.active = false
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "TripRecording"
        private const val CHANNEL = "trip_recording_v1"
        private const val NOTIFICATION_ID = 9101
        const val ACTION_START = "com.ninejaride.driver.recording.START"
        const val ACTION_STOP = "com.ninejaride.driver.recording.STOP"
        const val EXTRA_RIDE = "ride"

        fun canRecord(context: Context) = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

        /** Pieces are numbered per trip from a counter kept on the phone, so a restarted app carries on after the last piece instead of repeating numbers. */
        fun nextSegmentNo(context: Context, ride: String): Int {
            val prefs = context.getSharedPreferences("trip_audio", Context.MODE_PRIVATE)
            val n = prefs.getInt("next_$ride", 0)
            prefs.edit().putInt("next_$ride", n + 1).apply()
            return n
        }
    }
}
