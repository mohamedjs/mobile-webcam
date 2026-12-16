// Test tool: reads the feed exactly like the camera does and prints one line of
// JSON per frame. Usage: feed-dump <port> <width> <height> <fps> <seconds>
#include "framefeed.h"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <vector>

int main(int argc, char **argv) {
  if (argc != 6) return 2;
  const auto port = static_cast<uint16_t>(atoi(argv[1]));
  const uint32_t w = atoi(argv[2]), h = atoi(argv[3]), fps = atoi(argv[4]);
  const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(static_cast<int>(atof(argv[5]) * 1000));
  std::vector<uint8_t> buf(static_cast<size_t>(w) * h * 3 / 2);
  const size_t luma = static_cast<size_t>(w) * h;

  wcf_client *c = wcf_open(port);
  wcf_set_format(c, w, h, fps);
  const auto start = std::chrono::steady_clock::now();
  while (std::chrono::steady_clock::now() < until) {
    wcf_info i{};
    const int r = wcf_next(c, 200, buf.data(), w, buf.data() + luma, w, &i);
    const auto ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
    const auto at = [&](uint32_t x, uint32_t y) { return buf[static_cast<size_t>(y) * w + x]; };
    printf("{\"result\":%d,\"ms\":%.1f,\"width\":%u,\"height\":%u,\"fps\":%u,\"standby\":%u,\"seq\":%u,"
           "\"topLeft\":%u,\"center\":%u,\"u\":%u,\"v\":%u}\n",
           r, ms, i.width, i.height, i.fps, i.standby, i.sequence, at(0, 0), at(w / 2, h / 2),
           buf[luma + static_cast<size_t>(h / 4) * w + (w / 2 & ~1u)],
           buf[luma + static_cast<size_t>(h / 4) * w + (w / 2 & ~1u) + 1]);
    fflush(stdout);
  }
  wcf_close(c);
  return 0;
}
