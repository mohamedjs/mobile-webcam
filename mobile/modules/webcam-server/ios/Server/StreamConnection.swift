import Foundation
import Network

/// One streaming client.
///
/// Back-pressure is the whole point of this class. NWConnection's completion
/// tells us when a write has left; when too many have not, frames are DROPPED
/// rather than queued, because unbounded queueing is an OOM crash on a phone.
/// docs/05 §F2.
///
/// H.264 frames build on the ones before them, so after a drop everything up to
/// the next keyframe is skipped too (the picture pauses for a moment instead of
/// smearing), and a keyframe is requested so the pause is short.
final class StreamConnection {
  let id: String
  let profile: String
  private let connection: NWConnection
  private let queue = DispatchQueue(label: "webcam.stream.write")
  /// Writes handed to the system and not finished yet.
  private var outstanding = 0
  /// About 130 ms at 60 fps. More would be delay, not protection.
  private let maxOutstanding = 8
  /// Last time a write finished (or the first one started), for stall detection.
  private var lastProgress = Date()
  private var waitingForKeyFrame = true
  private var askedForKeyFrame = false
  private var closed = false
  private var sentInitSegment = false

  var onClose: ((String, String) -> Void)?
  var onNeedsKeyFrame: (() -> Void)?

  init(id: String, profile: String, connection: NWConnection) {
    self.id = id
    self.profile = profile
    self.connection = connection
    observeState()
  }

  /// Notice a vanished client immediately.
  ///
  /// Relying only on a failed write is not enough: if the capture stalls, no
  /// write is attempted, the connection is never reaped, and the one-client
  /// limit then rejects every reconnect with 409 until the app is restarted.
  private func observeState() {
    connection.stateUpdateHandler = { [weak self] state in
      guard let self else { return }
      switch state {
      case .failed(let error):
        self.close(reason: "connection failed: \(error.localizedDescription)")
      case .cancelled:
        self.close(reason: "connection cancelled")
      default:
        break
      }
    }
  }

  func sendHeader(contentType: String) {
    queue.async { self.write(HTTPResponse.streamHeader(contentType: contentType)) }
  }

  /// The init segment always goes out, once: a client that misses it can never
  /// decode anything that follows.
  func send(_ data: Data, isInit: Bool = false, isKey: Bool = false) {
    queue.async {
      guard !self.closed else { return }
      if isInit {
        guard !self.sentInitSegment else { return }
        self.sentInitSegment = true
        self.write(data)
        return
      }
      if self.profile == "mjpeg" {
        // Every JPEG stands alone, so only the newest one matters.
        if self.outstanding > 0 { self.drop() } else { self.write(data) }
        return
      }
      guard self.sentInitSegment else { return }
      if self.outstanding >= self.maxOutstanding {
        self.waitingForKeyFrame = true
        self.askedForKeyFrame = false
        self.drop()
        return
      }
      if self.waitingForKeyFrame {
        guard isKey else {
          if !self.askedForKeyFrame {
            self.askedForKeyFrame = true
            self.onNeedsKeyFrame?()
          }
          return
        }
        self.waitingForKeyFrame = false
        self.askedForKeyFrame = false
      }
      self.write(data)
    }
  }

  private func drop() {
    Telemetry.shared.recordDroppedSegment()
    // A write that never completes would block this client, and the one-client
    // limit then keeps every reconnect waiting. Treat it as a dead connection.
    if Date().timeIntervalSince(lastProgress) > 10 {
      Log.warn("write stalled for >10s; treating client \(id) as dead")
      closeLocked(reason: "write stalled")
    }
  }

  /// Only on `queue`.
  private func write(_ data: Data) {
    guard !closed else { return }
    if outstanding == 0 { lastProgress = Date() }
    outstanding += 1
    connection.send(content: data, completion: .contentProcessed { [weak self] error in
      guard let self else { return }
      self.queue.async {
        self.outstanding -= 1
        self.lastProgress = Date()
        if let error {
          Log.debug("stream write failed: \(error.localizedDescription)")
          self.closeLocked(reason: "write failed")
        }
      }
    })
  }

  func close(reason: String) {
    queue.async { self.closeLocked(reason: reason) }
  }

  private func closeLocked(reason: String) {
    guard !closed else { return }
    closed = true
    connection.cancel()
    onClose?(id, reason)
  }
}
