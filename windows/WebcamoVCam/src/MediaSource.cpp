#include "MediaSource.h"

#include <ksmedia.h>
#include <mfvirtualcamera.h>

using Microsoft::WRL::ComPtr;

#define RETURN_IF_FAILED(expr) do { const HRESULT hr_ = (expr); if (FAILED(hr_)) return hr_; } while (0)

HRESULT MediaSource::Initialize(IMFAttributes* activation) {
  RETURN_IF_FAILED(MFCreateEventQueue(&queue_));
  RETURN_IF_FAILED(MFCreateAttributes(&attributes_, 4));
  if (activation) RETURN_IF_FAILED(activation->CopyAllItems(attributes_.Get()));

  stream_ = Microsoft::WRL::Make<MediaStream>();
  if (!stream_) return E_OUTOFMEMORY;
  RETURN_IF_FAILED(stream_->Initialize(this));
  ComPtr<IMFStreamDescriptor> sd;
  RETURN_IF_FAILED(stream_->GetStreamDescriptor(&sd));
  RETURN_IF_FAILED(MFCreatePresentationDescriptor(1, sd.GetAddressOf(), &descriptor_));
  return descriptor_->SelectStream(0);
}

ComPtr<IMFMediaEventQueue> MediaSource::Queue() {
  std::lock_guard<std::mutex> lock(mutex_);
  return shutdown_ ? nullptr : queue_;
}

STDMETHODIMP MediaSource::GetCharacteristics(DWORD* characteristics) {
  if (characteristics == nullptr) return E_POINTER;
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  *characteristics = MFMEDIASOURCE_IS_LIVE;
  return S_OK;
}

STDMETHODIMP MediaSource::CreatePresentationDescriptor(IMFPresentationDescriptor** descriptor) {
  if (descriptor == nullptr) return E_POINTER;
  std::lock_guard<std::mutex> lock(mutex_);
  return shutdown_ ? MF_E_SHUTDOWN : descriptor_->Clone(descriptor);
}

STDMETHODIMP MediaSource::Start(IMFPresentationDescriptor* descriptor, const GUID* format, const PROPVARIANT* position) {
  if (descriptor == nullptr || position == nullptr) return E_POINTER;
  if (format != nullptr && *format != GUID_NULL) return MF_E_UNSUPPORTED_TIME_FORMAT;
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (started_) return MF_E_INVALID_STATE_TRANSITION;

  BOOL selected = FALSE;
  ComPtr<IMFStreamDescriptor> sd;
  RETURN_IF_FAILED(descriptor->GetStreamDescriptorByIndex(0, &selected, &sd));

  PROPVARIANT time;
  PropVariantInit(&time);
  time.vt = VT_I8;
  time.hVal.QuadPart = MFGetSystemTime();
  RETURN_IF_FAILED(queue_->QueueEventParamVar(MESourceStarted, GUID_NULL, S_OK, &time));
  started_ = true;
  if (!selected) return S_OK;

  ComPtr<IMFMediaTypeHandler> handler;
  ComPtr<IMFMediaType> type;
  RETURN_IF_FAILED(sd->GetMediaTypeHandler(&handler));
  RETURN_IF_FAILED(handler->GetCurrentMediaType(&type));
  RETURN_IF_FAILED(queue_->QueueEventParamUnk(announced_ ? MEUpdatedStream : MENewStream, GUID_NULL, S_OK,
                                             static_cast<IMFMediaStream2*>(stream_.Get())));
  announced_ = true;
  return stream_->Start(type.Get());
}

STDMETHODIMP MediaSource::Stop() {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (!started_) return MF_E_INVALID_STATE_TRANSITION;
  started_ = false;
  stream_->Stop();
  PROPVARIANT time;
  PropVariantInit(&time);
  time.vt = VT_I8;
  time.hVal.QuadPart = MFGetSystemTime();
  return queue_->QueueEventParamVar(MESourceStopped, GUID_NULL, S_OK, &time);
}

STDMETHODIMP MediaSource::Pause() { return MF_E_INVALID_STATE_TRANSITION; }

STDMETHODIMP MediaSource::Shutdown() {
  ComPtr<MediaStream> stream;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (shutdown_) return MF_E_SHUTDOWN;
    shutdown_ = true;
    stream.Swap(stream_);
    queue_->Shutdown();
    queue_.Reset();
    descriptor_.Reset();
  }
  // The stream holds a reference to us; this breaks the circle.
  stream->Shutdown();
  return S_OK;
}

STDMETHODIMP MediaSource::GetSourceAttributes(IMFAttributes** attributes) {
  if (attributes == nullptr) return E_POINTER;
  std::lock_guard<std::mutex> lock(mutex_);
  // Windows adds to these, so it needs the object itself, not a copy.
  return shutdown_ ? MF_E_SHUTDOWN : attributes_.CopyTo(attributes);
}

STDMETHODIMP MediaSource::GetStreamAttributes(DWORD id, IMFAttributes** attributes) {
  if (attributes == nullptr) return E_POINTER;
  if (id != 0) return MF_E_INVALIDSTREAMNUMBER;
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  return ComPtr<IMFAttributes>(stream_->Attributes()).CopyTo(attributes);
}

// Frames come from memory; a graphics device would only add copies.
STDMETHODIMP MediaSource::SetD3DManager(IUnknown*) { return S_OK; }

STDMETHODIMP MediaSource::GetService(REFGUID, REFIID, LPVOID* object) {
  if (object == nullptr) return E_POINTER;
  *object = nullptr;
  return MF_E_UNSUPPORTED_SERVICE;
}

STDMETHODIMP MediaSource::KsProperty(PKSPROPERTY, ULONG, LPVOID, ULONG, ULONG* returned) {
  if (returned) *returned = 0;
  return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
}
STDMETHODIMP MediaSource::KsMethod(PKSMETHOD, ULONG, LPVOID, ULONG, ULONG* returned) {
  if (returned) *returned = 0;
  return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
}
STDMETHODIMP MediaSource::KsEvent(PKSEVENT, ULONG, LPVOID, ULONG, ULONG* returned) {
  if (returned) *returned = 0;
  return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
}

STDMETHODIMP MediaSource::SetDefaultAllocator(DWORD id, IUnknown* allocator) {
  if (id != 0) return MF_E_INVALIDSTREAMNUMBER;
  std::lock_guard<std::mutex> lock(mutex_);
  return shutdown_ ? MF_E_SHUTDOWN : stream_->SetAllocator(allocator);
}

STDMETHODIMP MediaSource::GetAllocatorUsage(DWORD id, DWORD* inputId, MFSampleAllocatorUsage* usage) {
  if (inputId == nullptr || usage == nullptr) return E_POINTER;
  if (id != 0) return MF_E_INVALIDSTREAMNUMBER;
  *inputId = id;
  *usage = MFSampleAllocatorUsage_UsesProvidedAllocator;
  return S_OK;
}

STDMETHODIMP MediaSource::BeginGetEvent(IMFAsyncCallback* callback, IUnknown* state) {
  const auto q = Queue();
  return q ? q->BeginGetEvent(callback, state) : MF_E_SHUTDOWN;
}
STDMETHODIMP MediaSource::EndGetEvent(IMFAsyncResult* result, IMFMediaEvent** event) {
  const auto q = Queue();
  return q ? q->EndGetEvent(result, event) : MF_E_SHUTDOWN;
}
STDMETHODIMP MediaSource::GetEvent(DWORD flags, IMFMediaEvent** event) {
  const auto q = Queue();
  return q ? q->GetEvent(flags, event) : MF_E_SHUTDOWN;
}
STDMETHODIMP MediaSource::QueueEvent(MediaEventType type, REFGUID ext, HRESULT status, const PROPVARIANT* value) {
  const auto q = Queue();
  return q ? q->QueueEventParamVar(type, ext, status, value) : MF_E_SHUTDOWN;
}
