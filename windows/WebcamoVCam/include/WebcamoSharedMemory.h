#pragma once

#include <cstdint>

// Cross-process named shared memory ring buffer written by the Webcamo desktop pipeline
// and read by WebcamoVCam.dll inside Windows Frame Server.
//
// Pixel format: NV12 (width * height * 3 / 2 bytes per frame).
// Double-buffered so the writer fills the inactive slot while the reader copies the
// committed slot without blocking.
static constexpr wchar_t kWebcamoSharedMemName[] = L"Local\\WebcamoFrameRing";
static constexpr wchar_t kWebcamoFrameEventName[] = L"Local\\WebcamoFrameEvent";

static constexpr uint32_t kWebcamoShmMagic = 0x5743414Du; // 'WCAM'
static constexpr uint32_t kWebcamoShmVersion = 1u;
static constexpr uint32_t kWebcamoMaxWidth = 3840u;
static constexpr uint32_t kWebcamoMaxHeight = 2160u;
static constexpr uint32_t kWebcamoMaxNv12Bytes = (kWebcamoMaxWidth * kWebcamoMaxHeight * 3u) / 2u;

enum class WebcamoPixelFormat : uint32_t {
  NV12 = 1,
};

#pragma pack(push, 8)
struct WebcamoSharedHeader {
  uint32_t magic;
  uint32_t version;
  volatile uint32_t activeSlot;     // 0 or 1
  volatile uint64_t sequence;       // monotonically increasing frame counter
  uint32_t width;
  uint32_t height;
  uint32_t fpsNum;
  uint32_t fpsDen;
  uint32_t pixelFormat;             // WebcamoPixelFormat
  uint32_t frameBytes;              // valid byte length in active slot
  int64_t timestampHns;             // 100-nanosecond Media Foundation timestamp
};

struct WebcamoSharedMemoryLayout {
  WebcamoSharedHeader header;
  uint8_t slots[2][kWebcamoMaxNv12Bytes];
};
#pragma pack(pop)
