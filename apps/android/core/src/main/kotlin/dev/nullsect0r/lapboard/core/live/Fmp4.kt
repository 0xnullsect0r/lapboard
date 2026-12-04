package dev.nullsect0r.lapboard.core.live

import java.io.ByteArrayOutputStream

/*
 * A minimal fragmented-MP4 (CMAF style) muxer for the live stream (docs/spec/live.md, "Live video
 * and audio"): an init segment (ftyp + moov with empty sample tables and mvex) and media fragments
 * (moof + mdat) for one H.264 video track and/or one AAC-LC audio track. Pure JVM, no Android.
 */

/** H.264 video as the encoder configured it. [sps] and [pps] are single NAL units without start codes. */
class VideoTrack(val width: Int, val height: Int, val sps: ByteArray, val pps: ByteArray) {
    init {
        require(sps.size >= 4 && (sps[0].toInt() and 0x1F) == 7) { "not an SPS" }
        require(pps.isNotEmpty() && (pps[0].toInt() and 0x1F) == 8) { "not a PPS" }
    }
    /** RFC 6381 codec string, e.g. `avc1.640028`. */
    val codec: String get() = "avc1." + listOf(sps[1], sps[2], sps[3]).joinToString("") { "%02x".format(it.toInt() and 0xFF) }
}

/** AAC-LC audio: [asc] is the AudioSpecificConfig the encoder emitted as its codec config. */
class AudioTrack(val sampleRate: Int, val channels: Int, val asc: ByteArray) {
    init { require(asc.size >= 2) { "AudioSpecificConfig too short" } }
    /** `mp4a.40.<audio object type>`. */
    val codec: String get() = "mp4a.40." + ((asc[0].toInt() and 0xFF) shr 3)
}

/**
 * One encoded sample. Video data is length-prefixed (AVCC, 4-byte lengths: see [H264.toAvcc]);
 * audio data is one raw AAC frame. Times in microseconds on the stream's clock.
 */
class Sample(val data: ByteArray, val ptsUs: Long, val durationUs: Long, val key: Boolean)

/** H.264 byte-stream helpers. */
object H264 {
    /** The NAL units of an Annex-B byte stream (3- or 4-byte start codes), without start codes. */
    fun splitAnnexB(b: ByteArray): List<ByteArray> {
        val starts = ArrayList<Pair<Int, Int>>() // (start code position, payload position)
        var i = 0
        while (i + 2 < b.size) {
            if (b[i].toInt() == 0 && b[i + 1].toInt() == 0) {
                if (b[i + 2].toInt() == 1) { starts += i to i + 3; i += 3; continue }
                if (i + 3 < b.size && b[i + 2].toInt() == 0 && b[i + 3].toInt() == 1) { starts += i to i + 4; i += 4; continue }
            }
            i++
        }
        if (starts.isEmpty()) return if (b.isEmpty()) emptyList() else listOf(b)
        return starts.mapIndexed { k, (_, p) ->
            var end = if (k + 1 < starts.size) starts[k + 1].first else b.size
            // trailing zero bytes belong to the next start code (trailing_zero_8bits)
            while (end > p && b[end - 1].toInt() == 0 && k + 1 < starts.size) end--
            b.copyOfRange(p, end)
        }.filter { it.isNotEmpty() }
    }

    fun nalType(nal: ByteArray) = nal[0].toInt() and 0x1F

    /**
     * An access unit for the mp4: each NAL with a 4-byte big-endian length. SPS, PPS and AUD units
     * are left out (they live in avcC). Input may be Annex-B or already AVCC-free raw NALs.
     */
    fun toAvcc(annexB: ByteArray): ByteArray {
        val out = ByteArrayOutputStream(annexB.size + 16)
        for (n in splitAnnexB(annexB)) {
            val t = nalType(n)
            if (t == 7 || t == 8 || t == 9) continue
            out.write(n.size ushr 24); out.write(n.size ushr 16); out.write(n.size ushr 8); out.write(n.size)
            out.write(n)
        }
        return out.toByteArray()
    }

    /** Whether an Annex-B access unit holds an IDR slice. */
    fun isKeyframe(annexB: ByteArray) = splitAnnexB(annexB).any { nalType(it) == 5 }

    /** SPS and PPS from the encoder's codec-config buffer (Annex-B), or null if either is missing. */
    fun parameterSets(config: ByteArray): Pair<ByteArray, ByteArray>? {
        val nals = splitAnnexB(config)
        val sps = nals.firstOrNull { nalType(it) == 7 } ?: return null
        val pps = nals.firstOrNull { nalType(it) == 8 } ?: return null
        return sps to pps
    }
}

/** Big-endian box writer with nested size back-patching. */
internal class BoxWriter {
    private val out = ByteArrayOutputStream()
    private val buf get() = out
    val size get() = out.size()

    fun u8(v: Int) = out.write(v and 0xFF)
    fun u16(v: Int) { u8(v ushr 8); u8(v) }
    fun u24(v: Int) { u8(v ushr 16); u8(v ushr 8); u8(v) }
    fun u32(v: Long) { u8((v ushr 24).toInt()); u8((v ushr 16).toInt()); u8((v ushr 8).toInt()); u8(v.toInt()) }
    fun u32(v: Int) = u32(v.toLong() and 0xFFFFFFFFL)
    fun u64(v: Long) { u32(v ushr 32); u32(v and 0xFFFFFFFFL) }
    fun bytes(b: ByteArray) = out.write(b)
    fun zeros(n: Int) = repeat(n) { u8(0) }
    fun fourcc(s: String) { require(s.length == 4); s.forEach { u8(it.code) } }

    inline fun box(type: String, body: BoxWriter.() -> Unit) {
        val at = size
        u32(0); fourcc(type)
        body()
        patch32(at, size - at)
    }

    inline fun fullBox(type: String, version: Int, flags: Int, body: BoxWriter.() -> Unit) = box(type) {
        u8(version); u24(flags); body()
    }

    private val patches = ArrayList<Pair<Int, Int>>()
    fun patch32(at: Int, v: Int) { patches += at to v }

    fun toByteArray(): ByteArray {
        val b = buf.toByteArray()
        for ((at, v) in patches) {
            b[at] = (v ushr 24).toByte(); b[at + 1] = (v ushr 16).toByte(); b[at + 2] = (v ushr 8).toByte(); b[at + 3] = v.toByte()
        }
        return b
    }
}

class Fmp4Muxer(val video: VideoTrack?, val audio: AudioTrack?) {
    init { require(video != null || audio != null) { "nothing to mux" } }

    val videoTrackId = if (video != null) 1 else 0
    val audioTrackId = if (audio != null) (if (video != null) 2 else 1) else 0
    val audioTimescale get() = audio?.sampleRate ?: 0

    /** What a browser's MediaSource needs: `video/mp4; codecs="avc1.640028, mp4a.40.2"`. */
    val codecs: String get() = listOfNotNull(video?.codec, audio?.codec).joinToString(", ")
    val mimeType: String get() = "${if (video != null) "video" else "audio"}/mp4; codecs=\"$codecs\""

    fun init(): ByteArray {
        val w = BoxWriter()
        w.box("ftyp") {
            fourcc("iso6"); u32(0)
            fourcc("iso6"); fourcc("cmfc"); fourcc("iso5"); fourcc("mp41")
        }
        w.box("moov") {
            fullBox("mvhd", 0, 0) {
                u32(0); u32(0)           // creation, modification
                u32(1000); u32(0)        // timescale, duration (unknown: fragmented)
                u32(0x00010000); u16(0x0100); zeros(10)
                matrix()
                zeros(24)                // pre_defined
                u32(if (video != null && audio != null) 3 else 2) // next_track_ID
            }
            video?.let { trak(it) }
            audio?.let { trak(it) }
            box("mvex") {
                if (video != null) trex(videoTrackId)
                if (audio != null) trex(audioTrackId)
            }
        }
        return w.toByteArray()
    }

    /**
     * One fragment: `moof` (sequence [seq], one `traf` per stream with samples) + `mdat` (video
     * samples first, then audio). Each track's decode time is its first sample's time; durations
     * come from the samples, rounded so consecutive samples tile exactly on the track timescale.
     */
    fun fragment(seq: Int, videoSamples: List<Sample>, audioSamples: List<Sample>): ByteArray {
        val vs = if (video != null) videoSamples else emptyList()
        val aus = if (audio != null) audioSamples else emptyList()
        require(vs.isNotEmpty() || aus.isNotEmpty()) { "empty fragment" }
        val w = BoxWriter()
        val offsets = ArrayList<Pair<Int, Int>>() // (position of data_offset, byte offset into mdat payload)
        val videoBytes = vs.sumOf { it.data.size }
        w.box("moof") {
            fullBox("mfhd", 0, 0) { u32(seq) }
            if (vs.isNotEmpty()) traf(videoTrackId, VIDEO_TS, vs, true, offsets, 0)
            if (aus.isNotEmpty()) traf(audioTrackId, audioTimescale, aus, false, offsets, videoBytes)
        }
        val moofSize = w.size
        w.box("mdat") {
            vs.forEach { bytes(it.data) }
            aus.forEach { bytes(it.data) }
        }
        for ((pos, off) in offsets) w.patch32(pos, moofSize + 8 + off)
        return w.toByteArray()
    }

    private fun BoxWriter.traf(id: Int, ts: Int, samples: List<Sample>, isVideo: Boolean, offsets: MutableList<Pair<Int, Int>>, dataOff: Int) = box("traf") {
        fullBox("tfhd", 0, 0x020000) { u32(id) }             // default-base-is-moof
        fullBox("tfdt", 1, 0) { u64(toTs(samples[0].ptsUs, ts)) }
        fullBox("trun", 0, 0x000701) {                         // data offset, duration, size, flags
            u32(samples.size)
            offsets += size to dataOff
            u32(0)                                             // data_offset, patched
            for (s in samples) {
                val start = toTs(s.ptsUs, ts)
                val end = toTs(s.ptsUs + s.durationUs, ts)
                u32(maxOf(0L, end - start))
                u32(s.data.size)
                u32(if (!isVideo || s.key) SYNC else NON_SYNC)
            }
        }
    }

    private fun BoxWriter.matrix() {
        u32(0x00010000); u32(0); u32(0)
        u32(0); u32(0x00010000); u32(0)
        u32(0); u32(0); u32(0x40000000)
    }

    private fun BoxWriter.trex(id: Int) = fullBox("trex", 0, 0) { u32(id); u32(1); u32(0); u32(0); u32(0) }

    private fun BoxWriter.trak(v: VideoTrack) = trakCommon(videoTrackId, VIDEO_TS, "vide", "VideoHandler", v.width, v.height, 0, header = {
        fullBox("vmhd", 0, 1) { u16(0); u16(0); u16(0); u16(0) }
    }) /* stsd entry */ {
        box("avc1") {
            zeros(6); u16(1)                    // reserved, data_reference_index
            u16(0); u16(0); zeros(12)           // pre_defined, reserved, pre_defined
            u16(v.width); u16(v.height)
            u32(0x00480000); u32(0x00480000)    // 72 dpi
            u32(0); u16(1)                      // reserved, frame_count
            zeros(32)                           // compressorname
            u16(0x0018); u16(0xFFFF)            // depth, pre_defined = -1
            box("avcC") {
                u8(1); u8(v.sps[1].toInt()); u8(v.sps[2].toInt()); u8(v.sps[3].toInt())
                u8(0xFF)                        // 4-byte NAL lengths
                u8(0xE1); u16(v.sps.size); bytes(v.sps)
                u8(1); u16(v.pps.size); bytes(v.pps)
                val profile = v.sps[1].toInt() and 0xFF
                if (profile == 100 || profile == 110 || profile == 122 || profile == 144) {
                    u8(0xFD); u8(0xF8); u8(0xF8); u8(0) // 4:2:0, 8-bit luma/chroma, no SPS ext
                }
            }
        }
    }

    private fun BoxWriter.trak(a: AudioTrack) = trakCommon(audioTrackId, a.sampleRate, "soun", "SoundHandler", 0, 0, 0x0100, header = {
        fullBox("smhd", 0, 0) { u16(0); u16(0) }
    }) /* stsd entry */ {
        box("mp4a") {
            zeros(6); u16(1)
            zeros(8)
            u16(a.channels); u16(16)
            u16(0); u16(0)
            u32((a.sampleRate.toLong() and 0xFFFF) shl 16)
            fullBox("esds", 0, 0) {
                val dsi = a.asc
                val dcdLen = 13 + 2 + dsi.size
                val esLen = 3 + 2 + dcdLen + 3
                u8(0x03); u8(esLen); u16(audioTrackId); u8(0)
                u8(0x04); u8(dcdLen)
                u8(0x40)                     // MPEG-4 audio
                u8(0x15)                     // audio stream
                u24(0); u32(128_000); u32(0) // buffer size, max / avg bitrate
                u8(0x05); u8(dsi.size); bytes(dsi)
                u8(0x06); u8(1); u8(0x02)    // SLConfig: MP4
            }
        }
    }

    private inline fun BoxWriter.trakCommon(
        id: Int, ts: Int, handler: String, name: String, width: Int, height: Int, volume: Int,
        header: BoxWriter.() -> Unit, entry: BoxWriter.() -> Unit,
    ) = box("trak") {
        fullBox("tkhd", 0, 0x000003) {
            u32(0); u32(0); u32(id); u32(0); u32(0)
            zeros(8); u16(0); u16(0); u16(volume); u16(0)
            matrix()
            u32(width shl 16); u32(height shl 16)
        }
        box("mdia") {
            fullBox("mdhd", 0, 0) { u32(0); u32(0); u32(ts); u32(0); u16(0x55C4); u16(0) } // 'und'
            fullBox("hdlr", 0, 0) { u32(0); fourcc(handler); zeros(12); bytes(name.toByteArray(Charsets.US_ASCII)); u8(0) }
            box("minf") {
                header()
                box("dinf") { fullBox("dref", 0, 0) { u32(1); fullBox("url ", 0, 1) {} } }
                box("stbl") {
                    fullBox("stsd", 0, 0) { u32(1); entry() }
                    fullBox("stts", 0, 0) { u32(0) }
                    fullBox("stsc", 0, 0) { u32(0) }
                    fullBox("stsz", 0, 0) { u32(0); u32(0) }
                    fullBox("stco", 0, 0) { u32(0) }
                }
            }
        }
    }

    companion object {
        const val VIDEO_TS = 90_000
        /** sample_depends_on = 2 (an I-frame / any audio frame). */
        const val SYNC = 0x02000000
        /** sample_depends_on = 1, sample_is_non_sync_sample. */
        const val NON_SYNC = 0x01010000

        /** Microseconds to a track timescale, rounded to nearest (negative times clamp to 0). */
        fun toTs(us: Long, timescale: Int): Long {
            val t = maxOf(0L, us)
            return (t * timescale + 500_000L) / 1_000_000L
        }
    }
}

/** A finished fragment's samples. */
class Fragment(val video: List<Sample>, val audio: List<Sample>) {
    val startUs: Long get() = minOf(video.firstOrNull()?.ptsUs ?: Long.MAX_VALUE, audio.firstOrNull()?.ptsUs ?: Long.MAX_VALUE)
    val endUs: Long get() = maxOf(video.lastOrNull()?.let { it.ptsUs + it.durationUs } ?: Long.MIN_VALUE,
        audio.lastOrNull()?.let { it.ptsUs + it.durationUs } ?: Long.MIN_VALUE)
    val durationUs: Long get() = endUs - startUs
}

/**
 * Groups encoded samples into fragments: with video, a new fragment starts at every keyframe
 * once the current one holds at least [minUs] (or regardless after [maxUs]); audio goes with the
 * video fragment it overlaps. Audio alone is cut every [targetUs]. A video sample's duration is
 * the gap to the next one, so the newest video sample waits for its successor.
 * Not thread-safe: feed it from one thread.
 */
class Fragmenter(
    private val hasVideo: Boolean,
    private val targetUs: Long = 1_000_000,
    private val minUs: Long = 500_000,
    private val maxUs: Long = 3_000_000,
) {
    private val video = ArrayList<Sample>()
    private val audio = ArrayDeque<Sample>()
    private var held: Triple<ByteArray, Long, Boolean>? = null // newest video sample, duration unknown
    private var lastVideoDur = 33_333L

    /** A video access unit (AVCC). Returns finished fragments (0 or 1). */
    fun addVideo(data: ByteArray, ptsUs: Long, key: Boolean): List<Fragment> {
        val out = ArrayList<Fragment>()
        val h = held
        if (h != null) {
            if (ptsUs <= h.second) return out // out of order or duplicate: drop
            lastVideoDur = (ptsUs - h.second).coerceIn(1_000, 1_000_000)
            video += Sample(h.first, h.second, lastVideoDur, h.third)
        }
        held = Triple(data, ptsUs, key)
        if (video.isNotEmpty()) {
            val span = ptsUs - video.first().ptsUs
            if ((key && span >= minUs) || span >= maxUs) out += cutVideo(ptsUs)
        }
        return out
    }

    /** An AAC frame with its duration (1024 samples / rate). */
    fun addAudio(data: ByteArray, ptsUs: Long, durationUs: Long): List<Fragment> {
        val last = audio.lastOrNull()
        if (last != null && ptsUs < last.ptsUs) return emptyList()
        audio += Sample(data, ptsUs, durationUs, true)
        if (!hasVideo) {
            val first = audio.first().ptsUs
            if (ptsUs + durationUs - first >= targetUs) return listOf(Fragment(emptyList(), audio.toList()).also { audio.clear() })
        } else if (audio.last().ptsUs - audio.first().ptsUs > maxUs && video.isEmpty()) {
            // video stalled: don't let audio wait for it forever
            return listOf(Fragment(emptyList(), audio.toList()).also { audio.clear() })
        }
        return emptyList()
    }

    private fun cutVideo(before: Long): Fragment {
        val a = ArrayList<Sample>()
        while (audio.isNotEmpty() && audio.first().ptsUs < before) a += audio.removeFirst()
        val f = Fragment(video.toList(), a)
        video.clear()
        return f
    }

    /** Everything still waiting, as a last fragment (the held video sample gets the last frame duration). */
    fun flush(): Fragment? {
        held?.let { video += Sample(it.first, it.second, lastVideoDur, it.third) }
        held = null
        if (video.isEmpty() && audio.isEmpty()) return null
        return Fragment(video.toList(), audio.toList()).also { video.clear(); audio.clear() }
    }
}
