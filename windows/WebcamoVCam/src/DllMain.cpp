#include <windows.h>
#include <mfapi.h>
#include <mfvirtualcamera.h>
#include <shlwapi.h>
#include <wrl/client.h>
#include <atomic>
#include <string>

#include "WebcamoGuids.h"
#include "WebcamoMediaSource.h"

using Microsoft::WRL::ComPtr;

namespace {
HMODULE g_module = nullptr;
std::atomic<ULONG> g_serverLocks{ 0 };

class WebcamoClassFactory final : public IClassFactory {
public:
  ULONG STDMETHODCALLTYPE AddRef() override { return ++refCount_; }
  ULONG STDMETHODCALLTYPE Release() override {
    const ULONG c = --refCount_;
    if (c == 0) delete this;
    return c;
  }
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_IClassFactory) {
      *ppv = static_cast<IClassFactory*>(this);
      AddRef();
      return S_OK;
    }
    *ppv = nullptr;
    return E_NOINTERFACE;
  }
  HRESULT STDMETHODCALLTYPE CreateInstance(IUnknown* pUnkOuter, REFIID riid, void** ppv) override {
    if (pUnkOuter != nullptr) return CLASS_E_NOAGGREGATION;
    ComPtr<WebcamoMediaSource> src;
    src.Attach(new WebcamoMediaSource());
    HRESULT hr = src->Initialize();
    if (FAILED(hr)) return hr;
    return src->QueryInterface(riid, ppv);
  }
  HRESULT STDMETHODCALLTYPE LockServer(BOOL fLock) override {
    if (fLock) ++g_serverLocks;
    else --g_serverLocks;
    return S_OK;
  }

private:
  std::atomic<ULONG> refCount_{ 1 };
};

HRESULT RegisterComClsid(HKEY rootKey) {
  wchar_t modulePath[MAX_PATH] = {};
  if (GetModuleFileNameW(g_module, modulePath, MAX_PATH) == 0) {
    return HRESULT_FROM_WIN32(GetLastError());
  }

  const std::wstring clsidSubkey = std::wstring(L"Software\\Classes\\CLSID\\") + kWebcamoClsidString;
  const std::wstring inprocSubkey = clsidSubkey + L"\\InprocServer32";

  HKEY hKey = nullptr;
  LONG rc = RegCreateKeyExW(rootKey, clsidSubkey.c_str(), 0, nullptr, 0, KEY_WRITE, nullptr, &hKey, nullptr);
  if (rc != ERROR_SUCCESS) return HRESULT_FROM_WIN32(rc);
  RegSetValueExW(
    hKey,
    nullptr,
    0,
    REG_SZ,
    reinterpret_cast<const BYTE*>(kWebcamoFriendlyName),
    static_cast<DWORD>((wcslen(kWebcamoFriendlyName) + 1) * sizeof(wchar_t))
  );
  RegCloseKey(hKey);

  rc = RegCreateKeyExW(rootKey, inprocSubkey.c_str(), 0, nullptr, 0, KEY_WRITE, nullptr, &hKey, nullptr);
  if (rc != ERROR_SUCCESS) return HRESULT_FROM_WIN32(rc);
  RegSetValueExW(
    hKey,
    nullptr,
    0,
    REG_SZ,
    reinterpret_cast<const BYTE*>(modulePath),
    static_cast<DWORD>((wcslen(modulePath) + 1) * sizeof(wchar_t))
  );
  constexpr wchar_t kThreadingModel[] = L"Both";
  RegSetValueExW(
    hKey,
    L"ThreadingModel",
    0,
    REG_SZ,
    reinterpret_cast<const BYTE*>(kThreadingModel),
    sizeof(kThreadingModel)
  );
  RegCloseKey(hKey);
  return S_OK;
}

HRESULT UnregisterComClsid(HKEY rootKey) {
  const std::wstring clsidSubkey = std::wstring(L"Software\\Classes\\CLSID\\") + kWebcamoClsidString;
  const LONG rc = SHDeleteKeyW(rootKey, clsidSubkey.c_str());
  if (rc == ERROR_FILE_NOT_FOUND || rc == ERROR_SUCCESS) return S_OK;
  return HRESULT_FROM_WIN32(rc);
}
} // namespace

BOOL APIENTRY DllMain(HMODULE hModule, DWORD ulReason, LPVOID) {
  if (ulReason == DLL_PROCESS_ATTACH) {
    g_module = hModule;
    DisableThreadLibraryCalls(hModule);
  }
  return TRUE;
}

extern "C" HRESULT STDMETHODCALLTYPE DllGetClassObject(REFCLSID rclsid, REFIID riid, LPVOID* ppv) {
  if (rclsid != CLSID_WebcamoMediaSource) return CLASS_E_CLASSNOTAVAILABLE;
  ComPtr<WebcamoClassFactory> factory;
  factory.Attach(new WebcamoClassFactory());
  return factory->QueryInterface(riid, ppv);
}

extern "C" HRESULT STDMETHODCALLTYPE DllCanUnloadNow() {
  return g_serverLocks.load() == 0 ? S_OK : S_FALSE;
}

extern "C" HRESULT STDMETHODCALLTYPE DllRegisterServer() {
  return RegisterComClsid(HKEY_LOCAL_MACHINE);
}

extern "C" HRESULT STDMETHODCALLTYPE DllUnregisterServer() {
  return UnregisterComClsid(HKEY_LOCAL_MACHINE);
}

// Supports per-user HKCU registration without UAC elevation:
//   regsvr32 /s /n /i:user WebcamoVCam.dll
//   regsvr32 /s /u /n /i:user WebcamoVCam.dll
extern "C" HRESULT STDMETHODCALLTYPE DllInstall(BOOL bInstall, PCWSTR pszCmdLine) {
  const bool perUser = pszCmdLine != nullptr && _wcsicmp(pszCmdLine, L"user") == 0;
  HKEY root = perUser ? HKEY_CURRENT_USER : HKEY_LOCAL_MACHINE;
  return bInstall ? RegisterComClsid(root) : UnregisterComClsid(root);
}

extern "C" HRESULT STDMETHODCALLTYPE WebcamoRegisterVirtualCamera(IMFVirtualCamera** outCamera) {
  if (outCamera == nullptr) return E_POINTER;
  ComPtr<IMFVirtualCamera> cam;
  HRESULT hr = MFCreateVirtualCamera(
    MFVirtualCameraType_SoftwareCameraSource,
    MFVirtualCameraLifetime_Session,
    MFVirtualCameraAccess_CurrentUser,
    kWebcamoFriendlyName,
    kWebcamoClsidString,
    nullptr,
    0,
    &cam
  );
  if (FAILED(hr)) return hr;
  hr = cam->Start(nullptr);
  if (FAILED(hr)) return hr;
  *outCamera = cam.Detach();
  return S_OK;
}

extern "C" HRESULT STDMETHODCALLTYPE WebcamoUnregisterVirtualCamera(IMFVirtualCamera* camera) {
  if (camera == nullptr) return S_OK;
  camera->Stop();
  return camera->Remove();
}
