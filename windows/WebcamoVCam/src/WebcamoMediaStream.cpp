#include "WebcamoMediaStream.h"
#include "WebcamoMediaSource.h"

#include <ks.h>
#include <ksmedia.h>
#include <mferror.h>

using Microsoft::WRL::ComPtr;

namespace {
struct VideoMode {
  uint32_t width;
  uint32_t height;
  uint32_t fps;
};

constexpr VideoMode kSupportedModes[] = {
  { 1280, 720, 30 },
  { 1920, 1080, 30 },
  { 1920, 1080, 60 },
  { 3840, 2160, 30 },
};
} // namespace

WebcamoMediaStream::WebcamoMediaStream(WebcamoMediaSource* parent, DWORD streamId)
  : parent_(parent), streamId_(streamId) {}

WebcamoMediaStream::~WebcamoMediaStream() {
  Shutdown();
}

HRESULT WebcamoMediaStream::Initialize() {
  HRESULT hr = MFCreateEventQueue(&eventQueue_);
  if (FAILED(hr)) return hr;
  return CreateMediaTypes(streamDescriptor_);
}

HRESULT WebcamoMediaStream::CreateNv12MediaType(
  uint32_t width,
  uint32_t height,
  uint32_t fps,
  IMFMediaType** outType
) {
  ComPtr<IMFMediaType> type;
  HRESULT hr = MFCreateMediaType(&type);
  if (FAILED(hr)) return hr;

  const uint32_t frameBytes = (width * height * 3u) / 2u;
  hr = type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
  if (SUCCEEDED(hr)) hr = type->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12);
  if (SUCCEEDED(hr)) hr = type->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
  if (SUCCEEDED(hr)) hr = type->SetUINT32(MF_MT_ALL_SAMPLES_INDEPENDENT, TRUE);
  if (SUCCEEDED(hr)) hr = MFSetAttributeSize(type.Get(), MF_MT_FRAME_SIZE, width, height);
  if (SUCCEEDED(hr)) hr = MFSetAttributeRatio(type.Get(), MF_MT_FRAME_RATE, fps, 1);
  if (SUCCEEDED(hr)) hr = MFSetAttributeRatio(type.Get(), MF_MT_PIXEL_ASPECT_RATIO, 1, 1);
  if (SUCCEEDED(hr)) hr = type->SetUINT32(MF_MT_DEFAULT_STRIDE, width);
  if (SUCCEEDED(hr)) hr = type->SetUINT32(MF_MT_SAMPLE_SIZE, frameBytes);
  if (SUCCEEDED(hr)) hr = type->SetUINT32(MF_MT_FIXED_SIZE_SAMPLES, TRUE);
  if (SUCCEEDED(hr)) hr = type->SetUINT32(MF_MT_AVG_BITRATE, frameBytes * fps * 8u);
  if (FAILED(hr)) return hr;

  *outType = type.Detach();
  return S_OK;
}

HRESULT WebcamoMediaStream::CreateMediaTypes(ComPtr<IMFStreamDescriptor>& outDescriptor) {
  constexpr DWORD kModeCount = static_cast<DWORD>(sizeof(kSupportedModes) / sizeof(kSupportedModes[0]));
  IMFMediaType* types[kModeCount] = {};
  HRESULT hr = S_OK;

  for (DWORD i = 0; i < kModeCount; ++i) {
    hr = CreateNv12MediaType(kSupportedModes[i].width, kSupportedModes[i].height, kSupportedModes[i].fps, &types[i]);
    if (FAILED(hr)) break;
  }

  ComPtr<IMFStreamDescriptor> sd;
  if (SUCCEEDED(hr)) {
    hr = MFCreateStreamDescriptor(streamId_, kModeCount, types, &sd);
  }
  if (SUCCEEDED(hr)) {
    ComPtr<IMFMediaTypeHandler> handler;
    hr = sd->GetMediaTypeHandler(&handler);
    if (SUCCEEDED(hr)) {
      hr = handler->SetCurrentMediaType(types[0]);
    }
  }
  if (SUCCEEDED(hr)) {
    hr = sd->SetGUID(MF_DEVICESTREAM_STREAM_CATEGORY, PINNAME_VIDEO_CAPTURE);
  }
  if (SUCCEEDED(hr)) {
    hr = sd->SetUINT32(MF_DEVICESTREAM_STREAM_ID, streamId_);
  }
  if (SUCCEEDED(hr)) {
    hr = sd->SetUINT32(MF_DEVICESTREAM_FRAMESERVER_SHARED, 1);
  }

  for (DWORD i = 0; i < kModeCount; ++i) {
    if (types[i]) types[i]->Release();
  }
  if (FAILED(hr)) return hr;

  outDescriptor = sd;
  return S_OK;
}

HRESULT WebcamoMediaStream::Start(IMFMediaType* mediaType) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;

  if (mediaType != nullptr) {
    UINT32 w = 0, h = 0, num = 30, den = 1;
    if (SUCCEEDED(MFGetAttributeSize(mediaType, MF_MT_FRAME_SIZE, &w, &h)) && w > 0 && h > 0) {
      width_ = w;
      height_ = h;
    }
    if (SUCCEEDED(MFGetAttributeRatio(mediaType, MF_MT_FRAME_RATE, &num, &den)) && num > 0 && den > 0) {
      fps_ = num / den;
    }
  }

  state_ = MF_STREAM_STATE_RUNNING;
  frameIndex_ = 0;

  PROPVARIANT var;
  PropVariantInit(&var);
  const HRESULT hr = eventQueue_->QueueEventParamVar(MEStreamStarted, GUID_NULL, S_OK, &var);
  PropVariantClear(&var);
  return hr;
}

HRESULT WebcamoMediaStream::Stop() {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  state_ = MF_STREAM_STATE_STOPPED;
  shmReader_.Close();
  return eventQueue_->QueueEventParamVar(MEStreamStopped, GUID_NULL, S_OK, nullptr);
}

HRESULT WebcamoMediaStream::Shutdown() {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return S_OK;
  shutdown_ = true;
  state_ = MF_STREAM_STATE_STOPPED;
  shmReader_.Close();
  if (eventQueue_) {
    eventQueue_->Shutdown();
    eventQueue_.Reset();
  }
  streamDescriptor_.Reset();
  parent_ = nullptr;
  return S_OK;
}

HRESULT WebcamoMediaStream::GetMediaSource(IMFMediaSource** ppMediaSource) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_ || parent_ == nullptr) return MF_E_SHUTDOWN;
  if (ppMediaSource == nullptr) return E_POINTER;
  parent_->AddRef();
  *ppMediaSource = parent_;
  return S_OK;
}

HRESULT WebcamoMediaStream::GetStreamDescriptor(IMFStreamDescriptor** ppStreamDescriptor) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (ppStreamDescriptor == nullptr) return E_POINTER;
  return streamDescriptor_.CopyTo(ppStreamDescriptor);
}

HRESULT WebcamoMediaStream::RequestSample(IUnknown* pToken) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (state_ != MF_STREAM_STATE_RUNNING) return MF_E_INVALIDREQUEST;

  const uint32_t frameBytes = (width_ * height_ * 3u) / 2u;
  ComPtr<IMFMediaBuffer> buffer;
  HRESULT hr = MFCreateMemoryBuffer(frameBytes, &buffer);
  if (FAILED(hr)) return hr;

  BYTE* dst = nullptr;
  hr = buffer->Lock(&dst, nullptr, nullptr);
  if (FAILED(hr)) return hr;

  int64_t tsHns = 0;
  const bool liveFrame = shmReader_.ReadNv12Frame(width_, height_, dst, frameBytes, tsHns);
  buffer->Unlock();
  buffer->SetCurrentLength(frameBytes);

  ComPtr<IMFSample> sample;
  hr = MFCreateSample(&sample);
  if (FAILED(hr)) return hr;

  hr = sample->AddBuffer(buffer.Get());
  if (FAILED(hr)) return hr;

  const int64_t durationHns = 10'000'000LL / (fps_ > 0 ? fps_ : 30);
  const int64_t sampleTime = liveFrame && tsHns > 0 ? tsHns : (frameIndex_ * durationHns);
  ++frameIndex_;

  sample->SetSampleTime(sampleTime);
  sample->SetSampleDuration(durationHns);

  if (pToken != nullptr) {
    sample->SetUnknown(MFSampleExtension_Token, pToken);
  }

  return eventQueue_->QueueEventParamUnk(MEMediaSample, GUID_NULL, S_OK, sample.Get());
}

HRESULT WebcamoMediaStream::SetStreamState(MF_STREAM_STATE value) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  state_ = value;
  return S_OK;
}

HRESULT WebcamoMediaStream::GetStreamState(MF_STREAM_STATE* value) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (value == nullptr) return E_POINTER;
  *value = state_;
  return S_OK;
}

HRESULT WebcamoMediaStream::GetEvent(DWORD dwFlags, IMFMediaEvent** ppEvent) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  return eventQueue_->GetEvent(dwFlags, ppEvent);
}

HRESULT WebcamoMediaStream::BeginGetEvent(IMFAsyncCallback* pCallback, IUnknown* punkState) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  return eventQueue_->BeginGetEvent(pCallback, punkState);
}

HRESULT WebcamoMediaStream::EndGetEvent(IMFAsyncResult* pResult, IMFMediaEvent** ppEvent) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  return eventQueue_->EndGetEvent(pResult, ppEvent);
}

HRESULT WebcamoMediaStream::QueueEvent(
  MediaEventType met,
  REFGUID guidExtendedType,
  HRESULT hrStatus,
  const PROPVARIANT* pvValue
) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  return eventQueue_->QueueEventParamVar(met, guidExtendedType, hrStatus, pvValue);
}

ULONG STDMETHODCALLTYPE WebcamoMediaStream::AddRef() {
  return ++refCount_;
}

ULONG STDMETHODCALLTYPE WebcamoMediaStream::Release() {
  const ULONG c = --refCount_;
  if (c == 0) delete this;
  return c;
}

HRESULT STDMETHODCALLTYPE WebcamoMediaStream::QueryInterface(REFIID riid, void** ppv) {
  if (ppv == nullptr) return E_POINTER;
  if (riid == IID_IUnknown || riid == IID_IMFMediaEventGenerator || riid == IID_IMFMediaStream || riid == IID_IMFMediaStream2) {
    *ppv = static_cast<IMFMediaStream2*>(this);
    AddRef();
    return S_OK;
  }
  *ppv = nullptr;
  return E_NOINTERFACE;
}
