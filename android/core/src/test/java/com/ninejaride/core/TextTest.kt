package com.ninejaride.core

import com.ninejaride.core.format.capitaliseSentences
import com.ninejaride.core.format.capitaliseWords
import org.junit.Assert.assertEquals
import org.junit.Test

class TextTest {
    @Test fun everyWordGetsACapital() {
        assertEquals("Ada Obi", capitaliseWords("ada obi"))
        assertEquals("12 Allen Avenue, Ikeja", capitaliseWords("12 allen avenue, ikeja"))
        assertEquals("Ade-Bayo", capitaliseWords("ade-bayo"))
        assertEquals("Flat 3/B", capitaliseWords("flat 3/b"))
        assertEquals("Toyota Corolla (Silver)", capitaliseWords("toyota corolla (silver)"))
    }

    @Test fun theRestOfAWordIsLeftAsTyped() {
        assertEquals("McDonald", capitaliseWords("mcDonald"))
        assertEquals("O'neil", capitaliseWords("o'neil"))
        assertEquals("Ade's Taxi", capitaliseWords("ade's taxi"))
        assertEquals("TOYOTA Corolla", capitaliseWords("TOYOTA corolla"))
    }

    @Test fun lengthNeverChanges() {
        for (s in listOf("", "  ada", "ada obi", "ß x", "a-b c/d")) assertEquals(s.length, capitaliseWords(s).length)
        for (s in listOf("", "  ada", "he left. she stayed", "ß x")) assertEquals(s.length, capitaliseSentences(s).length)
    }

    @Test fun aNoteAndEachSentenceStartWithACapital() {
        assertEquals("Driver was late. Rider called twice! Then left", capitaliseSentences("driver was late. rider called twice! then left"))
        assertEquals("First line\nSecond line", capitaliseSentences("first line\nsecond line"))
        assertEquals("  Spaces first", capitaliseSentences("  spaces first"))
        assertEquals("Paid via ref abc123", capitaliseSentences("paid via ref abc123"))
    }
}
