package expo.modules.webcamserver.encoding

import android.media.MediaFormat
import android.os.Build

object EncoderSettings {
  const val MIME_VIDEO = MediaFormat.MIMETYPE_VIDEO_AVC

  fun videoFormat(width: Int, height: Int, fps: Int, bitrate: Int, limitFps: Boolean = false): MediaFormat {
    return MediaFormat.createVideoFormat(MIME_VIDEO, width, height).apply {
      setInteger(MediaFormat.KEY_COLOR_FORMAT, android.media.MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
      setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
      setInteger(MediaFormat.KEY_FRAME_RATE, fps)
      setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1) // 1 second GOP
      setInteger(MediaFormat.KEY_PRIORITY, 0) // realtime
      // A 24 fps setting on a camera that only runs at 30.
      if (limitFps && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        setFloat(MediaFormat.KEY_MAX_FPS_TO_ENCODER, fps.toFloat())
      }
      // Minimal latency
      try {
        setInteger(MediaFormat.KEY_LATENCY, 1)
      } catch (_: Exception) {}
    }
  }
}
