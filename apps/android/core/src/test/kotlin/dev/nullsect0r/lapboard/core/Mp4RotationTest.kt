package dev.nullsect0r.lapboard.core

import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

class Mp4RotationTest {
    private val rot90 = intArrayOf(0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000)
    private val identity = intArrayOf(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)

    private fun box(kind: String, payload: ByteArray): ByteArray {
        val o = ByteArrayOutputStream(); val d = DataOutputStream(o)
        d.writeInt(8 + payload.size); d.write(kind.toByteArray()); d.write(payload); return o.toByteArray()
    }
    private fun tkhd(m: IntArray, version: Int): ByteArray {
        val o = ByteArrayOutputStream(); val d = DataOutputStream(o)
        d.write(byteArrayOf(version.toByte(), 0, 0, 0))
        d.write(ByteArray(if (version == 1) 32 else 20)); d.write(ByteArray(16))
        m.forEach { d.writeInt(it) }; d.writeInt(3840 shl 16); d.writeInt(2160 shl 16)
        return box("tkhd", o.toByteArray())
    }
    private fun trak(handler: String, m: IntArray, version: Int = 0) =
        box("trak", tkhd(m, version) + box("mdia", box("hdlr", ByteArray(8) + handler.toByteArray() + ByteArray(13))))
    private fun mp4(vararg traks: ByteArray): File {
        val f = File.createTempFile("video", ".mp4"); f.deleteOnExit()
        f.writeBytes(box("ftyp", "isom".toByteArray() + ByteArray(4)) + box("mdat", ByteArray(64)) + box("moov", traks.reduce { a, b -> a + b }))
        return f
    }
    private fun matrices(f: File): List<List<Int>> {
        val b = f.readBytes(); val out = mutableListOf<List<Int>>()
        var i = 0
        while (true) {
            i = String(b, Charsets.ISO_8859_1).indexOf("tkhd", i); if (i < 0) break
            val v = b[i + 4].toInt()
            val mat = i + 4 + (if (v == 1) 52 else 40)   // i is the type field; the box starts 4 bytes earlier
            out += (0 until 9).map { k -> java.nio.ByteBuffer.wrap(b, mat + 4 * k, 4).int }
            i += 4
        }
        return out
    }

    @Test fun clearsTheVideoTrackOnly() {
        val f = mp4(trak("vide", rot90), trak("soun", rot90))
        assertEquals(1, Mp4Rotation.clearRotation(f))
        assertEquals(listOf(identity.toList(), rot90.toList()), matrices(f))
        assertEquals(0, Mp4Rotation.clearRotation(f))
    }

    @Test fun version1Header() {
        val f = mp4(trak("vide", rot90, version = 1))
        assertEquals(1, Mp4Rotation.clearRotation(f))
        assertEquals(listOf(identity.toList()), matrices(f))
    }

    @Test fun identityUntouched() {
        val f = mp4(trak("vide", identity))
        val before = f.readBytes()
        assertEquals(0, Mp4Rotation.clearRotation(f))
        assertEquals(before.toList(), f.readBytes().toList())
    }
}
