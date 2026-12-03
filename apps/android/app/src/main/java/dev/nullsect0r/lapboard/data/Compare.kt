package dev.nullsect0r.lapboard.data

/** Two laps against distance: speed of each and the running time delta (B − A; + = B behind). */
class Comparison(val distM: DoubleArray, val speedA: DoubleArray, val speedB: DoubleArray?, val delta: DoubleArray?) {
    val length get() = distM.lastOrNull() ?: 0.0

    companion object {
        /**
         * Samples every [stepM] metres of lap A. B is matched by fraction of its own length, since
         * two laps of the same track differ by a few metres of line.
         */
        fun of(a: LapTrace, b: LapTrace?, stepM: Double = 5.0): Comparison {
            val len = a.length
            val n = (len / stepM).toInt().coerceAtLeast(1) + 1
            val d = DoubleArray(n) { (it * stepM).coerceAtMost(len) }
            val sa = DoubleArray(n) { a.speedAt(d[it]) }
            if (b == null || b.length <= 0 || len <= 0) return Comparison(d, sa, null, null)
            val k = b.length / len
            val sb = DoubleArray(n) { b.speedAt(d[it] * k) }
            val dt = DoubleArray(n) { b.timeAt(d[it] * k) - a.timeAt(d[it]) }
            return Comparison(d, sa, sb, dt)
        }
    }
}
