package home.alfred.assistant

import android.content.Context
import android.net.Uri
import android.util.Log
import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.util.TimeZone
import org.json.JSONArray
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
    /** The keys of the messages that are read out in it. */
    val heardNow: List<String> = emptyList(),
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
private fun call(context: Context, path: String, body: JSONObject? = null, patienceMs: Int = 180_000): String {
    val prefs = Prefs(context)
    val address = prefs.address ?: throw ServerProblem(context.getString(R.string.wrong_key))
    val host = Uri.parse(address).host
    try {
        val connection = URL("$address$path").openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        // A slow model can take minutes to answer.
        connection.readTimeout = patienceMs
        connection.setRequestProperty("Authorization", "Bearer ${prefs.key}")
        // So that he can say when there's a newer version.
        val build = context.packageManager.getPackageInfo(context.packageName, 0).longVersionCode
        connection.setRequestProperty("X-App-Build", build.toString())
        if (body != null) {
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
        }
        try {
            connection.connect()
        } catch (_: SocketTimeoutException) {
            // Nobody's there, which asking again doesn't help.
            throw ServerProblem(context.getString(R.string.no_answer, host))
        }
        if (body != null) {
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

/**
 * Fails with what's wrong when Alfred doesn't answer or doesn't know this phone. Otherwise gives back
 * the newer version of this app, or null when this is the newest.
 */
fun newerVersion(context: Context): String? {
    val answer = call(context, "/api/voice/check")
    return try {
        if (answer.isEmpty()) null else JSONObject(answer).getString("newVersion")
    } catch (_: JSONException) {
        throw ServerProblem(context.getString(R.string.odd_answer))
    }
}

/** What a new message is about, to be said out loud, or null when he can't tell now. */
fun gistOf(context: Context, from: String, texts: List<String>): String? = try {
    val body = JSONObject().put("from", from.take(200)).put("texts", JSONArray(texts.takeLast(20).map { it.take(1_000) }))
    // The next messages wait for this one, and without it he still says who wrote.
    JSONObject(call(context, "/api/voice/gist", body, patienceMs = 45_000)).getString("gist")
} catch (problem: Exception) {
    Log.w("Alfred", "Couldn't tell what a message is about", problem)
    null
}

/**
 * Sends what was said to Alfred and waits for his answer. Everything with the same `conversation`
 * is one chat. `readOut` is what this answers, when he read out a message by himself, and `cutIn`
 * whether they did so before he was done.
 */
fun say(
    context: Context,
    text: String,
    conversation: String,
    readOut: String? = null,
    cutIn: Boolean = false,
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
            .put("cutIn", cutIn)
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
            heardNow = json.optJSONArray("heardNow")?.let { keys -> List(keys.length()) { keys.getString(it) } }.orEmpty(),
            actions = List(actions?.length() ?: 0) { actions!!.getJSONObject(it) },
        )
    } catch (_: JSONException) {
        throw ServerProblem(context.getString(R.string.odd_answer))
    }
}
