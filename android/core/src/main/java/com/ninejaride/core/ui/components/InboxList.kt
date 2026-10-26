package com.ninejaride.core.ui.components

import com.ninejaride.core.ui.components.softScroll
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import com.ninejaride.core.data.InboxMessage
import com.ninejaride.core.ui.theme.C

/** The messages in the Inbox, newest first. Tapping one marks it read. */
@Composable
fun InboxList(messages: List<InboxMessage>, onRead: (String) -> Unit) {
    Column(Modifier.fillMaxWidth().softScroll().padding(horizontal = 20.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        messages.forEach { m ->
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(if (m.read) C.Bg else C.GreenTint).border(1.dp, C.Border, RoundedCornerShape(16.dp))
                    .tap({ if (!m.read) onRead(m.id) }, m.title).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (!m.read) Box(Modifier.size(8.dp).clip(CircleShape).background(C.GreenAccent))
                    Txt(m.title, 15f, 800, modifier = Modifier.weight(1f))
                    Txt(m.day, 11.5f, 500, C.Muted)
                }
                Txt(m.body, 13.5f, 500, C.Muted)
            }
        }
    }
}
