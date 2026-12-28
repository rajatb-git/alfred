package home.alfred.assistant

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.role.RoleManager
import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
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

/** Setting up: connecting to Alfred, making him the assistant, and when he listens for his name. */
class MainActivity : Activity() {
    private lateinit var prefs: Prefs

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
        findViewById<View>(R.id.choose).setOnClickListener {
            try {
                startActivity(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS))
            } catch (_: ActivityNotFoundException) {
                // Some makers keep it only under their default apps.
                startActivity(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS))
            }
        }
        findViewById<View>(R.id.talk).setOnClickListener {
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
        val canHear = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val isAssistant = getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_ASSISTANT)
        findViewById<TextView>(R.id.connection).text =
            if (address == null) getString(R.string.not_connected) else getString(R.string.connected, address)
        findViewById<TextView>(R.id.microphone)
            .setText(if (canHear) R.string.microphone_on else R.string.microphone_off)
        findViewById<View>(R.id.allow).visibility = if (canHear) View.GONE else View.VISIBLE
        findViewById<TextView>(R.id.assistant)
            .setText(if (isAssistant) R.string.assistant_on else R.string.assistant_off)
        findViewById<View>(R.id.choose).visibility = if (isAssistant) View.GONE else View.VISIBLE
        findViewById<View>(R.id.talk).isEnabled = address != null && canHear
    }
}
