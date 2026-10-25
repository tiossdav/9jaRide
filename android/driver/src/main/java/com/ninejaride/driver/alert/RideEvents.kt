package com.ninejaride.driver.alert

import kotlinx.coroutines.flow.MutableSharedFlow

/**
 * Things the background push service tells the running app, so it can look at the ride right away instead of at the next turn of its timer.
 * (A push that arrives while the app is closed only shows a notification: the app looks at the ride when it is opened.)
 */
object RideEvents {
    /** The rider changed the drop-off: read the ride now. */
    val refresh = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
}
