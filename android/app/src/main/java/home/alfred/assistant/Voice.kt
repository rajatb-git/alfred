package home.alfred.assistant

import android.content.Context
import android.icu.text.MessageFormat
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.util.Log
import com.k2fsa.sherpa.onnx.GenerationConfig
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsPocketModelConfig
import com.k2fsa.sherpa.onnx.WaveReader
import java.util.Locale
import java.util.concurrent.Executors

/** What Android is told about his voice, for its volume and what else is playing. */
val SPEECH: AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_ASSISTANT)
    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
    .build()

private val DIGITS = listOf("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine")

/** Shorter ones, such as "Dr.", make the voice ramble. */
private const val SHORTEST = 12

private fun inWords(number: String) =
    MessageFormat("{0,spellout}", Locale.US).format(arrayOf(number.replace(",", "").toLong()))

/** The voice stumbles over "6:30 AM", "$12.40" and "1,240", but not over the same in words. */
private fun spellOut(words: String) = words
    .replace(Regex("\\$([\\d,]*\\d)(?:\\.(\\d\\d))?(?![\\d.]*\\d| (?:thousand|million|billion))")) {
        val (dollars, cents) = it.destructured
        val rest = if (cents.isEmpty() || cents == "00") "" else " and ${inWords(cents)} cents"
        inWords(dollars) + (if (dollars == "1") " dollar" else " dollars") + rest
    }
    .replace(Regex("\\b(\\d{1,2}):(\\d\\d)\\b")) {
        val (hour, minute) = it.destructured
        inWords(hour) + if (minute == "00") "" else if (minute < "10") " oh ${inWords(minute)}" else " ${inWords(minute)}"
    }
    .replace(Regex("\\b\\d{1,3}(,\\d{3})+\\b")) { inWords(it.value) }
    .replace(Regex("°\\s?[FC]?\\b"), " degrees")
    .replace(Regex("(?<=\\d)#"), " pound").replace(Regex("\\*(?=\\d)"), "star ")
    // "1.3%" comes out as one percent.
    .replace(Regex("\\b(\\d+)\\.(\\d+)\\s?(%|percent\\b)")) {
        val (whole, rest) = it.destructured
        "${inWords(whole)} point ${rest.map { digit -> DIGITS[digit.digitToInt()] }.joinToString(" ")} percent"
    }
    // Said as one number, a phone number can't be followed. This way he still gets one wrong now and then.
    .replace(Regex("\\+?\\(?\\d[\\d() -]{5,}\\d|\\d{5,}")) { number ->
        number.value.filter(Char::isDigit)
            .replace(Regex("(\\d{3})(\\d{3})(\\d{4})$"), "$1,$2,$3")
            .replace(Regex("\\d")) { digit -> " ${DIGITS[digit.value.toInt()]}" }
            .trim()
    }

/** Each piece is made while the one before it is heard, so he starts right away. */
fun piecesOf(words: String): List<String> = spellOut(words)
    // A long one is also parted at a comma, or he'd be silent until all of it is made.
    .split(Regex("(?<=[.!?…:])\\s+|(?<=[^.!?…:]{60},)\\s+|\\n+"))
    .filter { piece -> piece.any(Char::isLetterOrDigit) }
    .fold(emptyList()) { pieces, piece ->
        val last = pieces.lastOrNull()
        if (last == null || (last.length >= SHORTEST && piece.length >= SHORTEST)) pieces + piece
        else pieces.dropLast(1) + "$last $piece"
    }

/**
 * Alfred's own voice, made on the phone with sherpa-onnx and Kyutai's Pocket TTS, which speaks as the
 * short sample in assets/voice.wav does. That's George, a British voice of another speech model
 * (Kokoro), so it's nobody's. It's loaded while this is there, so call `release` at the end. `onDone`
 * and `onMissing` come on another thread.
 */
class Voice(
    context: Context,
    private val onDone: () -> Unit,
    /** It couldn't be loaded, so the phone's own voice has to say this. */
    private val onMissing: () -> Unit,
) {
    private val assets = context.assets
    private val worker = Executors.newSingleThreadExecutor()
    private var engine: OfflineTts? = null
    /** Counts what he's told to say, so that what came before it stops. */
    @Volatile private var turn = 0
    /** What he's heard through while he speaks. */
    private var playing: AudioTrack? = null

    init {
        worker.execute {
            try {
                engine = OfflineTts(
                    assets,
                    OfflineTtsConfig(
                        model = OfflineTtsModelConfig(
                            pocket = OfflineTtsPocketModelConfig(
                                lmFlow = "voice/lm_flow.int8.onnx",
                                lmMain = "voice/lm_main.int8.onnx",
                                encoder = "voice/encoder.onnx",
                                decoder = "voice/decoder.int8.onnx",
                                textConditioner = "voice/text_conditioner.onnx",
                                vocabJson = "voice/vocab.json",
                                tokenScoresJson = "voice/token_scores.json",
                            ),
                            numThreads = 4,
                        ),
                    ),
                )
            } catch (problem: Exception) {
                Log.e("Alfred", "His voice couldn't be loaded", problem)
            }
        }
    }

    fun say(words: String) {
        stop()
        val mine = turn
        worker.execute {
            val engine = engine ?: return@execute onMissing()
            val sample = WaveReader.readWave(assets, "voice.wav")
            val rate = engine.sampleRate()
            val track = AudioTrack.Builder()
                .setAudioAttributes(SPEECH)
                .setAudioFormat(
                    AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
                )
                // Two seconds, to be ahead with the next piece.
                .setBufferSizeInBytes(rate * Float.SIZE_BYTES * 2)
                .build()
            // Or a short sentence would wait for the two seconds to be full.
            track.setStartThresholdInFrames(rate / 10)
            synchronized(this) {
                playing = track
                if (mine == turn) track.play()
            }
            var written = 0
            for (piece in piecesOf(words)) {
                if (mine != turn) break
                // One step is the quickest, and here it was no less clear than more.
                val config = GenerationConfig(
                    referenceAudio = sample.samples,
                    referenceSampleRate = sample.sampleRate,
                    numSteps = 1,
                    // A frame is 80 milliseconds, about a letter. It doesn't always stop by itself.
                    extra = mapOf("max_frames" to "${25 + 2 * piece.length}"),
                )
                val samples = engine.generateWithConfig(piece, config).samples
                // A tenth of a second at a time, so he can be stopped.
                for (start in samples.indices step rate / 10) {
                    if (mine != turn) break
                    written += track.write(samples, start, minOf(rate / 10, samples.size - start), AudioTrack.WRITE_BLOCKING)
                }
            }
            // What's written still has to be heard. A phone that plays nothing mustn't keep him here.
            val until = System.currentTimeMillis() + 3_000
            while (mine == turn && track.playbackHeadPosition < written && System.currentTimeMillis() < until) Thread.sleep(20)
            synchronized(this) {
                playing = null
                track.release()
            }
            if (mine == turn) onDone()
        }
    }

    fun stop() = synchronized(this) {
        turn++
        // At once, as he may be busy making the next piece.
        playing?.pause()
    }

    fun release() {
        stop()
        worker.execute { engine?.release() }
        worker.shutdown()
    }

    companion object {
        /** Whether this phone can run it at all. */
        val works by lazy {
            try {
                System.loadLibrary("sherpa-onnx-jni")
                true
            } catch (_: UnsatisfiedLinkError) {
                false
            }
        }
    }
}
