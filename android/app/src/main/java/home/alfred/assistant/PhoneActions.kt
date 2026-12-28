package home.alfred.assistant

import android.Manifest
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.SearchManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.provider.AlarmClock
import android.provider.MediaStore
import android.telephony.PhoneNumberUtils
import android.telephony.SmsManager
import android.telephony.TelephonyManager
import android.util.Log
import android.view.KeyEvent
import java.util.Locale
import kotlin.concurrent.thread
import org.json.JSONObject

private const val YOUTUBE_MUSIC = "com.google.android.apps.youtube.music"

/** What went wrong with something on the phone, in words for the owner. */
class PhoneProblem(message: String) : Exception(message)

private fun Context.isAllowed(permission: String) =
    checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

/** Names as they're heard: "You Tube" is YouTube. */
private fun plain(name: String) = name.lowercase().filter(Char::isLetterOrDigit)

private fun appsOf(context: Context) = context.packageManager
    .queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)

/**
 * What to open for something Alfred asked for, or null when `doHere` does it without opening
 * anything. Only what's written in these two can be done, whatever the server says.
 */
fun intentFor(context: Context, action: JSONObject): Intent? {
    val intent = when (action.optString("do")) {
        "navigate" -> {
            val mode = when (action.optString("by")) {
                "foot" -> "w"
                "bike" -> "b"
                else -> "d"
            }
            val to = Uri.encode(action.getString("to"), ",")
            Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=$to&mode=$mode"))
                .setPackage("com.google.android.apps.maps")
        }

        "call" -> {
            val number = action.getString("number")
            val phone = context.getSystemService(TelephonyManager::class.java)
            // Android has people press the button themselves for an emergency number.
            val calls = context.isAllowed(Manifest.permission.CALL_PHONE) && !phone.isEmergencyNumber(number)
            Intent(if (calls) Intent.ACTION_CALL else Intent.ACTION_DIAL, Uri.fromParts("tel", number, null))
        }

        "text" -> {
            if (context.isAllowed(Manifest.permission.SEND_SMS)) return null
            Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", action.getString("number"), null))
                .putExtra("sms_body", action.getString("text"))
        }

        // Their chat with the text written in. WhatsApp lets no other app press send.
        "whatsapp" -> {
            val name = action.getString("name")
            val number = action.getString("number")
            val text = Uri.encode(action.getString("text"))
            val installed = appsOf(context).map { it.activityInfo.packageName }
            val whatsapp = listOf("com.whatsapp", "com.whatsapp.w4b").find { it in installed }
                ?: throw PhoneProblem(context.getString(R.string.no_whatsapp, name))
            // WhatsApp needs the country code, which contacts are often saved without.
            val country = context.getSystemService(TelephonyManager::class.java).simCountryIso
                .ifEmpty { Locale.getDefault().country }
            val fullNumber = PhoneNumberUtils.formatNumberToE164(number, country.uppercase())
                ?: throw PhoneProblem(context.getString(R.string.no_full_number, name, number))
            Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/${fullNumber.removePrefix("+")}?text=$text"))
                .setPackage(whatsapp)
        }

        "alarm" -> Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, action.getInt("hour"))
            .putExtra(AlarmClock.EXTRA_MINUTES, action.getInt("minute"))
            .putExtra(AlarmClock.EXTRA_MESSAGE, action.optString("label"))
            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
            .apply {
                val days = action.optJSONArray("days") ?: return@apply
                // The clock counts them from 1 for Sunday.
                putExtra(AlarmClock.EXTRA_DAYS, ArrayList(List(days.length()) { days.getInt(it) + 1 }))
            }

        "timer" -> Intent(AlarmClock.ACTION_SET_TIMER)
            .putExtra(AlarmClock.EXTRA_LENGTH, action.getInt("seconds"))
            .putExtra(AlarmClock.EXTRA_MESSAGE, action.optString("label"))
            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)

        // Android lets no other app cancel or change what's set there.
        "clock" -> Intent(
            if (action.getString("show") == "alarms") AlarmClock.ACTION_SHOW_ALARMS else AlarmClock.ACTION_SHOW_TIMERS,
        )

        "play" -> Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH)
            .putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")
            .putExtra(SearchManager.QUERY, action.getString("what"))
            .apply {
                // Without it, Android's usual music app or its question which one to use.
                if (appsOf(context).any { it.activityInfo.packageName == YOUTUBE_MUSIC }) setPackage(YOUTUBE_MUSIC)
            }

        "open" -> {
            val name = action.getString("app")
            val apps = appsOf(context).map { plain(it.loadLabel(context.packageManager).toString()) to it.activityInfo }
            val (_, app) = apps.find { it.first == plain(name) }
                ?: apps.find { it.first.startsWith(plain(name)) }
                ?: apps.find { plain(name) in it.first }
                ?: throw PhoneProblem(context.getString(R.string.no_such_app, name))
            Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClassName(app.packageName, app.name)
        }

        else -> return null
    }
    return intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
}

/** What they have to do themselves, when he can only open the call or the message, or null. */
fun leftToDo(context: Context, action: JSONObject): String? = when (action.optString("do")) {
    "text" -> intentFor(context, action)?.let { context.getString(R.string.press_send, action.getString("name")) }
    "whatsapp" -> try {
        intentFor(context, action)
        context.getString(R.string.press_send_whatsapp, action.getString("name"))
    } catch (_: PhoneProblem) {
        // It's told when it's tried.
        null
    }
    "call" -> if (intentFor(context, action)?.action == Intent.ACTION_DIAL) context.getString(R.string.press_call) else null
    else -> null
}

/** Does something on the phone that opens nothing. What fails later is told to `failed`, on any thread. */
fun doHere(context: Context, action: JSONObject, failed: (String) -> Unit) {
    val audio = context.getSystemService(AudioManager::class.java)
    when (action.optString("do")) {
        // The phone's messaging can take its time, and the screen shouldn't wait for it.
        "text" -> thread {
            try {
                sendText(context, action, failed)
            } catch (problem: Exception) {
                Log.w("Alfred", "The text didn't go", problem)
                failed(context.getString(R.string.phone_refused))
            }
        }

        "reply" -> {
            val isSent = MessageService.running?.reply(action.getString("key"), action.getString("text")) == true
            if (!isSent) throw PhoneProblem(context.getString(R.string.message_gone, action.getString("name")))
        }

        "music" -> {
            val key = when (action.getString("control")) {
                "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE
                "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
                "previous" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
                else -> KeyEvent.KEYCODE_MEDIA_PLAY
            }
            audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, key))
            audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, key))
        }

        "volume" -> {
            val most = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            val now = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
            val level = when (action.getString("to")) {
                "up" -> now + most / 5
                "down" -> now - most / 5
                else -> Math.round(most * action.getInt("to") / 100f)
            }
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, level.coerceIn(0, most), AudioManager.FLAG_SHOW_UI)
        }

        "flashlight" -> {
            val cameras = context.getSystemService(CameraManager::class.java)
            val light = cameras.cameraIdList.find {
                cameras.getCameraCharacteristics(it)[CameraCharacteristics.FLASH_INFO_AVAILABLE] == true
            } ?: throw PhoneProblem(context.getString(R.string.no_flashlight))
            cameras.setTorchMode(light, action.getBoolean("isOn"))
        }

        "disturb" -> {
            val notifications = context.getSystemService(NotificationManager::class.java)
            if (!notifications.isNotificationPolicyAccessGranted) {
                throw PhoneProblem(context.getString(R.string.disturb_not_allowed))
            }
            val wanted = if (action.getBoolean("isOn")) NotificationManager.INTERRUPTION_FILTER_PRIORITY
            else NotificationManager.INTERRUPTION_FILTER_ALL
            notifications.setInterruptionFilter(wanted)
            // Since Android 15 an app can't end what the owner turned on by hand.
            if (wanted == NotificationManager.INTERRUPTION_FILTER_ALL) {
                thread {
                    Thread.sleep(1_000)
                    if (notifications.currentInterruptionFilter != wanted) {
                        failed(context.getString(R.string.still_quiet))
                    }
                }
            }
        }

        else -> throw PhoneProblem(context.getString(R.string.odd_answer))
    }
}

private fun sendText(screen: Context, action: JSONObject, failed: (String) -> Unit) {
    // Whether it went is known after Maps may have opened and that screen is gone.
    val context = screen.applicationContext
    val messages = context.getSystemService(SmsManager::class.java)
    // A long one goes in parts.
    val parts = messages.divideMessage(action.getString("text"))
    val name = action.getString("name")
    val sent = "home.alfred.assistant.TEXT_SENT"
    // Whether it went is only known a moment later.
    val result = object : BroadcastReceiver() {
        override fun onReceive(receiving: Context, intent: Intent) {
            context.unregisterReceiver(this)
            if (resultCode != android.app.Activity.RESULT_OK) failed(context.getString(R.string.text_not_sent, name))
        }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.registerReceiver(result, IntentFilter(sent), Context.RECEIVER_NOT_EXPORTED)
    } else {
        context.registerReceiver(result, IntentFilter(sent))
    }
    val whenSent = PendingIntent.getBroadcast(
        context,
        0,
        Intent(sent).setPackage(context.packageName),
        PendingIntent.FLAG_IMMUTABLE,
    )
    // The first part tells whether it went.
    val results = ArrayList(parts.indices.map { if (it == 0) whenSent else null })
    messages.sendMultipartTextMessage(action.getString("number"), null, parts, results, null)
}
