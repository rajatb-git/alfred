package home.alfred.assistant

import android.Manifest
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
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
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.text.method.ScrollingMovementMethod
import android.view.View
import android.view.WindowManager
import android.widget.TextView
import android.widget.Toast
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONObject

private val NO = Regex("(no|nope|not now|later|no,? thanks?|no,? thank you)\\W*", RegexOption.IGNORE_CASE)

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

    private val conversation = "phone-${UUID.randomUUID()}"
    private val network = Executors.newSingleThreadExecutor()
    private var phase = Phase.IDLE
    private var recognizer: SpeechRecognizer? = null
    private var hearsOnPhone = true

    private lateinit var voice: TextToSpeech
    /** Null until the phone's voice is ready, and false when it has none. */
    private var hasVoice: Boolean? = null
    private var afterSpeech: (() -> Unit)? = null
    /** The message he just read out, for what's said next. */
    private var readOut: String? = null
    /** What to do on the phone once he has said his last word. */
    private val todo = mutableListOf<JSONObject>()

    private val beep by lazy { ToneGenerator(AudioManager.STREAM_MUSIC, 60) }
    private lateinit var pulse: ObjectAnimator
    private val sound = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANT)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    /** Quiets the music while they talk. */
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(sound)
        .build()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.talk)
        window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT)
        findViewById<TextView>(R.id.words).movementMethod = ScrollingMovementMethod()
        findViewById<View>(R.id.outside).setOnClickListener { finish() }
        findViewById<View>(R.id.mark).setOnClickListener {
            if (phase == Phase.LISTENING) rest() else if (phase != Phase.THINKING) listen()
        }
        pulse = ObjectAnimator.ofFloat(findViewById(R.id.mark), View.ALPHA, 1f, 0.55f).apply {
            duration = 900
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
        }
        voice = TextToSpeech(this) { status ->
            hasVoice = status == TextToSpeech.SUCCESS
            if (phase == Phase.SPEAKING) speak()
        }
        voice.setAudioAttributes(sound)
        voice.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) = Unit
            override fun onDone(id: String) = runOnUiThread { spoken() }

            @Deprecated("Android still asks for it")
            override fun onError(id: String) = runOnUiThread { spoken() }
        })
        open()
    }

    /** His name or the button again, with this still open. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        open()
    }

    private fun open() {
        val canHear = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (Prefs(this).key == null || !canHear) {
            startActivity(Intent(this, MainActivity::class.java))
            return finish()
        }
        val message = intent.getStringExtra(READ_OUT)
        if (message == null) return listenIfAllowed()
        // Only this once: opened again by his name, there's nothing to read out.
        intent.removeExtra(READ_OUT)
        val canReply = intent.getBooleanExtra(CAN_REPLY, false)
        val read = {
            tell(message) {
                if (canReply) {
                    readOut = message
                    listenIfAllowed()
                } else {
                    rest()
                }
            }
        }
        stopAll()
        val isLocked = getSystemService(KeyguardManager::class.java).isKeyguardLocked
        if (!isLocked || Prefs(this).answersLocked) read()
        else tell(intent.getStringExtra(WHILE_LOCKED).orEmpty()) { unlocked(read) }
    }

    private fun listenIfAllowed() {
        if (Prefs(this).answersLocked) listen() else unlocked { listen() }
    }

    private fun unlocked(then: () -> Unit) {
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (!keyguard.isKeyguardLocked) return then()
        show(Phase.IDLE)
        findViewById<TextView>(R.id.status).setText(R.string.unlock_first)
        keyguard.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() = then()
            override fun onDismissCancelled() = finish()
            override fun onDismissError() = finish()
        })
    }

    private fun show(next: Phase, words: String? = null) {
        phase = next
        findViewById<TextView>(R.id.status).setText(next.status)
        if (words != null) findViewById<TextView>(R.id.words).apply { text = words; scrollTo(0, 0) }
        val isBusy = next != Phase.IDLE
        if (isBusy && next != Phase.SPEAKING) pulse.start() else pulse.cancel()
        findViewById<View>(R.id.mark).alpha = 1f
        val audio = getSystemService(AudioManager::class.java)
        if (isBusy) audio.requestAudioFocus(focus) else audio.abandonAudioFocusRequest(focus)
        if (isBusy) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        AssistantService.isTalking = isBusy
    }

    private fun stopAll() {
        recognizer?.destroy()
        recognizer = null
        afterSpeech = null
        voice.stop()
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
        if (phase == Phase.LISTENING && textIn(partial).isNotEmpty()) show(phase, textIn(partial))
    }

    override fun onResults(results: Bundle?) {
        if (phase != Phase.LISTENING) return
        val text = textIn(results)
        if (text.isBlank()) rest() else ask(text)
    }

    override fun onError(error: Int) {
        if (phase != Phase.LISTENING) return
        val isSilence = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
        when {
            isSilence -> rest()
            // Such as a language that isn't on the phone. The other way may have it.
            hearsOnPhone -> {
                hearsOnPhone = false
                listen()
            }
            else -> rest(getString(R.string.cannot_hear, error))
        }
    }

    private fun ask(text: String) {
        val answered = readOut
        readOut = null
        // "Would you like to answer?" is over with a no.
        if (answered != null && NO.matches(text)) return rest()
        show(Phase.THINKING, text)
        network.execute {
            val reply = try {
                say(this, text, conversation, answered)
            } catch (problem: ServerProblem) {
                Reply(problem.message.orEmpty(), asksBack = false, needsOk = false, actions = emptyList())
            }
            runOnUiThread { if (phase == Phase.THINKING && !isDestroyed) answer(reply) }
        }
    }

    private fun answer(reply: Reply) {
        todo += reply.actions
        val saying = {
            // A question that's only polite, such as "Anything else?", doesn't hold things up.
            tell(reply.speech) { if (reply.asksBack && (reply.needsOk || todo.isEmpty())) listen() else act() }
        }
        // A yes only counts from someone who can unlock the phone.
        if (reply.needsOk) unlocked(saying) else saying()
    }

    private fun speak() {
        if (hasVoice == null) return
        val words = findViewById<TextView>(R.id.words).text
        val isStarted = hasVoice == true &&
            voice.speak(words, TextToSpeech.QUEUE_FLUSH, null, "answer") == TextToSpeech.SUCCESS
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
        if (!isDestroyed) tell(problem) { rest() }
        else Toast.makeText(applicationContext, problem, Toast.LENGTH_LONG).show()
    }

    /** Does on the phone what he was asked to, once the music has the sound back. */
    private fun act() {
        rest()
        val opens = mutableListOf<Intent>()
        try {
            for (action in todo) {
                val intent = intentFor(this, action)
                if (intent == null) doHere(this, action) { runOnUiThread { complain(it) } } else opens += intent
            }
        } catch (problem: PhoneProblem) {
            complain(problem.message.orEmpty())
        } catch (problem: Exception) {
            // Such as the flashlight while the camera is open.
            complain(getString(R.string.phone_refused, problem.message))
        }
        todo.clear()
        if (opens.isEmpty()) return
        unlocked {
            try {
                opens.forEach(::startActivity)
                finish()
            } catch (_: ActivityNotFoundException) {
                complain(getString(R.string.no_app_for_that))
            }
        }
    }

    /** Gone from the screen, he stops listening and talking. */
    override fun onStop() {
        super.onStop()
        if (phase != Phase.IDLE) rest()
    }

    override fun onDestroy() {
        voice.shutdown()
        beep.release()
        network.shutdownNow()
        super.onDestroy()
    }

    override fun onReadyForSpeech(params: Bundle?) = Unit
    override fun onBeginningOfSpeech() = Unit
    override fun onRmsChanged(rmsdB: Float) = Unit
    override fun onBufferReceived(buffer: ByteArray?) = Unit
    override fun onEndOfSpeech() = Unit
    override fun onEvent(eventType: Int, params: Bundle?) = Unit
}
