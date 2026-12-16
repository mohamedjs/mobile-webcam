#pragma once

#include <windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mferror.h>
#include <wrl.h>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <thread>

#include "framefeed.h"

// The single video stream. A worker thread answers each RequestSample with the
// next frame from the desktop's feed, so the call runs at the rate of the phone.
class MediaStream final
  : public Microsoft::WRL::RuntimeClass<
      Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>,
      Microsoft::WRL::ChainInterfaces<IMFMediaStream2, IMFMediaStream, IMFMediaEventGenerator>> {
public:
  ~MediaStream();

  HRESULT Initialize(IMFMediaSource* source);
  HRESULT Start(IMFMediaType* type);
  HRESULT Stop();
  void Shutdown();
  HRESULT SetAllocator(IUnknown* allocator);
  IMFAttributes* Attributes() { return attributes_.Get(); }

  // IMFMediaEventGenerator
  STDMETHODIMP BeginGetEvent(IMFAsyncCallback* callback, IUnknown* state) override;
  STDMETHODIMP EndGetEvent(IMFAsyncResult* result, IMFMediaEvent** event) override;
  STDMETHODIMP GetEvent(DWORD flags, IMFMediaEvent** event) override;
  STDMETHODIMP QueueEvent(MediaEventType type, REFGUID ext, HRESULT status, const PROPVARIANT* value) override;

  // IMFMediaStream
  STDMETHODIMP GetMediaSource(IMFMediaSource** source) override;
  STDMETHODIMP GetStreamDescriptor(IMFStreamDescriptor** descriptor) override;
  STDMETHODIMP RequestSample(IUnknown* token) override;

  // IMFMediaStream2
  STDMETHODIMP SetStreamState(MF_STREAM_STATE state) override;
  STDMETHODIMP GetStreamState(MF_STREAM_STATE* state) override;

private:
  Microsoft::WRL::ComPtr<IMFMediaEventQueue> Queue();
  void StopWorker();
  void Run(uint32_t width, uint32_t height, uint32_t fps);
  HRESULT NextSample(wcf_client* feed, uint32_t width, uint32_t height, uint32_t fps, IMFSample** out);

  std::mutex mutex_;  // everything below except worker_ and feed_
  std::condition_variable wake_;
  bool shutdown_ = false;
  bool stopping_ = false;
  MF_STREAM_STATE state_ = MF_STREAM_STATE_STOPPED;
  std::deque<Microsoft::WRL::ComPtr<IUnknown>> requests_;
  Microsoft::WRL::ComPtr<IMFMediaSource> source_;
  Microsoft::WRL::ComPtr<IMFMediaEventQueue> queue_;
  Microsoft::WRL::ComPtr<IMFMediaType> type_;  // the last one that was started
  Microsoft::WRL::ComPtr<IMFStreamDescriptor> descriptor_;
  Microsoft::WRL::ComPtr<IMFAttributes> attributes_;
  Microsoft::WRL::ComPtr<IMFVideoSampleAllocator> allocator_;

  std::mutex control_;  // one Start or Stop at a time
  std::thread worker_;
  wcf_client* feed_ = nullptr;
};
