package home.alfred.assistant

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import android.util.AttributeSet
import android.view.View
import android.view.animation.LinearInterpolator
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.pow
import kotlin.math.sin

/** A ribbon of light: how high it goes, how many waves it has, how fast it moves, and its colour. */
private class Ribbon(val height: Float, val waves: Float, val speed: Float, val color: Int)

/** The light along the bottom while Alfred is there. It follows the voice, his or theirs. */
class LightView(context: Context, attributes: AttributeSet?) : View(context, attributes) {
    private val ribbons = listOf(
        Ribbon(0.55f, 1.3f, -1f, context.getColor(R.color.verdigris)),
        Ribbon(0.75f, 1.8f, 2f, context.getColor(R.color.ember)),
        Ribbon(1f, 1.1f, 1f, context.getColor(R.color.brass)),
    )
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = 2.5f * resources.displayMetrics.density
    }
    private val path = Path()

    /** From 0, a still line, to 1. What's drawn follows it smoothly. */
    var level = 0f
    private var shown = 0f
    /** He speaks: there's no telling how loud each moment is, so it goes up and down as speech does. */
    var isSpeaking = false

    private val clock = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 6_000
        repeatCount = ValueAnimator.INFINITE
        interpolator = LinearInterpolator()
        addUpdateListener {
            val now = it.animatedFraction * 2 * PI.toFloat()
            val wanted = if (isSpeaking) 0.35f + 0.4f * abs(sin(now * 11) * sin(now * 7)) else level
            shown += (wanted - shown) * 0.12f
            invalidate()
        }
    }

    fun move(isOn: Boolean) {
        if (isOn && !clock.isStarted) clock.start()
        if (!isOn) clock.cancel()
        // Without the clock, as when animations are off, it's drawn once as it should be.
        if (!isOn || !ValueAnimator.areAnimatorsEnabled()) shown = level
        invalidate()
    }

    override fun onDetachedFromWindow() {
        clock.cancel()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        val middle = height / 2f
        val now = clock.animatedFraction * 2 * PI.toFloat()
        for (ribbon in ribbons) {
            val clear = ribbon.color and 0x00ffffff
            paint.shader = LinearGradient(
                0f, 0f, width.toFloat(), 0f,
                intArrayOf(clear, ribbon.color, clear), null, Shader.TileMode.CLAMP,
            )
            path.reset()
            for (step in 0..60) {
                val x = step / 60f
                // Highest in the middle, and still at both ends.
                val swell = (1 - (2 * x - 1).pow(2)).pow(2)
                val wave = sin(x * ribbon.waves * 2 * PI.toFloat() + now * ribbon.speed)
                val y = middle + wave * swell * ribbon.height * shown * middle * 0.9f
                if (step == 0) path.moveTo(0f, y) else path.lineTo(x * width, y)
            }
            canvas.drawPath(path, paint)
        }
    }
}
