// Reader for the desktop's frame feed (docs/design/106-frame-feed.md).
// Shared by the Windows camera DLL and the macOS camera extension; C interface
// so Swift can call it. Builds on Linux too, where the tests run.
#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define WCF_DEFAULT_PORT 47801

typedef struct wcf_client wcf_client;

typedef struct {
  uint32_t width;   // size the desktop sends, before scaling
  uint32_t height;
  uint32_t fps;
  uint32_t standby; // 1 = no phone picture right now
  uint32_t sequence;
} wcf_info;

typedef enum {
  WCF_NO_DESKTOP = -1, // dark frame written; the desktop app is not running
  WCF_REPEAT = 0,      // nothing new in time; the last frame was written again
  WCF_NEW = 1,
} wcf_result;

// Starts a thread that connects, and reconnects for as long as it lives.
wcf_client *wcf_open(uint16_t port);
// Wakes a blocked wcf_next, joins the thread and frees everything. No other
// call may be running or follow.
void wcf_close(wcf_client *client);
// Makes the current and later wcf_next calls return at once.
void wcf_interrupt(wcf_client *client);

// What the program using the camera negotiated.
void wcf_set_format(wcf_client *client, uint32_t width, uint32_t height, uint32_t fps);

// Waits for the next frame due at the negotiated rate and writes it as NV12 at
// the negotiated size. Always writes a full picture, whatever it returns.
wcf_result wcf_next(wcf_client *client, uint32_t timeout_ms,
                    uint8_t *y, size_t y_stride, uint8_t *uv, size_t uv_stride,
                    wcf_info *info);

// One-shot: the format the desktop sends now. Returns 1 on success.
int wcf_query(uint16_t port, uint32_t timeout_ms, wcf_info *info);

#ifdef __cplusplus
}
#endif
