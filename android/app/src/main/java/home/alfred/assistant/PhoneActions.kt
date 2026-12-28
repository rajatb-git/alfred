package home.alfred.assistant

import android.content.Intent
import android.net.Uri
import org.json.JSONObject

/**
 * How the phone does something Alfred asked for. Only what's written here can be done, whatever
 * the server says.
 */
fun intentFor(action: JSONObject): Intent? = when (action.optString("do")) {
    "navigate" -> {
        val mode = when (action.optString("by")) {
            "foot" -> "w"
            "bike" -> "b"
            else -> "d"
        }
        val to = Uri.encode(action.getString("to"), ",")
        Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=$to&mode=$mode"))
            .setPackage("com.google.android.apps.maps")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    else -> null
}
