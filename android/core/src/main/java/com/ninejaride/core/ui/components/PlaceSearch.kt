package com.ninejaride.core.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ninejaride.core.data.ApiException
import com.ninejaride.core.data.Geocoding
import com.ninejaride.core.data.MapPoint
import com.ninejaride.core.data.Place
import com.ninejaride.core.ui.theme.C
import com.ninejaride.core.ui.theme.type
import kotlinx.coroutines.delay

/**
 * A full page to search for a place by name (the search covers Nigeria and puts nearby matches first) and pick one. Used for the driver's "Heading out" and
 * "Heading home" places. [current] is the place saved now, shown so the driver knows what they are replacing; [near] steers the search.
 */
@Composable
fun PlaceSearchScreen(title: String, prompt: String, current: String?, near: MapPoint?, error: String?, onPick: (Place) -> Unit, onBack: () -> Unit) {
    var query by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Place>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(query) {
        if (query.trim().length < 3) { results = emptyList(); searching = false; return@LaunchedEffect }
        searching = true; problem = null
        delay(450) // a short pause after typing
        try { results = Geocoding.search(query.trim(), near) }
        catch (e: ApiException) { results = emptyList(); problem = e.message }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) { results = emptyList(); problem = "Search is not available right now." }
        searching = false
    }

    Column(Modifier.fillMaxSize().background(C.Bg).imePadding()) {
        ScreenHeader(title, onBack = onBack)
        Column(Modifier.weight(1f).padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (current != null) Txt("Now: $current", 13f, 500, C.Muted)
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(C.Surface).border(1.5.dp, C.GreenAccent, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                BasicTextField(
                    value = query, onValueChange = { query = it }, singleLine = true, keyboardOptions = KeyboardOptions(capitalization = androidx.compose.ui.text.input.KeyboardCapitalization.Words, keyboardType = KeyboardType.Text),
                    textStyle = type(14.5f, 600, C.Ink), cursorBrush = SolidColor(C.GreenAccent), modifier = Modifier.weight(1f),
                    decorationBox = { inner -> Box { if (query.isEmpty()) Txt(prompt, 14.5f, 500, C.Disabled); inner() } },
                )
                if (query.isNotEmpty()) Icon24(Ic.Close, C.Faint, 16.dp, modifier = Modifier.tap({ query = ""; results = emptyList() }, "Clear"))
            }
            error?.let { Txt(it, 12.5f, 600, C.RedText) }
            if (searching) Txt("Searching...", 13f, 500, C.Muted)
            problem?.let { Txt(it, 13f, 600, C.RedText) }
            if (!searching && results.isEmpty() && problem == null && query.trim().length >= 3) Txt("No places found. Try the area or town too, like \"Bodija, Ibadan\".", 13f, 500, C.Muted)
            Column(Modifier.weight(1f).softScroll()) {
                results.take(8).forEach { p ->
                    val parts = p.address.split(", ")
                    Row(Modifier.fillMaxWidth().tap({ onPick(p) }, p.address).padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        RoundIconTile(Ic.Pin, C.GreenAccent, C.GreenTint, 38.dp, iconSize = 20.dp)
                        Column(Modifier.weight(1f)) {
                            Txt(parts.first(), 14f, 600, maxLines = 1)
                            val sub = parts.drop(1).joinToString(", ")
                            if (sub.isNotEmpty()) Txt(sub, 12f, 500, C.Muted, maxLines = 1)
                        }
                    }
                    Divider()
                }
            }
        }
    }
}
