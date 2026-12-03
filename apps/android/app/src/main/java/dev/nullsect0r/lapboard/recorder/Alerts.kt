package dev.nullsect0r.lapboard.recorder

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import dev.nullsect0r.lapboard.Prefs
import dev.nullsect0r.lapboard.core.TimingEvent
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger

/**
 * Tones and speech while recording (docs/spec/modes.md "Alerts"). One instance per recording:
 * [start] when the session opens (TextToSpeech initialises then), [shutdown] when it closes.
 * What to play comes from [AlertPlanner]; this class only makes the sound.
 *
 * Tones use ToneGenerator on the notification stream, speech uses TextToSpeech with
 * navigation-guidance attributes and a transient may-duck audio focus (music dips, doesn't stop).
 * Both follow their stream's volume. Speech plays while video audio records too: the driver chose
 * to turn it on, and hears it in the video.
 *
 * Drag mode hook: the drag timer calls [Alerts.dragSplit] (static) for every split it reaches:
 * `Alerts.dragSplit("quarter", 13.21, 46.5)` → one beep and "Quarter, 13 point 2 at 104".
 * Keys are the spec's (`60ft`, `330ft`, `eighth`, `1000ft`, `quarter`, `0-60mph`, …); pass
 * `speedMps = null` for speed splits (0-60 etc.), which have no trap speed. It's a no-op when no
 * recording is running or every alert is off.
 */
class Alerts private constructor(private val app: Context, private val settings: AlertSettings) {
    private val planner = AlertPlanner(settings)
    private val audio = app.getSystemService(AudioManager::class.java)
    private var tones: ToneGenerator? = runCatching {
        if (settings.toneLap || settings.toneBest) ToneGenerator(AudioManager.STREAM_NOTIFICATION, 100) else null
    }.onFailure { Log.w(TAG, "tone generator", it) }.getOrNull()
    @Volatile private var tts: TextToSpeech? = null
    @Volatile private var ttsReady = false
    private val waiting = ArrayList<String>()
    private val ids = AtomicInteger()
    private val speaking = AtomicInteger()
    private val attrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
        .setAudioAttributes(attrs)
        .build()

    private fun initTts() {
        if (!settings.speaks) return
        tts = TextToSpeech(app) { status ->
            val t = tts ?: return@TextToSpeech
            if (status != TextToSpeech.SUCCESS) { Log.w(TAG, "TTS init failed ($status)"); return@TextToSpeech }
            t.setAudioAttributes(attrs)
            val lang = t.setLanguage(Locale.getDefault())
            if (lang == TextToSpeech.LANG_MISSING_DATA || lang == TextToSpeech.LANG_NOT_SUPPORTED) t.setLanguage(Locale.US)
            t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) {}
                override fun onDone(id: String?) = done()
                @Deprecated("Deprecated in Java")
                override fun onError(id: String?) = done()
            })
            Log.i(TAG, "TTS ready (${t.voice?.locale ?: Locale.getDefault()})")
            val queued = synchronized(waiting) { ttsReady = true; waiting.toList().also { waiting.clear() } }
            queued.forEach { say(it) }
        }
    }

    private fun done() {
        if (speaking.decrementAndGet() <= 0) {
            speaking.set(0)
            audio.abandonAudioFocusRequest(focus)
        }
    }

    fun onEvent(e: TimingEvent) = play(planner.onEvent(e))

    /**
     * Route progress (data thread): a turn call when one is due. Speech is queued (QUEUE_ADD), so
     * a call never talks over a lap or sector call that is still being said: it waits behind it.
     */
    fun onRoute(p: dev.nullsect0r.lapboard.core.RouteProgress, speedMps: Double) = play(planner.onRoute(p, speedMps))

    private fun play(actions: List<AlertAction>) {
        for (a in actions) when (a) {
            is AlertAction.Tone -> beep(a.beep)
            is AlertAction.Say -> say(a.text)
        }
    }

    private fun beep(b: AlertAction.Beep) {
        Log.i(TAG, "tone $b")
        val g = tones ?: return
        runCatching {
            when (b) {
                AlertAction.Beep.LAP -> g.startTone(ToneGenerator.TONE_PROP_BEEP, 150)
                AlertAction.Beep.BEST -> g.startTone(ToneGenerator.TONE_PROP_BEEP2)
                AlertAction.Beep.SPLIT -> g.startTone(ToneGenerator.TONE_PROP_BEEP, 120)
            }
        }.onFailure { Log.w(TAG, "tone", it) }
    }

    private fun say(text: String) {
        val t = tts ?: return
        val ready = synchronized(waiting) { if (!ttsReady) { waiting += text; false } else true }
        if (!ready) { Log.i(TAG, "say (waiting for TTS): $text"); return }
        Log.i(TAG, "say: $text")
        if (speaking.getAndIncrement() == 0) audio.requestAudioFocus(focus)
        val r = t.speak(text, TextToSpeech.QUEUE_ADD, Bundle(), "lb-${ids.incrementAndGet()}")
        if (r != TextToSpeech.SUCCESS) done()
    }

    fun shutdown() {
        if (active === this) active = null
        runCatching { tts?.stop(); tts?.shutdown() }
        tts = null
        runCatching { tones?.release() }
        tones = null
        speaking.set(0)
        runCatching { audio.abandonAudioFocusRequest(focus) }
    }

    companion object {
        private const val TAG = "LapboardAlerts"
        @Volatile private var active: Alerts? = null

        /** Opens the alerts for a new recording with the current Settings, or null when they're all off. */
        fun start(context: Context): Alerts? {
            val p = Prefs(context)
            val s = AlertSettings(p.toneLap, p.toneBest, p.speakLap, p.speakSectors, p.units, p.speakTurns, p.callLeadS, p.callMaxGrade)
            active?.shutdown()
            if (!s.any) return null
            return Alerts(context.applicationContext, s).also { it.initTts(); active = it }
        }

        /** Drag hook (see the class comment). Safe from any thread; no-op without a running recording. */
        fun dragSplit(key: String, timeS: Double, speedMps: Double?) {
            val a = active ?: return
            a.play(a.planner.dragSplit(key, timeS, speedMps))
        }
    }
}
