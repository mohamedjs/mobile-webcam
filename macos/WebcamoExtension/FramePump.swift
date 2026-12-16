import CoreMedia
import CoreVideo
import Foundation

/// What a call asked for.
struct CameraMode: Equatable {
  var width: Int32
  var height: Int32
  var fps: Int32
}

/// Pulls pictures from the desktop's frame feed (native/framefeed) on its own
/// thread and hands them out as sample buffers. Knows nothing about the camera
/// system, so it runs in a plain test program too.
final class FramePump {
  /// A call drops a camera that stays silent: repeat the last picture after this.
  private static let repeatMs: UInt32 = 100

  private let mode: CameraMode
  private let format: CMFormatDescription
  private let pool: CVPixelBufferPool
  private let client: OpaquePointer
  private let finished = DispatchSemaphore(value: 0)
  private let lock = NSLock()
  private var stopping = false

  /// 4:2:0 in video range, as ffmpeg delivers it and as built-in cameras send it.
  static func makeFormat(width: Int32, height: Int32) -> CMFormatDescription? {
    let colour: [CFString: Any] = [
      kCMFormatDescriptionExtension_ColorPrimaries: kCMFormatDescriptionColorPrimaries_ITU_R_709_2,
      kCMFormatDescriptionExtension_TransferFunction: kCMFormatDescriptionTransferFunction_ITU_R_709_2,
      kCMFormatDescriptionExtension_YCbCrMatrix: kCMFormatDescriptionYCbCrMatrix_ITU_R_709_2,
    ]
    var format: CMFormatDescription?
    CMVideoFormatDescriptionCreate(
      allocator: kCFAllocatorDefault,
      codecType: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
      width: width, height: height,
      extensions: colour as CFDictionary,
      formatDescriptionOut: &format)
    return format
  }

  init?(mode: CameraMode, port: UInt16 = UInt16(WCF_DEFAULT_PORT), onSample: @escaping (CMSampleBuffer) -> Void) {
    guard let format = Self.makeFormat(width: mode.width, height: mode.height) else { return nil }
    var pool: CVPixelBufferPool?
    CVPixelBufferPoolCreate(kCFAllocatorDefault, nil, [
      kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
      kCVPixelBufferWidthKey: mode.width,
      kCVPixelBufferHeightKey: mode.height,
      kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary,  // shared with the call's process
    ] as CFDictionary, &pool)
    guard let pool, let client = wcf_open(port) else { return nil }
    self.mode = mode
    self.format = format
    self.pool = pool
    self.client = client
    wcf_set_format(client, UInt32(mode.width), UInt32(mode.height), UInt32(mode.fps))

    let thread = Thread { [self] in
      while !isStopping {
        autoreleasepool {
          guard let sample = next(), !isStopping else { return }
          onSample(sample)
        }
      }
      finished.signal()
    }
    thread.name = "webcamo.frames"
    thread.qualityOfService = .userInteractive
    thread.start()
  }

  private var isStopping: Bool {
    lock.lock()
    defer { lock.unlock() }
    return stopping
  }

  /// Returns when the last sample has been handed out. Call once, not from onSample.
  func stop() {
    lock.lock()
    stopping = true
    lock.unlock()
    wcf_interrupt(client)
    finished.wait()
    wcf_close(client)
  }

  private func next() -> CMSampleBuffer? {
    var made: CVPixelBuffer?
    // A program that keeps buffers must not make this process grow for ever.
    let limit = [kCVPixelBufferPoolAllocationThresholdKey: 12] as CFDictionary
    let status = CVPixelBufferPoolCreatePixelBufferWithAuxAttributes(kCFAllocatorDefault, pool, limit, &made)
    guard status == kCVReturnSuccess, let image = made else {
      Thread.sleep(forTimeInterval: 0.005)
      return nil
    }
    CVPixelBufferLockBaseAddress(image, [])
    if let y = CVPixelBufferGetBaseAddressOfPlane(image, 0), let uv = CVPixelBufferGetBaseAddressOfPlane(image, 1) {
      _ = wcf_next(
        client, Self.repeatMs,
        y.assumingMemoryBound(to: UInt8.self), CVPixelBufferGetBytesPerRowOfPlane(image, 0),
        uv.assumingMemoryBound(to: UInt8.self), CVPixelBufferGetBytesPerRowOfPlane(image, 1),
        nil)
    }
    CVPixelBufferUnlockBaseAddress(image, [])
    CVBufferSetAttachment(image, kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2, .shouldPropagate)
    CVBufferSetAttachment(image, kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_ITU_R_709_2, .shouldPropagate)
    CVBufferSetAttachment(image, kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_709_2, .shouldPropagate)

    var timing = CMSampleTimingInfo(
      duration: CMTime(value: 1, timescale: mode.fps),
      presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()),
      decodeTimeStamp: .invalid)
    var sample: CMSampleBuffer?
    CMSampleBufferCreateReadyWithImageBuffer(
      allocator: kCFAllocatorDefault, imageBuffer: image, formatDescription: format,
      sampleTiming: &timing, sampleBufferOut: &sample)
    return sample
  }
}
