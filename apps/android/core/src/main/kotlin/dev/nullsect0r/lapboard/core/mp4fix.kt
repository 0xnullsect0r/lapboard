package dev.nullsect0r.lapboard.core

import java.io.File
import java.io.RandomAccessFile

/**
 * Clears a wrong portrait rotation tag from an MP4's video track, in place (lossless, instant).
 *
 * Lapboard builds before 0.11 recorded the landscape video from a service with no display, so
 * CameraX tagged every file as rotated 90° and players showed it sideways. The pixels are fine;
 * only the track header's display matrix is wrong. Lapboard records in landscape only, so for its
 * videos a 90/270 matrix is always wrong. Same algorithm as the worker's mp4fix.py.
 */
object Mp4Rotation {
    private val IDENTITY = intArrayOf(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)

    private class Box(val kind: String, val pos: Long, val hdr: Int, val size: Long) { val end get() = pos + size }

    private fun boxes(f: RandomAccessFile, start: Long, end: Long): Sequence<Box> = sequence {
        var pos = start
        while (pos + 8 <= end) {
            f.seek(pos)
            var size = f.readInt().toLong() and 0xFFFFFFFFL
            val kind = ByteArray(4).also { f.readFully(it) }.toString(Charsets.ISO_8859_1)
            var hdr = 8
            if (size == 1L) { size = f.readLong(); hdr = 16 } else if (size == 0L) size = end - pos
            if (size < hdr) break
            yield(Box(kind, pos, hdr, size))
            pos += size
        }
    }

    private fun child(f: RandomAccessFile, parent: Box, kind: String) =
        boxes(f, parent.pos + parent.hdr, parent.end).firstOrNull { it.kind == kind }

    /** Number of video tracks whose 90/270 rotation was cleared (0 if none). */
    fun clearRotation(file: File): Int {
        var fixed = 0
        RandomAccessFile(file, "rw").use { f ->
            val moov = boxes(f, 0, f.length()).firstOrNull { it.kind == "moov" } ?: return 0
            for (trak in boxes(f, moov.pos + moov.hdr, moov.end).filter { it.kind == "trak" }.toList()) {
                val mdia = child(f, trak, "mdia") ?: continue
                val hdlr = child(f, mdia, "hdlr") ?: continue
                f.seek(hdlr.pos + hdlr.hdr + 8)
                if (ByteArray(4).also { f.readFully(it) }.toString(Charsets.ISO_8859_1) != "vide") continue
                val tkhd = child(f, trak, "tkhd") ?: continue
                f.seek(tkhd.pos + tkhd.hdr)
                val version = f.read()
                val matOff = tkhd.pos + tkhd.hdr + if (version == 1) 52 else 40
                f.seek(matOff)
                val a = f.readInt(); val b = f.readInt(); f.readInt(); val c = f.readInt(); val d = f.readInt()
                if (a == 0 && d == 0 && b != 0 && c != 0) {
                    f.seek(matOff)
                    IDENTITY.forEach { f.writeInt(it) }
                    fixed++
                }
            }
        }
        return fixed
    }

    /** True when the CSV was written by Lapboard (whose videos are always landscape). */
    fun isLapboardCsv(csv: File): Boolean =
        runCatching { csv.bufferedReader().use { it.readLine()?.startsWith("# RaceRender Data: Lapboard") == true } }.getOrDefault(false)
}
