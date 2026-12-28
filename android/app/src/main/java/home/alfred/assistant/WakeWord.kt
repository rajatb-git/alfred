package home.alfred.assistant

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.util.Log
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import kotlin.concurrent.thread

private const val RATE = 16_000

/**
 * Listens for "Hey Alfred" until it's stopped. It's heard on the phone, and the sound is never
 * kept or sent. How easily it's heard is set in assets/hey-alfred.txt.
 */
class WakeWord(private val context: Context, private val onHeard: () -> Unit) {
    @Volatile
    private var isOn = true
    private val listening = thread(name = "hey-alfred") {
        try {
            listen()
        } catch (problem: Exception) {
            Log.e("Alfred", "Couldn't listen for Hey Alfred", problem)
        }
    }

    val isListening get() = listening.isAlive

    /** Lets go of the microphone before it returns, so what comes next can have it. */
    fun stop() {
        isOn = false
        listening.join(1_000)
    }

    // Only started once the microphone is allowed.
    @SuppressLint("MissingPermission")
    private fun listen() {
        val spotter = heyAlfred(context)
        val stream = spotter.createStream()
        val tenth = RATE / 10
        val smallest = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val microphone = AudioRecord(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            maxOf(smallest, tenth * 2 * 5),
        )
        try {
            microphone.startRecording()
            val heard = ShortArray(tenth)
            while (isOn) {
                val count = microphone.read(heard, 0, heard.size)
                if (count <= 0) error("The microphone stopped: $count")
                stream.acceptWaveform(FloatArray(count) { heard[it] / 32_768f }, RATE)
                while (spotter.isReady(stream)) {
                    spotter.decode(stream)
                    if (spotter.getResult(stream).keyword.isEmpty()) continue
                    spotter.reset(stream)
                    if (isOn) onHeard()
                }
            }
        } finally {
            microphone.release()
            stream.release()
        }
    }

    companion object {
        private var loaded: KeywordSpotter? = null

        /** Loading takes a moment, so it's kept. */
        @Synchronized
        fun heyAlfred(context: Context): KeywordSpotter = loaded ?: KeywordSpotter(
            context.assets,
            KeywordSpotterConfig(
                featConfig = FeatureConfig(sampleRate = RATE, featureDim = 80),
                modelConfig = OnlineModelConfig(
                    transducer = OnlineTransducerModelConfig(
                        encoder = "wake-word/encoder.onnx",
                        decoder = "wake-word/decoder.onnx",
                        joiner = "wake-word/joiner.onnx",
                    ),
                    tokens = "wake-word/tokens.txt",
                    modelType = "zipformer2",
                    numThreads = 1,
                ),
                keywordsFile = "hey-alfred.txt",
            ),
        ).also { loaded = it }
    }
}
