package expo.modules.webcamserver.capture

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.MediaCodec
import android.media.MediaCodecList
import android.os.Build
import android.util.Size
import expo.modules.webcamserver.encoding.EncoderSettings
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sqrt

data class LensInfo(
  val id: String,
  val label: String,
  val position: String,
  val cameraId: String,
  val minZoom: Double,
  val maxZoom: Double,
  /**
   * Camera zoom ratio that zoom 1.0 of this lens means. Not 1 when the phone
   * hides its lenses behind one camera and picks them by zoom.
   */
  val baseZoom: Double = 1.0
) {
  fun toMap(): Map<String, Any> {
    return mapOf(
      "id" to id,
      "label" to label,
      "position" to position,
      "minZoom" to minZoom,
      "maxZoom" to maxZoom
    )
  }
}

/** What matters about one camera, without Android types, so tests can make them up. */
data class CameraFacts(
  val id: String,
  val front: Boolean,
  /** Focal length as on a 35 mm camera: small = wide. Null if not reported. */
  val focal35: Double?,
  val minZoomRatio: Double,
  val maxZoomRatio: Double,
  /** The same for the lenses a logical camera switches between. */
  val innerFocals35: List<Double> = emptyList()
)

object LensDiscovery {

  fun discover(context: Context?): List<LensInfo> {
    val manager = context?.getSystemService(Context.CAMERA_SERVICE) as? CameraManager ?: return emptyList()
    val facts = try {
      manager.cameraIdList.mapNotNull { id -> try { facts(manager, id) } catch (_: Exception) { null } }
    } catch (_: Exception) {
      emptyList()
    }
    return pickLenses(facts)
  }

  /**
   * Names the lenses by what they see, not by their position in the list: many
   * phones list a depth or macro camera second.
   */
  fun pickLenses(cameras: List<CameraFacts>): List<LensInfo> {
    val lenses = mutableListOf<LensInfo>()
    val back = cameras.filter { !it.front }
    // Android: the first camera facing a direction is the main one.
    back.firstOrNull()?.let { main ->
      lenses.add(LensInfo("back-wide", "1x Wide", "back", main.id, 1.0, main.maxZoomRatio.coerceIn(1.0, 8.0)))

      fun times(focal: Double?) = if (focal != null && main.focal35 != null) focal / main.focal35 else null
      val others = back.drop(1).mapNotNull { c -> times(c.focal35)?.let { it to c } }

      // A camera of its own is better than a zoom position: no switching by light.
      val wideCamera = others.filter { it.first < WIDER }.minByOrNull { it.first }
      if (wideCamera != null) {
        val (ratio, c) = wideCamera
        lenses.add(LensInfo("back-ultrawide", "${short(ratio)}x Ultra Wide", "back", c.id, 1.0, c.maxZoomRatio.coerceIn(1.0, 4.0)))
      } else if (main.minZoomRatio < WIDER) {
        val base = main.minZoomRatio
        lenses.add(LensInfo("back-ultrawide", "${short(base)}x Ultra Wide", "back", main.id, 1.0, 1.0 / base, base))
      }

      val teleCamera = others.filter { it.first > LONGER }.maxByOrNull { it.first }
      val teleInside = main.innerFocals35.mapNotNull { times(it) }
        .filter { it > LONGER && it < main.maxZoomRatio }.maxOrNull()
      if (teleCamera != null) {
        val (ratio, c) = teleCamera
        lenses.add(LensInfo("back-tele", "${short(ratio)}x Telephoto", "back", c.id, 1.0, c.maxZoomRatio.coerceIn(1.0, 8.0)))
      } else if (teleInside != null) {
        lenses.add(LensInfo("back-tele", "${short(teleInside)}x Telephoto", "back", main.id, 1.0,
          (main.maxZoomRatio / teleInside).coerceIn(1.0, 8.0), teleInside))
      }
    }
    cameras.firstOrNull { it.front }?.let { c ->
      lenses.add(LensInfo("front", "Front", "front", c.id, 1.0, c.maxZoomRatio.coerceIn(1.0, 4.0)))
    }
    return lenses
  }

  private const val WIDER = 0.8
  private const val LONGER = 1.5

  private fun short(ratio: Double): String {
    val tenths = (ratio * 10).roundToInt()
    return if (tenths % 10 == 0) "${tenths / 10}" else "${tenths / 10}.${tenths % 10}"
  }

  private fun facts(manager: CameraManager, id: String): CameraFacts? {
    val chars = manager.getCameraCharacteristics(id)
    val facing = chars.get(CameraCharacteristics.LENS_FACING)
    if (facing != CameraCharacteristics.LENS_FACING_FRONT && facing != CameraCharacteristics.LENS_FACING_BACK) return null
    // Depth and other helper cameras give no video.
    val capabilities = chars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES) ?: IntArray(0)
    if (!capabilities.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_BACKWARD_COMPATIBLE)) return null
    if (modes(chars).isEmpty()) return null

    val range = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) chars.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE) else null
    val digital = chars.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM)?.toDouble() ?: 1.0
    val inner = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      chars.physicalCameraIds.mapNotNull { p ->
        try { focal35(manager.getCameraCharacteristics(p)) } catch (_: Exception) { null }
      }
    } else emptyList()
    return CameraFacts(
      id = id,
      front = facing == CameraCharacteristics.LENS_FACING_FRONT,
      focal35 = focal35(chars),
      minZoomRatio = range?.lower?.toDouble() ?: 1.0,
      maxZoomRatio = range?.upper?.toDouble() ?: digital,
      innerFocals35 = inner
    )
  }

  private fun focal35(chars: CameraCharacteristics): Double? {
    val focal = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull() ?: return null
    val sensor = chars.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE) ?: return null
    val diagonal = hypot(sensor.width.toDouble(), sensor.height.toDouble())
    return if (diagonal > 0 && focal > 0) focal * sqrt(36.0 * 36.0 + 24.0 * 24.0) / diagonal else null
  }

  // MARK: - Sizes

  private val targetSizes = listOf(Size(1280, 720), Size(1920, 1080), Size(3840, 2160))

  /**
   * Sizes this camera and the encoder can both do, with the real frame-rate
   * limit of each. The dashboard only offers what is returned here. Rates that
   * need Android's separate high-speed mode are not in these lists: this app
   * does not use that mode.
   */
  fun resolutions(context: Context?, cameraId: String?): List<Map<String, Any>> {
    val manager = context?.getSystemService(Context.CAMERA_SERVICE) as? CameraManager ?: return emptyList()
    if (cameraId == null) return emptyList()
    return try {
      modes(manager.getCameraCharacteristics(cameraId))
    } catch (_: Exception) {
      emptyList()
    }
  }

  private fun modes(chars: CameraCharacteristics): List<Map<String, Any>> {
    val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP) ?: return emptyList()
    val sizes = map.getOutputSizes(MediaCodec::class.java)?.toSet() ?: emptySet()
    val aeMax = chars.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)?.maxOfOrNull { it.upper } ?: 30
    return targetSizes.filter { it in sizes }.mapNotNull { size ->
      val duration = try { map.getOutputMinFrameDuration(MediaCodec::class.java, size) } catch (_: Exception) { 0L }
      val encoder = encoderMaxFps(size.width, size.height)
      val maxFps = minOf(fpsFromDuration(duration), aeMax, encoder)
      if (maxFps < 15) null else mapOf("width" to size.width, "height" to size.height, "maxFps" to maxFps)
    }
  }

  /**
   * 60 fps is reported as 16 666 667 ns, which divides to 59.99: rounding down
   * made the phone refuse its own best rate.
   */
  fun fpsFromDuration(ns: Long): Int = if (ns > 0) (1e9 / ns + 0.05).toInt() else 30

  /** 0 when this phone's H.264 encoder cannot do the size at all. */
  private fun encoderMaxFps(width: Int, height: Int): Int = encoderLimits.getOrPut(width to height) {
    try {
      MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
        .filter { it.isEncoder && it.supportedTypes.any { t -> t.equals(EncoderSettings.MIME_VIDEO, true) } }
        .mapNotNull { it.getCapabilitiesForType(EncoderSettings.MIME_VIDEO).videoCapabilities }
        .filter { it.isSizeSupported(width, height) }
        .maxOfOrNull { (it.getSupportedFrameRatesFor(width, height).upper + 0.05).toInt() } ?: 0
    } catch (_: Exception) {
      30
    }
  }
  private val encoderLimits = java.util.concurrent.ConcurrentHashMap<Pair<Int, Int>, Int>()
}
