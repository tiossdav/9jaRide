package com.ninejaride.core

import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.rule.GrantPermissionRule
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import com.ninejaride.core.ui.capture.CaptureFrame
import com.ninejaride.core.ui.capture.DocumentCameraActivity
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Opens the document camera on a phone or emulator for each guide, and saves a screenshot of each to /data/local/tmp (for looking at, with adb pull). */
@RunWith(AndroidJUnit4::class)
class DocumentCameraTest {
    @get:Rule val camera: GrantPermissionRule = GrantPermissionRule.grant(android.Manifest.permission.CAMERA)

    @Test fun opensWithEachFrame() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        for (frame in CaptureFrame.values()) {
            val out = Uri.fromFile(File(ctx.cacheDir, "out_${frame.name}.jpg"))
            val intent = Intent(ctx, DocumentCameraActivity::class.java)
                .putExtra(DocumentCameraActivity.OUTPUT, out.toString()).putExtra(DocumentCameraActivity.FRAME, frame.name)
                .putExtra(DocumentCameraActivity.FRONT, frame == CaptureFrame.Face).putExtra(DocumentCameraActivity.TITLE, "Take a photo: ${frame.name}")
            ActivityScenario.launch<DocumentCameraActivity>(intent).use {
                Thread.sleep(4000)
                device.executeShellCommand("screencap -p /data/local/tmp/cam_${frame.name}.png") // look at it with: adb pull /data/local/tmp/cam_Card.png
            }
        }
    }

    /** The whole path: take the picture, see it, choose "Use photo", and the file is at the place the caller asked for with the result "saved". */
    @Test fun takesReviewsAndSavesThePhoto() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        val out = File(ctx.cacheDir, "kept.jpg").apply { delete() }
        val intent = Intent(ctx, DocumentCameraActivity::class.java)
            .putExtra(DocumentCameraActivity.OUTPUT, Uri.fromFile(out).toString()).putExtra(DocumentCameraActivity.FRAME, CaptureFrame.Card.name)
        ActivityScenario.launchActivityForResult<DocumentCameraActivity>(intent).use { scenario ->
            device.wait(Until.findObject(By.text("OK")), 3000)?.click() // Android's "built for an older version" notice about the test app itself
            val shutter = device.wait(Until.findObject(By.desc("Take photo")), 15000)
            assertTrue("the shutter is shown", shutter != null)
            Thread.sleep(2000)
            shutter!!.click()
            val use = device.wait(Until.findObject(By.text("Use photo")), 15000)
            assertTrue("the picture is shown with Retake and Use photo", use != null && device.hasObject(By.text("Retake")))
            use!!.click()
            Thread.sleep(2500)
            assertEquals(android.app.Activity.RESULT_OK, scenario.result.resultCode)
        }
        assertTrue("the picture was saved where the caller asked", out.exists() && out.length() > 10_000)
    }
}
