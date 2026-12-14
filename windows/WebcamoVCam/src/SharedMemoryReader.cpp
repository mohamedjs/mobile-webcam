#include "SharedMemoryReader.h"

#include <algorithm>
#include <cstring>

SharedMemoryReader::~SharedMemoryReader() {
  Close();
}

bool SharedMemoryReader::EnsureOpen() {
  if (view_ != nullptr) {
    return true;
  }
  mapping_ = OpenFileMappingW(FILE_MAP_READ, FALSE, kWebcamoSharedMemName);
  if (mapping_ == nullptr) {
    return false;
  }
  view_ = static_cast<const WebcamoSharedMemoryLayout*>(
    MapViewOfFile(mapping_, FILE_MAP_READ, 0, 0, sizeof(WebcamoSharedMemoryLayout))
  );
  if (view_ == nullptr) {
    CloseHandle(mapping_);
    mapping_ = nullptr;
    return false;
  }
  return true;
}

void SharedMemoryReader::Close() {
  if (view_ != nullptr) {
    UnmapViewOfFile(view_);
    view_ = nullptr;
  }
  if (mapping_ != nullptr) {
    CloseHandle(mapping_);
    mapping_ = nullptr;
  }
}

void SharedMemoryReader::FillStandbyNv12(
  uint32_t width,
  uint32_t height,
  uint8_t* dst,
  uint32_t dstBytes
) {
  const uint32_t yBytes = width * height;
  const uint32_t uvBytes = yBytes / 2;
  if (dstBytes < yBytes + uvBytes) {
    return;
  }
  // Obsidian dark luma (~#0A0B0E -> Y=18, neutral UV=128)
  std::memset(dst, 18, yBytes);
  std::memset(dst + yBytes, 128, uvBytes);
}

bool SharedMemoryReader::ReadNv12Frame(
  uint32_t targetWidth,
  uint32_t targetHeight,
  uint8_t* dst,
  uint32_t dstBytes,
  int64_t& outTimestampHns
) {
  const uint32_t required = (targetWidth * targetHeight * 3u) / 2u;
  if (dst == nullptr || dstBytes < required) {
    return false;
  }

  if (!EnsureOpen()) {
    FillStandbyNv12(targetWidth, targetHeight, dst, dstBytes);
    return false;
  }

  const WebcamoSharedHeader& hdr = view_->header;
  if (hdr.magic != kWebcamoShmMagic || hdr.version != kWebcamoShmVersion) {
    FillStandbyNv12(targetWidth, targetHeight, dst, dstBytes);
    return false;
  }

  // Lock-free snapshot check against torn reads (max 2 retries).
  for (int attempt = 0; attempt < 2; ++attempt) {
    const uint64_t seqBefore = hdr.sequence;
    MemoryBarrier();
    const uint32_t slot = hdr.activeSlot & 1u;
    const uint32_t srcWidth = hdr.width;
    const uint32_t srcHeight = hdr.height;
    const uint32_t frameBytes = hdr.frameBytes;
    const int64_t ts = hdr.timestampHns;

    if (seqBefore == 0 || srcWidth != targetWidth || srcHeight != targetHeight || frameBytes < required) {
      FillStandbyNv12(targetWidth, targetHeight, dst, dstBytes);
      return false;
    }

    std::memcpy(dst, view_->slots[slot], required);
    MemoryBarrier();
    if (hdr.sequence == seqBefore) {
      outTimestampHns = ts;
      return true;
    }
  }

  FillStandbyNv12(targetWidth, targetHeight, dst, dstBytes);
  return false;
}
