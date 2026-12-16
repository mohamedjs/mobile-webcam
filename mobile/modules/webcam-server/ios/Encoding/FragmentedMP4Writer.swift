import AVFoundation
import VideoToolbox

protocol FragmentedMP4WriterDelegate: AnyObject {
  /// `isInit` marks the ftyp/moov header every new client must receive first.
  /// `isKey` marks a frame a client can start decoding from.
  func writer(_ writer: FragmentedMP4Writer, didProduce data: Data, isInit: Bool, isKey: Bool)
  func writer(_ writer: FragmentedMP4Writer, didFailWith error: Error)
}

/// Camera frames in, hardware-encoded H.264 out, one MP4 fragment per frame.
///
/// This used AVAssetWriter before. Its shortest practical segment was 100 ms, so
/// the first frame of each segment waited for five more before leaving the
/// phone, and every segment had to start with a keyframe (ten a second), which
/// cost quality. VideoToolbox hands over each frame as soon as it is encoded.
final class FragmentedMP4Writer {
  weak var delegate: FragmentedMP4WriterDelegate?

  /// One encoder run. Output that arrives after a restart belongs to an old run
  /// and is recognised by identity.
  private final class Run {
    let session: VTCompressionSession
    let width: Int
    let height: Int
    let defaultDuration: UInt32
    var pending = 0
    var failed = false
    var sentInit = false
    var forceKeyFrame = true
    var sequence: UInt32 = 1
    var firstTime: CMTime?
    var lastDecodeTime: UInt64?

    init(session: VTCompressionSession, width: Int, height: Int, fps: Int) {
      self.session = session
      self.width = width
      self.height = height
      defaultDuration = UInt32(Int(Mp4BoxBuilder.timescale) / max(fps, 1))
    }
  }

  private let queue = DispatchQueue(label: "webcam.encoder", qos: .userInteractive)
  private var run: Run?

  /// Read from the server's queue while a client connects.
  private let initLock = NSLock()
  private var initData: Data?
  var initializationSegment: Data? {
    initLock.lock()
    defer { initLock.unlock() }
    return initData
  }

  var isRunning: Bool { queue.sync { run.map { !$0.failed } ?? false } }

  // MARK: - Lifecycle

  func start(width: Int, height: Int, fps: Int, bitrate: Int) throws {
    try queue.sync {
      stopLocked()
      var created: VTCompressionSession?
      let status = VTCompressionSessionCreate(
        allocator: kCFAllocatorDefault,
        width: Int32(width), height: Int32(height),
        codecType: kCMVideoCodecType_H264,
        encoderSpecification: nil, imageBufferAttributes: nil, compressedDataAllocator: nil,
        outputCallback: nil, refcon: nil,  // frames use the closure form below
        compressionSessionOut: &created)
      guard status == noErr, let session = created else { throw WriterError.create(status) }

      EncoderSettings.apply(to: session, fps: fps, bitrate: bitrate)
      let prepared = VTCompressionSessionPrepareToEncodeFrames(session)
      guard prepared == noErr else {
        VTCompressionSessionInvalidate(session)
        throw WriterError.create(prepared)
      }
      run = Run(session: session, width: width, height: height, fps: fps)
      Log.info("encoder started \(width)x\(height)@\(fps)")
    }
  }

  func stop() { queue.sync { stopLocked() } }

  private func stopLocked() {
    setInit(nil)
    guard let old = run else { return }
    run = nil  // anything still in the encoder is now stale
    VTCompressionSessionCompleteFrames(old.session, untilPresentationTimeStamp: .invalid)
    VTCompressionSessionInvalidate(old.session)
  }

  /// A client cannot decode until the next keyframe: make the next frame one.
  func requestKeyFrame() {
    queue.async { self.run?.forceKeyFrame = true }
  }

  // MARK: - Encoding

  func append(video sample: CMSampleBuffer) {
    queue.async {
      guard let run = self.run, !run.failed,
            let image = CMSampleBufferGetImageBuffer(sample) else { return }
      guard run.pending < EncoderSettings.maxPendingFrames else {
        // Encoder is behind. Dropping is correct: queueing without bound is an
        // OOM crash on a phone. docs/05 §F2.
        Telemetry.shared.recordDroppedFrame()
        return
      }

      let options: CFDictionary? = run.forceKeyFrame
        ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary
        : nil
      run.pending += 1
      let status = VTCompressionSessionEncodeFrame(
        run.session,
        imageBuffer: image,
        presentationTimeStamp: CMSampleBufferGetPresentationTimeStamp(sample),
        duration: .invalid,
        frameProperties: options,
        infoFlagsOut: nil
      ) { [weak self] status, _, encoded in
        // VideoToolbox's own thread, in frame order. Never wait on `queue`
        // here: stopLocked() holds it while the encoder finishes.
        self?.queue.async { self?.finish(run, status: status, encoded: encoded) }
      }
      if status == noErr {
        run.forceKeyFrame = false
      } else {
        // The closure is not called for a frame that was refused.
        run.pending -= 1
        self.fail(run, status)
      }
    }
  }

  private func finish(_ run: Run, status: OSStatus, encoded: CMSampleBuffer?) {
    run.pending -= 1
    guard run === self.run, !run.failed else { return }
    guard status == noErr else { return fail(run, status) }
    // Nil means the encoder chose to skip this frame.
    guard let encoded, let frame = Self.bytes(of: encoded) else { return }

    let isKey = Self.isKeyFrame(encoded)
    if !run.sentInit {
      guard isKey, let format = CMSampleBufferGetFormatDescription(encoded),
            let (sps, pps) = Self.parameterSets(of: format) else { return }
      let header = Mp4BoxBuilder.initSegment(width: run.width, height: run.height, sps: sps, pps: pps)
      run.sentInit = true
      setInit(header)
      delegate?.writer(self, didProduce: header, isInit: true, isKey: false)
    }

    let (time, duration) = timing(of: encoded, in: run)
    let segment = Mp4BoxBuilder.frameSegment(
      sequence: run.sequence, decodeTime: time, duration: duration, isKey: isKey, frame: frame)
    run.sequence &+= 1
    Telemetry.shared.recordFrame()
    Telemetry.shared.recordBytes(segment.count)
    delegate?.writer(self, didProduce: segment, isInit: false, isKey: isKey)
  }

  /// A failed encoder drops every frame silently while /health still says
  /// "streaming", so report it once and let the controller rebuild it. iOS does
  /// this on purpose when the app returns from the background.
  private func fail(_ run: Run, _ status: OSStatus) {
    guard !run.failed else { return }
    run.failed = true
    Log.error("encoder failed (\(status))")
    delegate?.writer(self, didFailWith: WriterError.encode(status))
  }

  private func setInit(_ data: Data?) {
    initLock.lock()
    initData = data
    initLock.unlock()
  }

  /// Real camera times on a 90 kHz clock starting at 0, always moving forward.
  private func timing(of sample: CMSampleBuffer, in run: Run) -> (UInt64, UInt32) {
    let now = CMSampleBufferGetPresentationTimeStamp(sample)
    let first = run.firstTime ?? now
    run.firstTime = first
    let elapsed = CMTimeConvertScale(
      CMTimeSubtract(now, first), timescale: Mp4BoxBuilder.timescale, method: .default)
    var time = elapsed.isValid && elapsed.value > 0 ? UInt64(elapsed.value) : 0
    var duration = run.defaultDuration
    if let last = run.lastDecodeTime {
      if time <= last { time = last + 1 }
      // The real length is unknown until the next frame; the previous gap is close.
      let gap = time - last
      if gap <= UInt64(run.defaultDuration) * 4 { duration = UInt32(gap) }
    }
    run.lastDecodeTime = time
    return (time, duration)
  }

  // MARK: - Reading encoder output

  private static func isKeyFrame(_ sample: CMSampleBuffer) -> Bool {
    guard let list = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
            as? [[CFString: Any]],
          let first = list.first else { return true }
    return !(first[kCMSampleAttachmentKey_NotSync] as? Bool ?? false)
  }

  /// The frame as 4-byte length-prefixed NAL units, which is what MP4 stores.
  private static func bytes(of sample: CMSampleBuffer) -> Data? {
    guard let block = CMSampleBufferGetDataBuffer(sample) else { return nil }
    let length = CMBlockBufferGetDataLength(block)
    guard length > 0 else { return nil }
    var data = Data(count: length)
    let status = data.withUnsafeMutableBytes { raw -> OSStatus in
      guard let base = raw.baseAddress else { return kCMBlockBufferBadPointerParameterErr }
      return CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: base)
    }
    return status == kCMBlockBufferNoErr ? data : nil
  }

  private static func parameterSets(of format: CMFormatDescription) -> (Data, Data)? {
    func set(_ index: Int) -> Data? {
      var pointer: UnsafePointer<UInt8>?
      var size = 0
      let status = CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
        format, parameterSetIndex: index,
        parameterSetPointerOut: &pointer, parameterSetSizeOut: &size,
        parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil)
      guard status == noErr, let pointer, size > 0 else { return nil }
      return Data(bytes: pointer, count: size)
    }
    guard let sps = set(0), let pps = set(1) else { return nil }
    return (sps, pps)
  }

  enum WriterError: LocalizedError {
    case create(OSStatus)
    case encode(OSStatus)

    var errorDescription: String? {
      switch self {
      case .create(let status): return "The video encoder did not start (\(status))"
      case .encode(let status): return "The video encoder stopped (\(status))"
      }
    }
  }
}
