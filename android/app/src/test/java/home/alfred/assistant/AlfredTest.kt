package home.alfred.assistant

import android.Manifest
import android.app.AlertDialog
import android.app.Application
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Person
import android.app.RemoteInput
import android.app.SearchManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.ResolveInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.os.Bundle
import android.os.Process
import android.provider.AlarmClock
import android.service.notification.StatusBarNotification
import android.speech.RecognitionService
import android.speech.SpeechRecognizer
import android.telephony.SmsManager
import android.telephony.TelephonyManager
import android.util.Base64
import android.widget.TextView
import java.util.Calendar
import java.util.concurrent.TimeUnit
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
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
import org.robolectric.annotation.GraphicsMode
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowCameraCharacteristics
import org.robolectric.shadows.ShadowDialog
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowSmsManager
import org.robolectric.shadows.ShadowSpeechRecognizer
import org.robolectric.shadows.ShadowTextToSpeech

private const val REPLIED = "home.example.REPLY"

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AlfredTest {
    private val app = RuntimeEnvironment.getApplication() as Application
    private val asked = mutableListOf<JSONObject>()
    private val keys = mutableListOf<String?>()
    private var answers = mutableListOf<String>()
    private var status = 200
    /** What the connection check answers when there's a newer version. */
    private var check = ""
    private val builds = mutableListOf<String?>()
    @Volatile private var slowly = 0L
    private val failures = mutableListOf<String>()
    private val alfred = MockWebServer()
    private lateinit var talk: ActivityController<TalkActivity>

    @Before
    fun setUp() {
        alfred.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                synchronized(builds) { builds += request.getHeader("X-App-Build") }
                if (request.path == "/api/voice/check") {
                    val code = if (status == 200 && check.isEmpty()) 204 else status
                    return MockResponse().setResponseCode(code).setBody(check)
                }
                keys += request.getHeader("Authorization")
                val answer = synchronized(answers) {
                    asked += JSONObject(request.body.readUtf8())
                    answers.removeFirst()
                }
                Thread.sleep(slowly)
                return MockResponse().setResponseCode(status).setBody(answer)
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
    fun aLockedPhoneOnlySaysWhoWrote() {
        shadowOf(app.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(true)
        val message = Intent(app, TalkActivity::class.java)
            .putExtra(READ_OUT, "Sam on WhatsApp: The test results are back.")
            .putExtra(WHILE_LOCKED, "Sam wrote on WhatsApp.")
        talk = Robolectric.buildActivity(TalkActivity::class.java, message).setup()
        shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance()).onInitListener.onInit(0)
        ShadowLooper.idleMainLooper()
        // And he doesn't ask for the PIN, as this may be in a pocket.
        val said = shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance())
        assertEquals(listOf("Sam wrote on WhatsApp."), said.spokenTextList.toList())
        assertTrue(talk.get().isFinishing)
    }

    @Test
    fun theSetupSaysWhatsLeftAndWhetherAlfredAnswers() {
        val setup = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        fun shows(id: Int, wanted: String) {
            val until = System.currentTimeMillis() + 5_000
            while (setup.findViewById<TextView>(id).text.toString() != wanted && System.currentTimeMillis() < until) {
                Thread.sleep(20)
                ShadowLooper.idleMainLooper()
            }
            assertEquals(wanted, setup.findViewById<TextView>(id).text.toString())
        }
        shows(R.id.connection, "Connected to http://127.0.0.1:${alfred.port}")
        shows(R.id.todo, "Still to do: make him your assistant.")
        status = 401
        Robolectric.buildActivity(MainActivity::class.java).setup().get().let { again ->
            val until = System.currentTimeMillis() + 5_000
            val connection = again.findViewById<TextView>(R.id.connection)
            while ("any more" !in connection.text && System.currentTimeMillis() < until) {
                Thread.sleep(20)
                ShadowLooper.idleMainLooper()
            }
            assertTrue(connection.text.startsWith("This phone isn't connected to Alfred any more."))
            val top = again.findViewById<TextView>(R.id.todo).text.toString()
            assertEquals("He isn't answering. What's wrong is under Connection.", top)
            // A new link goes over the one that ended.
            val link = "alfred://connect?address=http://127.0.0.1:${alfred.port}&key=alfred_new"
            app.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("", link))
            again.findViewById<android.view.View>(R.id.paste).performClick()
            assertEquals("alfred_key", Prefs(app).key)
            (ShadowDialog.getLatestDialog() as AlertDialog).getButton(AlertDialog.BUTTON_POSITIVE).performClick()
            ShadowLooper.idleMainLooper()
            assertEquals("alfred_new", Prefs(app).key)
        }
        setup.findViewById<android.view.View>(R.id.paste).performClick()
        (ShadowDialog.getLatestDialog() as AlertDialog).getButton(AlertDialog.BUTTON_POSITIVE).performClick()
        ShadowLooper.idleMainLooper()
        assertNull(Prefs(app).key)
        assertEquals("Still to do: connect him, make him your assistant.", setup.findViewById<TextView>(R.id.todo).text.toString())
    }

    @Test
    fun speaksAPieceAtATimeAndSpellsOutLongNumbers() {
        val words = "Your text message to (555) 010-0122: I'm running late. Should I send it to him?\nOk :)\n…"
        val spoken = listOf(
            "Your text message to five five five, zero one zero, zero one two two:",
            "I'm running late.",
            // On its own, a word or two makes the voice ramble.
            "Should I send it to him? Ok :)",
        )
        assertEquals(spoken, piecesOf(words))
        assertEquals(listOf("Dr. Lee moved your visit to seven AM."), piecesOf("Dr. Lee moved your visit to 7:00 AM."))
        val numbers = "$1,240 on food, $12.40 on coffee, 62°F at 6:05, and 1423 Clark St."
        assertEquals(
            "one thousand two hundred forty dollars on food, twelve dollars and forty cents on coffee, " +
                "62 degrees at six oh five, and 1423 Clark St.",
            piecesOf(numbers).joinToString(" "),
        )
        assertEquals(listOf("Down one point three percent, after two point zero five percent and 40%."), piecesOf("Down 1.3%, after 2.05 percent and 40%."))
        val long = "Tomorrow you have the dentist at nine in the morning at the usual place, then lunch with Sam."
        assertEquals(listOf(long.substringBefore(" then"), "then lunch with Sam."), piecesOf(long))
        // The voice itself needs the phone, and here the phone's own speaks.
        assertFalse(Voice.works)
    }

    @Test
    fun saysWhenANewerVersionIsReady() {
        fun shownOnceChecked(): String {
            val setup = Robolectric.buildActivity(MainActivity::class.java).setup().get()
            val until = System.currentTimeMillis() + 5_000
            while (setup.findViewById<TextView>(R.id.connection).text.startsWith("Checking") && System.currentTimeMillis() < until) {
                Thread.sleep(20)
                ShadowLooper.idleMainLooper()
            }
            assertTrue(setup.findViewById<TextView>(R.id.connection).text.startsWith("Connected"))
            return setup.findViewById<TextView>(R.id.version).text.toString()
        }
        assertEquals("Version 1.1", shownOnceChecked())
        check = """{"newVersion":"1.18"}"""
        assertEquals("Version 1.1. Version 1.18 is ready.", shownOnceChecked())
        // He's told which one this is, by the check and by what's said.
        answers += """{"speech":"Hello.","continueConversation":false}"""
        say(app, "hello", "01J")
        assertEquals(listOf("1", "1", "1"), builds)
        // Such as the sign-in page of a hotel's Wi-Fi.
        check = "<html>"
        assertThrows(ServerProblem::class.java) { newerVersion(app) }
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

    private fun intent(action: String) = intentFor(app, JSONObject(action))

    private fun here(action: String) = doHere(app, JSONObject(action)) { failures += it }

    private val timer = """{"do":"timer","seconds":600}"""

    @Test
    fun cuttingInMeansItDoesntHappen() {
        fun doing(id: String, action: String = "") =
            """"continueConversation":false,"needsOk":false,"actions":[$action],"answerId":"$id""""
        answer("Good evening.", doing("one"))
        answer("Directions to Springfield.", doing("two", timer))
        answer("Okay, I won't.", doing("three"))
        answer("Good night.", doing("four"))
        // His voice isn't ready yet, so he's still speaking when they tap.
        talk = Robolectric.buildActivity(TalkActivity::class.java).setup()
        fun tap() = talk.get().findViewById<android.view.View>(R.id.mark).performClick()
        hear("good evening")
        waitFor(R.id.words, "Good evening.")
        tap()
        hear("navigate to Spring Street")
        waitFor(R.id.words, "Directions to Springfield.")
        tap()
        waitFor(R.id.status, "Listening")
        hear("no, cancel")
        waitFor(R.id.words, "Okay, I won't.")
        tap()
        hear("good night")
        waitFor(R.id.words, "Good night.")
        // Alfred is told which answers were taken in, and not the one that was cut short.
        assertEquals(listOf("", "one", "", "three"), asked.map { it.getString("lastAnswer") })
        assertNull(shadowOf(app).nextStartedActivity)
    }

    @Test
    fun aCancelDoesntWaitForTheAnswerItStops() {
        answer("Turning on the lamp.")
        answer("Okay, I've stopped.")
        slowly = 3_000
        open()
        hear("turn on the lamp")
        waitFor(R.id.status, "Thinking. Tap to interrupt")
        while (asked.isEmpty()) Thread.sleep(20)
        slowly = 0
        val start = System.currentTimeMillis()
        talk.get().findViewById<android.view.View>(R.id.mark).performClick()
        hear("no, cancel")
        waitFor(R.id.words, "Okay, I've stopped.")
        assertTrue(System.currentTimeMillis() - start < 2_000)
    }

    @Test
    fun oneThatCantBeDoneDoesntDropTheRest() {
        val quiet = """{"do":"disturb","isOn":true}"""
        val away = """{"do":"navigate","to":"1,2","by":"car"}"""
        answer("Directions home.", """"continueConversation":false,"needsOk":false,"actions":[$quiet,$away]""")
        open()
        hear("do not disturb, and navigate home")
        waitFor(R.id.words, "Alfred isn't allowed to change do not disturb yet. Allow it in his app.")
        ShadowLooper.idleMainLooper()
        assertEquals("google.navigation:q=1,2&mode=d", shadowOf(app).nextStartedActivity.dataString)
    }

    @Test
    fun silenceIsNoYesButTheRestStillHappens() {
        answer("Should I send it?", """"continueConversation":true,"needsOk":true,"actions":[$timer]""")
        open()
        hear("ten minute timer and text Sam")
        waitFor(R.id.status, "Listening")
        assertNull(shadowOf(app).nextStartedActivity)
        shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer())
            .triggerOnError(SpeechRecognizer.ERROR_SPEECH_TIMEOUT)
        ShadowLooper.idleMainLooper()
        val said = shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance()).lastSpokenText
        assertEquals("I didn't hear a yes, so I haven't done that.", said.toString())
        assertEquals(AlarmClock.ACTION_SET_TIMER, shadowOf(app).nextStartedActivity.action)
    }

    @Test
    fun aLockedPhoneIsUnlockedBeforeHeSaysItsDone() {
        val keyguard = shadowOf(app.getSystemService(KeyguardManager::class.java))
        keyguard.setKeyguardLocked(true)
        Prefs(app).answersLocked = true
        answer("Your timer is set.", """"continueConversation":false,"needsOk":false,"actions":[$timer]""")
        open()
        hear("ten minute timer")
        waitFor(R.id.status, "Unlock your phone first")
        assertTrue(asked.single().getBoolean("isLocked"))
        val voice = shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance())
        assertEquals(listOf("Unlock your phone first"), voice.spokenTextList.toList())
        keyguard.setKeyguardLocked(false)
        ShadowLooper.idleMainLooper()
        assertEquals("Your timer is set.", voice.lastSpokenText.toString())
        assertEquals(AlarmClock.ACTION_SET_TIMER, shadowOf(app).nextStartedActivity.action)
    }

    @Test
    fun neverSaysItSendsATextThatItOnlyOpens() {
        val text = """{"do":"text","number":"5550100111","name":"Sam","text":"Late"}"""
        answer("Sending your text to Sam.", """"continueConversation":false,"needsOk":false,"actions":[$text]""")
        open()
        hear("yes")
        waitFor(R.id.words, "I've written your text to Sam, but it hasn't gone. Press send in the app that opens.")
        assertEquals(Intent.ACTION_SENDTO, shadowOf(app).nextStartedActivity.action)
    }

    @Test
    fun getsOutOfTheWayByItselfAndWhenTheyLeave() {
        answer("Good evening.")
        open()
        hear("good evening")
        waitFor(R.id.status, "Tap to talk")
        ShadowLooper.idleMainLooper(15, TimeUnit.SECONDS)
        assertFalse(talk.get().isFinishing)
        ShadowLooper.idleMainLooper(10, TimeUnit.SECONDS)
        assertTrue(talk.get().isFinishing)

        open()
        talk.pause().stop()
        assertTrue(talk.get().isFinishing)
    }

    @Test
    fun emergencyNumbersDontWaitForTheServer() {
        for (words in listOf("Call 911.", "Alfred, call 911 now", "call 9-1-1 my wife fell", "Call an ambulance")) {
            open()
            hear(words)
            ShadowLooper.idleMainLooper()
            assertEquals(words, "tel:911", shadowOf(app).nextStartedActivity?.dataString)
        }
        val said = shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance()).lastSpokenText
        assertEquals("I've put the number in. Press the call button to ring.", said.toString())
        assertTrue(asked.isEmpty())
        answer("Calling the lost property office.")
        open()
        hear("call the police lost property office")
        waitFor(R.id.words, "Calling the lost property office.")
    }

    @Test
    fun saysItOutLoudWhenThePhoneCantDoIt() {
        answer("Opening Snapchat.", """"continueConversation":false,"actions":[{"do":"open","app":"Snapchat"}]""")
        open()
        hear("open snapchat")
        waitFor(R.id.words, "There's no app called Snapchat on this phone.")
        val said = shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance()).lastSpokenText
        assertEquals("There's no app called Snapchat on this phone.", said.toString())
    }

    @Test
    fun saysSoWhenThePhoneRefuses() {
        // This one has no SMS, as a tablet hasn't.
        shadowOf(app).grantPermissions(Manifest.permission.SEND_SMS)
        val text = """{"do":"text","number":"1","name":"Sam","text":"Hi"}"""
        answer("Sending it.", """"continueConversation":false,"actions":[$text]""")
        open()
        hear("yes")
        waitFor(R.id.words, "The phone couldn't do that. Try again, or do it on the phone yourself.")
    }

    /** Simulated phones have no SMS service to ask how long a text can be. */
    @Implements(SmsManager::class)
    class PhoneWithSms : ShadowSmsManager() {
        @Implementation
        fun divideMessage(text: String) = arrayListOf(text)
    }

    @Test
    @Config(shadows = [PhoneWithSms::class])
    fun callsAndTextsByItselfOnlyWhenAllowed() {
        val call = """{"do":"call","number":"+15550100199"}"""
        val text = """{"do":"text","number":"+15550100199","name":"Sam","text":"Running late"}"""
        assertEquals(Intent.ACTION_DIAL, intent(call)?.action)
        val compose = intent(text)!!
        assertEquals("smsto:%2B15550100199", compose.dataString)
        assertEquals("Running late", compose.getStringExtra("sms_body"))

        shadowOf(app).grantPermissions(Manifest.permission.CALL_PHONE, Manifest.permission.SEND_SMS)
        assertEquals(Intent.ACTION_CALL, intent(call)?.action)
        // Android leaves emergency numbers to the person.
        assertEquals(Intent.ACTION_DIAL, intent("""{"do":"call","number":"911"}""")?.action)

        assertNull(intent(text))
        here(text)
        val messages = shadowOf(app.getSystemService(SmsManager::class.java))
        val until = System.currentTimeMillis() + 5_000
        while (messages.lastSentMultipartTextMessageParams == null && System.currentTimeMillis() < until) Thread.sleep(20)
        val sent = messages.lastSentMultipartTextMessageParams
        assertEquals("+15550100199", sent.destinationAddress)
        assertEquals(listOf("Running late"), sent.parts)
        sent.sentIntents[0].send(app, SmsManager.RESULT_ERROR_NO_SERVICE, null)
        ShadowLooper.idleMainLooper()
        assertEquals(listOf("Your text to Sam didn't go. Check the signal and try again."), failures)
    }

    /** A message as WhatsApp posts it, with a box to answer in. */
    private fun message(id: Int, from: String, vararg texts: String, group: String? = null, canReply: Boolean = true): StatusBarNotification {
        val style = Notification.MessagingStyle(Person.Builder().setName("Me").build()).setConversationTitle(group)
        val sender = Person.Builder().setName(from).build()
        for (text in texts) style.addMessage(text, System.currentTimeMillis() + 1_000 + style.messages.size, sender)
        val notification = Notification.Builder(app, "chats").setSmallIcon(1).setStyle(style)
        if (canReply) {
            val whenAnswered = PendingIntent.getBroadcast(app, id, Intent(REPLIED), PendingIntent.FLAG_MUTABLE)
            val box = RemoteInput.Builder("answer").build()
            notification.addAction(Notification.Action.Builder(null as Icon?, "Reply", whenAnswered).addRemoteInput(box).build())
        }
        return post(id, notification.build())
    }

    private fun post(id: Int, notification: Notification) = StatusBarNotification(
        "com.whatsapp", "com.whatsapp", id, null, 10_100, 0, 0, notification, Process.myUserHandle(), System.currentTimeMillis() + id,
    )

    private fun listener(vararg posted: StatusBarNotification): MessageService {
        val service = Robolectric.buildService(MessageService::class.java).create().get()
        posted.forEach { shadowOf(service).addActiveNotification(it) }
        service.onListenerConnected()
        shadowOf(app.packageManager).installPackage(
            PackageInfo().apply {
                packageName = "com.whatsapp"
                applicationInfo = ApplicationInfo().apply { packageName = "com.whatsapp"; name = "WhatsApp"; nonLocalizedLabel = "WhatsApp" }
            },
        )
        return service
    }

    @Test
    fun sendsTheNotificationsAlongWithWhatWasSaid() {
        val bank = Notification.Builder(app, "x").setSmallIcon(1).setContentTitle("Card used").setContentText("$5 at the market")
        val music = Notification.Builder(app, "x").setSmallIcon(1).setContentTitle("Playing").setOngoing(true)
        listener(
            message(1, "Sam", "Are you close?", "Table is ready"),
            message(2, "Priya", "Who brings snacks?", group = "Hike (2 messages)"),
            post(3, bank.build()),
            post(4, music.build()),
        )
        answer("You have two messages.")
        open()
        hear("any messages?")
        waitFor(R.id.words, "You have two messages.")
        val sent = asked.single().getJSONArray("notifications")
        // The newest first, without what only says that something is going on.
        assertEquals(listOf("Card used", "Priya in Hike", "Sam"), List(sent.length()) { sent.getJSONObject(it).getString("from") })
        assertEquals("Hike", sent.getJSONObject(1).getString("group"))
        val sam = sent.getJSONObject(2)
        assertEquals("WhatsApp", sam.getString("app"))
        assertEquals("""["Are you close?","Table is ready"]""", sam.getJSONArray("texts").toString())
        assertTrue(sam.getBoolean("isMessage") && sam.getBoolean("canReply"))
        assertEquals("""["Priya: Who brings snacks?"]""", sent.getJSONObject(1).getJSONArray("texts").toString())
        assertEquals(false, sent.getJSONObject(0).getBoolean("isMessage"))
    }

    @Test
    fun asksWhatAMessageIsAbout() {
        answers += """{"gist":"asks you to hurry, as the table is ready."}"""
        assertEquals("asks you to hurry, as the table is ready.", gistOf(app, "Sam", listOf("Table is ready", "Hurry!!")))
        assertEquals("""["Table is ready","Hurry!!"]""", asked.single().getJSONArray("texts").toString())
        // Then he only says who wrote.
        status = 503
        answers += """{"error":"No model could tell"}"""
        assertNull(gistOf(app, "Sam", listOf("Table is ready")))
    }

    @Test
    fun sendsNoNotificationsWithoutAccess() {
        MessageService.running?.onListenerDisconnected()
        answer("Good evening.")
        open()
        hear("good evening")
        waitFor(R.id.words, "Good evening.")
        assertEquals(false, asked.single().has("notifications"))
    }

    @Test
    fun answersAMessageInItsOwnBox() {
        val sam = message(1, "Sam", "Table is ready")
        listener(sam)
        here("""{"do":"reply","key":"${sam.key}","name":"Sam","text":"Two minutes"}""")
        ShadowLooper.idleMainLooper()
        val sent = shadowOf(app).broadcastIntents.single { it.action == REPLIED }
        assertEquals("Two minutes", RemoteInput.getResultsFromIntent(sent).getCharSequence("answer"))
        val gone = assertThrows(PhoneProblem::class.java) { here("""{"do":"reply","key":"other","name":"Sam","text":"Hi"}""") }
        assertTrue(gone.message!!.startsWith("That message is gone"))
    }

    @Test
    fun sendsTheScreenOnlyWhenAllowedAndAskedAboutIt() {
        Screen.app = "Maps"
        Screen.text = "Thai Basil"
        Screen.picture = Bitmap.createBitmap(1_080, 2_340, Bitmap.Config.ARGB_8888)
        repeat(3) { answer("Fine.") }
        open()
        hear("what's this place?")
        waitFor(R.id.words, "Fine.")
        assertEquals(false, asked[0].getBoolean("canSeeScreen") || asked[0].has("screen"))

        Prefs(app).seesScreen = true
        for (said in listOf("what's this place?", "what's on this evening?")) {
            talk.get().findViewById<android.view.View>(R.id.mark).performClick()
            hear(said)
            waitFor(R.id.status, "Tap to talk")
            waitFor(R.id.words, "Fine.")
        }
        val screen = asked[1].getJSONObject("screen")
        assertEquals("Thai Basil", screen.getString("text"))
        val jpeg = Base64.decode(screen.getString("picture"), Base64.DEFAULT)
        val picture = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size)
        assertEquals(1_280, picture.height)
        assertEquals(590, picture.width)
        assertEquals(false, asked[2].has("screen"))
    }

    @Test
    fun readsAMessageOutAndTakesAnAnswerOrANo() {
        val words = "Sam on WhatsApp: Table is ready. Would you like to answer?"
        answer("Your answer to Sam on WhatsApp: Two minutes. Should I send it?", """"continueConversation":true,"needsOk":true""")
        val intent = Intent(app, TalkActivity::class.java).putExtra(READ_OUT, words).putExtra(CAN_REPLY, true)
        talk = Robolectric.buildActivity(TalkActivity::class.java, intent).setup()
        shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance()).onInitListener.onInit(0)
        waitFor(R.id.status, "Listening")
        assertEquals(words, shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance()).lastSpokenText.toString())
        hear("tell him two minutes")
        waitFor(R.id.words, "Your answer to Sam on WhatsApp: Two minutes. Should I send it?")
        assertEquals(words, asked.single().getString("readOut"))

        talk.newIntent(intent.putExtra(READ_OUT, words))
        waitFor(R.id.status, "Listening")
        answer("Okay.")
        hear("No thanks.")
        waitFor(R.id.words, "Okay.")
        assertTrue(talk.get().isFinishing)
    }

    @Test
    fun stopsInTheMiddleOfAWordWhenThePhoneRings() {
        answer("A long story.")
        open()
        hear("tell me a story")
        waitFor(R.id.words, "A long story.")
        assertFalse(talk.get().isFinishing)
        app.getSystemService(AudioManager::class.java).mode = AudioManager.MODE_RINGTONE
        ShadowLooper.idleMainLooper()
        assertTrue(talk.get().isFinishing)
        assertTrue(shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance()).isStopped)
    }

    @Test
    fun doesWhatHeSaidEvenWhenThePhoneRingsInTheMiddleOfIt() {
        val sam = message(1, "Sam", "Are you close?")
        listener(sam)
        answer(
            "Sending your answer to Sam.",
            """"continueConversation":false,"needsOk":false,"actions":[{"do":"reply","key":"${sam.key}","name":"Sam","text":"Five minutes"}]""",
        )
        open()
        waitFor(R.id.status, "Listening")
        // While the phone's voice is still at it.
        val speaking = shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance())
        hear("tell Sam five minutes")
        val until = System.currentTimeMillis() + 5_000
        val words = talk.get().findViewById<TextView>(R.id.words)
        while (!words.text.startsWith("Sending") && System.currentTimeMillis() < until) {
            Thread.sleep(10)
            ShadowLooper.runMainLooperOneTask()
        }
        assertTrue(shadowOf(app).broadcastIntents.none { it.action == REPLIED })
        app.getSystemService(AudioManager::class.java).mode = AudioManager.MODE_RINGTONE
        ShadowLooper.idleMainLooper()
        assertEquals("Sending your answer to Sam.", speaking.lastSpokenText.toString())
        assertEquals(1, shadowOf(app).broadcastIntents.count { it.action == REPLIED })
        assertTrue(talk.get().isFinishing)
    }

    @Test
    fun goesOnFromWhatWasSaidBeforeUnlessThatWasAQuestionForAYes() {
        answer("First the onions, then the garlic.")
        answer("Then the garlic.")
        answer("Should I unlock it?", """"continueConversation":true,"needsOk":true,"actions":[]""")
        answer("It's nine.")
        for (said in listOf("how do I start?", "what's the next step?", "unlock the door", "yes what time is it")) {
            open()
            waitFor(R.id.status, "Listening")
            val before = asked.size
            hear(said)
            val until = System.currentTimeMillis() + 5_000
            while (asked.size == before && System.currentTimeMillis() < until) Thread.sleep(20)
            Thread.sleep(200)
            ShadowLooper.runMainLooperOneTask()
            ShadowLooper.idleMainLooper()
            talk.pause().stop().destroy()
        }
        val chats = asked.map { it.getString("conversationId") }
        assertEquals(chats[0], chats[1])
        assertEquals(chats[1], chats[2])
        assertNotEquals(chats[2], chats[3])
    }

    @Test
    fun asksOnceMoreWhenItCouldNotBeMadeOut() {
        open()
        repeat(2) {
            waitFor(R.id.status, "Listening")
            val ears = shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer())
            talk.get().onBeginningOfSpeech()
            ears.triggerOnError(SpeechRecognizer.ERROR_NO_MATCH)
            waitFor(R.id.words, "I didn't catch that. Say it again.")
        }
        waitFor(R.id.status, "Tap to talk")
    }

    @Test
    fun asksToUnlockBeforeHeSaysThatTheEmergencyNumberIsIn() {
        Prefs(app).answersLocked = true
        val keyguard = shadowOf(app.getSystemService(KeyguardManager::class.java))
        keyguard.setKeyguardLocked(true)
        open()
        hear("call 911")
        waitFor(R.id.words, "Unlock your phone, or press the emergency button on the lock screen")
        assertNull(shadowOf(app).nextStartedActivity)
        keyguard.setKeyguardLocked(false)
        ShadowLooper.idleMainLooper()
        assertEquals("tel:911", shadowOf(app).nextStartedActivity?.dataString)
    }

    @Test
    fun setsAlarmsAndTimersInTheClock() {
        val alarm = intent("""{"do":"alarm","hour":6,"minute":5,"days":[0,5],"label":"Gym"}""")!!
        assertEquals(AlarmClock.ACTION_SET_ALARM, alarm.action)
        assertEquals(6, alarm.getIntExtra(AlarmClock.EXTRA_HOUR, -1))
        assertEquals(5, alarm.getIntExtra(AlarmClock.EXTRA_MINUTES, -1))
        assertEquals("Gym", alarm.getStringExtra(AlarmClock.EXTRA_MESSAGE))
        assertEquals(listOf(Calendar.SUNDAY, Calendar.FRIDAY), alarm.getIntegerArrayListExtra(AlarmClock.EXTRA_DAYS))
        assertTrue(alarm.getBooleanExtra(AlarmClock.EXTRA_SKIP_UI, false))
        val timer = intent("""{"do":"timer","seconds":600}""")!!
        assertEquals(600, timer.getIntExtra(AlarmClock.EXTRA_LENGTH, -1))
    }

    private fun install(name: String, label: String) {
        val app = ResolveInfo().apply {
            activityInfo = ActivityInfo().apply { packageName = name; this.name = "$name.Main" }
            nonLocalizedLabel = label
        }
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        shadowOf(this.app.packageManager).addResolveInfoForIntent(launcher, app)
    }

    @Test
    fun opensAppsByTheNameThatWasHeardAndPlaysInYoutubeMusic() {
        assertNull(intent("""{"do":"play","what":"jazz"}""")?.`package`)
        install("com.google.android.youtube", "YouTube")
        install("com.google.android.apps.youtube.music", "YouTube Music")
        install("com.whatsapp", "WhatsApp")
        fun opened(name: String) = intent("""{"do":"open","app":"$name"}""")?.component?.packageName
        assertEquals("com.google.android.youtube", opened("you tube"))
        assertEquals("com.google.android.apps.youtube.music", opened("Youtube music"))
        assertEquals("com.whatsapp", opened("Whats App"))
        val play = intent("""{"do":"play","what":"Miles Davis"}""")!!
        assertEquals("com.google.android.apps.youtube.music", play.`package`)
        assertEquals("Miles Davis", play.getStringExtra(SearchManager.QUERY))
    }

    private fun whatsapp(number: String) =
        """{"do":"whatsapp","number":"$number","name":"Dave","text":"Happy birthday & see you?"}"""

    @Test
    fun opensTheirChatInWhatsappWithTheTextWrittenIn() {
        val sim = shadowOf(app.getSystemService(TelephonyManager::class.java))
        fun problem(number: String) = assertThrows(PhoneProblem::class.java) { intent(whatsapp(number)) }.message
        val missing = "WhatsApp isn't on this phone, so your message to Dave hasn't gone. Ask for a text message instead."
        assertEquals(missing, problem("+13125550123"))

        install("com.whatsapp.w4b", "WhatsApp Business")
        assertEquals("com.whatsapp.w4b", intent(whatsapp("+13125550123"))?.`package`)
        install("com.whatsapp", "WhatsApp")
        sim.setSimCountryIso("us")
        val chat = intent(whatsapp("3125550123"))!!
        assertEquals(Intent.ACTION_VIEW, chat.action)
        assertEquals("com.whatsapp", chat.`package`)
        assertEquals("https://wa.me/13125550123?text=Happy%20birthday%20%26%20see%20you%3F", chat.dataString)
        // A number that has its country keeps it, whatever the SIM's is.
        assertEquals("/442079460958", intent(whatsapp("+442079460958"))?.data?.path)
        sim.setSimCountryIso("gb")
        assertEquals("/442079460958", intent(whatsapp("02079460958"))?.data?.path)
        for (wrong in listOf("5550123", "3125550123", "*100#")) {
            assertTrue(problem(wrong)!!.startsWith("I can't open WhatsApp for Dave, as $wrong isn't a full phone number."))
        }
    }

    @Test
    fun opensAWhatsappMessageOnceThePhoneIsUnlocked() {
        install("com.whatsapp", "WhatsApp")
        val keyguard = shadowOf(app.getSystemService(KeyguardManager::class.java))
        keyguard.setKeyguardLocked(true)
        Prefs(app).answersLocked = true
        val words = "You have no messages. I can't press send in WhatsApp, so I'm opening your message to Dave there for you to send."
        answer(words, """"continueConversation":false,"needsOk":false,"actions":[${whatsapp("+13125550123")}]""")
        open()
        hear("send Dave a WhatsApp saying happy birthday")
        waitFor(R.id.status, "Unlock your phone first")
        assertNull(shadowOf(app).nextStartedActivity)
        keyguard.setKeyguardLocked(false)
        ShadowLooper.idleMainLooper()
        val said = shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance()).spokenTextList.toList()
        assertEquals(listOf("Unlock your phone first", words), said)
        assertEquals("com.whatsapp", shadowOf(app).nextStartedActivity.`package`)
    }

    @Test
    fun saysSoWhenThereIsNoWhatsapp() {
        answer("I'm opening WhatsApp.", """"continueConversation":false,"needsOk":false,"actions":[${whatsapp("+13125550123")}]""")
        open()
        hear("send Dave a WhatsApp saying happy birthday")
        val problem = "WhatsApp isn't on this phone, so your message to Dave hasn't gone. Ask for a text message instead."
        waitFor(R.id.words, problem)
        // Not that he's opening it first.
        assertEquals(listOf(problem), shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance()).spokenTextList.toList())
        assertNull(shadowOf(app).nextStartedActivity)
    }

    @Test
    fun changesTheVolumeAndDoNotDisturb() {
        val audio = app.getSystemService(AudioManager::class.java)
        shadowOf(audio).setStreamMaxVolume(20)
        fun volume(to: String): Int {
            here("""{"do":"volume","to":$to}""")
            return audio.getStreamVolume(AudioManager.STREAM_MUSIC)
        }
        assertEquals(8, volume("40"))
        assertEquals(12, volume("\"up\""))
        assertEquals(20, volume("100"))
        assertEquals(20, volume("\"up\""))
        assertEquals(0, volume("0"))

        val quiet = """{"do":"disturb","isOn":true}"""
        val problem = assertThrows(PhoneProblem::class.java) { here(quiet) }
        assertTrue(problem.message!!.startsWith("Alfred isn't allowed"))
        val notifications = app.getSystemService(NotificationManager::class.java)
        shadowOf(notifications).setNotificationPolicyAccessGranted(true)
        here(quiet)
        assertEquals(NotificationManager.INTERRUPTION_FILTER_PRIORITY, notifications.currentInterruptionFilter)
        here("""{"do":"disturb","isOn":false}""")
        assertEquals(NotificationManager.INTERRUPTION_FILTER_ALL, notifications.currentInterruptionFilter)
    }

    @Test
    fun turnsOnTheFlashlight() {
        val light = """{"do":"flashlight","isOn":true}"""
        assertThrows(PhoneProblem::class.java) { here(light) }
        val cameras = app.getSystemService(CameraManager::class.java)
        val back = ShadowCameraCharacteristics.newCameraCharacteristics()
        shadowOf(back).set(CameraCharacteristics.FLASH_INFO_AVAILABLE, true)
        shadowOf(cameras).addCamera("0", back)
        here(light)
        assertTrue(shadowOf(cameras).getTorchMode("0"))
    }

    @Test
    fun doesNothingOnThePhoneThatItDoesntKnow() {
        val unknown = """{"do":"delete everything"}"""
        assertNull(intent(unknown))
        assertThrows(PhoneProblem::class.java) { here(unknown) }
        val walk = intent("""{"do":"navigate","to":"12 Mill Lane & Co, Springfield","by":"foot"}""")
        assertEquals("google.navigation:q=12%20Mill%20Lane%20%26%20Co,%20Springfield&mode=w", walk?.dataString)
    }

    @Test
    fun keepsWhatHappenedForWhenHeDoesntComeUpAndNothingThatWasSaid() {
        answer("Good evening.")
        open()
        hear("a secret about Sam")
        waitFor(R.id.words, "Good evening.")
        assertEquals("a secret about Sam", talk.get().findViewById<TextView>(R.id.said).text.toString())
        repeat(250) { note(app, "Called") }
        val told = whatHappened(app, "Alfred is your assistant.")
        assertTrue(told, told.contains("Alfred is your assistant.") && told.contains("Called"))
        assertEquals(200, told.substringAfter("What he did:\n").lines().size)
        assertFalse(told.contains("secret") || told.contains("evening"))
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
