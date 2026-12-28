package home.alfred.assistant

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.NotificationManager
import android.app.role.RoleManager
import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.service.voice.VoiceInteractionService
import android.view.View
import android.widget.RadioGroup
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast

private val CHOICES = mapOf(
    R.id.listen_never to Listen.NEVER,
    R.id.listen_screen to Listen.SCREEN_ON,
    R.id.listen_car to Listen.CHARGING_OR_CAR,
    R.id.listen_always to Listen.ALWAYS,
)

private val READ_OUT_CHOICES = mapOf(
    R.id.read_out_never to ReadOut.NEVER,
    R.id.read_out_own to ReadOut.OWN_SOUND,
    R.id.read_out_always to ReadOut.ALWAYS,
)

/** Setting up: connecting to Alfred, making him the assistant, and when he listens for his name. */
class MainActivity : Activity() {
    private lateinit var prefs: Prefs
    private val messageService by lazy { ComponentName(this, MessageService::class.java) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        setContentView(R.layout.main)

        findViewById<View>(R.id.paste).setOnClickListener {
            val clip = getSystemService(ClipboardManager::class.java).primaryClip
            offer(clip?.getItemAt(0)?.text?.toString()?.trim()?.let(Uri::parse))
        }
        findViewById<View>(R.id.allow).setOnClickListener {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 0)
        }
        findViewById<View>(R.id.allow_calls).setOnClickListener {
            requestPermissions(arrayOf(Manifest.permission.CALL_PHONE, Manifest.permission.SEND_SMS), 0)
        }
        findViewById<View>(R.id.allow_disturb).setOnClickListener {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))
        }
        findViewById<View>(R.id.allow_messages).setOnClickListener {
            startActivity(
                Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).putExtra(
                    Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                    messageService.flattenToString(),
                ),
            )
        }
        findViewById<RadioGroup>(R.id.read_out).apply {
            check(READ_OUT_CHOICES.entries.first { it.value == prefs.readOut }.key)
            setOnCheckedChangeListener { _, id -> prefs.readOut = READ_OUT_CHOICES.getValue(id) }
        }
        findViewById<View>(R.id.choose).setOnClickListener {
            try {
                startActivity(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS))
            } catch (_: ActivityNotFoundException) {
                // Some makers keep it only under their default apps.
                startActivity(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS))
            }
        }
        findViewById<Switch>(R.id.screen).apply {
            isChecked = prefs.seesScreen
            setOnCheckedChangeListener { _, isOn -> prefs.seesScreen = isOn }
        }
        findViewById<View>(R.id.talk).setOnClickListener {
            Screen.clear()
            startActivity(Intent(this, TalkActivity::class.java))
        }
        findViewById<Switch>(R.id.locked).apply {
            isChecked = prefs.answersLocked
            setOnCheckedChangeListener { _, isOn -> prefs.answersLocked = isOn }
        }
        findViewById<RadioGroup>(R.id.listen).apply {
            check(CHOICES.entries.first { it.value == prefs.listen }.key)
            setOnCheckedChangeListener { _, id -> choose(CHOICES.getValue(id)) }
        }
        if (savedInstanceState == null && intent.data != null) offer(intent.data)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.data != null) offer(intent.data)
    }

    private fun choose(listen: Listen) {
        prefs.listen = listen
        val wanted = mutableListOf<String>()
        if (listen != Listen.NEVER && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            wanted += Manifest.permission.POST_NOTIFICATIONS
        }
        if (listen == Listen.CHARGING_OR_CAR) wanted += Manifest.permission.BLUETOOTH_CONNECT
        if (wanted.isNotEmpty()) requestPermissions(wanted.toTypedArray(), 0)
        AssistantService.update()
    }

    /** Asks first, as any web page can open this link with an address of its own. */
    private fun offer(link: Uri?) {
        val (address, key) = readLink(link)
            ?: return Toast.makeText(this, R.string.not_a_link, Toast.LENGTH_LONG).show()
        AlertDialog.Builder(this)
            .setMessage(getString(R.string.connect_question, address))
            .setPositiveButton(R.string.connect) { _, _ ->
                prefs.connect(address, key)
                refresh()
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    override fun onResume() {
        super.onResume()
        refresh()
        AssistantService.update()
    }

    override fun onRequestPermissionsResult(code: Int, asked: Array<String>, results: IntArray) {
        refresh()
        AssistantService.update()
    }

    private fun refresh() {
        val address = prefs.address
        fun isAllowed(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
        val canHear = isAllowed(Manifest.permission.RECORD_AUDIO)
        val canCall = isAllowed(Manifest.permission.CALL_PHONE) && isAllowed(Manifest.permission.SEND_SMS)
        val notifications = getSystemService(NotificationManager::class.java)
        val canQuiet = notifications.isNotificationPolicyAccessGranted
        val canRead = notifications.isNotificationListenerAccessGranted(messageService)
        val isChosen = getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_ASSISTANT)
        // Older Androids can stop running an assistant that's still chosen, after a force stop.
        val isAssistant = VoiceInteractionService.isActiveService(this, ComponentName(this, AssistantService::class.java))
        findViewById<TextView>(R.id.connection).text =
            if (address == null) getString(R.string.not_connected) else getString(R.string.connected, address)
        findViewById<TextView>(R.id.microphone)
            .setText(if (canHear) R.string.allowed else R.string.microphone_off)
        findViewById<View>(R.id.allow).visibility = if (canHear) View.GONE else View.VISIBLE
        findViewById<TextView>(R.id.assistant)
            .setText(
                when {
                    isAssistant -> R.string.assistant_on
                    isChosen -> R.string.assistant_stopped
                    else -> R.string.assistant_off
                },
            )
        findViewById<View>(R.id.choose).visibility = if (isAssistant) View.GONE else View.VISIBLE
        findViewById<TextView>(R.id.calls).setText(if (canCall) R.string.calls_on else R.string.calls_off)
        findViewById<View>(R.id.allow_calls).visibility = if (canCall) View.GONE else View.VISIBLE
        findViewById<TextView>(R.id.disturb).setText(if (canQuiet) R.string.allowed else R.string.disturb_off)
        findViewById<View>(R.id.allow_disturb).visibility = if (canQuiet) View.GONE else View.VISIBLE
        findViewById<TextView>(R.id.messages).setText(if (canRead) R.string.messages_on else R.string.messages_off)
        findViewById<View>(R.id.allow_messages).visibility = if (canRead) View.GONE else View.VISIBLE
        findViewById<View>(R.id.read_out_choice).visibility = if (canRead) View.VISIBLE else View.GONE
        findViewById<View>(R.id.talk).isEnabled = address != null && canHear
    }
}
