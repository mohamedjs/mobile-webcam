#pragma once

#include <windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <wrl/client.h>
#include <atomic>
#include <cstdint>
#include <mutex>

#include "SharedMemoryReader.h"

class WebcamoMediaSource;

class WebcamoMediaStream final : public IMFMediaStream2 {
public:
  WebcamoMediaStream(WebcamoMediaSource* parent, DWORD streamId);
  ~WebcamoMediaStream();

  HRESULT Initialize();
  HRESULT Start(IMFMediaType* mediaType);
  HRESULT Stop();
  HRESULT Shutdown();

  HRESULT GetStreamDescriptor(IMFStreamDescriptor** ppStreamDescriptor) override;
  HRESULT RequestSample(IUnknown* pToken) override;

  // IMFMediaStream
  HRESULT GetMediaSource(IMFMediaSource** ppMediaSource) override;

  // IMFMediaStream2
  HRESULT SetStreamState(MF_STREAM_STATE value) override;
  HRESULT GetStreamState(MF_STREAM_STATE* value) override;

  // IMFMediaEventGenerator
  HRESULT GetEvent(DWORD dwFlags, IMFMediaEvent** ppEvent) override;
  HRESULT BeginGetEvent(IMFAsyncCallback* pCallback, IUnknown* punkState) override;
  HRESULT EndGetEvent(IMFAsyncResult* pResult, IMFMediaEvent** ppEvent) override;
  HRESULT QueueEvent(MediaEventType met, REFGUID guidExtendedType, HRESULT hrStatus, const PROPVARIANT* pvValue) override;

  // IUnknown
  ULONG STDMETHODCALLTYPE AddRef() override;
  ULONG STDMETHODCALLTYPE Release() override;
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override;

private:
  HRESULT CreateMediaTypes(Microsoft::WRL::ComPtr<IMFStreamDescriptor>& outDescriptor);
  HRESULT CreateNv12MediaType(uint32_t width, uint32_t height, uint32_t fps, IMFMediaType** outType);

  std::atomic<ULONG> refCount_{ 1 };
  std::mutex mutex_;
  WebcamoMediaSource* parent_; // non-owning; AddRef/Release guarded during live state
  DWORD streamId_;
  bool shutdown_ = false;
  MF_STREAM_STATE state_ = MF_STREAM_STATE_STOPPED;

  uint32_t width_ = 1280;
  uint32_t height_ = 720;
  uint32_t fps_ = 30;
  int64_t frameIndex_ = 0;

  Microsoft::WRL::ComPtr<IMFMediaEventQueue> eventQueue_;
  Microsoft::WRL::ComPtr<IMFStreamDescriptor> streamDescriptor_;
  SharedMemoryReader shmReader_;
};
