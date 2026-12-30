package home.alfred.assistant

import android.app.KeyguardManager
import android.app.Notification
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject

/** Where new messages are read out by themselves. `OWN_SOUND` is a car, headphones or a speaker. */
enum class ReadOut { NEVER, OWN_SOUND, ALWAYS }

private val OWN_SOUND = setOf(
    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
    AudioDeviceInfo.TYPE_BLE_HEADSET,
    AudioDeviceInfo.TYPE_BLE_SPEAKER,
    AudioDeviceInfo.TYPE_WIRED_HEADSET,
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
    AudioDeviceInfo.TYPE_USB_HEADSET,
)

/** People often send a few in a row, which are read together. */
private const val WAIT_MS = 2_500L
private const val BUSY_MS = 5_000L
/** Long enough to sum one up and open, with the phone asleep in a pocket. */
private const val AWAKE_MS = 60_000L
/** He takes a moment to open, on a slow phone a long one. */
private const val OPENING_MS = 15_000L
private const val MOST = 20

/** One line of a conversation. `sender` is null for what the owner wrote. */
private class Line(val sender: String?, val text: String, val at: Long)

private fun linesOf(notification: Notification): List<Line> {
    @Suppress("DEPRECATION")
    val saved = notification.extras.getParcelableArray(Notification.EXTRA_MESSAGES)
    return Notification.MessagingStyle.Message.getMessagesFromBundleArray(saved)
        .map { Line(it.senderPerson?.name?.toString(), it.text?.toString().orEmpty(), it.timestamp) }
}

private fun isMessage(notification: Notification) =
    notification.category == Notification.CATEGORY_MESSAGE || linesOf(notification).isNotEmpty()

/** The button of a message that takes a written answer. */
private fun replyOf(notification: Notification) =
    notification.actions?.find { action -> action.remoteInputs?.any { it.allowFreeFormInput } == true }

/**
 * The phone's notifications, which the owner lets Alfred see so that he can read out messages and
 * answer them. They're only looked at when something is said to him, or a new message is told of.
 */
class MessageService : NotificationListenerService() {
    private val handler = Handler(Looper.getMainLooper())
    private val startedAt = System.currentTimeMillis()

    /** The newest message of each conversation that he told of. */
    private val readUntil = mutableMapOf<String, Long>()
    /** The conversations with something new, the one that has waited longest first, and from when to tell it. */
    private val waiting = linkedMapOf<String, Long>()
    /** From summing one up until he says it, as the next one mustn't overtake it. */
    private var isTelling = false
    /** The one he told last, and from when on its messages were new. */
    private var last: Pair<String, Long>? = null
    private val awake by lazy {
        getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "alfred:messages")
            .apply { setReferenceCounted(false) }
    }
    private var opensUntil = 0L
    private val next = Runnable { tellNext() }

    override fun onListenerConnected() {
        running = this
    }

    override fun onListenerDisconnected() {
        running = null
    }

    override fun onDestroy() {
        running = null
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun onNotificationPosted(posted: StatusBarNotification) {
        if (Prefs(this).readOut == ReadOut.NEVER || !isMessage(posted.notification)) return
        if (toTell(posted.key) != null) awake.acquire(AWAKE_MS)
        waiting[posted.key] = SystemClock.uptimeMillis() + WAIT_MS
        handler.postDelayed(next, WAIT_MS)
    }

    private fun appOf(posted: StatusBarNotification) = try {
        packageManager.getApplicationLabel(packageManager.getApplicationInfo(posted.packageName, 0)).toString()
    } catch (_: Exception) {
        posted.packageName
    }

    /** Who it's from: "Sam", or "Sam in Family" for a group. */
    private fun fromOf(posted: StatusBarNotification): String {
        val extras = posted.notification.extras
        val sender = linesOf(posted.notification).lastOrNull { it.sender != null }?.sender
        val group = groupOf(posted)
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        return if (sender == null) title else if (group == null) sender else "$sender in $group"
    }

    /** WhatsApp adds how many are new: "Family (2 messages)". */
    private fun groupOf(posted: StatusBarNotification) =
        posted.notification.extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.toString()
            ?.replace(Regex(" \\(\\d+ [^)]*\\)$"), "")?.ifBlank { null }

    private fun shown(): List<StatusBarNotification> = activeNotifications.orEmpty().filter {
        val isSummary = it.notification.flags and Notification.FLAG_GROUP_SUMMARY != 0
        !it.isOngoing && !isSummary && it.packageName != packageName
    }

    /** Everything that's there now, the newest first, as Alfred's server takes it. */
    fun view(): JSONArray {
        val all = shown().sortedByDescending { it.postTime }.map { posted ->
            val extras = posted.notification.extras
            val lines = linesOf(posted.notification).filter { it.sender != null }
            val isGroup = groupOf(posted) != null
            val texts = if (lines.isNotEmpty()) {
                lines.takeLast(5).map { if (isGroup) "${it.sender}: ${it.text}" else it.text }
            } else {
                val long = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
                listOfNotNull((long ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString())
            }
            JSONObject()
                .put("key", posted.key)
                .put("app", appOf(posted).take(100))
                .put("from", fromOf(posted).take(200))
                .put("group", if (lines.isEmpty()) null else groupOf(posted)?.take(200))
                .put("texts", JSONArray(texts.map { it.take(1_000) }))
                .put("isMessage", isMessage(posted.notification))
                .put("canReply", replyOf(posted.notification) != null)
        }
        return JSONArray(all.filter { it.getJSONArray("texts").length() > 0 || it.getString("from").isNotEmpty() }.take(MOST))
    }

    /** Answers a message as its own reply box does. False when the message is gone. */
    fun reply(key: String, text: String): Boolean {
        val action = shown().find { it.key == key }?.let { replyOf(it.notification) } ?: return false
        val answer = Bundle().apply {
            action.remoteInputs.filter { it.allowFreeFormInput }.forEach { putCharSequence(it.resultKey, text) }
        }
        val filled = Intent().also { RemoteInput.addResultsToIntent(action.remoteInputs, it, answer) }
        action.actionIntent.send(this, 0, filled)
        heard(listOf(key))
        return true
    }

    /** They've heard or answered these, up to when they asked, so he doesn't tell of them again. */
    fun heard(keys: List<String>, until: Long = System.currentTimeMillis()) {
        for (posted in shown().filter { it.key in keys }) {
            val newest = linesOf(posted.notification).filter { it.at <= until }.maxOfOrNull { it.at } ?: continue
            readUntil[posted.key] = maxOf(newest, readUntil[posted.key] ?: 0)
        }
    }

    /** The phone rang while he told of one, so he does it again after the call. */
    fun tellAgain() {
        val (key, since) = last ?: return
        readUntil[key] = since
        // Ahead of what came during the call.
        val others = waiting - key
        waiting.clear()
        waiting[key] = SystemClock.uptimeMillis()
        waiting += others
        handler.postDelayed(next, BUSY_MS)
    }

    /** The message, while it's still there and may be told of now. */
    private fun toTell(key: String): StatusBarNotification? {
        val posted = shown().find { it.key == key } ?: return null
        val audio = getSystemService(AudioManager::class.java)
        val hasOwnSound = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type in OWN_SOUND }
        val ranking = Ranking().also { currentRanking.getRanking(key, it) }
        val isWanted = when (Prefs(this).readOut) {
            ReadOut.NEVER -> false
            ReadOut.OWN_SOUND -> hasOwnSound
            ReadOut.ALWAYS -> true
        }
        // Not a chat that's muted, nor during do not disturb.
        val isQuiet = currentInterruptionFilter != INTERRUPTION_FILTER_ALL ||
            ranking.importance < android.app.NotificationManager.IMPORTANCE_DEFAULT
        return posted.takeIf { isWanted && !isQuiet }
    }

    /** In a call, talking, or about to with the message before. */
    private fun isBusy() = getSystemService(AudioManager::class.java).mode != AudioManager.MODE_NORMAL ||
        AssistantService.isTalking || SystemClock.uptimeMillis() < opensUntil

    /** One at a time, so that "never mind" comes after what it's about. */
    private fun tellNext() {
        if (isTelling || waiting.isEmpty()) return
        if (isBusy()) {
            handler.removeCallbacks(next)
            handler.postDelayed(next, BUSY_MS)
            return
        }
        val key = waiting.entries.firstOrNull { it.value <= SystemClock.uptimeMillis() }?.key ?: return
        waiting.remove(key)
        readOut(key)
        tellNext()
    }

    /** What others wrote in a conversation since he last told of it. */
    private fun freshIn(posted: StatusBarNotification) = linesOf(posted.notification)
        .filter { it.sender != null && it.at > (readUntil[posted.key] ?: startedAt) }

    private fun readOut(key: String) {
        val posted = toTell(key) ?: return
        val fresh = freshIn(posted)
        if (fresh.isEmpty()) return
        isTelling = true
        awake.acquire(AWAKE_MS)
        val several = fresh.map { it.sender }.distinct().size > 1
        val from = groupOf(posted)?.takeIf { several } ?: fromOf(posted)
        val app = appOf(posted)
        val whoWrote = getString(if (several) R.string.messages_waiting else R.string.message_waiting, from, app)
        val isLocked = getSystemService(KeyguardManager::class.java).isKeyguardLocked
        if (isLocked && !Prefs(this).answersLocked) return announce(key, whoWrote, whoWrote, false, fresh)
        val canReply = replyOf(posted.notification) != null
        thread {
            val gist = gistOf(this, from, fresh.map { if (several) "${it.sender}: ${it.text}" else it.text })
            // Without it he says who wrote, and what they wrote can still be asked for.
            val words = if (gist == null) whoWrote else getString(R.string.new_message, from, app, gist)
            val all = if (canReply) "$words ${getString(R.string.answer_question)}" else words
            handler.post { announce(key, all, whoWrote, canReply, fresh) }
        }
    }

    private fun announce(key: String, words: String, whileLocked: String, canReply: Boolean, fresh: List<Line>) {
        // Summing it up took a while, and they may be in a call by now.
        if (isBusy()) {
            handler.postDelayed({ announce(key, words, whileLocked, canReply, fresh) }, BUSY_MS)
            return
        }
        isTelling = false
        handler.postDelayed(next, BUSY_MS)
        // Read by now, or do not disturb came on. Then it comes along with the next one from them.
        val posted = toTell(key) ?: return
        // Heard or changed meanwhile, it's looked at again. What came after it has its own turn.
        if (freshIn(posted).take(fresh.size).map { it.text } != fresh.map { it.text }) {
            waiting[key] = SystemClock.uptimeMillis()
            return
        }
        last = key to (readUntil[key] ?: startedAt)
        readUntil[key] = fresh.maxOf { it.at }
        opensUntil = SystemClock.uptimeMillis() + OPENING_MS
        AssistantService.readOut(words, whileLocked, canReply)
    }

    companion object {
        /** Set while the owner lets Alfred see the notifications. */
        var running: MessageService? = null
            private set
    }
}
