package home.alfred.assistant

import android.content.Context
import android.net.Uri
import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.util.TimeZone
import org.json.JSONException
import org.json.JSONObject

/** What Alfred says, and what the phone should do after it. */
class Reply(
    val speech: String,
    /** He asked something, so listen again. */
    val asksBack: Boolean,
    /** What he asked is whether to go ahead. */
    val needsOk: Boolean,
    val actions: List<JSONObject>,
    /** Its number, or null when no answer came. */
    val id: String?,
)

/** What went wrong, in words for the owner. */
class ServerProblem(message: String) : IOException(message)

/** The address and key in the link from Alfred's settings. */
fun readLink(link: Uri?): Pair<String, String>? {
    if (link?.scheme != "alfred" || link.host != "connect") return null
    val address = link.getQueryParameter("address")?.trimEnd('/')
    val key = link.getQueryParameter("key")
    val isWeb = Uri.parse(address ?: "").run { scheme in listOf("http", "https") && !host.isNullOrEmpty() }
    return if (isWeb && !key.isNullOrBlank()) address!! to key else null
}

/** Asks Alfred's server something, and gives back what it answers. */
private fun call(context: Context, path: String, body: JSONObject? = null): String {
    val prefs = Prefs(context)
    val address = prefs.address ?: throw ServerProblem(context.getString(R.string.wrong_key))
    val host = Uri.parse(address).host
    try {
        val connection = URL("$address$path").openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        // A slow model can take minutes to answer.
        connection.readTimeout = 180_000
        connection.setRequestProperty("Authorization", "Bearer ${prefs.key}")
        if (body != null) {
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            connection.outputStream.use { it.write(body.toString().toByteArray()) }
        }
        return when (connection.responseCode) {
            200, 204 -> connection.inputStream.bufferedReader().use { it.readText() }
            401 -> throw ServerProblem(context.getString(R.string.wrong_key))
            else -> throw ServerProblem(context.getString(R.string.no_answer, host))
        }
    } catch (problem: ServerProblem) {
        throw problem
    } catch (_: SocketTimeoutException) {
        throw ServerProblem(context.getString(R.string.too_slow))
    } catch (_: IOException) {
        throw ServerProblem(context.getString(R.string.no_answer, host))
    }
}

/** What's wrong with the connection, or null when Alfred answers and knows this phone. */
fun connectionProblem(context: Context): String? = try {
    call(context, "/api/voice/check")
    null
} catch (problem: ServerProblem) {
    problem.message
}

/**
 * Sends what was said to Alfred and waits for his answer. Everything with the same `conversation`
 * is one chat. `readOut` is what this answers, when he read out a message by himself.
 */
fun say(
    context: Context,
    text: String,
    conversation: String,
    readOut: String? = null,
    isLocked: Boolean = false,
    lastAnswer: String = "",
): Reply {
    val prefs = Prefs(context)
    val answer = call(
        context,
        "/api/voice/turn",
        JSONObject()
            .put("text", text)
            .put("conversationId", conversation)
            .put("timezone", TimeZone.getDefault().id)
            .put("readOut", readOut)
            .put("isLocked", isLocked)
            .put("lastAnswer", lastAnswer)
            .put("notifications", MessageService.running?.view())
            .put("canSeeScreen", prefs.seesScreen)
            .put("screen", if (prefs.seesScreen && isAboutTheScreen(text)) Screen.view() else null),
    )
    return try {
        val json = JSONObject(answer)
        val actions = json.optJSONArray("actions")
        Reply(
            speech = json.getString("speech"),
            asksBack = json.getBoolean("continueConversation"),
            needsOk = json.optBoolean("needsOk"),
            id = json.optString("answerId").ifEmpty { null },
            actions = List(actions?.length() ?: 0) { actions!!.getJSONObject(it) },
        )
    } catch (_: JSONException) {
        throw ServerProblem(context.getString(R.string.odd_answer))
    }
}
