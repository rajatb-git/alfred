package home.alfred.assistant

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.speech.RecognitionService
import android.speech.SpeechRecognizer

/**
 * The phone's own speech recognition. On the phone itself where it can, as nothing leaves it then;
 * otherwise by the service that came with the phone. Null when there's none.
 */
fun speechRecognizer(context: Context, isOnPhone: Boolean): SpeechRecognizer? {
    if (isOnPhone) {
        if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) return null
        return SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
    }
    val others = context.packageManager
        .queryIntentServices(Intent(RecognitionService.SERVICE_INTERFACE), 0)
        .map { ComponentName(it.serviceInfo.packageName, it.serviceInfo.name) }
        .filter { it.packageName != context.packageName }
    val service = others.find { it.packageName.startsWith("com.google.") } ?: others.firstOrNull()
    return service?.let { SpeechRecognizer.createSpeechRecognizer(context, it) }
}

/**
 * Android only takes an assistant that names one of these, though it hasn't used it since
 * Android 11. Other apps don't see it, and Alfred uses the phone's own.
 */
class SpeechService : RecognitionService() {
    override fun onStartListening(intent: Intent, callback: Callback) =
        callback.error(SpeechRecognizer.ERROR_CLIENT)

    override fun onStopListening(callback: Callback) = Unit
    override fun onCancel(callback: Callback) = Unit
}
