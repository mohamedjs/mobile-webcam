#include "framefeed.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <mutex>
#include <thread>
#include <vector>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
using socket_t = SOCKET;
static constexpr socket_t kNoSocket = INVALID_SOCKET;
static void close_socket(socket_t s) { closesocket(s); }
static constexpr int kShutBoth = SD_BOTH;
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>
using socket_t = int;
static constexpr socket_t kNoSocket = -1;
static void close_socket(socket_t s) { ::close(s); }
static constexpr int kShutBoth = SHUT_RDWR;
#endif

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

namespace {

using Clock = std::chrono::steady_clock;
using std::chrono::milliseconds;

constexpr uint32_t kHello = 0x31464357u;  // "WCF1"
constexpr uint32_t kFrame = 0x52464357u;  // "WCFR"
constexpr uint32_t kHeaderBytes = 32;
constexpr uint32_t kMaxSide = 8192;
constexpr int kReconnectMs = 500;

struct Frame {
  wcf_info info{};
  std::vector<uint8_t> data;
};

#ifdef _WIN32
struct Winsock {
  Winsock() { WSADATA d; WSAStartup(MAKEWORD(2, 2), &d); }
  // No WSACleanup: this runs at DLL unload, where Winsock calls are not allowed.
};
void start_sockets() { static Winsock once; }
#else
void start_sockets() {}
#endif

socket_t connect_loopback(uint16_t port) {
  start_sockets();
  socket_t s = ::socket(AF_INET, SOCK_STREAM, 0);
  if (s == kNoSocket) return kNoSocket;
  int one = 1;
  setsockopt(s, IPPROTO_TCP, TCP_NODELAY, reinterpret_cast<const char *>(&one), sizeof one);
#ifdef SO_NOSIGPIPE
  setsockopt(s, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
#endif
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(port);
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  if (::connect(s, reinterpret_cast<sockaddr *>(&addr), sizeof addr) != 0) {
    close_socket(s);
    return kNoSocket;
  }
  return s;
}

bool send_hello(socket_t s, uint32_t w, uint32_t h, uint32_t fps) {
  const uint32_t msg[4] = {kHello, w, h, fps};  // every supported CPU is little endian
  return ::send(s, reinterpret_cast<const char *>(msg), sizeof msg, MSG_NOSIGNAL) == static_cast<int>(sizeof msg);
}

bool recv_all(socket_t s, uint8_t *dst, size_t n) {
  while (n > 0) {
    const int want = static_cast<int>(std::min<size_t>(n, 1u << 20));
    const auto got = ::recv(s, reinterpret_cast<char *>(dst), want, 0);
    if (got <= 0) return false;
    dst += got;
    n -= static_cast<size_t>(got);
  }
  return true;
}

// Reads a header; false when the connection ended or is not our server.
bool recv_header(socket_t s, wcf_info &info, uint32_t &bytes) {
  uint32_t h[kHeaderBytes / 4];
  if (!recv_all(s, reinterpret_cast<uint8_t *>(h), sizeof h)) return false;
  if (h[0] != kFrame || h[1] != kHeaderBytes) return false;
  info = {h[2], h[3], h[4], h[5] & 1u, h[7]};
  bytes = h[6];
  if (info.width == 0 || info.height == 0 || info.width > kMaxSide || info.height > kMaxSide) return false;
  if ((info.width | info.height) & 1u) return false;
  return bytes == info.width * info.height * 3 / 2;
}

struct Planes {
  uint8_t *y;
  size_t ys;
  uint8_t *uv;
  size_t uvs;
  uint32_t w;
  uint32_t h;
};

void fill(const Planes &d, uint8_t luma) {
  for (uint32_t r = 0; r < d.h; ++r) std::memset(d.y + r * d.ys, luma, d.w);
  for (uint32_t r = 0; r < d.h / 2; ++r) std::memset(d.uv + r * d.uvs, 128, d.w);
}

// Bilinear, `C` interleaved channels, 8-bit weights. Samples at pixel centres.
template <int C>
void scale_plane(const uint8_t *src, uint32_t sw, uint32_t sh, uint8_t *dst, size_t ds, uint32_t dw, uint32_t dh) {
  struct Tap { uint32_t a, b, f; };
  const auto taps = [](uint32_t in, uint32_t out) {
    std::vector<Tap> t(out);
    for (uint32_t i = 0; i < out; ++i) {
      const int64_t pos = ((static_cast<int64_t>(2 * i + 1) * in << 8) / out - 256) / 2;  // 24.8
      const int64_t p = std::clamp<int64_t>(pos, 0, static_cast<int64_t>(in - 1) << 8);
      const auto a = static_cast<uint32_t>(p >> 8);
      t[i] = {a, std::min(a + 1, in - 1), static_cast<uint32_t>(p & 255)};
    }
    return t;
  };
  const auto xs = taps(sw, dw);
  const auto ys = taps(sh, dh);
  const size_t stride = static_cast<size_t>(sw) * C;
  for (uint32_t r = 0; r < dh; ++r) {
    const uint8_t *p = src + ys[r].a * stride;
    const uint8_t *q = src + ys[r].b * stride;
    const uint32_t fy = ys[r].f;
    uint8_t *out = dst + r * ds;
    for (uint32_t x = 0; x < dw; ++x) {
      const Tap &t = xs[x];
      for (int c = 0; c < C; ++c) {
        const uint32_t top = p[t.a * C + c] * (256 - t.f) + p[t.b * C + c] * t.f;
        const uint32_t bot = q[t.a * C + c] * (256 - t.f) + q[t.b * C + c] * t.f;
        *out++ = static_cast<uint8_t>((top * (256 - fy) + bot * fy + 32768) >> 16);
      }
    }
  }
}

void draw(const Frame &f, const Planes &d) {
  const uint32_t sw = f.info.width, sh = f.info.height;
  const uint8_t *sy = f.data.data();
  const uint8_t *suv = sy + static_cast<size_t>(sw) * sh;
  if (sw == d.w && sh == d.h) {
    for (uint32_t r = 0; r < sh; ++r) std::memcpy(d.y + r * d.ys, sy + static_cast<size_t>(r) * sw, sw);
    for (uint32_t r = 0; r < sh / 2; ++r) std::memcpy(d.uv + r * d.uvs, suv + static_cast<size_t>(r) * sw, sw);
    return;
  }
  // Fit inside, keep the shape, even offsets so luma and chroma stay aligned.
  uint32_t w = d.w, h = static_cast<uint32_t>(static_cast<uint64_t>(sh) * d.w / sw) & ~1u;
  if (h > d.h) {
    h = d.h;
    w = static_cast<uint32_t>(static_cast<uint64_t>(sw) * d.h / sh) & ~1u;
  }
  w = std::max(w, 2u);
  h = std::max(h, 2u);
  const uint32_t x = ((d.w - w) / 2) & ~1u, y = ((d.h - h) / 2) & ~1u;
  if (w != d.w || h != d.h) fill(d, 16);
  scale_plane<1>(sy, sw, sh, d.y + y * d.ys + x, d.ys, w, h);
  scale_plane<2>(suv, sw / 2, sh / 2, d.uv + (y / 2) * d.uvs + x, d.uvs, w / 2, h / 2);
}

}  // namespace

struct wcf_client {
  uint16_t port;
  std::thread thread;

  std::mutex mutex;  // everything below
  std::condition_variable changed;
  bool stopping = false;
  bool interrupted = false;
  bool connected = false;
  socket_t sock = kNoSocket;
  uint32_t width = 0, height = 0, fps = 0;
  Frame latest;
  uint64_t arrived = 0;   // counts frames; sequence restarts with the desktop
  uint64_t consumed = 0;
  Clock::time_point due{};

  // Is a frame arriving now wanted at the negotiated rate? Thins 60 to 30
  // evenly and lets the normal jitter of an equal rate through.
  bool is_due(Clock::time_point now) {
    if (fps == 0) return true;
    const auto step = std::chrono::nanoseconds(1'000'000'000LL / fps);
    if (now < due - step * 2 / 5) return false;
    due = std::max(due, now - step) + step;
    return true;
  }

  void run() {
    Frame incoming;
    for (;;) {
      {
        std::lock_guard<std::mutex> lock(mutex);
        if (stopping) return;
      }
      const socket_t s = connect_loopback(port);
      if (s != kNoSocket) {
        bool ok;
        {
          std::lock_guard<std::mutex> lock(mutex);
          sock = s;
          ok = !stopping && send_hello(s, width, height, fps);
        }
        uint32_t bytes = 0;
        while (ok && recv_header(s, incoming.info, bytes)) {
          incoming.data.resize(bytes);
          if (!recv_all(s, incoming.data.data(), bytes)) break;
          std::lock_guard<std::mutex> lock(mutex);
          if (stopping) break;
          connected = true;
          // A standby card is a single frame: never thin it out.
          if (is_due(Clock::now()) || incoming.info.standby) {
            std::swap(latest, incoming);
            ++arrived;
            changed.notify_all();
          }
        }
        std::lock_guard<std::mutex> lock(mutex);
        sock = kNoSocket;
        connected = false;
        changed.notify_all();
        close_socket(s);
      }
      std::unique_lock<std::mutex> lock(mutex);
      changed.wait_for(lock, milliseconds(kReconnectMs), [this] { return stopping; });
    }
  }
};

wcf_client *wcf_open(uint16_t port) {
  auto *c = new wcf_client();
  c->port = port;
  c->thread = std::thread([c] { c->run(); });
  return c;
}

void wcf_interrupt(wcf_client *c) {
  std::lock_guard<std::mutex> lock(c->mutex);
  c->interrupted = true;
  c->changed.notify_all();
}

void wcf_close(wcf_client *c) {
  if (c == nullptr) return;
  {
    std::lock_guard<std::mutex> lock(c->mutex);
    c->stopping = c->interrupted = true;
    // Unblocks recv(); the thread closes the socket itself.
    if (c->sock != kNoSocket) ::shutdown(c->sock, kShutBoth);
    c->changed.notify_all();
  }
  c->thread.join();
  delete c;
}

void wcf_set_format(wcf_client *c, uint32_t width, uint32_t height, uint32_t fps) {
  std::lock_guard<std::mutex> lock(c->mutex);
  c->width = width;
  c->height = height;
  c->fps = fps;
  c->due = Clock::time_point{};
  if (c->sock != kNoSocket) send_hello(c->sock, width, height, fps);
}

wcf_result wcf_next(wcf_client *c, uint32_t timeout_ms, uint8_t *y, size_t y_stride, uint8_t *uv, size_t uv_stride,
                    wcf_info *info) {
  std::unique_lock<std::mutex> lock(c->mutex);
  const bool fresh = c->changed.wait_for(lock, milliseconds(timeout_ms), [c] {
    return c->interrupted || c->arrived != c->consumed;
  }) && c->arrived != c->consumed;
  const Planes d{y, y_stride, uv, uv_stride, c->width, c->height};
  if (!c->connected || c->latest.data.empty()) {
    fill(d, 18);
    if (info) *info = wcf_info{};
    return WCF_NO_DESKTOP;
  }
  // Drawn under the lock: the receiving thread only needs it to swap frames.
  draw(c->latest, d);
  c->consumed = c->arrived;
  if (info) *info = c->latest.info;
  return fresh ? WCF_NEW : WCF_REPEAT;
}

int wcf_query(uint16_t port, uint32_t timeout_ms, wcf_info *info) {
  const socket_t s = connect_loopback(port);
  if (s == kNoSocket) return 0;
#ifdef _WIN32
  const DWORD tv = timeout_ms;
#else
  const timeval tv{static_cast<time_t>(timeout_ms / 1000), static_cast<suseconds_t>((timeout_ms % 1000) * 1000)};
#endif
  setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char *>(&tv), sizeof tv);
  uint32_t bytes = 0;
  const bool ok = send_hello(s, 0, 0, 0) && recv_header(s, *info, bytes);
  close_socket(s);
  return ok ? 1 : 0;
}
