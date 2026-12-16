package dev.nullsect0r.lapboard.car

import android.text.SpannableString
import android.text.Spanned
import androidx.car.app.model.CarColor
import androidx.car.app.model.ForegroundCarColorSpan
import dev.nullsect0r.lapboard.data.Tone

/** Row text with the sector colours as colour spans (the only styling a row allows besides distances and durations). */
object CarText {
    // The host drops a custom colour that is not contrast-safe on its card (#242629 at night, white by day),
    // so each pair here clears 5:1 on both: the phone's red (#F2555A, 4.5:1) is lightened, the day green darkened.
    fun color(t: Tone): CarColor? = when (t) {
        Tone.PB -> CarColor.createCustom(0xFFB57BFF.toInt(), 0xFF7A3FD1.toInt())
        Tone.OK -> CarColor.createCustom(0xFF3DD68C.toInt(), 0xFF0F7A47.toInt())
        Tone.SLOW -> CarColor.createCustom(0xFFF2C94C.toInt(), 0xFF8A6A00.toInt())
        Tone.CRIT -> CarColor.createCustom(0xFFFF7A7F.toInt(), 0xFFB3262B.toInt())
        else -> null
    }

    fun spans(r: CarRow): CharSequence {
        val s = SpannableString(r.text)
        var at = 0
        for ((text, tone) in r.parts) {
            tone?.let { color(it) }?.let { s.setSpan(ForegroundCarColorSpan.create(it), at, at + text.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
            at += text.length
        }
        return s
    }
}
