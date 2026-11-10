package com.ninejaride.core

import com.ninejaride.core.ui.capture.CaptureFrame
import com.ninejaride.core.ui.capture.frameBox
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CaptureFrameTest {
    @Test fun everyFrameFitsInsideTheAreaAndKeepsItsShape() {
        for (frame in CaptureFrame.values()) for ((w, h) in listOf(1080f to 1800f, 1080f to 1200f, 800f to 2000f, 2000f to 800f)) {
            val b = frameBox(frame, w, h)
            assertTrue("$frame in ${w}x$h is inside", b.left >= 0f && b.top >= 0f && b.left + b.width <= w + 0.01f && b.top + b.height <= h + 0.01f)
            assertEquals("$frame keeps its shape", frame.aspect, b.width / b.height, 0.001f)
        }
    }

    @Test fun theFrameIsCentred() {
        val b = frameBox(CaptureFrame.Card, 1000f, 1600f)
        assertEquals(1000f / 2f, b.left + b.width / 2f, 0.01f)
        assertEquals(1600f / 2f, b.top + b.height / 2f, 0.01f)
    }

    @Test fun aCardIsWiderThanTallAndAPageIsTallerThanWide() {
        assertTrue(frameBox(CaptureFrame.Card, 1000f, 1600f).let { it.width > it.height })
        assertTrue(frameBox(CaptureFrame.Page, 1000f, 1600f).let { it.height > it.width })
        assertTrue(CaptureFrame.Face.oval && !CaptureFrame.Card.oval)
    }
}
