import CoreMediaIO
import Foundation
import os.log

let extLog = OSLog(subsystem: "com.webcamo.desktop.camera-extension", category: "camera")

/// The camera that macOS shows to Meet, Zoom, OBS and every other program.
///
/// Pictures come from the desktop app over loopback (docs/design/106-frame-feed.md),
/// never from the phone: the phone serves one client, and the look is applied on
/// the desktop.
final class WebcamoDeviceSource: NSObject, CMIOExtensionDeviceSource {
  // Fixed, so programs remember the choice after a restart.
  private static let deviceID = UUID(uuidString: "6E0E5B0B-2C0D-4B53-9B5E-6B1E2E6F9C11")!

  private(set) var device: CMIOExtensionDevice!
  private(set) var streamSource: WebcamoStreamSource!

  init(localizedName: String) throws {
    super.init()
    device = CMIOExtensionDevice(
      localizedName: localizedName, deviceID: Self.deviceID, legacyDeviceID: nil, source: self)
    streamSource = WebcamoStreamSource(localizedName: "Webcamo video")
    try device.addStream(streamSource.stream)
  }

  var availableProperties: Set<CMIOExtensionProperty> { [.deviceTransportType, .deviceModel] }

  func deviceProperties(forProperties properties: Set<CMIOExtensionProperty>) throws -> CMIOExtensionDeviceProperties {
    let props = CMIOExtensionDeviceProperties(dictionary: [:])
    if properties.contains(.deviceTransportType) {
      props.transportType = 0x76697274  // 'virt'; the named constant is Kernel-only
    }
    if properties.contains(.deviceModel) { props.model = "Webcamo" }
    return props
  }

  func setDeviceProperties(_ deviceProperties: CMIOExtensionDeviceProperties) throws {}
}

/// The video stream: every size and rate a phone can have. The program picks,
/// the feed reader scales and paces.
final class WebcamoStreamSource: NSObject, CMIOExtensionStreamSource {
  private static let streamID = UUID(uuidString: "0B7C0F52-5A35-4B1B-8C0A-1F4C6B7B2D22")!
  static let sizes: [(width: Int32, height: Int32)] = [(1920, 1080), (1280, 720), (3840, 2160), (640, 360)]
  static let rates: [Int32] = [24, 30, 60, 120]

  private(set) var stream: CMIOExtensionStream!
  let formats: [CMIOExtensionStreamFormat]

  private let lock = NSLock()
  private var index = 0
  private var fps: Int32 = 30
  private var clients = 0
  private var pump: FramePump?
  /// Tests count frames here: a real stream only takes them inside the extension process.
  var deliver: ((CMSampleBuffer) -> Void)?

  init(localizedName: String) {
    let durations = Self.rates.map { CMTime(value: 1, timescale: $0) }
    formats = Self.sizes.compactMap { size in
      FramePump.makeFormat(width: size.width, height: size.height).map {
        CMIOExtensionStreamFormat(
          formatDescription: $0, maxFrameDuration: durations.first!, minFrameDuration: durations.last!,
          validFrameDurations: durations)
      }
    }
    super.init()
    stream = CMIOExtensionStream(
      localizedName: localizedName, streamID: Self.streamID, direction: .source, clockType: .hostTime, source: self)

    // Programs without a preference get what the dashboard is set to.
    var now = wcf_info()
    if wcf_query(UInt16(WCF_DEFAULT_PORT), 300, &now) == 1 {
      index = Self.sizes.firstIndex { $0.width == now.width && $0.height == now.height } ?? 0
      fps = Self.nearestRate(Double(now.fps))
    }
  }

  static func nearestRate(_ value: Double) -> Int32 {
    rates.min { abs(Double($0) - value) < abs(Double($1) - value) }!
  }

  var availableProperties: Set<CMIOExtensionProperty> { [.streamActiveFormatIndex, .streamFrameDuration] }

  func streamProperties(forProperties properties: Set<CMIOExtensionProperty>) throws -> CMIOExtensionStreamProperties {
    lock.lock()
    defer { lock.unlock() }
    let props = CMIOExtensionStreamProperties(dictionary: [:])
    if properties.contains(.streamActiveFormatIndex) { props.activeFormatIndex = index }
    if properties.contains(.streamFrameDuration) { props.frameDuration = CMTime(value: 1, timescale: fps) }
    return props
  }

  func setStreamProperties(_ streamProperties: CMIOExtensionStreamProperties) throws {
    lock.lock()
    defer { lock.unlock() }
    let before = (index, fps)
    if let wanted = streamProperties.activeFormatIndex, formats.indices.contains(wanted) { index = wanted }
    if let duration = streamProperties.frameDuration, duration.isValid, duration.seconds > 0 {
      fps = Self.nearestRate(1 / duration.seconds)
    }
    if before != (index, fps), clients > 0 { restart() }
  }

  func authorizedToStartStream(for client: CMIOExtensionClient) -> Bool { true }

  func startStream() throws {
    lock.lock()
    defer { lock.unlock() }
    clients += 1
    if clients == 1 { restart() }
  }

  func stopStream() throws {
    lock.lock()
    defer { lock.unlock() }
    clients = max(0, clients - 1)
    if clients == 0 {
      pump?.stop()
      pump = nil
    }
  }

  /// Called with the lock held.
  private func restart() {
    pump?.stop()
    let size = Self.sizes[index]
    os_log("stream %{public}dx%{public}d at %{public}d", log: extLog, type: .info, size.width, size.height, fps)
    let stream = self.stream!
    let deliver = self.deliver
    pump = FramePump(mode: CameraMode(width: size.width, height: size.height, fps: fps)) { sample in
      if let deliver { return deliver(sample) }
      let time = CMSampleBufferGetPresentationTimeStamp(sample)
      stream.send(
        sample, discontinuity: [],
        hostTimeInNanoseconds: UInt64(CMTimeConvertScale(time, timescale: 1_000_000_000, method: .default).value))
    }
    if pump == nil { os_log("could not start the frame pump", log: extLog, type: .error) }
  }
}
