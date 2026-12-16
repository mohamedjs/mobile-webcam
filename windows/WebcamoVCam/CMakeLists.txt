cmake_minimum_required(VERSION 3.22)
project(WebcamoVCam LANGUAGES CXX)

if(NOT WIN32)
  message(FATAL_ERROR "The Webcamo camera driver builds on Windows only (Windows 11 SDK, 10.0.22000+).")
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
# Windows services load the DLL; they must not need a Visual C++ runtime.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

set(FEED ${CMAKE_CURRENT_SOURCE_DIR}/../../native/framefeed)
include_directories(include ${FEED})
add_compile_definitions(UNICODE _UNICODE WIN32_LEAN_AND_MEAN NOMINMAX _WIN32_WINNT=0x0A00 NTDDI_VERSION=0x0A00000B)
add_compile_options(/W4 /EHsc /utf-8)

add_library(WebcamoVCam SHARED
  src/DllMain.cpp src/MediaSource.cpp src/MediaStream.cpp ${FEED}/framefeed.cpp WebcamoVCam.def)
target_link_libraries(WebcamoVCam PRIVATE mf mfplat mfuuid ole32 advapi32 shlwapi ws2_32)

add_executable(webcamo-vcam-ctl src/WebcamoVCamCtl.cpp)
target_link_libraries(webcamo-vcam-ctl PRIVATE mf mfplat mfreadwrite mfuuid mfsensorgroup ole32 advapi32)

# Test tool, not shipped: the feed reader without the camera around it.
add_executable(feed-dump ${FEED}/feed-dump.cpp ${FEED}/framefeed.cpp)
target_link_libraries(feed-dump PRIVATE ws2_32)
