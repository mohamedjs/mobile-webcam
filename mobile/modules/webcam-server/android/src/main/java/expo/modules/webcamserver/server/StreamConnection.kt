package expo.modules.webcamserver.server

import expo.modules.webcamserver.support.Log
import expo.modules.webcamserver.support.Telemetry
import java.io.OutputStream
import java.net.Socket
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

/**
 * One streaming client.
 *
 * Back-pressure is the whole point of this class. When too many writes have not
 * left yet, frames are DROPPED rather than queued: a queue would be delay first
 * and an out-of-memory crash later.
 *
 * H.264 frames build on the ones before them, so after a drop everything up to
 * the next keyframe is skipped too (the picture pauses for a moment instead of
 * smearing), and a keyframe is requested so the pause is short. Same rules as
 * ios/Server/StreamConnection.swift.
 */
class StreamConnection(
  val id: String,
  val profile: String,
  private val socket: Socket
) {
  companion object {
    /** About 130 ms at 60 fps. More would be delay, not protection. */
    const val MAX_OUTSTANDING = 8
    private const val STALL_NS = 10_000_000_000L
  }

  private val writer: ExecutorService = Executors.newSingleThreadExecutor()
  private val output: OutputStream = socket.getOutputStream()

  // Guarded by `this`.
  private var outstanding = 0
  private var lastProgress = System.nanoTime()
  private var waitingForKeyFrame = true
  private var askedForKeyFrame = false
  private var closed = false
  private var sentHeader = false
  private var sentInitSegment = false

  var onClose: ((String, String) -> Unit)? = null
  var onNeedsKeyFrame: (() -> Unit)? = null

  fun sendHeader(contentType: String) {
    synchronized(this) {
      sentHeader = true
      write(HTTPResponse.streamHeader(contentType))
    }
  }

  /**
   * The init segment always goes out, once: a client that misses it can never
   * decode anything that follows.
   */
  fun send(data: ByteArray, isInit: Boolean = false, isKey: Boolean = false) {
    var ask = false
    var stalled = false
    synchronized(this) {
      if (closed || !sentHeader) return
      when {
        isInit -> {
          if (sentInitSegment) return
          sentInitSegment = true
          write(data)
        }
        // Every JPEG stands alone, so only the newest one matters.
        profile == "mjpeg" -> if (outstanding > 0) stalled = drop() else write(data)
        !sentInitSegment -> return
        outstanding >= MAX_OUTSTANDING -> {
          waitingForKeyFrame = true
          askedForKeyFrame = false
          stalled = drop()
        }
        waitingForKeyFrame && !isKey -> {
          ask = !askedForKeyFrame
          askedForKeyFrame = true
        }
        else -> {
          waitingForKeyFrame = false
          askedForKeyFrame = false
          write(data)
        }
      }
    }
    // Outside the lock: both lead into other classes.
    if (ask) onNeedsKeyFrame?.invoke()
    if (stalled) {
      Log.warn("write stalled for >10s; treating client $id as dead")
      close("write stalled")
    }
  }

  /** True when no write has finished for so long that the client must be dead. */
  private fun drop(): Boolean {
    Telemetry.shared.recordDroppedSegment()
    return System.nanoTime() - lastProgress > STALL_NS
  }

  private fun write(data: ByteArray) {
    if (closed) return
    if (outstanding == 0) lastProgress = System.nanoTime()
    outstanding += 1
    try {
      writer.execute {
        try {
          output.write(data)
          output.flush()
          synchronized(this) {
            outstanding -= 1
            lastProgress = System.nanoTime()
          }
        } catch (e: Exception) {
          Log.debug("stream write failed: ${e.message}")
          close("write failed: ${e.message}")
        }
      }
    } catch (_: RejectedExecutionException) {
      // Closed at the same moment.
    }
  }

  fun close(reason: String) {
    synchronized(this) {
      if (closed) return
      closed = true
    }
    try {
      socket.close() // also ends a blocked write
    } catch (_: Exception) {}
    writer.shutdownNow()
    onClose?.invoke(id, reason)
  }
}
