package expo.modules.webcamserver

import expo.modules.webcamserver.server.StreamConnection
import java.io.DataInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.atomic.AtomicInteger
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StreamConnectionTest {
  private val server = ServerSocket(0, 1, InetAddress.getLoopbackAddress())
  private val desktop = Socket().apply {
    receiveBufferSize = 64 * 1024
    connect(server.localSocketAddress)
  }
  private val phone = server.accept().apply { sendBufferSize = 64 * 1024 }
  private val stream = StreamConnection("t", "fmp4", phone)
  private val asked = AtomicInteger()
  private val input = DataInputStream(desktop.getInputStream())

  init {
    stream.onNeedsKeyFrame = { asked.incrementAndGet() }
  }

  @After fun close() {
    stream.close("end")
    desktop.close()
    server.close()
  }

  private fun frame(number: Int, size: Int) = ByteArray(size).also { java.nio.ByteBuffer.wrap(it).putInt(size).putInt(number) }
  private fun read(): Int {
    val size = input.readInt()
    val number = input.readInt()
    input.readFully(ByteArray(size - 8))
    return number
  }
  private fun open() {
    stream.sendHeader("video/mp4")
    var tail = ""
    while (!tail.endsWith("\r\n\r\n")) tail += input.readByte().toInt().toChar()
  }

  @Test fun `nothing is sent before the header, and a new client starts on a keyframe`() {
    stream.send(frame(1, 8), isInit = true)
    open()
    stream.send(frame(2, 8), isInit = true)
    stream.send(frame(3, 8), isInit = true) // only one init segment
    stream.send(frame(4, 8))
    stream.send(frame(5, 8))
    assertEquals("one request, not one per frame", 1, asked.get())
    stream.send(frame(6, 8), isKey = true)
    stream.send(frame(7, 8))
    assertEquals(listOf(2, 6, 7), listOf(read(), read(), read()))
  }

  @Test fun `after a drop the stream goes on at a keyframe`() {
    open()
    stream.send(frame(0, 8), isInit = true)
    stream.send(frame(1, 100_000), isKey = true)
    // The desktop does not read: the socket fills, then the allowance does.
    for (n in 2..60) stream.send(frame(n, 100_000))
    Thread.sleep(200)
    assertEquals(0, read())
    var last = read()
    assertEquals(1, last)
    // What was already under way arrives without a gap.
    desktop.soTimeout = 500
    try {
      while (true) {
        val n = read()
        assertEquals(last + 1, n)
        last = n
      }
    } catch (_: java.net.SocketTimeoutException) {}
    assertTrue("some frames were dropped", last < 60)
    // Asked already if a write finished in between; then not again.
    stream.send(frame(61, 100))
    stream.send(frame(62, 100))
    assertTrue("a keyframe was requested", asked.get() >= 1)
    stream.send(frame(63, 100), isKey = true)
    stream.send(frame(64, 100))
    assertEquals(listOf(63, 64), listOf(read(), read()))
  }
}
