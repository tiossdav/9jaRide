package com.ninejaride.driver.recording

import android.content.Context
import android.util.Log
import com.ninejaride.core.data.ApiClient
import com.ninejaride.core.data.ApiException
import com.ninejaride.core.data.RecordingRules
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.io.File

/** One finished piece of a trip's audio waiting on the phone: the audio file and the small details file beside it. */
data class PendingPiece(val audio: File, val details: File, val rideId: String, val segmentNo: Int, val startedAtMs: Long, val endedAtMs: Long)

/**
 * Sends the recorded pieces to the server, one at a time, oldest first. A piece is deleted from the phone only after the server has said it has it
 * (or has said it will never take it). If the network is down the piece simply stays and is tried again later: when the next piece finishes,
 * when the trip ends, and whenever the app starts. Only one send runs at a time, so a piece can never go twice from this phone.
 */
object RecordingUploader {
    private val one = Mutex()

    fun folder(context: Context): File = File(context.filesDir, "trip-audio").apply { mkdirs() }

    fun pending(context: Context): List<PendingPiece> =
        folder(context).walkTopDown().filter { it.isFile && it.name.endsWith(".json") }.mapNotNull { details ->
            runCatching {
                val j = JSONObject(details.readText())
                val audio = File(details.path.removeSuffix(".json"))
                if (!audio.exists()) { details.delete(); return@runCatching null }
                PendingPiece(audio, details, j.getString("rideId"), j.getInt("segmentNo"), j.getLong("startedAtMs"), j.getLong("endedAtMs"))
            }.getOrNull()
        }.sortedBy { it.startedAtMs }.toList()

    /** Tries to send everything waiting. True when nothing is left to send (or nothing could ever be sent); false when something should be tried again. */
    suspend fun drain(context: Context, api: ApiClient): Boolean = one.withLock {
        var allSent = true
        for (p in pending(context)) {
            if (RecordingRules.isStale(System.currentTimeMillis() - p.endedAtMs)) { discard(p, "kept too long without reaching the server"); continue }
            try {
                api.upload(
                    "/driver/rides/${p.rideId}/recordings", p.audio.readBytes(), "part-${p.segmentNo}.m4a", "audio/mp4",
                    mapOf("segmentNo" to p.segmentNo.toString(), "startedAt" to iso(p.startedAtMs), "endedAt" to iso(p.endedAtMs)),
                )
                p.audio.delete(); p.details.delete()
            } catch (e: ApiException) {
                if (RecordingRules.permanent(e.status, e.code)) discard(p, "refused by the server (${e.status} ${e.code ?: ""})") else allSent = false
            } catch (e: Exception) {
                Log.w("RecordingUploader", "a recording piece could not be sent yet: ${e.javaClass.simpleName}")
                allSent = false
            }
        }
        allSent
    }

    private fun discard(p: PendingPiece, why: String) {
        Log.w("RecordingUploader", "dropping piece ${p.segmentNo} of a trip: $why")
        p.audio.delete(); p.details.delete()
    }

    /** Removes half-finished files left by a crash (no details file): they cannot be played or sent. */
    fun cleanOrphans(context: Context) {
        folder(context).walkTopDown().filter { it.isFile && it.name.endsWith(".part") && System.currentTimeMillis() - it.lastModified() > 60_000 }.forEach { it.delete() }
    }

    private fun iso(ms: Long): String = java.time.Instant.ofEpochMilli(ms).toString()
}
