package dev.nullsect0r.lapboard.core.live

import org.junit.jupiter.api.Assertions.assertArrayEquals
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer

/** A parsed box: type, payload range in [data]. */
internal class B(val type: String, val data: ByteArray, val start: Int, val size: Int, val hdr: Int = 8) {
    val body get() = start + hdr
    val end get() = start + size
    fun kids(skip: Int = 0): List<B> = parse(data, body + skip, end)
    fun kid(t: String, skip: Int = 0) = kids(skip).single { it.type == t }
    fun path(vararg ts: String): B = ts.fold(this) { b, t -> b.kid(t, skipFor(b.type)) }
    fun u32(off: Int) = ByteBuffer.wrap(data, body + off, 4).int.toLong() and 0xFFFFFFFFL
    fun u64(off: Int) = ByteBuffer.wrap(data, body + off, 8).long
    fun u16(off: Int) = ByteBuffer.wrap(data, body + off, 2).short.toInt() and 0xFFFF
    fun u8(off: Int) = data[body + off].toInt() and 0xFF

    companion object {
        fun parse(d: ByteArray, from: Int = 0, to: Int = d.size): List<B> {
            val out = ArrayList<B>()
            var p = from
            while (p + 8 <= to) {
                val size = ByteBuffer.wrap(d, p, 4).int
                val type = String(d, p + 4, 4, Charsets.ISO_8859_1)
                require(size >= 8 && p + size <= to) { "bad box $type size $size at $p" }
                out += B(type, d, p, size)
                p += size
            }
            require(p == to) { "trailing bytes at $p (to $to)" }
            return out
        }
        /** Bytes before a container's children: full-box header and/or sample-entry fields. */
        fun skipFor(t: String) = when (t) { "stsd" -> 8; "dref" -> 8; "avc1" -> 78; "mp4a" -> 28; else -> 0 }
    }
}

internal object Fixtures {
    fun bytes(name: String) = Fixtures::class.java.getResourceAsStream("/live/$name")!!.readBytes()

    /** Access units of an Annex-B stream: (Annex-B bytes, keyframe). One slice per frame (x264 default). */
    fun accessUnits(h264: ByteArray): List<ByteArray> {
        val nals = H264.splitAnnexB(h264)
        val aus = ArrayList<ByteArray>()
        var cur = ByteArrayOutputStream()
        for (n in nals) {
            cur.write(byteArrayOf(0, 0, 0, 1)); cur.write(n)
            val t = H264.nalType(n)
            if (t == 1 || t == 5) { aus += cur.toByteArray(); cur = ByteArrayOutputStream() }
        }
        return aus
    }

    /** ADTS frames → (raw AAC frames, AudioSpecificConfig, sample rate, channels). */
    fun adts(b: ByteArray): AudioIn {
        val frames = ArrayList<ByteArray>()
        var p = 0
        var asc = byteArrayOf()
        var rate = 0; var ch = 0
        val rates = intArrayOf(96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350)
        while (p + 7 <= b.size) {
            require(b[p].toInt() and 0xFF == 0xFF)
            val protAbsent = b[p + 1].toInt() and 1
            val profile = (b[p + 2].toInt() shr 6) and 3
            val sri = (b[p + 2].toInt() shr 2) and 0xF
            ch = ((b[p + 2].toInt() and 1) shl 2) or ((b[p + 3].toInt() shr 6) and 3)
            val len = ((b[p + 3].toInt() and 3) shl 11) or ((b[p + 4].toInt() and 0xFF) shl 3) or ((b[p + 5].toInt() and 0xFF) shr 5)
            val hdr = if (protAbsent == 1) 7 else 9
            frames += b.copyOfRange(p + hdr, p + len)
            rate = rates[sri]
            val a = ((profile + 1) shl 11) or (sri shl 7) or (ch shl 3)
            asc = byteArrayOf((a shr 8).toByte(), a.toByte())
            p += len
        }
        return AudioIn(frames, asc, rate, ch)
    }

    class AudioIn(val frames: List<ByteArray>, val asc: ByteArray, val rate: Int, val channels: Int)
}

class Fmp4Test {
    private val h264 = Fixtures.bytes("tiny.h264")
    private val aus = Fixtures.accessUnits(h264)
    private val ps = H264.parameterSets(h264)!!
    private val audioIn = Fixtures.adts(Fixtures.bytes("tiny.aac"))
    private val video = VideoTrack(160, 90, ps.first, ps.second)
    private val audio = AudioTrack(audioIn.rate, audioIn.channels, audioIn.asc)

    @Test
    fun `annex-b splitting handles 3 and 4 byte start codes and strips parameter sets for avcc`() {
        val s = byteArrayOf(0, 0, 0, 1, 0x67, 1, 2, 3, 0, 0, 1, 0x68, 9, 0, 0, 0, 1, 0x65, 7, 7, 0, 0, 1, 0x09, 0x10)
        val nals = H264.splitAnnexB(s)
        assertEquals(listOf(7, 8, 5, 9), nals.map { H264.nalType(it) })
        assertArrayEquals(byteArrayOf(0x67, 1, 2, 3), nals[0])
        assertArrayEquals(byteArrayOf(0x68, 9), nals[1])
        assertArrayEquals(byteArrayOf(0, 0, 0, 3, 0x65, 7, 7), H264.toAvcc(s))
        assertTrue(H264.isKeyframe(s))
        assertFalse(H264.isKeyframe(byteArrayOf(0, 0, 1, 0x41, 1)))
    }

    @Test
    fun `codec strings come from the SPS and the AudioSpecificConfig`() {
        assertEquals("avc1.64000b", video.codec) // x264 High, level 1.1 for 160x90
        assertEquals("mp4a.40.2", audio.codec)
        val m = Fmp4Muxer(video, audio)
        assertEquals("avc1.64000b, mp4a.40.2", m.codecs)
        assertEquals("video/mp4; codecs=\"avc1.64000b, mp4a.40.2\"", m.mimeType)
        assertEquals("audio/mp4; codecs=\"mp4a.40.2\"", Fmp4Muxer(null, audio).mimeType)
    }

    @Test
    fun `init segment box layout`() {
        val init = Fmp4Muxer(video, audio).init()
        val top = B.parse(init)
        assertEquals(listOf("ftyp", "moov"), top.map { it.type })
        assertEquals("iso6", String(init, top[0].body, 4, Charsets.ISO_8859_1))
        val moov = top[1]
        assertEquals(listOf("mvhd", "trak", "trak", "mvex"), moov.kids().map { it.type })
        assertEquals(3, moov.kid("mvhd").u32(4 + 92)) // next_track_ID after version/flags + 92 bytes
        val (vt, at) = moov.kids().filter { it.type == "trak" }
        assertEquals(1, vt.kid("tkhd").u32(4 + 8))
        assertEquals(2, at.kid("tkhd").u32(4 + 8))
        assertEquals(160L shl 16, vt.kid("tkhd").u32(4 + 72))
        assertEquals(90_000, vt.path("mdia", "mdhd").u32(4 + 8))
        assertEquals(48_000, at.path("mdia", "mdhd").u32(4 + 8))
        assertEquals("vide", String(init, vt.path("mdia", "hdlr").body + 8, 4, Charsets.ISO_8859_1))
        assertEquals("soun", String(init, at.path("mdia", "hdlr").body + 8, 4, Charsets.ISO_8859_1))
        val stbl = vt.path("mdia", "minf", "stbl")
        assertEquals(listOf("stsd", "stts", "stsc", "stsz", "stco"), stbl.kids().map { it.type })
        val avc1 = stbl.path("stsd", "avc1")
        assertEquals(160, avc1.u16(24)); assertEquals(90, avc1.u16(26))
        val avcC = avc1.kid("avcC", 78)
        assertEquals(1, avcC.u8(0)); assertEquals(0x64, avcC.u8(1)); assertEquals(0xFF, avcC.u8(4)); assertEquals(0xE1, avcC.u8(5))
        val spsLen = avcC.u16(6)
        assertArrayEquals(ps.first, init.copyOfRange(avcC.body + 8, avcC.body + 8 + spsLen))
        assertEquals(1, avcC.u8(8 + spsLen))
        val esds = at.path("mdia", "minf", "stbl", "stsd", "mp4a").kid("esds", 28)
        val e = init.copyOfRange(esds.body + 4, esds.end)
        assertEquals(0x03, e[0].toInt()); assertEquals(0x04, e[5].toInt()); assertEquals(0x40, e[7].toInt())
        val dsiAt = e.indexOfFirstFrom(0x05, 18)
        assertArrayEquals(audioIn.asc, e.copyOfRange(dsiAt + 2, dsiAt + 2 + e[dsiAt + 1]))
        assertEquals(listOf(1L, 2L), moov.kid("mvex").kids().map { it.u32(4) })
    }

    @Test
    fun `fragment box layout, data offsets and timing`() {
        val m = Fmp4Muxer(video, audio)
        val vs = aus.take(30).mapIndexed { i, au -> Sample(H264.toAvcc(au), i * 33_333L, 33_333L, i == 0) }
        val asamp = audioIn.frames.take(47).mapIndexed { i, f -> Sample(f, i * 21_333L, 21_333L, true) }
        val frag = m.fragment(7, vs, asamp)
        val (moof, mdat) = B.parse(frag)
        assertEquals("moof", moof.type); assertEquals("mdat", mdat.type)
        assertEquals(7L, moof.kid("mfhd").u32(4))
        val trafs = moof.kids().filter { it.type == "traf" }
        assertEquals(2, trafs.size)
        val vtr = trafs[0]
        assertEquals(0x020000L, vtr.kid("tfhd").u32(0) and 0xFFFFFF)
        assertEquals(1L, vtr.kid("tfhd").u32(4))
        assertEquals(1, vtr.kid("tfdt").u8(0)) // version 1: 64-bit
        assertEquals(0L, vtr.kid("tfdt").u64(4))
        val trun = vtr.kid("trun")
        assertEquals(0x000701L, trun.u32(0) and 0xFFFFFF)
        assertEquals(30L, trun.u32(4))
        val off = trun.u32(8).toInt()
        assertEquals(moof.size + 8, off)
        // first sample: duration 3000 ticks (33.333 ms at 90 kHz), sync; second non-sync
        assertEquals(3000L, trun.u32(12)); assertEquals(vs[0].data.size.toLong(), trun.u32(16)); assertEquals(0x02000000L, trun.u32(20))
        assertEquals(0x01010000L, trun.u32(32))
        // the mdat at that offset holds exactly the first sample's bytes
        assertArrayEquals(vs[0].data, frag.copyOfRange(off, off + vs[0].data.size))
        val atr = trafs[1].kid("trun")
        val aoff = atr.u32(8).toInt()
        assertEquals(moof.size + 8 + vs.sumOf { it.data.size }, aoff)
        assertArrayEquals(asamp[0].data, frag.copyOfRange(aoff, aoff + asamp[0].data.size))
        assertEquals(frag.size, mdat.end)
        // a later fragment starts where the earlier one ended on the timescale
        val next = m.fragment(8, listOf(Sample(H264.toAvcc(aus[30]), 30 * 33_333L, 33_333L, true)), emptyList())
        val (moof2) = B.parse(next)
        assertEquals(89_999L, moof2.kid("traf").kid("tfdt").u64(4)) // 999.99 ms
        assertEquals(1, moof2.kids().count { it.type == "traf" })
    }

    @Test
    fun `audio-only stream has one track with id 1`() {
        val m = Fmp4Muxer(null, audio)
        val moov = B.parse(m.init())[1]
        assertEquals(listOf("mvhd", "trak", "mvex"), moov.kids().map { it.type })
        val f = B.parse(m.fragment(1, emptyList(), listOf(Sample(audioIn.frames[0], 0, 21_333, true))))
        assertEquals(1L, f[0].kid("traf").kid("tfhd").u32(4))
    }

    @Test
    fun `fragmenter cuts at keyframes and carries audio with its video`() {
        val fr = Fragmenter(hasVideo = true)
        val out = ArrayList<Fragment>()
        var ai = 0
        for ((i, au) in aus.withIndex()) {
            val t = i * 33_333L
            while (ai * 21_333L < t) { out += fr.addAudio(audioIn.frames[ai % audioIn.frames.size], ai * 21_333L, 21_333L); ai++ }
            out += fr.addVideo(H264.toAvcc(au), t, H264.isKeyframe(au))
        }
        fr.flush()?.let { out += it }
        assertEquals(2, out.size) // keyframes at 0 and 1 s
        assertTrue(out.all { it.video.first().key })
        assertEquals(30, out[0].video.size)
        assertEquals(30, out[1].video.size)
        assertTrue(out[0].audio.all { it.ptsUs < 30 * 33_333L })
        assertEquals(1_000_000.0, out[0].durationUs.toDouble(), 40_000.0)
        assertEquals(aus.size, out.sumOf { it.video.size })
    }

    @Test
    fun `audio-only fragmenter cuts every second`() {
        val fr = Fragmenter(hasVideo = false)
        val out = (0 until 100).flatMap { fr.addAudio(byteArrayOf(1), it * 21_333L, 21_333L) }
        assertEquals(2, out.size)
        assertTrue(out.all { it.durationUs in 1_000_000..1_030_000 })
    }

    /**
     * Writes init + fragments to a file when -Dlapboard.fmp4Out is set, for checking with
     * ffprobe / a browser (scripts/live-video-sim.mjs can push it). Always checks it parses.
     */
    @Test
    fun `whole stream from the fixtures parses end to end`() {
        val m = Fmp4Muxer(video, audio)
        val fr = Fragmenter(hasVideo = true)
        val out = ByteArrayOutputStream()
        out.write(m.init())
        var seq = 0
        var ai = 0
        // loop the 2 s clip five times for a 10 s stream
        for (loop in 0 until 5) for ((i, au) in aus.withIndex()) {
            val n = loop * aus.size + i
            val t = n * 33_333L
            while (ai * 21_333L < t) { fr.addAudio(audioIn.frames[ai % audioIn.frames.size], ai * 21_333L, 21_333L).forEach { out.write(m.fragment(++seq, it.video, it.audio)) }; ai++ }
            fr.addVideo(H264.toAvcc(au), t, H264.isKeyframe(au)).forEach { out.write(m.fragment(++seq, it.video, it.audio)) }
        }
        fr.flush()?.let { out.write(m.fragment(++seq, it.video, it.audio)) }
        val bytes = out.toByteArray()
        val top = B.parse(bytes)
        assertEquals(2 + 2 * seq, top.size)
        assertEquals(10, seq)
        System.getProperty("lapboard.fmp4Out")?.let { File(it).writeBytes(bytes) }
    }

    private fun ByteArray.indexOfFirstFrom(v: Int, from: Int): Int { for (i in from until size) if (this[i].toInt() == v) return i; return -1 }
}
