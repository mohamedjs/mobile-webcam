#include <windows.h>
#include <shlwapi.h>
#include <wrl.h>
#include <string>

#include "Activate.h"
#include "WebcamoGuids.h"

namespace {

HMODULE g_module = nullptr;

class Factory final
  : public Microsoft::WRL::RuntimeClass<
      Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>, IClassFactory> {
public:
  STDMETHODIMP CreateInstance(IUnknown* outer, REFIID riid, void** object) override {
    if (object == nullptr) return E_POINTER;
    *object = nullptr;
    if (outer != nullptr) return CLASS_E_NOAGGREGATION;
    auto activate = Microsoft::WRL::Make<Activate>();
    if (!activate) return E_OUTOFMEMORY;
    const HRESULT hr = activate->Initialize();
    if (FAILED(hr)) return hr;
    // Some callers ask for the camera itself instead of its activation object.
    if (FAILED(activate.CopyTo(riid, object))) return activate->ActivateObject(riid, object);
    return S_OK;
  }
  STDMETHODIMP LockServer(BOOL) override { return S_OK; }
};

std::wstring ClsidKey() { return std::wstring(L"Software\\Classes\\CLSID\\") + kWebcamoClsidString; }

LSTATUS SetValue(const std::wstring& key, const wchar_t* name, const wchar_t* value) {
  return RegSetKeyValueW(HKEY_LOCAL_MACHINE, key.c_str(), name, REG_SZ, value,
                         static_cast<DWORD>((wcslen(value) + 1) * sizeof(wchar_t)));
}

}  // namespace

BOOL APIENTRY DllMain(HMODULE module, DWORD reason, LPVOID) {
  if (reason == DLL_PROCESS_ATTACH) {
    g_module = module;
    DisableThreadLibraryCalls(module);
  }
  return TRUE;
}

STDAPI DllGetClassObject(REFCLSID clsid, REFIID riid, LPVOID* object) {
  if (clsid != CLSID_WebcamoMediaSource) return CLASS_E_CLASSNOTAVAILABLE;
  auto factory = Microsoft::WRL::Make<Factory>();
  return factory ? factory.CopyTo(riid, object) : E_OUTOFMEMORY;
}

// Never unloaded while its host runs: a camera thread could still be inside.
// The Windows services that host it end by themselves when no camera is open.
STDAPI DllCanUnloadNow() { return S_FALSE; }

// HKLM only: the camera is loaded by Windows services, which do not see the
// registration of one user (docs/design/106-frame-feed.md).
STDAPI DllRegisterServer() {
  wchar_t path[MAX_PATH] = {};
  const DWORD n = GetModuleFileNameW(g_module, path, MAX_PATH);
  if (n == 0) return HRESULT_FROM_WIN32(GetLastError());
  if (n == MAX_PATH) return HRESULT_FROM_WIN32(ERROR_FILENAME_EXCED_RANGE);
  const std::wstring server = ClsidKey() + L"\\InprocServer32";
  LSTATUS rc = SetValue(ClsidKey(), nullptr, kWebcamoFriendlyName);
  if (rc == ERROR_SUCCESS) rc = SetValue(server, nullptr, path);
  if (rc == ERROR_SUCCESS) rc = SetValue(server, L"ThreadingModel", L"Both");
  return HRESULT_FROM_WIN32(rc);
}

STDAPI DllUnregisterServer() {
  const LSTATUS rc = SHDeleteKeyW(HKEY_LOCAL_MACHINE, ClsidKey().c_str());
  return rc == ERROR_FILE_NOT_FOUND ? S_OK : HRESULT_FROM_WIN32(rc);
}
