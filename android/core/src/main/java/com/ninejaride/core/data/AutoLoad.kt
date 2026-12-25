package com.ninejaride.core.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Loads something a screen is waiting for and, when it fails (no connection, the server busy or waking up), asks again by itself:
 * first after 1.5 s, then a little longer each time, never more than 15 s apart. The screen shows a skeleton meanwhile, never a
 * "Try again" button. It stops when [wanted] turns false (the screen was closed, the app went to the background) or when the answer
 * can never come (signed out, not this person's), and then returns null.
 */
suspend fun <T> loadUntilDone(wanted: () -> Boolean = { true }, block: suspend () -> T): T? {
    var wait = 1_500L
    while (wanted()) {
        try {
            return block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiException) {
            if (e.status == 401 || e.status == 403) return null
        } catch (_: Exception) {
            // no connection or a bad answer: wait and ask again
        }
        delay(wait)
        wait = minOf(wait * 2, 15_000L)
    }
    return null
}

/**
 * One list or page on a screen: [loaded] turns true at the first answer, and until then the screen shows a skeleton. Asking again
 * while a load is still going does not start a second one.
 */
class AutoLoad(private val scope: CoroutineScope, private val wanted: () -> Boolean = { true }) {
    var loaded by mutableStateOf(false)
        private set
    private var job: Job? = null

    fun load(block: suspend () -> Unit) {
        if (job?.isActive == true) return
        job = scope.launch { if (loadUntilDone(wanted) { block() } != null) loaded = true }
    }

    /** Forgets what was loaded (signing out), so the next person sees a skeleton, not the last person's list. */
    fun reset() {
        job?.cancel(); job = null; loaded = false
    }
}
