package dev.nullsect0r.lapboard

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.ServerSocket
import java.net.Socket
import java.util.Collections
import kotlin.concurrent.thread

/**
 * A chunk body streams from the shared file stream, so it can't be sent twice. If OkHttp silently
 * retried it on a new connection (its default on a connection failure), the retry would send the
 * NEXT `length` bytes of the file at the same offset and the server would store them there:
 * a corrupt upload with no error (seen in the emulator after a network drop).
 */
class ApiChunkTest {
    private fun readHead(s: Socket): Pair<InputStream, Int> {
        val inp = s.getInputStream()
        val head = StringBuilder()
        while (!head.endsWith("\r\n\r\n")) {
            val c = inp.read()
            if (c < 0) break
            head.append(c.toChar())
        }
        val len = Regex("(?i)content-length: (\\d+)").find(head)?.groupValues?.get(1)?.toInt() ?: 0
        return inp to len
    }

    @Test
    fun aDroppedChunkIsNotResentWithTheNextBytes() {
        val chunk = 256 * 1024
        val file = ByteArray(chunk * 3) { (it / chunk + 1).toByte() } // chunk 0 = 1s, chunk 1 = 2s, ...
        val bodies = Collections.synchronizedList(ArrayList<ByteArray>())
        val server = ServerSocket(0)
        val t = thread {
            // 1st connection: answer one request with keep-alive (it goes back to the pool), then
            // read a little of the chunk's body and drop it (the path died, as after a Wi-Fi drop).
            server.accept().use { s ->
                readHead(s)
                val ok = """{"device":"x"}"""
                s.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${ok.length}\r\n\r\n$ok".toByteArray())
                s.getOutputStream().flush()
                val (inp, _) = readHead(s)
                val got = ByteArray(1024)
                inp.read(got)
                s.setSoLinger(true, 0)
            }
            // A 2nd connection would be OkHttp's silent retry: record what it sends.
            server.soTimeout = 3000
            runCatching {
                server.accept().use { s ->
                    val (inp, len) = readHead(s)
                    val out = ByteArrayOutputStream()
                    val buf = ByteArray(65536)
                    while (out.size() < len) {
                        val n = inp.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                    }
                    bodies += out.toByteArray()
                    val json = """{"received":${chunk}}"""
                    s.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${json.length}\r\nConnection: close\r\n\r\n$json".toByteArray())
                }
            }
        }
        val api = Api("http://127.0.0.1:${server.localPort}", "tok")
        api.me()
        val input = ByteArrayInputStream(file)
        val result = runCatching { api.putChunk("s", "video", 0, input, chunk) }
        t.join(5000)
        server.close()
        // Either the call fails (the worker then resumes from the server's offset) or, if anything
        // reached the server on another connection, it is the chunk that belongs at offset 0.
        for (b in bodies) assertArrayEquals(file.copyOfRange(0, chunk), b)
        assertTrue("expected an IOException, got $result", result.exceptionOrNull() is IOException)
    }
}
