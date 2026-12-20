#include "MediaStream.h"

#include <ks.h>
#include <ksmedia.h>
#include <algorithm>
#include <utility>
#include <vector>

using Microsoft::WRL::ComPtr;

#define RETURN_IF_FAILED(expr) do { const HRESULT hr_ = (expr); if (FAILED(hr_)) return hr_; } while (0)

namespace {

// How long a request may wait before the last picture is sent again. Calls drop
// a camera that stays silent.
constexpr uint32_t kRepeatMs = 100;

struct Mode { uint32_t width, height, fps; };

// Everything a phone can send. A call that wants something else gets the
// nearest of these; the feed reader scales.
constexpr Mode kModes[] = {
  {1920, 1080, 30}, {1920, 1080, 60}, {1920, 1080, 24}, {1920, 1080, 120},
  {1280, 720, 30}, {1280, 720, 60}, {1280, 720, 24}, {1280, 720, 120},
  {3840, 2160, 30}, {3840, 2160, 60}, {3840, 2160, 24},
  {640, 360, 30},
};

HRESULT MakeType(const Mode& m, IMFMediaType** out) {
  ComPtr<IMFMediaType> t;
  RETURN_IF_FAILED(MFCreateMediaType(&t));
  const uint32_t bytes = m.width * m.height * 3 / 2;
  RETURN_IF_FAILED(t->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video));
  RETURN_IF_FAILED(t->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12));
  RETURN_IF_FAILED(t->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive));
  RETURN_IF_FAILED(t->SetUINT32(MF_MT_ALL_SAMPLES_INDEPENDENT, TRUE));
  RETURN_IF_FAILED(t->SetUINT32(MF_MT_FIXED_SIZE_SAMPLES, TRUE));
  RETURN_IF_FAILED(t->SetUINT32(MF_MT_DEFAULT_STRIDE, m.width));
  RETURN_IF_FAILED(t->SetUINT32(MF_MT_SAMPLE_SIZE, bytes));
  // 4K60 is more bits per second than the field can hold.
  const uint64_t bits = static_cast<uint64_t>(bytes) * 8 * m.fps;
  RETURN_IF_FAILED(t->SetUINT32(MF_MT_AVG_BITRATE, static_cast<UINT32>(std::min<uint64_t>(bits, UINT32_MAX))));
  RETURN_IF_FAILED(t->SetUINT32(MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235));
  RETURN_IF_FAILED(t->SetUINT32(MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709));
  RETURN_IF_FAILED(t->SetUINT32(MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709));
  RETURN_IF_FAILED(t->SetUINT32(MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709));
  RETURN_IF_FAILED(MFSetAttributeSize(t.Get(), MF_MT_FRAME_SIZE, m.width, m.height));
  RETURN_IF_FAILED(MFSetAttributeRatio(t.Get(), MF_MT_FRAME_RATE, m.fps, 1));
  RETURN_IF_FAILED(MFSetAttributeRatio(t.Get(), MF_MT_PIXEL_ASPECT_RATIO, 1, 1));
  *out = t.Detach();
  return S_OK;
}

}  // namespace

MediaStream::~MediaStream() { Shutdown(); }

HRESULT MediaStream::Initialize(IMFMediaSource* source) {
  source_ = source;

  // The first type is what programs without a preference get, so start with
  // what the dashboard is set to.
  std::vector<Mode> modes(std::begin(kModes), std::end(kModes));
  wcf_info now{};
  if (wcf_query(WCF_DEFAULT_PORT, 300, &now)) {
    std::stable_sort(modes.begin(), modes.end(), [&](const Mode& a, const Mode& b) {
      const auto rank = [&](const Mode& m) {
        return (m.width == now.width && m.height == now.height ? 0 : 2) + (m.fps == now.fps ? 0 : 1);
      };
      return rank(a) < rank(b);
    });
  }

  std::vector<ComPtr<IMFMediaType>> types(modes.size());
  std::vector<IMFMediaType*> raw(modes.size());
  for (size_t i = 0; i < modes.size(); ++i) {
    RETURN_IF_FAILED(MakeType(modes[i], &types[i]));
    raw[i] = types[i].Get();
  }

  RETURN_IF_FAILED(MFCreateEventQueue(&queue_));
  RETURN_IF_FAILED(MFCreateStreamDescriptor(0, static_cast<DWORD>(raw.size()), raw.data(), &descriptor_));
  ComPtr<IMFMediaTypeHandler> handler;
  RETURN_IF_FAILED(descriptor_->GetMediaTypeHandler(&handler));
  RETURN_IF_FAILED(handler->SetCurrentMediaType(raw[0]));

  RETURN_IF_FAILED(MFCreateAttributes(&attributes_, 4));
  for (IMFAttributes* a : {attributes_.Get(), static_cast<IMFAttributes*>(descriptor_.Get())}) {
    RETURN_IF_FAILED(a->SetGUID(MF_DEVICESTREAM_STREAM_CATEGORY, PINNAME_VIDEO_CAPTURE));
    RETURN_IF_FAILED(a->SetUINT32(MF_DEVICESTREAM_STREAM_ID, 0));
    RETURN_IF_FAILED(a->SetUINT32(MF_DEVICESTREAM_FRAMESERVER_SHARED, 1));
    RETURN_IF_FAILED(a->SetUINT32(MF_DEVICESTREAM_ATTRIBUTE_FRAMESOURCE_TYPES, MFFrameSourceTypes_Color));
  }
  return S_OK;
}

ComPtr<IMFMediaEventQueue> MediaStream::Queue() {
  std::lock_guard<std::mutex> lock(mutex_);
  return shutdown_ ? nullptr : queue_;
}

HRESULT MediaStream::SetAllocator(IUnknown* allocator) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  allocator_.Reset();
  return allocator == nullptr ? S_OK : allocator->QueryInterface(IID_PPV_ARGS(&allocator_));
}

HRESULT MediaStream::Start(IMFMediaType* type) {
  UINT32 width = 0, height = 0, num = 0, den = 0;
  RETURN_IF_FAILED(MFGetAttributeSize(type, MF_MT_FRAME_SIZE, &width, &height));
  RETURN_IF_FAILED(MFGetAttributeRatio(type, MF_MT_FRAME_RATE, &num, &den));
  const uint32_t fps = den == 0 ? 30 : std::max<uint32_t>(1, (num + den / 2) / den);

  std::lock_guard<std::mutex> control(control_);
  StopWorker();
  ComPtr<IMFMediaEventQueue> queue;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (shutdown_) return MF_E_SHUTDOWN;
    // Buffers this device needs are shared with the program by Windows itself.
    if (allocator_) RETURN_IF_FAILED(allocator_->InitializeSampleAllocator(10, type));
    state_ = MF_STREAM_STATE_RUNNING;
    type_ = type;
    stopping_ = false;
    requests_.clear();
    queue = queue_;
  }
  feed_ = wcf_open(WCF_DEFAULT_PORT);
  wcf_set_format(feed_, width, height, fps);
  worker_ = std::thread([this, width, height, fps] { Run(width, height, fps); });
  return queue->QueueEventParamVar(MEStreamStarted, GUID_NULL, S_OK, nullptr);
}

HRESULT MediaStream::Stop() {
  std::lock_guard<std::mutex> control(control_);
  StopWorker();
  ComPtr<IMFMediaEventQueue> queue;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (shutdown_) return MF_E_SHUTDOWN;
    state_ = MF_STREAM_STATE_STOPPED;
    if (allocator_) allocator_->UninitializeSampleAllocator();
    queue = queue_;
  }
  return queue->QueueEventParamVar(MEStreamStopped, GUID_NULL, S_OK, nullptr);
}

// Caller holds control_.
void MediaStream::StopWorker() {
  {
    std::lock_guard<std::mutex> lock(mutex_);
    stopping_ = true;
    requests_.clear();
    wake_.notify_all();
  }
  if (feed_) wcf_interrupt(feed_);
  if (worker_.joinable()) worker_.join();
  if (feed_) wcf_close(feed_);
  feed_ = nullptr;
}

void MediaStream::Shutdown() {
  std::lock_guard<std::mutex> control(control_);
  StopWorker();
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return;
  shutdown_ = true;
  state_ = MF_STREAM_STATE_STOPPED;
  if (queue_) queue_->Shutdown();
  queue_.Reset();
  allocator_.Reset();
  source_.Reset();
}

void MediaStream::Run(uint32_t width, uint32_t height, uint32_t fps) {
  for (;;) {
    ComPtr<IUnknown> token;
    ComPtr<IMFMediaEventQueue> queue;
    {
      std::unique_lock<std::mutex> lock(mutex_);
      wake_.wait(lock, [this] { return stopping_ || (!requests_.empty() && state_ == MF_STREAM_STATE_RUNNING); });
      if (stopping_) return;
      token = std::move(requests_.front());
      requests_.pop_front();
      queue = queue_;
    }
    ComPtr<IMFSample> sample;
    HRESULT hr = NextSample(feed_, width, height, fps, &sample);
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (stopping_) return;
    }
    if (hr == MF_E_SAMPLEALLOCATOR_EMPTY) {
      // The program holds every buffer; answer this request when one is back.
      std::this_thread::sleep_for(std::chrono::milliseconds(5));
      std::lock_guard<std::mutex> lock(mutex_);
      requests_.push_front(std::move(token));
      continue;
    }
    if (SUCCEEDED(hr) && token) hr = sample->SetUnknown(MFSampleExtension_Token, token.Get());
    if (SUCCEEDED(hr)) {
      queue->QueueEventParamUnk(MEMediaSample, GUID_NULL, S_OK, sample.Get());
    } else {
      queue->QueueEventParamVar(MEError, GUID_NULL, hr, nullptr);
      return;
    }
  }
}

HRESULT MediaStream::NextSample(wcf_client* feed, uint32_t width, uint32_t height, uint32_t fps, IMFSample** out) {
  ComPtr<IMFSample> sample;
  ComPtr<IMFMediaBuffer> buffer;
  ComPtr<IMFVideoSampleAllocator> allocator;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    allocator = allocator_;
  }
  if (allocator) {
    RETURN_IF_FAILED(allocator->AllocateSample(&sample));
    RETURN_IF_FAILED(sample->GetBufferByIndex(0, &buffer));
  } else {
    RETURN_IF_FAILED(MFCreateSample(&sample));
    RETURN_IF_FAILED(MFCreate2DMediaBuffer(width, height, MFVideoFormat_NV12.Data1, FALSE, &buffer));
    RETURN_IF_FAILED(sample->AddBuffer(buffer.Get()));
  }

  ComPtr<IMF2DBuffer2> image;
  RETURN_IF_FAILED(buffer.As(&image));
  BYTE* scan0 = nullptr;
  BYTE* start = nullptr;
  LONG pitch = 0;
  DWORD length = 0;
  RETURN_IF_FAILED(image->Lock2DSize(MF2DBuffer_LockFlags_Write, &scan0, &pitch, &start, &length));
  // NV12 is always top-down. The chroma plane follows the luma rows; the
  // allocator may have rounded their number up, so take it from the length.
  const size_t stride = static_cast<size_t>(pitch);
  const size_t rows = std::max<size_t>(height, length / stride * 2 / 3);
  wcf_next(feed, kRepeatMs, scan0, stride, scan0 + stride * rows, stride, nullptr);
  RETURN_IF_FAILED(image->Unlock2D());

  DWORD bytes = 0;
  if (SUCCEEDED(image->GetContiguousLength(&bytes))) buffer->SetCurrentLength(bytes);
  RETURN_IF_FAILED(sample->SetSampleTime(MFGetSystemTime()));
  RETURN_IF_FAILED(sample->SetSampleDuration(10'000'000LL / fps));
  *out = sample.Detach();
  return S_OK;
}

STDMETHODIMP MediaStream::RequestSample(IUnknown* token) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  if (state_ != MF_STREAM_STATE_RUNNING) return MF_E_MEDIA_SOURCE_WRONGSTATE;
  requests_.emplace_back(token);
  wake_.notify_all();
  return S_OK;
}

STDMETHODIMP MediaStream::SetStreamState(MF_STREAM_STATE state) {
  ComPtr<IMFMediaType> type;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (shutdown_) return MF_E_SHUTDOWN;
    if (state == state_) return S_OK;
    // Paused and back: the worker stays and only answers while running.
    if (state == MF_STREAM_STATE_PAUSED || state_ == MF_STREAM_STATE_PAUSED) {
      if (state == MF_STREAM_STATE_PAUSED && state_ != MF_STREAM_STATE_RUNNING) return MF_E_INVALID_STATE_TRANSITION;
      if (state != MF_STREAM_STATE_STOPPED) {
        state_ = state;
        wake_.notify_all();
        return S_OK;
      }
    }
    type = type_;
  }
  if (state == MF_STREAM_STATE_STOPPED) return Stop();
  if (!type) {
    ComPtr<IMFMediaTypeHandler> handler;
    RETURN_IF_FAILED(descriptor_->GetMediaTypeHandler(&handler));
    RETURN_IF_FAILED(handler->GetCurrentMediaType(&type));
  }
  return Start(type.Get());
}

STDMETHODIMP MediaStream::GetStreamState(MF_STREAM_STATE* state) {
  if (state == nullptr) return E_POINTER;
  std::lock_guard<std::mutex> lock(mutex_);
  if (shutdown_) return MF_E_SHUTDOWN;
  *state = state_;
  return S_OK;
}

STDMETHODIMP MediaStream::GetMediaSource(IMFMediaSource** source) {
  if (source == nullptr) return E_POINTER;
  std::lock_guard<std::mutex> lock(mutex_);
  return shutdown_ ? MF_E_SHUTDOWN : source_.CopyTo(source);
}

STDMETHODIMP MediaStream::GetStreamDescriptor(IMFStreamDescriptor** descriptor) {
  if (descriptor == nullptr) return E_POINTER;
  std::lock_guard<std::mutex> lock(mutex_);
  return shutdown_ ? MF_E_SHUTDOWN : descriptor_.CopyTo(descriptor);
}

// The queue is called without our lock: GetEvent blocks until an event comes.
STDMETHODIMP MediaStream::BeginGetEvent(IMFAsyncCallback* callback, IUnknown* state) {
  const auto q = Queue();
  return q ? q->BeginGetEvent(callback, state) : MF_E_SHUTDOWN;
}
STDMETHODIMP MediaStream::EndGetEvent(IMFAsyncResult* result, IMFMediaEvent** event) {
  const auto q = Queue();
  return q ? q->EndGetEvent(result, event) : MF_E_SHUTDOWN;
}
STDMETHODIMP MediaStream::GetEvent(DWORD flags, IMFMediaEvent** event) {
  const auto q = Queue();
  return q ? q->GetEvent(flags, event) : MF_E_SHUTDOWN;
}
STDMETHODIMP MediaStream::QueueEvent(MediaEventType type, REFGUID ext, HRESULT status, const PROPVARIANT* data) {
  const auto q = Queue();
  return q ? q->QueueEventParamVar(type, ext, status, data) : MF_E_SHUTDOWN;
}
