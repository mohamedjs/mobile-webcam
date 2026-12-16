package expo.modules.webcamserver

import expo.modules.webcamserver.capture.CameraFacts
import expo.modules.webcamserver.capture.LensDiscovery
import org.junit.Assert.assertEquals
import org.junit.Test

class LensDiscoveryTest {
  private fun back(id: String, focal: Double?, min: Double = 1.0, max: Double = 8.0, inner: List<Double> = emptyList()) =
    CameraFacts(id, false, focal, min, max, inner)
  private val selfie = CameraFacts("1", true, 22.0, 1.0, 8.0)

  private fun ids(vararg cameras: CameraFacts) =
    LensDiscovery.pickLenses(cameras.toList()).associate { it.id to it.cameraId }

  @Test fun `lenses are named by what they see, not by their order`() {
    // A macro camera with the main lens's view is listed second, tele before ultra wide.
    val found = ids(back("0", 24.0), selfie, back("2", 26.0), back("3", 72.0), back("4", 13.0))
    assertEquals(mapOf("back-wide" to "0", "back-ultrawide" to "4", "back-tele" to "3", "front" to "1"), found)
  }

  @Test fun `one camera that hides its lenses behind the zoom`() {
    val lenses = LensDiscovery.pickLenses(listOf(back("0", 24.0, 0.5, 30.0, listOf(12.0, 24.0, 84.0)), selfie)).associateBy { it.id }
    val wide = lenses.getValue("back-ultrawide")
    assertEquals("0", wide.cameraId)
    assertEquals(0.5, wide.baseZoom, 0.0)
    assertEquals(2.0, wide.maxZoom, 0.0)
    assertEquals("0.5x Ultra Wide", wide.label)
    val tele = lenses.getValue("back-tele")
    assertEquals(3.5, tele.baseZoom, 0.001)
    assertEquals("3.5x Telephoto", tele.label)
    assertEquals(1.0, lenses.getValue("back-wide").baseZoom, 0.0)
  }

  @Test fun `a phone with one lens offers one lens`() {
    assertEquals(setOf("back-wide", "front"), ids(back("0", 26.0), selfie).keys)
    assertEquals(setOf("back-wide"), ids(back("0", null), back("2", null)).keys)
  }

  @Test fun `frame durations become the rate people know`() {
    assertEquals(60, LensDiscovery.fpsFromDuration(16_666_667))
    assertEquals(30, LensDiscovery.fpsFromDuration(33_333_334))
    assertEquals(120, LensDiscovery.fpsFromDuration(8_333_333))
    assertEquals(24, LensDiscovery.fpsFromDuration(41_666_667))
    assertEquals(45, LensDiscovery.fpsFromDuration(22_000_000))
  }
}
