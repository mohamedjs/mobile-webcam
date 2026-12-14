#pragma once

#include <windows.h>
#include <cstdint>
#include <vector>
#include "WebcamoSharedMemory.h"

class SharedMemoryReader {
public:
  SharedMemoryReader() = default;
  ~SharedMemoryReader();

  SharedMemoryReader(const SharedMemoryReader&) = delete;
  SharedMemoryReader& operator=(const SharedMemoryReader&) = delete;

  bool EnsureOpen();
  void Close();

  // Reads the latest NV12 frame matching targetWidth x targetHeight into dst.
  // Returns true if a fresh frame was read from shared memory; if the desktop
  // daemon is not currently streaming or dimensions differ, fills dst with a
  // solid Obsidian dark NV12 standby frame and returns false.
  bool ReadNv12Frame(
    uint32_t targetWidth,
    uint32_t targetHeight,
    uint8_t* dst,
    uint32_t dstBytes,
    int64_t& outTimestampHns
  );

  static void FillStandbyNv12(uint32_t width, uint32_t height, uint8_t* dst, uint32_t dstBytes);

private:
  HANDLE mapping_ = nullptr;
  const WebcamoSharedMemoryLayout* view_ = nullptr;
};
