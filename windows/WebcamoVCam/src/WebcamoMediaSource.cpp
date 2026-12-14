#include "WebcamoMediaSource.h"

#include <ksmedia.h>
#include <mferror.h>
#include "WebcamoGuids.h"

using Microsoft::WRL::ComPtr;

WebcamoMediaSource::WebcamoMediaSource() = default;

WebcamoMediaSource::~WebcamoMediaSource() {
  Shutdown();
}

HRESULT WebcamoMediaSource::Initialize() {
  HRESULT hr = MFCreateEventQueue(&eventQueue_);
  if (FAILED(hr)) return hr;

  hr = MFCreateAttributes(&sourceAttributes_, 4);
  if (FAILED(hr)) return hr;

  hr = sourceAttributes_->SetGUID(MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE, MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID);
  if (FAILED(hr)) return hr;

  hr = sourceAttributes_->SetString(MF_DEVSOURCE_ATTRIBUTE_FRIENDLY_NAME, kWebcamoFriendlyName);
  if (FAILED(hr)) return hr;

  stream_.Attach(new WebcamoMediaStream(this, 0));
  hr = stream_->Initialize();
  if (FAILED(hr)) return hr;

  ComPtr<IMFStreamDescriptor> sd;
  hr = stream_->GetStreamDescriptor(&sd);
  if (FAILED(hr)) return hr;

  IMFStreamDescriptor* descriptors[] = { sd.Get() };
  hr = MFCreatePresentationDescriptor(1, descriptors, &presentationDescriptor_);
  if (FAILED(hr)) return hr;

  return presentationDescriptor_->SelectStream(0);
}

HRESULT WebcamoMediaSource::GetCharacteristics(DWORD* pdwCharacteristics) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (pdwCharacteristics == nullptr) return E_POINTER;
  *pdwCharacteristics = MFMEDIASOURCE_IS_LIVE;
  return S_OK;
}

HRESULT WebcamoMediaSource::CreatePresentationDescriptor(IMFPresentationDescriptor** ppPresentationDescriptor) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (ppPresentationDescriptor == nullptr) return E_POINTER;
  return presentationDescriptor_->Clone(ppPresentationDescriptor);
}

HRESULT WebcamoMediaSource::Start(
  IMFPresentationDescriptor* pPresentationDescriptor,
  const GUID* /*pguidTimeFormat*/,
  const PROPVARIANT* pvarStartPosition
) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (pPresentationDescriptor == nullptr) return E_POINTER;

  ComPtr<IMFStreamDescriptor> sd;
  BOOL selected = FALSE;
  HRESULT hr = pPresentationDescriptor->GetStreamDescriptorByIndex(0, &selected, &sd);
  if (FAILED(hr)) return hr;

  ComPtr<IMFMediaType> currentType;
  if (selected && sd) {
    ComPtr<IMFMediaTypeHandler> handler;
    if (SUCCEEDED(sd->GetMediaTypeHandler(&handler))) {
      handler->GetCurrentMediaType(&currentType);
    }
  }

  PROPVARIANT startVar;
  PropVariantInit(&startVar);
  if (pvarStartPosition != nullptr) {
    PropVariantCopy(&startVar, pvarStartPosition);
  }
  hr = eventQueue_->QueueEventParamVar(MESourceStarted, GUID_NULL, S_OK, &startVar);
  PropVariantClear(&startVar);
  if (FAILED(hr)) return hr;

  if (selected) {
    hr = eventQueue_->QueueEventParamUnk(MENewStream, GUID_NULL, S_OK, stream_.Get());
    if (FAILED(hr)) return hr;
    hr = stream_->Start(currentType.Get());
  }
  return hr;
}

HRESULT WebcamoMediaSource::Stop() {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (stream_) stream_->Stop();
  return eventQueue_->QueueEventParamVar(MESourceStopped, GUID_NULL, S_OK, nullptr);
}

HRESULT WebcamoMediaSource::Pause() {
  return MF_E_INVALID_STATE_TRANSITION;
}

HRESULT WebcamoMediaSource::Shutdown() {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return S_OK;
  shutdown_ = true;
  if (stream_) {
    stream_->Shutdown();
    stream_.Reset();
  }
  if (eventQueue_) {
    eventQueue_->Shutdown();
    eventQueue_.Reset();
  }
  presentationDescriptor_.Reset();
  sourceAttributes_.Reset();
  return S_OK;
}

HRESULT WebcamoMediaSource::GetSourceAttributes(IMFAttributes** ppAttributes) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (ppAttributes == nullptr) return E_POINTER;
  return sourceAttributes_.CopyTo(ppAttributes);
}

HRESULT WebcamoMediaSource::GetStreamAttributes(DWORD dwStreamIdentifier, IMFAttributes** ppAttributes) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (dwStreamIdentifier != 0) return MF_E_INVALIDSTREAMNUMBER;
  if (ppAttributes == nullptr) return E_POINTER;

  ComPtr<IMFStreamDescriptor> sd;
  HRESULT hr = stream_->GetStreamDescriptor(&sd);
  if (FAILED(hr)) return hr;
  return sd.CopyTo(ppAttributes);
}

HRESULT WebcamoMediaSource::SetD3DManager(IUnknown* /*pManager*/) {
  return S_OK;
}

HRESULT WebcamoMediaSource::GetEvent(DWORD dwFlags, IMFMediaEvent** ppEvent) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  return eventQueue_->GetEvent(dwFlags, ppEvent);
}

HRESULT WebcamoMediaSource::BeginGetEvent(IMFAsyncCallback* pCallback, IUnknown* punkState) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  return eventQueue_->BeginGetEvent(pCallback, punkState);
}

HRESULT WebcamoMediaSource::EndGetEvent(IMFAsyncResult* pResult, IMFMediaEvent** ppEvent) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  return eventQueue_->EndGetEvent(pResult, ppEvent);
}

HRESULT WebcamoMediaSource::QueueEvent(
  MediaEventType met,
  REFGUID guidExtendedType,
  HRESULT hrStatus,
  const PROPVARIANT* pvValue
) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  return eventQueue_->QueueEventParamVar(met, guidExtendedType, hrStatus, pvValue);
}

HRESULT WebcamoMediaSource::GetService(REFGUID /*guidService*/, REFIID riid, LPVOID* ppvObject) {
  return QueryInterface(riid, ppvObject);
}

HRESULT WebcamoMediaSource::KsProperty(PKSPROPERTY, ULONG, LPVOID, ULONG, ULONG* BytesReturned) {
  if (BytesReturned) *BytesReturned = 0;
  return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
}

HRESULT WebcamoMediaSource::KsMethod(PKSMETHOD, ULONG, LPVOID, ULONG, ULONG* BytesReturned) {
  if (BytesReturned) *BytesReturned = 0;
  return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
}

HRESULT WebcamoMediaSource::KsEvent(PKSEVENT, ULONG, LPVOID, ULONG, ULONG* BytesReturned) {
  if (BytesReturned) *BytesReturned = 0;
  return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
}

ULONG STDMETHODCALLTYPE WebcamoMediaSource::AddRef() {
  return ++refCount_;
}

ULONG STDMETHODCALLTYPE WebcamoMediaSource::Release() {
  const ULONG c = --refCount_;
  if (c == 0) delete this;
  return c;
}

HRESULT STDMETHODCALLTYPE WebcamoMediaSource::QueryInterface(REFIID riid, void** ppv) {
  if (ppv == nullptr) return E_POINTER;
  if (riid == IID_IUnknown || riid == IID_IMFMediaEventGenerator || riid == IID_IMFMediaSource || riid == IID_IMFMediaSourceEx) {
    *ppv = static_cast<IMFMediaSourceEx*>(this);
    AddRef();
    return S_OK;
  }
  if (riid == IID_IMFGetService) {
    *ppv = static_cast<IMFGetService*>(this);
    AddRef();
    return S_OK;
  }
  if (riid == __uuidof(IKsControl)) {
    *ppv = static_cast<IKsControl*>(this);
    AddRef();
    return S_OK;
  }
  *ppv = nullptr;
  return E_NOINTERFACE;
}
