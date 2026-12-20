#pragma once

#include <windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <wrl.h>

#include "MediaSource.h"

// What Windows creates from our CLSID: an attribute store it fills in, which
// then makes the camera. Every attribute call goes to a standard store.
class Activate final
  : public Microsoft::WRL::RuntimeClass<
      Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>,
      Microsoft::WRL::ChainInterfaces<IMFActivate, IMFAttributes>> {
public:
  HRESULT Initialize() { return MFCreateAttributes(&store_, 4); }

  STDMETHODIMP ActivateObject(REFIID riid, void** object) override {
    if (object == nullptr) return E_POINTER;
    *object = nullptr;
    auto source = Microsoft::WRL::Make<MediaSource>();
    if (!source) return E_OUTOFMEMORY;
    const HRESULT hr = source->Initialize(store_.Get());
    if (FAILED(hr)) {
      source->Shutdown();
      return hr;
    }
    return source.CopyTo(riid, object);
  }
  STDMETHODIMP ShutdownObject() override { return E_NOTIMPL; }
  STDMETHODIMP DetachObject() override { return E_NOTIMPL; }

  STDMETHODIMP GetItem(REFGUID k, PROPVARIANT* v) override { return store_->GetItem(k, v); }
  STDMETHODIMP GetItemType(REFGUID k, MF_ATTRIBUTE_TYPE* t) override { return store_->GetItemType(k, t); }
  STDMETHODIMP CompareItem(REFGUID k, REFPROPVARIANT v, BOOL* r) override { return store_->CompareItem(k, v, r); }
  STDMETHODIMP Compare(IMFAttributes* o, MF_ATTRIBUTES_MATCH_TYPE t, BOOL* r) override { return store_->Compare(o, t, r); }
  STDMETHODIMP GetUINT32(REFGUID k, UINT32* v) override { return store_->GetUINT32(k, v); }
  STDMETHODIMP GetUINT64(REFGUID k, UINT64* v) override { return store_->GetUINT64(k, v); }
  STDMETHODIMP GetDouble(REFGUID k, double* v) override { return store_->GetDouble(k, v); }
  STDMETHODIMP GetGUID(REFGUID k, GUID* v) override { return store_->GetGUID(k, v); }
  STDMETHODIMP GetStringLength(REFGUID k, UINT32* n) override { return store_->GetStringLength(k, n); }
  STDMETHODIMP GetString(REFGUID k, LPWSTR b, UINT32 n, UINT32* l) override { return store_->GetString(k, b, n, l); }
  STDMETHODIMP GetAllocatedString(REFGUID k, LPWSTR* v, UINT32* n) override { return store_->GetAllocatedString(k, v, n); }
  STDMETHODIMP GetBlobSize(REFGUID k, UINT32* n) override { return store_->GetBlobSize(k, n); }
  STDMETHODIMP GetBlob(REFGUID k, UINT8* b, UINT32 n, UINT32* l) override { return store_->GetBlob(k, b, n, l); }
  STDMETHODIMP GetAllocatedBlob(REFGUID k, UINT8** b, UINT32* n) override { return store_->GetAllocatedBlob(k, b, n); }
  STDMETHODIMP GetUnknown(REFGUID k, REFIID r, LPVOID* v) override { return store_->GetUnknown(k, r, v); }
  STDMETHODIMP SetItem(REFGUID k, REFPROPVARIANT v) override { return store_->SetItem(k, v); }
  STDMETHODIMP DeleteItem(REFGUID k) override { return store_->DeleteItem(k); }
  STDMETHODIMP DeleteAllItems() override { return store_->DeleteAllItems(); }
  STDMETHODIMP SetUINT32(REFGUID k, UINT32 v) override { return store_->SetUINT32(k, v); }
  STDMETHODIMP SetUINT64(REFGUID k, UINT64 v) override { return store_->SetUINT64(k, v); }
  STDMETHODIMP SetDouble(REFGUID k, double v) override { return store_->SetDouble(k, v); }
  STDMETHODIMP SetGUID(REFGUID k, REFGUID v) override { return store_->SetGUID(k, v); }
  STDMETHODIMP SetString(REFGUID k, LPCWSTR v) override { return store_->SetString(k, v); }
  STDMETHODIMP SetBlob(REFGUID k, const UINT8* b, UINT32 n) override { return store_->SetBlob(k, b, n); }
  STDMETHODIMP SetUnknown(REFGUID k, IUnknown* v) override { return store_->SetUnknown(k, v); }
  STDMETHODIMP LockStore() override { return store_->LockStore(); }
  STDMETHODIMP UnlockStore() override { return store_->UnlockStore(); }
  STDMETHODIMP GetCount(UINT32* n) override { return store_->GetCount(n); }
  STDMETHODIMP GetItemByIndex(UINT32 i, GUID* k, PROPVARIANT* v) override { return store_->GetItemByIndex(i, k, v); }
  STDMETHODIMP CopyAllItems(IMFAttributes* d) override { return store_->CopyAllItems(d); }

private:
  Microsoft::WRL::ComPtr<IMFAttributes> store_;
};
