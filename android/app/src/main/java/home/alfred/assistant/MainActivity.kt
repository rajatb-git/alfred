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
import android.widget.Button
import android.widget.RadioGroup
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import kotlin.concurrent.thread

private val CHOICES = mapOf(
    R.id.listen_never to Listen.NEVER,
    R.id.listen_screen to Listen.SCREEN_ON,
    R.id.listen_car to Listen.CHARGING_OR_CAR,
    R.id.listen_always to Listen.ALWAYS,
)

private const val ASKED = 1
private const val ASKED_TO_LISTEN = 2

private val READ_OUT_CHOICES = mapOf(
    R.id.read_out_never to ReadOut.NEVER,
    R.id.read_out_own to ReadOut.OWN_SOUND,
    R.id.read_out_always to ReadOut.ALWAYS,
)

/** Setting up: connecting to Alfred, making him the assistant, and when he listens for his name. */
class MainActivity : Activity() {
    private lateinit var prefs: Prefs
    /** Whether Alfred answers this phone. Null until that's known. */
    private var answers: Boolean? = null
    private val messageService by lazy { ComponentName(this, MessageService::class.java) }
    private val version by lazy { packageManager.getPackageInfo(packageName, 0).versionName }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        setContentView(R.layout.main)

        findViewById<View>(R.id.paste).setOnClickListener {
            // With one that doesn't answer any more, a new link can be pasted over it.
            if (prefs.address != null && answers != false) {
                return@setOnClickListener askFirst(getString(R.string.disconnect_question), R.string.disconnect) {
                    prefs.disconnect()
                    answers = null
                    refresh()
                    AssistantService.update()
                }
            }
            val clip = getSystemService(ClipboardManager::class.java).primaryClip
            offer(clip?.getItemAt(0)?.text?.toString()?.trim()?.let(Uri::parse))
        }
        findViewById<View>(R.id.allow).setOnClickListener {
            // Without notifications, Android also hides the short messages he leaves on the screen.
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) ask(Manifest.permission.RECORD_AUDIO)
            else ask(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS)
        }
        findViewById<View>(R.id.allow_calls).setOnClickListener {
            ask(Manifest.permission.CALL_PHONE, Manifest.permission.SEND_SMS)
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
        findViewById<View>(R.id.android_page).setOnClickListener { openAndroidPage() }
        findViewById<View>(R.id.trouble).setOnClickListener {
            val report = whatHappened(this, findViewById<TextView>(R.id.assistant).text.toString())
            val sent = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, report)
            startActivity(Intent.createChooser(sent, getString(R.string.trouble_button)))
        }
        findViewById<View>(R.id.newest).setOnClickListener {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(getString(R.string.apk))))
        }
        findViewById<TextView>(R.id.version).text = getString(R.string.version, version)
        if (savedInstanceState == null && intent.data != null) offer(intent.data)
    }

    private fun openAndroidPage() =
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))

    /** Asks for these, or opens where they're changed once they're allowed. */
    private fun ask(vararg permissions: String) {
        if (permissions.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) openAndroidPage()
        else requestPermissions(permissions, ASKED)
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
        if (wanted.isNotEmpty()) requestPermissions(wanted.toTypedArray(), ASKED_TO_LISTEN)
        AssistantService.update()
        showListening()
    }

    /** Asks first, as any web page can open this link with an address of its own. */
    private fun offer(link: Uri?) {
        val (address, key) = readLink(link)
            ?: return Toast.makeText(this, R.string.not_a_link, Toast.LENGTH_LONG).show()
        askFirst(getString(R.string.connect_question, address), R.string.connect) {
            prefs.connect(address, key)
            checkConnection()
            refresh()
        }
    }

    private fun askFirst(question: String, yes: Int, onYes: () -> Unit) {
        val dialog = AlertDialog.Builder(this)
            .setMessage(question)
            .setPositiveButton(yes) { _, _ -> onYes() }
            .setNegativeButton(R.string.cancel, null)
            .show()
        for (button in listOf(AlertDialog.BUTTON_POSITIVE, AlertDialog.BUTTON_NEGATIVE)) {
            dialog.getButton(button).isAllCaps = false
        }
    }

    override fun onResume() {
        super.onResume()
        checkConnection()
        refresh()
        AssistantService.update()
        showListening()
    }

    /** Whether "Hey Alfred" is heard now, once he has had a moment to start. */
    private fun showListening() {
        val hears = findViewById<TextView>(R.id.hears)
        hears.visibility = if (prefs.listen == Listen.NEVER) View.GONE else View.VISIBLE
        hears.text = ""
        hears.postDelayed({
            // Just chosen, he takes a moment to run.
            refresh()
            hears.setText(
                when {
                    AssistantService.isListening -> R.string.hears_now
                    !AssistantService.isRunning -> R.string.hears_not_yet
                    prefs.listen == Listen.CHARGING_OR_CAR -> R.string.hears_later
                    else -> R.string.hears_nothing
                },
            )
        }, 2_000)
    }

    override fun onRequestPermissionsResult(code: Int, asked: Array<String>, results: IntArray) {
        refresh()
        AssistantService.update()
        val refused = asked.filterIndexed { i, _ -> results.getOrNull(i) != PackageManager.PERMISSION_GRANTED } -
            Manifest.permission.POST_NOTIFICATIONS
        if (code == ASKED_TO_LISTEN && Manifest.permission.BLUETOOTH_CONNECT in refused) {
            Toast.makeText(this, R.string.no_car, Toast.LENGTH_LONG).show()
        }
        // After two refusals Android says nothing, and the button would seem dead.
        if (code == ASKED && refused.any { !shouldShowRequestPermissionRationale(it) }) {
            askFirst(getString(R.string.allow_there), R.string.open_page) { openAndroidPage() }
        }
    }

    /** Says whether Alfred really answers at that address and still knows this phone, and of a newer version. */
    private fun checkConnection() {
        val address = prefs.address ?: return
        findViewById<TextView>(R.id.connection).text = getString(R.string.checking, address)
        answers = null
        thread {
            var newer: String? = null
            val problem = try {
                newer = newerVersion(this)
                null
            } catch (problem: ServerProblem) {
                problem.message
            }
            runOnUiThread {
                if (prefs.address != address || isDestroyed) return@runOnUiThread
                answers = problem == null
                findViewById<TextView>(R.id.connection).text = when (problem) {
                    null -> getString(R.string.connected, address)
                    getString(R.string.wrong_key) -> problem
                    else -> "$problem ${getString(R.string.moved)}"
                }
                if (newer != null) {
                    findViewById<TextView>(R.id.version).text = getString(R.string.newer, version, newer)
                }
                refresh()
            }
        }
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
        // Newer ones do so after he has crashed twice, and only look as if he's running.
        val isAssistant = AssistantService.isRunning &&
            VoiceInteractionService.isActiveService(this, ComponentName(this, AssistantService::class.java))
        val missing = listOfNotNull(
            R.string.to_connect.takeIf { address == null },
            R.string.to_hear.takeIf { !canHear },
            R.string.to_choose.takeIf { !isAssistant },
        ).joinToString(", ", transform = ::getString)
        findViewById<TextView>(R.id.todo).text = when {
            answers == false -> getString(R.string.not_answering)
            missing.isNotEmpty() -> getString(R.string.still_to_do, missing)
            answers == null -> getString(R.string.trying)
            else -> getString(R.string.ready)
        }
        if (address == null) findViewById<TextView>(R.id.connection).setText(R.string.not_connected)
        findViewById<Button>(R.id.paste)
            .setText(if (address == null || answers == false) R.string.paste else R.string.disconnect)
        findViewById<TextView>(R.id.microphone)
            .setText(if (canHear) R.string.allowed else R.string.microphone_off)
        fun offer(button: Int, isDone: Boolean, first: Int = R.string.allow) =
            findViewById<Button>(button).setText(if (isDone) R.string.change else first)
        offer(R.id.allow, canHear)
        findViewById<TextView>(R.id.assistant)
            .setText(
                when {
                    isAssistant && powerButtonOpensOther(this) == true -> R.string.button_opens_other
                    isAssistant -> R.string.assistant_on
                    isChosen -> R.string.assistant_stopped
                    else -> R.string.assistant_off
                },
            )
        offer(R.id.choose, isAssistant, R.string.choose)
        findViewById<TextView>(R.id.calls).setText(if (canCall) R.string.calls_on else R.string.calls_off)
        offer(R.id.allow_calls, canCall)
        findViewById<TextView>(R.id.disturb).setText(if (canQuiet) R.string.allowed else R.string.disturb_off)
        offer(R.id.allow_disturb, canQuiet)
        findViewById<TextView>(R.id.messages).setText(if (canRead) R.string.messages_on else R.string.messages_off)
        offer(R.id.allow_messages, canRead)
        findViewById<View>(R.id.read_out_choice).visibility = if (canRead) View.VISIBLE else View.GONE
        findViewById<View>(R.id.talk).isEnabled = address != null && canHear
    }
}
