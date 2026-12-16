// Helper next to WebcamoVCam.dll:
//   --register / --unregister   the camera driver, for the installer (administrator)
//   --check                     can this computer have the camera?
//   --hold                      the camera exists until stdin closes
//   --probe [WxH[@fps]] [n]     open the camera like a call does, read n frames
#include <windows.h>
#include <mfapi.h>
#include <mferror.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <mfvirtualcamera.h>
#include <wrl/client.h>
#include <cstdio>
#include <cwchar>
#include <string>

#include "WebcamoGuids.h"

using Microsoft::WRL::ComPtr;

namespace {

constexpr DWORD kFirstWindows11Build = 22000;

int Fail(const wchar_t* what, HRESULT hr, int code) {
  fwprintf(stderr, L"%s (0x%08lx)\n", what, static_cast<unsigned long>(hr));
  return code;
}

DWORD WindowsBuild() {
  // GetVersionEx lies to programs without a manifest.
  using Fn = LONG(WINAPI*)(OSVERSIONINFOW*);
  const auto fn = reinterpret_cast<Fn>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion"));
  OSVERSIONINFOW v{sizeof v};
  return fn != nullptr && fn(&v) == 0 ? v.dwBuildNumber : 0;
}

std::wstring DriverPath() {
  wchar_t path[MAX_PATH] = {};
  GetModuleFileNameW(nullptr, path, MAX_PATH);
  std::wstring p(path);
  return p.substr(0, p.find_last_of(L'\\') + 1) + L"WebcamoVCam.dll";
}

int Register(bool on) {
  const HMODULE dll = LoadLibraryW(DriverPath().c_str());
  if (dll == nullptr) return Fail(L"WebcamoVCam.dll cannot be loaded", HRESULT_FROM_WIN32(GetLastError()), 1);
  const auto fn = reinterpret_cast<HRESULT(STDAPICALLTYPE*)()>(GetProcAddress(dll, on ? "DllRegisterServer" : "DllUnregisterServer"));
  const HRESULT hr = fn ? fn() : E_NOINTERFACE;
  if (FAILED(hr)) return Fail(L"Registration failed; run as administrator", hr, 1);
  return 0;
}

bool Registered() {
  const std::wstring key = std::wstring(L"Software\\Classes\\CLSID\\") + kWebcamoClsidString + L"\\InprocServer32";
  wchar_t path[MAX_PATH] = {};
  DWORD size = sizeof path;
  return RegGetValueW(HKEY_LOCAL_MACHINE, key.c_str(), nullptr, RRF_RT_REG_SZ, nullptr, path, &size) == ERROR_SUCCESS
    && GetFileAttributesW(path) != INVALID_FILE_ATTRIBUTES;
}

// Says why in words a user can act on: the dashboard shows this line.
int Check() {
  if (WindowsBuild() < kFirstWindows11Build) {
    fwprintf(stderr, L"The Webcamo camera needs Windows 11. This is Windows build %lu.\n", WindowsBuild());
    return 2;
  }
  if (!Registered()) {
    fwprintf(stderr, L"The Webcamo camera driver is not installed. Install Webcamo again.\n");
    return 4;
  }
  return 0;
}

int Hold() {
  if (const int rc = Check()) return rc;
  ComPtr<IMFVirtualCamera> camera;
  HRESULT hr = MFCreateVirtualCamera(MFVirtualCameraType_SoftwareCameraSource, MFVirtualCameraLifetime_Session,
                                     MFVirtualCameraAccess_CurrentUser, kWebcamoFriendlyName, kWebcamoClsidString,
                                     nullptr, 0, &camera);
  if (FAILED(hr)) return Fail(L"Windows refused to create the Webcamo camera", hr, 3);
  hr = camera->Start(nullptr);
  if (FAILED(hr)) {
    camera->Remove();
    if (hr == E_ACCESSDENIED) {
      return Fail(L"Windows blocks cameras for apps. Open Settings > Privacy & security > Camera and turn on "
                  L"camera access and \"Let desktop apps access your camera\"", hr, 3);
    }
    return Fail(L"Windows could not start the Webcamo camera", hr, 3);
  }
  wprintf(L"READY\n");
  fflush(stdout);

  char buf[64];
  while (fread(buf, 1, sizeof buf, stdin) > 0) {}
  camera->Remove();
  camera->Shutdown();
  return 0;
}

int Probe(UINT32 width, UINT32 height, UINT32 fps, int count) {
  ComPtr<IMFAttributes> want;
  HRESULT hr = MFCreateAttributes(&want, 1);
  if (SUCCEEDED(hr)) hr = want->SetGUID(MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE, MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID);
  IMFActivate** found = nullptr;
  UINT32 n = 0;
  if (SUCCEEDED(hr)) hr = MFEnumDeviceSources(want.Get(), &found, &n);
  if (FAILED(hr)) return Fail(L"Cameras cannot be listed", hr, 1);
  ComPtr<IMFActivate> device;
  for (UINT32 i = 0; i < n; ++i) {
    wchar_t* name = nullptr;
    UINT32 len = 0;
    if (SUCCEEDED(found[i]->GetAllocatedString(MF_DEVSOURCE_ATTRIBUTE_FRIENDLY_NAME, &name, &len))) {
      wprintf(L"camera: %s\n", name);
      if (wcsstr(name, kWebcamoFriendlyName) == name) device = found[i];
      CoTaskMemFree(name);
    }
    found[i]->Release();
  }
  CoTaskMemFree(found);
  if (!device) return Fail(L"No camera called Webcamo", MF_E_NOT_FOUND, 5);

  ComPtr<IMFMediaSource> source;
  hr = device->ActivateObject(IID_PPV_ARGS(&source));
  if (FAILED(hr)) return Fail(L"The camera does not open", hr, 6);
  ComPtr<IMFSourceReader> reader;
  hr = MFCreateSourceReaderFromMediaSource(source.Get(), nullptr, &reader);
  if (FAILED(hr)) return Fail(L"The camera cannot be read", hr, 6);

  const DWORD video = static_cast<DWORD>(MF_SOURCE_READER_FIRST_VIDEO_STREAM);
  ComPtr<IMFMediaType> chosen;
  for (DWORD i = 0;; ++i) {
    ComPtr<IMFMediaType> t;
    if (FAILED(reader->GetNativeMediaType(video, i, &t))) break;
    UINT32 w = 0, h = 0, num = 0, den = 1;
    GUID sub{};
    MFGetAttributeSize(t.Get(), MF_MT_FRAME_SIZE, &w, &h);
    MFGetAttributeRatio(t.Get(), MF_MT_FRAME_RATE, &num, &den);
    t->GetGUID(MF_MT_SUBTYPE, &sub);
    wprintf(L"mode %lu: %ux%u@%u %.4hs\n", i, w, h, num / (den ? den : 1), reinterpret_cast<const char*>(&sub.Data1));
    if (!chosen && sub == MFVideoFormat_NV12 && (width == 0 || (w == width && h == height && (fps == 0 || num / den == fps)))) {
      chosen = t;
      width = w;
      height = h;
    }
  }
  if (!chosen) return Fail(L"The camera does not offer this mode", MF_E_INVALIDMEDIATYPE, 7);
  hr = reader->SetCurrentMediaType(video, nullptr, chosen.Get());
  if (FAILED(hr)) return Fail(L"The camera refuses this mode", hr, 7);

  LARGE_INTEGER freq, first{}, now{};
  QueryPerformanceFrequency(&freq);
  int frames = 0;
  while (frames < count) {
    DWORD flags = 0;
    LONGLONG time = 0;
    ComPtr<IMFSample> sample;
    hr = reader->ReadSample(video, 0, nullptr, &flags, &time, &sample);
    if (FAILED(hr) || (flags & MF_SOURCE_READERF_ERROR)) return Fail(L"The camera stopped", hr, 8);
    if (!sample) continue;
    QueryPerformanceCounter(&now);
    if (frames++ == 0) first = now;
    ComPtr<IMFMediaBuffer> buffer;
    BYTE* data = nullptr;
    DWORD length = 0;
    if (FAILED(sample->ConvertToContiguousBuffer(&buffer)) || FAILED(buffer->Lock(&data, nullptr, &length))) continue;
    const DWORD luma = width * height;
    const double age = (MFGetSystemTime() - time) / 10'000.0;
    if (length >= luma * 3 / 2) {
      const BYTE* uv = data + luma + (height / 4) * width + (width / 2 & ~1u);
      wprintf(L"frame %d ms=%.1f age=%.1f size=%ux%u bytes=%lu topLeft=%u center=%u u=%u v=%u\n", frames,
              (now.QuadPart - first.QuadPart) * 1000.0 / freq.QuadPart, age, width, height, length,
              data[0], data[(height / 2) * width + width / 2], uv[0], uv[1]);
    }
    buffer->Unlock();
  }
  source->Shutdown();
  if (frames > 1) wprintf(L"rate=%.1f\n", (frames - 1) * static_cast<double>(freq.QuadPart) / (now.QuadPart - first.QuadPart));
  return 0;
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
  const std::wstring cmd = argc > 1 ? argv[1] : L"";
  if (cmd == L"--register") return Register(true);
  if (cmd == L"--unregister") return Register(false);
  if (cmd == L"--check") {
    const int rc = Check();
    if (rc == 0) wprintf(L"OK\n");
    return rc;
  }
  if (cmd != L"--hold" && cmd != L"--probe") {
    fwprintf(stderr, L"webcamo-vcam-ctl --register | --unregister | --check | --hold | --probe [WxH[@fps]] [frames]\n");
    return 64;
  }

  HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  if (SUCCEEDED(hr)) hr = MFStartup(MF_VERSION);
  if (FAILED(hr)) return Fail(L"Windows media components are missing", hr, 1);
  int rc;
  if (cmd == L"--hold") {
    rc = Hold();
  } else {
    UINT32 w = 0, h = 0, fps = 0;
    if (argc > 2) swscanf_s(argv[2], L"%ux%u@%u", &w, &h, &fps);
    rc = Probe(w, h, fps, argc > 3 ? _wtoi(argv[3]) : 30);
  }
  fflush(stdout);
  MFShutdown();
  CoUninitialize();
  return rc;
}
