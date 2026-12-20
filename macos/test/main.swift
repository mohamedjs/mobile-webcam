// Runs the extension's own classes in a plain program against the desktop's
// frame feed (port 47801). Prints one line per check; used by camera-e2e.mjs.
import CoreMedia
import CoreMediaIO
import CoreVideo
import Foundation

func report(_ name: String, _ values: [String: Any]) {
  var v = values
  v["check"] = name
  let data = try! JSONSerialization.data(withJSONObject: v, options: [.sortedKeys])
  print(String(data: data, encoding: .utf8)!)
  fflush(stdout)
}

func pump(_ mode: CameraMode, seconds: Double) {
  let lock = NSLock()
  var frames: [[String: Any]] = []
  let start = DispatchTime.now().uptimeNanoseconds
  let p = FramePump(mode: mode) { sample in
    let image = CMSampleBufferGetImageBuffer(sample)!
    CVPixelBufferLockBaseAddress(image, .readOnly)
    let w = CVPixelBufferGetWidth(image), h = CVPixelBufferGetHeight(image)
    let ys = CVPixelBufferGetBytesPerRowOfPlane(image, 0), us = CVPixelBufferGetBytesPerRowOfPlane(image, 1)
    let y = CVPixelBufferGetBaseAddressOfPlane(image, 0)!.assumingMemoryBound(to: UInt8.self)
    let uv = CVPixelBufferGetBaseAddressOfPlane(image, 1)!.assumingMemoryBound(to: UInt8.self)
    let frame: [String: Any] = [
      "ms": Double(DispatchTime.now().uptimeNanoseconds - start) / 1e6, "w": w, "h": h,
      "topLeft": Int(y[0]), "center": Int(y[h / 2 * ys + w / 2]), "bottomRight": Int(y[(h - 1) * ys + w - 1]),
      "u": Int(uv[h / 4 * us + (w / 2 & ~1)]), "v": Int(uv[h / 4 * us + (w / 2 & ~1) + 1]),
    ]
    CVPixelBufferUnlockBaseAddress(image, .readOnly)
    lock.lock()
    frames.append(frame)
    lock.unlock()
  }!
  Thread.sleep(forTimeInterval: seconds)
  p.stop()
  report("pump", ["mode": "\(mode.width)x\(mode.height)@\(mode.fps)", "frames": frames])
}

let args = CommandLine.arguments
switch args.count > 1 ? args[1] : "" {
case "pump":
  pump(CameraMode(width: Int32(args[2])!, height: Int32(args[3])!, fps: Int32(args[4])!), seconds: Double(args[5])!)
case "source":
  // The camera as macOS sees it: formats, and what a program can set.
  let camera = try WebcamoDeviceSource(localizedName: "Webcamo")
  let source = camera.streamSource!
  let keys: Set<CMIOExtensionProperty> = [.streamActiveFormatIndex, .streamFrameDuration]
  func state() throws -> [String: Any] {
    let p = try source.streamProperties(forProperties: keys)
    return ["index": p.activeFormatIndex!, "fps": Int(p.frameDuration!.timescale)]
  }
  report("formats", ["list": source.formats.map { f -> String in
    let d = CMVideoFormatDescriptionGetDimensions(f.formatDescription)
    return "\(d.width)x\(d.height)"
  }])
  report("default", try state())
  let want = CMIOExtensionStreamProperties(dictionary: [:])
  want.activeFormatIndex = 1
  want.frameDuration = CMTime(value: 1001, timescale: 60000)
  try source.setStreamProperties(want)
  report("set", try state())
  // Start, change while running, stop, twice: must neither hang nor crash, and
  // each choice must give pictures of its own size.
  let lock = NSLock()
  var sizes: [String: Int] = [:]
  source.deliver = { sample in
    let image = CMSampleBufferGetImageBuffer(sample)!
    lock.lock()
    sizes["\(CVPixelBufferGetWidth(image))x\(CVPixelBufferGetHeight(image))", default: 0] += 1
    lock.unlock()
  }
  for i in 0..<2 {
    try source.startStream()
    Thread.sleep(forTimeInterval: 0.5)
    want.activeFormatIndex = i
    try source.setStreamProperties(want)
    Thread.sleep(forTimeInterval: 0.5)
    try source.stopStream()
  }
  report("restarts", ["frames": sizes])
  withExtendedLifetime(camera) {}
default:
  print("usage: camera-test pump W H FPS SECONDS | source")
  exit(2)
}
