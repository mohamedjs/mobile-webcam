import AVFoundation

// MARK: - Sample buffers

extension CaptureSessionController: AVCaptureVideoDataOutputSampleBufferDelegate {
  func captureOutput(
    _ output: AVCaptureOutput,
    didOutput sampleBuffer: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    if activeProfile == "mjpeg" {
      guard let pixels = CMSampleBufferGetImageBuffer(sampleBuffer),
            let jpeg = mjpeg.encode(pixels, mirror: settings.mirror) else { return }
      Telemetry.shared.recordFrame()
      Telemetry.shared.recordBytes(jpeg.count)
      delegate?.capture(self, didProduceJPEG: jpeg)
      return
    }

    // Tier 3 blur: only when native Cinematic/depth is not in play.
    if settings.blurFallback.enabled,
       depthOutputIsIdle,
       let pixels = CMSampleBufferGetImageBuffer(sampleBuffer),
       let blurred = blur.renderWithSegmentation(
        image: pixels, intensity: settings.blurFallback.intensity),
       let replaced = sampleBuffer.replacingImageBuffer(with: blurred) {
      writer.append(video: replaced)
      return
    }

    writer.append(video: sampleBuffer)
  }

  func captureOutput(
    _ output: AVCaptureOutput,
    didDrop sampleBuffer: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    Telemetry.shared.recordDroppedFrame()
  }

  private var depthOutputIsIdle: Bool { true }
}

// MARK: - Depth (tier 2)

extension CaptureSessionController: AVCaptureDataOutputSynchronizerDelegate {
  func dataOutputSynchronizer(
    _ synchronizer: AVCaptureDataOutputSynchronizer,
    didOutput collection: AVCaptureSynchronizedDataCollection
  ) {
    guard let videoOutput,
          let depthOutput,
          let videoData = collection.synchronizedData(for: videoOutput)
            as? AVCaptureSynchronizedSampleBufferData,
          !videoData.sampleBufferWasDropped else { return }

    let sample = videoData.sampleBuffer

    guard settings.blurFallback.enabled,
          let depthData = collection.synchronizedData(for: depthOutput)
            as? AVCaptureSynchronizedDepthData,
          !depthData.depthDataWasDropped,
          let pixels = CMSampleBufferGetImageBuffer(sample),
          let blurred = blur.renderWithDepth(
            image: pixels,
            depth: depthData.depthData,
            intensity: settings.blurFallback.intensity),
          let replaced = sample.replacingImageBuffer(with: blurred) else {
      writer.append(video: sample)
      return
    }

    writer.append(video: replaced)
  }
}

// MARK: - Writer output

extension CaptureSessionController: FragmentedMP4WriterDelegate {
  func writer(
    _ writer: FragmentedMP4Writer,
    didProduce data: Data,
    isInitializationSegment: Bool
  ) {
    delegate?.capture(self, didProduceSegment: data, isInit: isInitializationSegment)
  }

  func writer(_ writer: FragmentedMP4Writer, didFailWith error: Error) {
    recoverWriter(after: error)
  }
}

// MARK: - Helpers

extension CMSampleBuffer {
  /// Rewraps a sample buffer around a new image buffer, preserving timing.
  func replacingImageBuffer(with pixelBuffer: CVPixelBuffer) -> CMSampleBuffer? {
    var timing = CMSampleTimingInfo()
    guard CMSampleBufferGetSampleTimingInfo(self, at: 0, timingInfoOut: &timing) == noErr
    else { return nil }

    var formatDescription: CMFormatDescription?
    guard CMVideoFormatDescriptionCreateForImageBuffer(
      allocator: kCFAllocatorDefault,
      imageBuffer: pixelBuffer,
      formatDescriptionOut: &formatDescription) == noErr,
      let formatDescription else { return nil }

    var output: CMSampleBuffer?
    guard CMSampleBufferCreateReadyWithImageBuffer(
      allocator: kCFAllocatorDefault,
      imageBuffer: pixelBuffer,
      formatDescription: formatDescription,
      sampleTiming: &timing,
      sampleBufferOut: &output) == noErr else { return nil }

    return output
  }
}
