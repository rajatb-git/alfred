package home.alfred.assistant

import android.app.assist.AssistStructure
import android.graphics.Bitmap
import android.util.Base64
import android.view.View
import java.io.ByteArrayOutputStream
import org.json.JSONObject

private const val LONGEST_SIDE = 1_280
private const val MOST_TEXT = 12_000

/** What was on the phone when Alfred was opened. It's only in memory, until he's opened again. */
object Screen {
    var app: String? = null
    var url: String? = null
    var text: String? = null
    var picture: Bitmap? = null

    fun clear() {
        app = null
        url = null
        text = null
        picture = null
    }

    /** As Alfred's server takes it. */
    fun view(): JSONObject? {
        // Opened from his own app, there was nothing under him.
        if (app == null && text == null && picture == null) return null
        val small = picture?.let {
            val scale = LONGEST_SIDE.toFloat() / maxOf(it.width, it.height, LONGEST_SIDE)
            // A picture straight from the screen can't be read until it's copied.
            val plain = it.copy(Bitmap.Config.ARGB_8888, false)
            val jpeg = ByteArrayOutputStream()
            Bitmap.createScaledBitmap(plain, (it.width * scale).toInt(), (it.height * scale).toInt(), true)
                .compress(Bitmap.CompressFormat.JPEG, 80, jpeg)
            Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP)
        }
        return JSONObject().put("app", app).put("url", url?.take(2_000)).put("text", text?.take(MOST_TEXT)).put("picture", small)
    }
}

private val TIMES = Regex("\\bthis (morning|afternoon|evening|week|weekend|month|year|time)\\b", RegexOption.IGNORE_CASE)
private val REFERS = Regex(
    "\\b(this|these|that|here|screen|page|picture|photo|article)\\b|\\b(read|translate|summari[sz]e|explain) it\\b",
    RegexOption.IGNORE_CASE,
)

/** Whether something said may be about the screen. If not, the screen stays on the phone. */
fun isAboutTheScreen(said: String) = REFERS.containsMatchIn(TIMES.replace(said, ""))

/** The words on a screen, a line for each part of it. */
fun wordsOf(screen: AssistStructure): String {
    val words = StringBuilder()
    fun read(node: AssistStructure.ViewNode) {
        if (node.visibility != View.VISIBLE || words.length > MOST_TEXT) return
        val line = node.text?.toString() ?: node.contentDescription?.toString()
        if (!line.isNullOrBlank()) words.appendLine(line.trim())
        for (i in 0 until node.childCount) read(node.getChildAt(i))
    }
    for (i in 0 until screen.windowNodeCount) read(screen.getWindowNodeAt(i).rootViewNode)
    return words.toString().trim()
}
