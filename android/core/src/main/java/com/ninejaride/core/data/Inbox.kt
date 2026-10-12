package com.ninejaride.core.data

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** One message in the person's Inbox (the welcome message today). [day] is the date it arrived, as the server wrote it (2026-10-12). */
data class InboxMessage(val id: String, val title: String, val body: String, val day: String, val read: Boolean)

/** The in-app Inbox, shared by the rider and driver apps. Messages are written by the server; the app only shows and marks them read. */
object Inbox {
    internal fun parse(o: JsonObject): List<InboxMessage> =
        (o["items"] as? JsonArray).orEmpty().mapNotNull { e ->
            val m = e.jsonObject
            InboxMessage(
                id = m["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                title = m["title"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                body = m["body"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                day = m["createdAt"]?.jsonPrimitive?.contentOrNull?.take(10).orEmpty(),
                read = m["read"]?.jsonPrimitive?.booleanOrNull == true,
            )
        }

    suspend fun load(client: ApiClient): List<InboxMessage> = parse(client.call("GET", "/me/messages", auth = true))

    suspend fun markRead(client: ApiClient, id: String) { client.call("POST", "/me/messages/$id/read", "{}", auth = true) }
}
