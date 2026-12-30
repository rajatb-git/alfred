package home.alfred.assistant

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.BatteryManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.util.Log

private const val CHANNEL = "listening"
private const val NOTIFICATION = 1

/** With the words on the screen, and a picture of it. */
private const val LOOK = VoiceInteractionSession.SHOW_WITH_ASSIST or VoiceInteractionSession.SHOW_WITH_SCREENSHOT

/** A message he reads out by himself, and whether it can be answered. */
const val READ_OUT = "readOut"
const val WHILE_LOCKED = "whileLocked"
const val CAN_REPLY = "canReply"

private val CARS = setOf(
    BluetoothClass.Device.AUDIO_VIDEO_CAR_AUDIO,
    BluetoothClass.Device.AUDIO_VIDEO_HANDSFREE,
)

fun shouldListen(listen: Listen, isScreenOn: Boolean, isCharging: Boolean, isInCar: Boolean) =
    when (listen) {
        Listen.NEVER -> false
        Listen.SCREEN_ON -> isScreenOn
        Listen.CHARGING_OR_CAR -> isCharging || isInCar
        Listen.ALWAYS -> true
    }

/**
 * Android keeps this running for as long as Alfred is the phone's assistant. It opens him from the
 * lock screen, and listens for "Hey Alfred" when the owner wants that.
 */
class AssistantService : VoiceInteractionService() {
    private var wakeWord: WakeWord? = null
    private var isCharging = false

    private val phoneChanged = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == Intent.ACTION_POWER_CONNECTED) isCharging = true
            if (intent.action == Intent.ACTION_POWER_DISCONNECTED) isCharging = false
            update()
        }
    }
    private val soundChanged = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<AudioDeviceInfo>) = update()
        override fun onAudioDevicesRemoved(removed: Array<AudioDeviceInfo>) = update()
    }

    override fun onReady() {
        super.onReady()
        note(this, "Ready as the phone's assistant")
        if (running != null) return
        running = this
        val battery = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        isCharging = (battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0
        val changes = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_POWER_CONNECTED)
            addAction(Intent.ACTION_POWER_DISCONNECTED)
        }
        registerReceiver(phoneChanged, changes)
        getSystemService(AudioManager::class.java).registerAudioDeviceCallback(soundChanged, null)
        update()
    }

    override fun onShutdown() {
        shutDown()
        super.onShutdown()
    }

    override fun onDestroy() {
        shutDown()
        super.onDestroy()
    }

    private fun shutDown() {
        if (running !== this) return
        running = null
        unregisterReceiver(phoneChanged)
        getSystemService(AudioManager::class.java).unregisterAudioDeviceCallback(soundChanged)
        wakeWord?.stop()
        wakeWord = null
    }

    /**
     * Android couldn't open a session. By its own code it then keeps the failed one, so that each
     * later press of the button ends here too, until the phone starts anew. He comes up without it.
     */
    override fun onShowSessionFailed(args: Bundle) {
        note(this, "Android couldn't open him, so he opened himself")
        startActivity(Intent(this, TalkActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtras(args))
    }

    override fun onLaunchVoiceAssistFromKeyguard() = showSession(Bundle(), 0)

    /** Starts or stops listening, after anything it depends on has changed. */
    private fun update() {
        val isAllowed = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val isScreenOn = getSystemService(PowerManager::class.java).isInteractive
        val listens = isAllowed && !isTalking && Prefs(this).address != null &&
            shouldListen(Prefs(this).listen, isScreenOn, isCharging, isInCar())
        if (listens == (wakeWord?.isListening == true)) return
        wakeWord?.stop()
        wakeWord = null
        if (!listens) return stopForeground(STOP_FOREGROUND_REMOVE)
        try {
            startForeground(NOTIFICATION, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } catch (problem: RuntimeException) {
            // Android keeps the assistant going without it, only then there's no notification. It
            // refuses in more than one way, and crashing here would take the power button along.
            Log.w("Alfred", "Listening without a notification", problem)
        }
        wakeWord = WakeWord(this) { mainExecutor.execute { showSession(Bundle(), LOOK) } }
    }

    // Without the permission, nothing counts as a car.
    @SuppressLint("MissingPermission")
    private fun isInCar(): Boolean {
        if (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) return false
        val bluetooth = getSystemService(BluetoothManager::class.java)?.adapter ?: return false
        return getSystemService(AudioManager::class.java)
            .getDevices(AudioManager.GET_DEVICES_OUTPUTS)
            .filter { BluetoothAdapter.checkBluetoothAddress(it.address) }
            .any { bluetooth.getRemoteDevice(it.address).bluetoothClass?.deviceClass in CARS }
    }

    private fun notification(): Notification {
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.listening_channel), NotificationManager.IMPORTANCE_LOW),
        )
        val settings = Intent(this, MainActivity::class.java)
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.listening_channel))
            .setContentText(getString(R.string.listening_note))
            .setContentIntent(PendingIntent.getActivity(this, 0, settings, PendingIntent.FLAG_IMMUTABLE))
            .setOngoing(true)
            .build()
    }

    companion object {
        private var running: AssistantService? = null

        val isRunning get() = running != null
        val isListening get() = running?.wakeWord?.isListening == true

        /** Two can't have the microphone at once, so he doesn't listen for his name meanwhile. */
        var isTalking = false
            set(value) {
                field = value
                update()
            }

        /** Reads a message out, and listens for an answer. On a locked phone he says `whileLocked`. */
        fun readOut(words: String, whileLocked: String, canReply: Boolean) {
            val message = Bundle().apply {
                putString(READ_OUT, words)
                putString(WHILE_LOCKED, whileLocked)
                putBoolean(CAN_REPLY, canReply)
            }
            running?.showSession(message, 0)
        }

        /** After the owner changed something in the app. */
        fun update() = running?.update() ?: Unit
    }
}

/** Opens Alfred over whatever is on the screen, from the power button, a swipe or his name. */
class SessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?) = object : VoiceInteractionSession(this) {
        private val handler = Handler(Looper.getMainLooper())

        override fun onCreate() {
            super.onCreate()
            // TalkActivity is what's seen.
            setUiEnabled(false)
        }

        override fun onPrepareShow(args: Bundle?, showFlags: Int) {
            super.onPrepareShow(args, showFlags)
            setDisabledShowContext(if (Prefs(context).seesScreen && !TalkActivity.isShowing) 0 else LOOK)
        }

        override fun onShow(args: Bundle?, showFlags: Int) {
            super.onShow(args, showFlags)
            handler.removeCallbacksAndMessages(null)
            note(context, "Called")
            // Opened again over himself, they still mean what was there before.
            if (!TalkActivity.isShowing) Screen.clear()
            val talk = Intent(context, TalkActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (args?.containsKey(READ_OUT) == true) talk.putExtras(args)
            context.startActivity(talk)
            // What was on the screen comes in a moment, if he may see it. Never at once, as Android
            // is still opening the session.
            handler.postDelayed({ finish() }, if (Prefs(context).seesScreen) 3_000 else 0)
        }

        override fun onHandleAssist(state: AssistState) {
            val screen = state.assistStructure ?: return
            if (state.index > 0) return
            Screen.text = wordsOf(screen)
            Screen.url = state.assistContent?.webUri?.toString()
            Screen.app = try {
                val shown = packageManager.getApplicationInfo(screen.activityComponent.packageName, 0)
                packageManager.getApplicationLabel(shown).toString()
            } catch (_: PackageManager.NameNotFoundException) {
                null
            }
        }

        override fun onHandleScreenshot(screenshot: Bitmap?) {
            Screen.picture = screenshot
        }
    }
}
