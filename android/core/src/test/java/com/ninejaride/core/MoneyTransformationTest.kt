package com.ninejaride.core

import androidx.compose.ui.text.AnnotatedString
import com.ninejaride.core.ui.components.MoneyTransformation
import org.junit.Assert.assertEquals
import org.junit.Test

class MoneyTransformationTest {
    private fun shown(raw: String) = MoneyTransformation.filter(AnnotatedString(raw)).text.text

    @Test fun groupsThousands() {
        assertEquals("1,000", shown("1000"))
        assertEquals("10,000", shown("10000"))
        assertEquals("1,000,000", shown("1000000"))
        assertEquals("2,500,000", shown("2500000"))
        assertEquals("999", shown("999"))
        assertEquals("", shown(""))
    }

    @Test fun theCursorFollowsTheDigitsBothWays() {
        val t = MoneyTransformation.filter(AnnotatedString("2500000"))
        val m = t.offsetMapping
        for (original in 0..7) {
            val moved = m.originalToTransformed(original)
            assertEquals("round trip at $original", original, m.transformedToOriginal(moved))
        }
        assertEquals(3, m.originalToTransformed(2)) // after "2,5"
        assertEquals(9, m.originalToTransformed(7)) // the end stays the end
    }
}
