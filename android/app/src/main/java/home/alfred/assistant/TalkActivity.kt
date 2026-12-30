package home.alfred.assistant

import android.Manifest
import android.animation.ObjectAnimator
import android.app.Activity
import android.app.KeyguardManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Bundle
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.text.method.ScrollingMovementMethod
import android.util.Log
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityManager
import android.view.animation.DecelerateInterpolator
import android.widget.ImageButton
import android.widget.TextView
import android.widget.Toast
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * Help can't wait for a server, or for a model that may not do it: "Alfred, call 911 now", or
 * "call an ambulance". Not a longer number that starts with these.
 */
private val EMERGENCY = Regex(
    "\\W*((hey |okay |ok )?alfred\\W+|please |quick(ly)? |can you |could you )*(call|dial|phone|ring) (for )?" +
        "((911|9-1-1|9 1 1|nine one one|112|999)(?![\\s-]*\\d)\\b.*|" +
        "(an |the )?(ambulance|police|fire department|fire brigade|emergency services)\\W*((right )?now|please|quick(ly)?)?\\W*)",
    RegexOption.IGNORE_CASE,
)

/** With nothing more to say, he gets out of the way, as there may be a map under him. */
private const val CLOSES_AFTER_MS = 20_000
private const val THINKING_MS = 8_000L
private const val GOES_ON_MS = 10 * 60_000L
/** An answer with more letters than this is written smaller. */
private const val LONG = 160
/** How high the light goes while they say nothing. */
private const val QUIET = 0.12f

/**
 * A conversation out loud, over whatever is on the screen: it listens, asks Alfred, says his
 * answer, and does on the phone what he asks for.
 */
class TalkActivity : Activity(), RecognitionListener {
    private enum class Phase(val status: Int) {
        IDLE(R.string.idle),
        LISTENING(R.string.listening),
        THINKING(R.string.thinking),
        SPEAKING(R.string.speaking),
    }

    // More than one, so a "cancel" doesn't wait for the answer it's meant to stop.
    private val network = Executors.newCachedThreadPool()
    private var phase = Phase.IDLE
    private var recognizer: SpeechRecognizer? = null
    private var hearsOnPhone = true
    private var hasSpoken = false
    private var hasAskedAgain = false

    /** His own voice. Null on a phone that can't run it, which then speaks for him. */
    private var voice: Voice? = null
    private lateinit var phoneVoice: TextToSpeech
    /** Null until the phone's voice is ready, and false when it has none. */
    private var hasPhoneVoice: Boolean? = null
    private var afterSpeech: (() -> Unit)? = null
    /** The message he just read out, for what's said next, and whether they cut in on it. */
    private var readOut: String? = null
    private var cutIn = false
    /** What to do on the phone once he has said his last word. */
    private val todo = mutableListOf<JSONObject>()
    /** He has asked whether he should, and only a yes will do. */
    private var needsOk = false
    /** What goes on once the phone is unlocked, while he waits for that. */
    private var whenUnlocked: (() -> Unit)? = null
    /** Counts what was asked, as an answer can come after they've asked something else. */
    private var asked = 0
    private val close = Runnable { finish() }
    /** A slow model takes a while, and silence sounds as if nothing was heard. */
    private val stillThinking: Runnable = Runnable {
        beep.startTone(ToneGenerator.TONE_PROP_PROMPT, 150)
        window.decorView.postDelayed(stillThinking, THINKING_MS)
    }

    private val beep by lazy { ToneGenerator(AudioManager.STREAM_MUSIC, 60) }
    private val light by lazy { findViewById<LightView>(R.id.light) }
    /** Quiets the music while they talk, and quiets him for an alarm. */
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(SPEECH)
        .setOnAudioFocusChangeListener { change ->
            // While he listens, it's the phone's own speech recognition that takes the sound.
            val isTaken = change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
            if (isTaken && phase == Phase.SPEAKING) hush()
        }
        .build()
    private val onCall = AudioManager.OnModeChangedListener { mode ->
        if (mode == AudioManager.MODE_RINGTONE || mode == AudioManager.MODE_IN_CALL) hush()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.talk)
        val isLongAgo = SystemClock.elapsedRealtime() - lastUsed > GOES_ON_MS
        if (conversation.isEmpty() || isLongAgo || wasAsking) {
            conversation = "phone-${UUID.randomUUID()}"
            lastAnswer = ""
            wasAsking = false
        }
        window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT)
        findViewById<TextView>(R.id.words).apply {
            movementMethod = ScrollingMovementMethod()
            // Which that makes it, and TalkBack would call it a button.
            isClickable = false
            isLongClickable = false
            // Until something is said.
            hint = resources.getStringArray(R.array.examples).random()
        }
        findViewById<View>(R.id.outside).setOnClickListener { finish() }
        findViewById<View>(R.id.mark).setOnClickListener {
            when (phase) {
                Phase.LISTENING -> act()
                else -> listenInstead()
            }
        }
        findViewById<View>(R.id.close).setOnClickListener { finish() }
        // The backdrop goes under the bars at the edges too, and comes on with him.
        window.setDecorFitsSystemWindows(false)
        findViewById<View>(R.id.outside).background.apply {
            alpha = 0
            ObjectAnimator.ofInt(this, "alpha", 255).setDuration(320).start()
        }
        findViewById<View>(R.id.card).apply {
            translationY = 72 * resources.displayMetrics.density
            alpha = 0f
            animate().translationY(0f).alpha(1f).setDuration(320).setInterpolator(DecelerateInterpolator(2f))
        }
        if (Voice.works) {
            voice = Voice(
                this,
                onDone = { runOnUiThread { spoken() } },
                onMissing = {
                    runOnUiThread {
                        voice?.release()
                        voice = null
                        if (phase == Phase.SPEAKING) speak()
                    }
                },
            )
        }
        phoneVoice = TextToSpeech(this) { status ->
            hasPhoneVoice = status == TextToSpeech.SUCCESS
            if (phase == Phase.SPEAKING && voice == null) speak()
        }
        phoneVoice.setAudioAttributes(SPEECH)
        phoneVoice.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) = Unit
            override fun onDone(id: String) = runOnUiThread { spoken() }

            @Deprecated("Android still asks for it")
            override fun onError(id: String) = runOnUiThread { spoken() }
        })
        getSystemService(AudioManager::class.java).addOnModeChangedListener(mainExecutor, onCall)
        // On Android 17 the buttons change his own volume, and before that the music's.
        volumeControlStream = SPEECH.volumeControlStream
        // Once he's on the screen, as Android 17 keeps an app that isn't silent.
        window.decorView.post { open() }
    }

    /** His name or the button again, with this still open. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        open()
    }

    private fun open() {
        val canHear = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        note(this, "On the screen")
        if (Prefs(this).key == null || !canHear) {
            startActivity(Intent(this, MainActivity::class.java))
            return finish()
        }
        val message = intent.getStringExtra(READ_OUT)
        if (message == null) return listenInstead()
        // Only this once: opened again by his name, there's nothing to read out.
        intent.removeExtra(READ_OUT)
        val canReply = intent.getBooleanExtra(CAN_REPLY, false)
        val read = { tell(message) { if (canReply) listenIfAllowed() else finish() } }
        stopAll()
        readOut = message
        cutIn = false
        val whileLocked = intent.getStringExtra(WHILE_LOCKED).orEmpty()
        // Asking for the PIN at each message would have pockets tapping it in.
        if (!isLocked() || Prefs(this).answersLocked || whileLocked == message) read()
        else tell(whileLocked) { finish() }
    }

    /** A tap, the button or his name while he's busy: what he was about to do is off. */
    private fun listenInstead() {
        cutIn = phase == Phase.SPEAKING && readOut != null
        if (todo.isNotEmpty() || whenUnlocked != null) lastAnswer = ""
        todo.clear()
        whenUnlocked = null
        listenIfAllowed()
    }

    private fun listenIfAllowed() {
        hasAskedAgain = false
        // A yes only counts from someone who can unlock the phone.
        if (Prefs(this).answersLocked && !needsOk) listen() else unlocked { listen() }
    }

    private fun isLocked() = getSystemService(KeyguardManager::class.java).isKeyguardLocked

    /** Asks for the phone to be unlocked, out loud, as they may not be looking. */
    private fun unlocked(words: Int = R.string.unlock_first, then: () -> Unit) {
        if (!isLocked()) return then()
        whenUnlocked = then
        tell(getString(words)) {
            rest()
            findViewById<TextView>(R.id.status).setText(words)
        }
        getSystemService(KeyguardManager::class.java)
            .requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() {
                    whenUnlocked?.also { whenUnlocked = null }?.invoke()
                }

                override fun onDismissCancelled() = stayedLocked()
                override fun onDismissError() = stayedLocked()
            })
    }

    private fun stayedLocked() {
        if (whenUnlocked == null) return
        whenUnlocked = null
        if (todo.isEmpty() && !needsOk) return finish()
        lastAnswer = ""
        todo.clear()
        needsOk = false
        tell(getString(R.string.still_locked)) { finish() }
    }

    private fun show(next: Phase, words: String? = null) {
        phase = next
        findViewById<TextView>(R.id.status).setText(next.status)
        val isBusy = next != Phase.IDLE
        findViewById<ImageButton>(R.id.mark).apply {
            contentDescription = getString(next.status)
            setImageResource(if (isBusy) R.drawable.ic_stop else R.drawable.ic_microphone)
        }
        if (words != null) {
            findViewById<TextView>(R.id.words).apply {
                text = words
                textSize = if (words.length > LONG) 22f else 28f
                scrollTo(0, 0)
            }
        }
        light.isSpeaking = next == Phase.SPEAKING
        light.level = if (next == Phase.THINKING) 0.3f else if (isBusy) QUIET else 0f
        light.move(isBusy)
        val audio = getSystemService(AudioManager::class.java)
        if (isBusy) audio.requestAudioFocus(focus) else audio.abandonAudioFocusRequest(focus)
        if (isBusy) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        AssistantService.isTalking = isBusy
        lastUsed = SystemClock.elapsedRealtime()
        closeLater()
        window.decorView.removeCallbacks(stillThinking)
        if (next == Phase.THINKING) window.decorView.postDelayed(stillThinking, THINKING_MS)
    }

    private fun closeLater() {
        val view = window.decorView
        view.removeCallbacks(close)
        if (phase != Phase.IDLE || whenUnlocked != null) return
        // Longer for those who told Android that they need more time.
        val wait = getSystemService(AccessibilityManager::class.java)
            .getRecommendedTimeoutMillis(CLOSES_AFTER_MS, AccessibilityManager.FLAG_CONTENT_TEXT)
        view.postDelayed(close, wait.toLong())
    }

    /** Still reading or scrolling. */
    override fun onUserInteraction() {
        super.onUserInteraction()
        closeLater()
    }

    private fun stopAll() {
        recognizer?.destroy()
        recognizer = null
        afterSpeech = null
        voice?.stop()
        phoneVoice.stop()
    }

    /** The phone rings: he stops in the middle of a word and gets out of the way. */
    private fun hush() {
        if (phase == Phase.SPEAKING && readOut != null) MessageService.running?.tellAgain()
        stopAll()
        // He has said that he's sending it, so it goes, only without the rest of his words.
        if (todo.isNotEmpty() && !isLocked()) act()
        finish()
    }

    /** Waits for a tap or his name. */
    private fun rest(words: String? = null) {
        stopAll()
        show(Phase.IDLE, words)
    }

    private fun listen() {
        stopAll()
        recognizer = speechRecognizer(this, hearsOnPhone)
        if (recognizer == null && hearsOnPhone) {
            hearsOnPhone = false
            recognizer = speechRecognizer(this, false)
        }
        if (recognizer == null) return rest(getString(R.string.no_speech_service))
        // What he asked stays on the screen until they speak.
        show(Phase.LISTENING)
        // They may not be looking, so they hear that he's listening.
        beep.startTone(ToneGenerator.TONE_PROP_BEEP, 90)
        hasSpoken = false
        recognizer?.setRecognitionListener(this)
        recognizer?.startListening(
            Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true),
        )
    }

    private fun textIn(results: Bundle?) =
        results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()

    override fun onPartialResults(partial: Bundle?) {
        if (phase != Phase.LISTENING || textIn(partial).isEmpty()) return
        findViewById<View>(R.id.said).visibility = View.GONE
        show(phase, textIn(partial))
    }

    override fun onResults(results: Bundle?) {
        if (phase != Phase.LISTENING) return
        val text = textIn(results)
        if (text.isBlank()) heardNothing() else ask(text)
    }

    override fun onError(error: Int) {
        if (phase != Phase.LISTENING) return
        val isSilence = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
        when {
            isSilence -> heardNothing()
            // Such as a language that isn't on the phone. The other way may have it.
            hearsOnPhone -> {
                hearsOnPhone = false
                listen()
            }
            else -> {
                note(this, "Speech recognition failed: $error")
                val isOffline = error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT
                complain(getString(if (isOffline) R.string.no_signal else R.string.cannot_hear))
            }
        }
    }

    /** Nobody answered. What needed no yes still happens. */
    private fun heardNothing() {
        // Someone did speak. Only once, as a noisy car sounds like that too.
        if (hasSpoken && !hasAskedAgain && (readOut == null || cutIn)) {
            hasAskedAgain = true
            return tell(getString(R.string.say_again)) { listen() }
        }
        when {
            readOut != null -> finish()
            needsOk -> {
                needsOk = false
                tell(getString(R.string.no_yes)) { act() }
            }
            else -> act()
        }
    }

    private fun ask(text: String) {
        val answered = readOut
        readOut = null
        hasAskedAgain = false
        if (EMERGENCY.matches(text)) {
            val isAmerican = Locale.getDefault().country in setOf("US", "CA")
            val number = Regex("112|999").find(text)?.value ?: if (isAmerican || '9' in text) "911" else "112"
            todo += JSONObject().put("do", "call").put("number", number)
            return unlocked(R.string.unlock_emergency) { tell(getString(R.string.press_call)) { act() } }
        }
        // It moves up, and leaves the room below to his answer.
        findViewById<TextView>(R.id.said).apply {
            this.text = text
            visibility = View.VISIBLE
        }
        findViewById<TextView>(R.id.words).hint = null
        show(Phase.THINKING, "")
        val isLocked = isLocked()
        val hasCutIn = cutIn
        val askedAt = System.currentTimeMillis()
        val turn = ++asked
        network.execute {
            val reply = try {
                say(this, text, conversation, answered, hasCutIn, isLocked, lastAnswer)
            } catch (problem: ServerProblem) {
                Reply(problem.message.orEmpty(), asksBack = false, needsOk = false, actions = emptyList(), id = null)
            }
            runOnUiThread {
                if (turn != asked || phase != Phase.THINKING || isDestroyed) return@runOnUiThread
                MessageService.running?.heard(reply.heardNow, askedAt)
                answer(reply, answered != null)
            }
        }
    }

    private fun answer(reply: Reply, isAboutMessage: Boolean) {
        // Without one, it never arrived.
        reply.id?.let { lastAnswer = it }
        todo += reply.actions
        needsOk = reply.needsOk
        wasAsking = needsOk
        // What can't be opened, he doesn't first say he's opening.
        val problem = try {
            todo.singleOrNull()?.let { intentFor(this, it) }
            null
        } catch (problem: PhoneProblem) {
            problem.message
        }
        if (problem != null && !reply.asksBack) {
            todo.clear()
            return tell(problem) { rest() }
        }
        // What he can only open for them, he mustn't say he's doing.
        val left = if (reply.asksBack) null else todo.firstNotNullOfOrNull { leftToDo(this, it) }
        val saying = {
            tell(left ?: reply.speech) {
                when {
                    reply.asksBack -> listen()
                    // A message he read out by himself is dealt with, so he gets out of the way.
                    isAboutMessage && todo.isEmpty() -> finish()
                    else -> act()
                }
            }
        }
        // Nothing opens over the lock, so he asks for that before he says that it's done.
        if (needsOk || todo.any(::opensSomething)) unlocked(then = saying) else saying()
    }

    private fun opensSomething(action: JSONObject) = try {
        intentFor(this, action) != null
    } catch (_: PhoneProblem) {
        false
    }

    private fun speak() {
        val words = findViewById<TextView>(R.id.words).text
        voice?.let { return it.say(words.toString()) }
        if (hasPhoneVoice == null) return
        val isStarted = hasPhoneVoice == true &&
            phoneVoice.speak(words, TextToSpeech.QUEUE_FLUSH, null, "answer") == TextToSpeech.SUCCESS
        if (!isStarted) spoken()
    }

    private fun spoken() {
        if (phase == Phase.SPEAKING) afterSpeech?.also { afterSpeech = null }?.invoke()
    }

    private fun tell(words: String, then: () -> Unit) {
        show(Phase.SPEAKING, words)
        afterSpeech = then
        speak()
    }

    /** Says what went wrong, as they may not be looking. */
    private fun complain(problem: String) {
        if (!isDestroyed && !isFinishing) tell(problem) { rest() }
        // By then there may be a map over him, so he opens again to say it.
        else AssistantService.readOut(problem, problem, false)
    }

    /** Does on the phone what he was asked to, once the music has the sound back. */
    private fun act() {
        rest()
        val opens = mutableListOf<Intent>()
        val problems = mutableListOf<String>()
        for (action in todo) {
            // One that can't be done doesn't keep the others from happening.
            try {
                val intent = intentFor(this, action)
                if (intent == null) doHere(this, action) { runOnUiThread { complain(it) } } else opens += intent
            } catch (problem: PhoneProblem) {
                problems += problem.message.orEmpty()
            } catch (problem: Exception) {
                // Such as the flashlight while the camera is open.
                Log.w("Alfred", "The phone refused", problem)
                problems += getString(R.string.phone_refused)
            }
        }
        todo.clear()
        if (problems.isEmpty()) open(opens) else tell(problems.joinToString(" ")) { open(opens) }
    }

    private fun open(intents: List<Intent>) {
        if (intents.isEmpty()) return rest()
        unlocked {
            try {
                intents.forEach(::startActivity)
                finish()
            } catch (_: ActivityNotFoundException) {
                complain(getString(R.string.no_app_for_that))
            }
        }
    }

    override fun onStart() {
        super.onStart()
        isShowing = true
    }

    /** Gone from the screen, he's done. What he had said mustn't wait there for whoever comes next. */
    override fun onStop() {
        super.onStop()
        isShowing = false
        if (whenUnlocked != null) return
        if (todo.isNotEmpty()) lastAnswer = ""
        if (phase == Phase.THINKING || todo.isNotEmpty()) {
            Toast.makeText(applicationContext, R.string.left_early, Toast.LENGTH_LONG).show()
        }
        if (phase != Phase.IDLE) rest()
        finish()
    }

    override fun onDestroy() {
        voice?.release()
        phoneVoice.shutdown()
        beep.release()
        network.shutdownNow()
        getSystemService(AudioManager::class.java).removeOnModeChangedListener(onCall)
        super.onDestroy()
    }

    companion object {
        /** What's on the screen is then his own. */
        var isShowing = false
            private set

        /** Goes on when he's opened again soon, as "what's the next step?" is about what he said before. */
        private var conversation = ""
        private var lastUsed = 0L
        /** The last answer that arrived and wasn't cut short, so Alfred knows what the phone has done. */
        private var lastAnswer = ""
        /** He asked whether he should. A yes to something else, later, mustn't count for that. */
        private var wasAsking = false
    }

    override fun onReadyForSpeech(params: Bundle?) = Unit
    override fun onBeginningOfSpeech() {
        hasSpoken = true
    }

    /** From about -2 for silence to 10. */
    override fun onRmsChanged(rmsdB: Float) {
        if (phase == Phase.LISTENING) light.level = (rmsdB / 10).coerceIn(QUIET, 1f)
    }

    override fun onBufferReceived(buffer: ByteArray?) = Unit
    override fun onEndOfSpeech() = Unit
    override fun onEvent(eventType: Int, params: Bundle?) = Unit
}
