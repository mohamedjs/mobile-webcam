#include <windows.h>
#include <mfapi.h>
#include <mfvirtualcamera.h>
#include <wrl/client.h>
#include <cstdio>
#include <cwchar>

#include "WebcamoGuids.h"

using Microsoft::WRL::ComPtr;

// Small helper executable bundled alongside WebcamoVCam.dll:
//   webcamo-vcam-ctl --hold       registers and holds the session-scoped virtual camera until stdin closes / Ctrl+C
//   webcamo-vcam-ctl --check      verifies MFCreateVirtualCamera is available on this Windows build
int wmain(int argc, wchar_t** argv) {
  const bool checkOnly = argc > 1 && wcscmp(argv[1], L"--check") == 0;

  HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  if (FAILED(hr)) {
    fwprintf(stderr, L"webcamo-vcam-ctl: CoInitializeEx failed (0x%08lx)\n", hr);
    return 1;
  }

  hr = MFStartup(MF_VERSION);
  if (FAILED(hr)) {
    fwprintf(stderr, L"webcamo-vcam-ctl: MFStartup failed (0x%08lx)\n", hr);
    CoUninitialize();
    return 1;
  }

  ComPtr<IMFVirtualCamera> cam;
  hr = MFCreateVirtualCamera(
    MFVirtualCameraType_SoftwareCameraSource,
    MFVirtualCameraLifetime_Session,
    MFVirtualCameraAccess_CurrentUser,
    kWebcamoFriendlyName,
    kWebcamoClsidString,
    nullptr,
    0,
    &cam
  );
  if (FAILED(hr)) {
    fwprintf(stderr, L"webcamo-vcam-ctl: MFCreateVirtualCamera failed (0x%08lx). Requires Windows 11 or Windows 10 22H2+.\n", hr);
    MFShutdown();
    CoUninitialize();
    return 2;
  }

  if (checkOnly) {
    wprintf(L"OK: MFCreateVirtualCamera available for %s (%s)\n", kWebcamoFriendlyName, kWebcamoClsidString);
    MFShutdown();
    CoUninitialize();
    return 0;
  }

  hr = cam->Start(nullptr);
  if (FAILED(hr)) {
    fwprintf(stderr, L"webcamo-vcam-ctl: IMFVirtualCamera::Start failed (0x%08lx)\n", hr);
    MFShutdown();
    CoUninitialize();
    return 3;
  }

  wprintf(L"READY: Webcamo virtual camera active\n");
  fflush(stdout);

  // Hold the session-scoped virtual camera alive while parent daemon keeps stdin open.
  char buf[16];
  while (fread(buf, 1, sizeof(buf), stdin) > 0) {
    // Wait for EOF from parent process.
  }

  cam->Stop();
  cam->Remove();
  MFShutdown();
  CoUninitialize();
  return 0;
}
