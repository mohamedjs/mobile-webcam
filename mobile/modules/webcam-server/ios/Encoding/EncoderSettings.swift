import Foundation
import VideoToolbox

enum EncoderSettings {
  /// Frames inside the encoder at once. More means it is falling behind; new
  /// frames are then skipped BEFORE encoding, which never damages the picture.
  static let maxPendingFrames = 4

  /// H.264 rather than HEVC: ffmpeg and every browser decode it without a
  /// hardware-specific path, and the bitrate difference is irrelevant over USB.
  static func apply(to session: VTCompressionSession, fps: Int, bitrate: Int) {
    let properties: [(CFString, CFTypeRef)] = [
      (kVTCompressionPropertyKey_RealTime, kCFBooleanTrue),
      (kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_High_AutoLevel),
      (kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse),  // B-frames add latency
      (kVTCompressionPropertyKey_ExpectedFrameRate, fps as CFNumber),
      (kVTCompressionPropertyKey_AverageBitRate, bitrate as CFNumber),
      // A new client asks for a keyframe, so this is only the safety net.
      (kVTCompressionPropertyKey_MaxKeyFrameInterval, fps as CFNumber),
      (kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration, 1 as CFNumber),
    ]
    for (key, value) in properties {
      let status = VTSessionSetProperty(session, key: key, value: value)
      // Not every chip has every property; the encoder works without them.
      if status != noErr { Log.warn("encoder property \(key) refused (\(status))") }
    }
  }
}
