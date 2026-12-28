package home.alfred.assistant

import android.Manifest
import android.app.Application
import android.app.KeyguardManager
import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Bundle
import android.speech.RecognitionService
import android.speech.SpeechRecognizer
import android.widget.TextView
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowSpeechRecognizer
import org.robolectric.shadows.ShadowTextToSpeech

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class AlfredTest {
    private val app = RuntimeEnvironment.getApplication() as Application
    private val asked = mutableListOf<JSONObject>()
    private val keys = mutableListOf<String?>()
    private var answers = mutableListOf<String>()
    private var status = 200
    private val alfred = MockWebServer()
    private lateinit var talk: ActivityController<TalkActivity>

    @Before
    fun setUp() {
        alfred.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                keys += request.getHeader("Authorization")
                asked += JSONObject(request.body.readUtf8())
                return MockResponse().setResponseCode(status).setBody(answers.removeFirst())
            }
        }
        alfred.start()
        Prefs(app).connect("http://127.0.0.1:${alfred.port}", "alfred_key")
        shadowOf(app).grantPermissions(Manifest.permission.RECORD_AUDIO)
        // The phone's own speech recognition, which Alfred uses.
        val service = ComponentName("com.google.android.tts", "Speech")
        shadowOf(app.packageManager).addServiceIfNotPresent(service)
        shadowOf(app.packageManager)
            .addIntentFilterForService(service, IntentFilter(RecognitionService.SERVICE_INTERFACE))
    }

    @After
    fun tearDown() = alfred.shutdown()

    private fun open() {
        talk = Robolectric.buildActivity(TalkActivity::class.java).setup()
        shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance()).onInitListener.onInit(0)
        ShadowLooper.idleMainLooper()
    }

    private fun hear(text: String) {
        val results = Bundle().apply {
            putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, arrayListOf(text))
        }
        shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer()).triggerOnResults(results)
    }

    /** What's on the screen, once it says this. */
    private fun waitFor(id: Int, wanted: String) {
        val view = talk.get().findViewById<TextView>(id)
        val until = System.currentTimeMillis() + 5_000
        while (view.text.toString() != wanted && System.currentTimeMillis() < until) {
            Thread.sleep(20)
            ShadowLooper.idleMainLooper()
        }
        assertEquals(wanted, view.text.toString())
    }

    private fun answer(speech: String, more: String = """"continueConversation":false,"needsOk":false,"actions":[]""") =
        answers.add("""{"speech":"$speech",$more}""")

    @Test
    fun saysTheAnswerAndStartsTheDirections() {
        answer(
            "Starting directions to home.",
            """"continueConversation":false,"needsOk":false,"actions":[{"do":"navigate","to":"41.9,-87.6","by":"car"}]""",
        )
        open()
        waitFor(R.id.status, "Listening")
        hear("navigate to home")
        waitFor(R.id.words, "Starting directions to home.")
        ShadowLooper.idleMainLooper()
        assertEquals("navigate to home", asked.single().getString("text"))
        assertEquals("Bearer alfred_key", keys.single())
        val spoken = shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance()).lastSpokenText
        assertEquals("Starting directions to home.", spoken.toString())
        val maps = shadowOf(app).nextStartedActivity
        assertEquals("google.navigation:q=41.9,-87.6&mode=d", maps.dataString)
        assertEquals("com.google.android.apps.maps", maps.`package`)
        assertTrue(talk.get().isFinishing)
    }

    @Test
    fun listensAgainAfterAQuestionInTheSameChat() {
        answer("Which Sam?", """"continueConversation":true,"needsOk":false,"actions":[]""")
        answer("Done.")
        open()
        hear("remind me to call Sam")
        waitFor(R.id.status, "Listening")
        hear("Sam from work")
        waitFor(R.id.words, "Done.")
        waitFor(R.id.status, "Tap to talk")
        assertEquals(asked[0].getString("conversationId"), asked[1].getString("conversationId"))
        assertTrue(asked[0].getString("conversationId").matches(Regex("^[\\w-]{1,80}$")))
    }

    @Test
    fun aLockedPhoneIsUnlockedBeforeAYesCounts() {
        val keyguard = shadowOf(app.getSystemService(KeyguardManager::class.java))
        keyguard.setKeyguardLocked(true)
        Prefs(app).answersLocked = true
        answer("Should I unlock the front door?", """"continueConversation":true,"needsOk":true,"actions":[]""")
        open()
        hear("unlock the front door")
        waitFor(R.id.status, "Unlock your phone first")
        assertEquals("unlock the front door", talk.get().findViewById<TextView>(R.id.words).text.toString())
        keyguard.setKeyguardLocked(false)
        waitFor(R.id.status, "Listening")
    }

    @Test
    fun aLockedPhoneDoesntListenUnlessItsAllowedTo() {
        shadowOf(app.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(true)
        open()
        waitFor(R.id.status, "Unlock your phone first")
        assertNull(ShadowSpeechRecognizer.getLatestSpeechRecognizer())
    }

    @Test
    fun saysWhatsWrongWhenTheKeyWasTakenAwayOrHeCantBeReached() {
        status = 401
        answers.add("{}")
        open()
        hear("good evening")
        waitFor(R.id.words, "This phone isn't connected to Alfred any more. Connect it again from his Settings.")
        alfred.shutdown()
        talk.get().findViewById<android.view.View>(R.id.mark).performClick()
        hear("good evening")
        waitFor(R.id.words, "Alfred can't be reached at 127.0.0.1. Check your connection, and that he's running.")
    }

    @Test
    fun opensTheSetupFirstWhenItIsntConnected() {
        app.getSharedPreferences("alfred", 0).edit().clear().commit()
        Robolectric.buildActivity(TalkActivity::class.java).setup()
        assertEquals(MainActivity::class.java.name, shadowOf(app).nextStartedActivity.component?.className)
    }

    @Test
    fun takesOnlyALinkFromAlfred() {
        val link = "alfred://connect?address=https%3A%2F%2Falfred.example.com%2F&key=alfred_abc"
        assertEquals("https://alfred.example.com" to "alfred_abc", readLink(Uri.parse(link)))
        for (wrong in listOf("alfred://connect?address=file%3A%2F%2F%2Fx&key=a", "alfred://connect?key=a", "https://example.com", "")) {
            assertNull(wrong, readLink(Uri.parse(wrong)))
        }
        assertNull(readLink(null))
    }

    @Test
    fun doesNothingOnThePhoneThatItDoesntKnow() {
        assertNull(intentFor(JSONObject("""{"do":"delete everything"}""")))
        val walk = intentFor(JSONObject("""{"do":"navigate","to":"12 Mill Lane & Co, Springfield","by":"foot"}"""))
        assertEquals("google.navigation:q=12%20Mill%20Lane%20%26%20Co,%20Springfield&mode=w", walk?.dataString)
    }

    @Test
    fun listensOnlyWhenItsWanted() {
        fun listens(listen: Listen, screen: Boolean = false, charging: Boolean = false, car: Boolean = false) =
            shouldListen(listen, screen, charging, car)
        assertEquals(false, listens(Listen.NEVER, screen = true, charging = true, car = true))
        assertEquals(true, listens(Listen.SCREEN_ON, screen = true))
        assertEquals(false, listens(Listen.SCREEN_ON, charging = true, car = true))
        assertEquals(true, listens(Listen.CHARGING_OR_CAR, charging = true))
        assertEquals(true, listens(Listen.CHARGING_OR_CAR, car = true))
        assertEquals(false, listens(Listen.CHARGING_OR_CAR, screen = true))
        assertEquals(true, listens(Listen.ALWAYS))
    }
}
