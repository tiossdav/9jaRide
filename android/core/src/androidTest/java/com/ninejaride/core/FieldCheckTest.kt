package com.ninejaride.core

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.ninejaride.core.ui.components.FieldCheck
import com.ninejaride.core.ui.components.InputField
import org.junit.Test
import org.junit.runner.RunWith

/** Draws the three states of the live check at the end of an input box (it must not crash), and keeps a picture of them for looking at. */
@RunWith(AndroidJUnit4::class)
class FieldCheckTest {
    @Test fun showsCheckingAvailableAndTaken() {
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    Column(Modifier.padding(20.dp)) {
                        InputField("NIN (checking)", "12345678901", {}, "11 digits", status = FieldCheck.Checking)
                        InputField("LASDRI (free)", "LAS1234", {}, "number", status = FieldCheck.Ok)
                        InputField("Licence (taken)", "ABC12345AA01", {}, "number", error = "This driver's licence number is already registered.", status = FieldCheck.Taken)
                    }
                }
            }
            Thread.sleep(2500) // the spinner never goes idle, so there is nothing to wait for: give it a moment to draw
            // a picture of it, to look at with: adb pull /data/local/tmp/fieldcheck.png
            device.executeShellCommand("screencap -p /data/local/tmp/fieldcheck.png")
        }
    }
}
