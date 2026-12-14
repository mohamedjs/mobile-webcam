cmake_minimum_required(VERSION 3.22)
project(WebcamoVCam LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT WIN32)
  message(FATAL_ERROR "WebcamoVCam requires Windows 10 SDK 10.0.22000+ (Media Foundation Virtual Camera API).")
endif()

add_compile_definitions(
  UNICODE
  _UNICODE
  WIN32_LEAN_AND_MEAN
  NOMINMAX
  _WIN32_WINNT=0x0A00
  NTDDI_VERSION=0x0A00000B
)

add_library(WebcamoVCam SHARED
  src/DllMain.cpp
  src/SharedMemoryReader.cpp
  src/WebcamoMediaSource.cpp
  src/WebcamoMediaStream.cpp
  WebcamoVCam.def
)

target_include_directories(WebcamoVCam PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/include
  ${CMAKE_CURRENT_SOURCE_DIR}/src
)

target_link_libraries(WebcamoVCam PRIVATE
  mf
  mfplat
  mfuuid
  mfsensorgroup
  ole32
  oleaut32
  advapi32
  shlwapi
)

set_target_properties(WebcamoVCam PROPERTIES
  OUTPUT_NAME "WebcamoVCam"
  WINDOWS_EXPORT_ALL_SYMBOLS OFF
)

add_executable(webcamo-vcam-ctl
  src/WebcamoVCamCtl.cpp
)

target_include_directories(webcamo-vcam-ctl PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/include
)

target_link_libraries(webcamo-vcam-ctl PRIVATE
  mfplat
  mfuuid
  mfsensorgroup
  ole32
)
